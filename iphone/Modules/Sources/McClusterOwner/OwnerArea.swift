import SwiftUI
import McClusterKit
import McClusterDesign
#if canImport(UIKit)
import UIKit
#endif

/// The signed-in Owner area ("Control"). A separate module so it can become its own app later.
/// Every call goes through Core, which re-checks the house owner on the server; this module never decides
/// permissions itself and carries no credentials in the build.
@MainActor
public final class OwnerStore: ObservableObject {
    public let console: OwnerConsole
    @Published public private(set) var tools: Set<String> = []
    @Published public private(set) var toolsError: String?
    @Published public private(set) var threads: [ChatThread] = []
    @Published public private(set) var messages: [String: [ChatMessage]] = [:]
    @Published public private(set) var activeTurn: [String: TurnState] = [:]
    @Published public private(set) var chatError: String?
    @Published public private(set) var pairs: JSONValue?

    public init(console: OwnerConsole) { self.console = console }

    public var signedIn: Bool { console.session != nil }
    public func has(_ tool: String) -> Bool { tools.contains(tool) }

    public func refreshAll() async {
        await console.refresh()
        guard let client = console.client, signedIn else { return }
        do { tools = try await client.toolNames(); toolsError = nil } catch { toolsError = error.localizedDescription }
        if has("core.compute.pairs.list") { pairs = try? await client.pairs() }
        await loadThreads()
    }

    // MARK: chat (Ask McCluster)

    public func loadThreads() async {
        guard let client = console.client, signedIn else { return }
        do { threads = try await client.threads(); chatError = nil } catch { chatError = error.localizedDescription }
    }

    public func newThread() async -> ChatThread? {
        guard let client = console.client else { return nil }
        do { let thread = try await client.createThread(); threads.insert(thread, at: 0); return thread }
        catch { chatError = error.localizedDescription; return nil }
    }

    public func loadMessages(_ threadId: String) async {
        guard let client = console.client else { return }
        do { messages[threadId] = try await client.messages(threadId: threadId) } catch { chatError = error.localizedDescription }
    }

    /// Sends one message. Core persists it and owns the turn; this screen only follows it.
    public func send(_ text: String, in threadId: String, nodeId: String?) async {
        guard let client = console.client else { return }
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty else { return }
        do {
            var state = try await client.submitTurn(threadId: threadId, content: content, nodeId: nodeId)
            activeTurn[threadId] = state; chatError = nil
            await loadMessages(threadId)
            for _ in 0..<90 where !state.isFinished {
                try await Task.sleep(nanoseconds: 2_000_000_000)
                guard let id = state.turnId else { break }
                state = try await client.turn(id); activeTurn[threadId] = state
                await loadMessages(threadId)
            }
            await loadThreads()
        } catch { chatError = redactCredentials(error.localizedDescription) }
    }

    public func stop(threadId: String) async {
        guard let client = console.client, let id = activeTurn[threadId]?.turnId else { return }
        do { activeTurn[threadId] = try await client.stopTurn(id); await loadMessages(threadId) } catch { chatError = error.localizedDescription }
    }

    // MARK: devices

    public func control(_ device: Device, action: String) async {
        guard let client = console.client else { return }
        do { try await client.updateDevice(nodeId: device.nodeId, action: action); await console.refresh() }
        catch { chatError = redactCredentials(error.localizedDescription) }
    }

    public var eligibleDevices: [Device] { console.devices.filter(\.eligible) }
}

// MARK: - Root

public struct OwnerRootView: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    public init(store: OwnerStore) { self.store = store; self.console = store.console }

    public var body: some View {
        Group {
            if console.session == nil { OwnerSignInView(console: console) }
            else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        MCHero(eyebrow: "Owner · isolated staging", "Control", subtitle: console.session.map { "Signed in as \($0.email)" })
                        FleetTiles(store: store)
                        AttentionCard(store: store)
                        NavigationLink { ChatListView(store: store) } label: { Label("Ask McCluster", systemImage: "bubble.left.and.bubble.right.fill") }
                            .buttonStyle(MCPrimaryButtonStyle()).accessibilityIdentifier("control-ask")
                        section("Work", [
                            ("Inbox", "tray.full", AnyView(StagingRoutesView.inbox(store: store))),
                            ("Sell", "bag", AnyView(StagingRoutesView.sell(store: store))),
                            ("Create", "sparkles", AnyView(StagingRoutesView.create(store: store))),
                        ])
                        section("Compute", [
                            ("Devices & models", "desktopcomputer", AnyView(DevicesView(store: store))),
                            ("Clusters & pairs", "point.3.connected.trianglepath.dotted", AnyView(ClustersView(store: store))),
                            ("Jobs & receipts", "checkmark.seal", AnyView(JobsView(store: store))),
                        ])
                        section("Command", [
                            ("Approvals & objectives", "checklist", AnyView(CommandView(store: store))),
                            ("Projects", "folder", AnyView(ProjectsView(store: store))),
                        ])
                        section("System", [("Status", "waveform.path.ecg", AnyView(SystemStatusView(store: store))), ("Settings", "gearshape", AnyView(OwnerSettingsView(store: store)))])
                        Text("Analytics stays on the web Control Room.").font(MC.body(11)).foregroundStyle(MC.muted)
                    }.padding(16)
                }
                .refreshable { await store.refreshAll() }
            }
        }
        .mcPage()
        .task { await store.refreshAll() }
    }

    private func section(_ title: String, _ rows: [(String, String, AnyView)]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
            ForEach(rows, id: \.0) { row in
                NavigationLink { row.2 } label: {
                    MCCard { HStack { Image(systemName: row.1).frame(width: 26).foregroundStyle(MC.gold).accessibilityHidden(true); Text(row.0).font(MC.body(16, weight: .medium)); Spacer(); Image(systemName: "chevron.right").foregroundStyle(MC.muted).accessibilityHidden(true) } }
                }.buttonStyle(.plain).accessibilityIdentifier("control-\(row.0.lowercased().components(separatedBy: " ").first ?? row.0)")
            }
        }
    }
}

/// Fleet health at a glance.
struct FleetTiles: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        let devices = store.console.devices
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            MCStatTile("Devices online", value: "\(devices.filter(\.isFresh).count)/\(devices.count)", tint: devices.contains(where: \.isFresh) ? MC.green : MC.amber, systemImage: "dot.radiowaves.left.and.right")
            MCStatTile("Can take jobs", value: "\(devices.filter(\.eligible).count)", tint: devices.contains(where: \.eligible) ? MC.green : MC.ruby, systemImage: "checkmark.circle")
            MCStatTile("Clusters", value: "\(store.console.clusters.count)", systemImage: "point.3.connected.trianglepath.dotted")
            MCStatTile("Saved chats", value: "\(store.threads.count)", systemImage: "bubble.left.and.bubble.right")
        }
        .accessibilityIdentifier("fleet-tiles")
    }
}

/// What needs the owner: devices that cannot take jobs (with Core's reason) and blocked approvals.
struct AttentionCard: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        let blocked = store.console.devices.filter { !$0.eligible }
        let approvals = store.tools.contains { $0.hasPrefix("core.resume") || $0.contains("approval") }
        VStack(alignment: .leading, spacing: 10) {
            Text("NEEDS ATTENTION").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
            if blocked.isEmpty && approvals { Label("All clear", systemImage: "checkmark.seal.fill").foregroundStyle(MC.green) }
            ForEach(blocked) { device in
                NavigationLink { DeviceDetailView(store: store, device: device) } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: device.isFresh ? "exclamationmark.triangle.fill" : "moon.zzz.fill").foregroundStyle(device.isFresh ? MC.amber : MC.muted)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(device.displayName) can't take jobs").font(MC.body(15, weight: .bold)).foregroundStyle(MC.text)
                            Text(device.recovery).font(MC.body(12)).foregroundStyle(MC.muted).multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").foregroundStyle(MC.muted).accessibilityHidden(true)
                    }
                }.buttonStyle(.plain).accessibilityIdentifier("attention-device")
            }
            if !approvals {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "checklist").foregroundStyle(MC.muted)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Approvals queue not connected").font(MC.body(15, weight: .bold))
                        Text("Staging Core does not allow core.resume or /v1/ai/approvals yet.").font(MC.body(12)).foregroundStyle(MC.muted)
                    }
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
    }
}

/// Probes the routes a web Control Room surface reads and shows what staging actually answers, plus the exact
/// missing input. Inbox, Sell and Create read production data the isolated staging deliberately does not connect.
struct StagingRoutesView: View {
    @ObservedObject var store: OwnerStore
    let title: String, purpose: String, routes: [(String, String)], needs: String
    @State private var answers: [String: (Int, String)] = [:]

    static func inbox(store: OwnerStore) -> StagingRoutesView {
        .init(store: store, title: "Inbox", purpose: "Conversations awaiting a reply, AI replies and contacts (web: Work › Inbox).",
              routes: [("Conversations", "v1/comms/threads?limit=20"), ("Workspace", "v1/workspaces/me")],
              needs: "GET /v1/comms/threads and /v1/comms/threads/:id/messages connected in staging (owner-workspace-staging.mjs answers 503 for /v1/* outside Core), with seeded conversations.")
    }
    static func sell(store: OwnerStore) -> StagingRoutesView {
        .init(store: store, title: "Sell", purpose: "One list of orders: shop leads, work orders and bookings, music orders (web: Sell › Orders).",
              routes: [("Platform catalog", "v1/platform/catalog"), ("Compute balance", "v1/compute/balance")],
              needs: "The order datasets on the staging REST allowlist (today only ops_ai_threads, ops_ai_messages, ops_agent_jobs) and the /v1 order routes, with fixture orders.")
    }
    static func create(store: OwnerStore) -> StagingRoutesView {
        .init(store: store, title: "Create", purpose: "Projects, library, channels and campaigns (web: Create).",
              routes: [("Social accounts", "v1/social/accounts"), ("Campaigns", "v1/social/campaigns"), ("Apps", "v1/apps")],
              needs: "GET /v1/social/accounts, /v1/social/campaigns and /v1/apps connected in staging, plus the create.* datasets.")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MCHero(eyebrow: "Control", title, subtitle: purpose)
                MCCard {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("WHAT STAGING ANSWERS").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                        ForEach(routes, id: \.1) { name, path in
                            HStack(alignment: .top) {
                                Text(name).font(MC.body(14, weight: .bold)).frame(width: 120, alignment: .leading)
                                if let answer = answers[path] {
                                    Text(answer.0 == 200 ? "Connected" : "\(answer.0 == 0 ? "No answer" : "HTTP \(answer.0)") · \(answer.1)")
                                        .font(MC.body(12)).foregroundStyle(answer.0 == 200 ? MC.green : MC.muted)
                                } else { ProgressView().controlSize(.small) }
                            }
                            .accessibilityElement(children: .combine).accessibilityIdentifier("route-answer")
                        }
                    }
                }
                MCUnavailable("\(title) is not connected in staging", reason: "This screen shows real data once these routes answer.", dependency: needs)
            }.padding(16)
        }
        .mcPage().navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .task {
            guard let client = store.console.client else { return }
            for (_, path) in routes { answers[path] = await client.probe(path) }
        }
    }
}

// MARK: - Sign in

struct OwnerSignInView: View {
    @ObservedObject var console: OwnerConsole
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MCSectionTitle("Owner sign-in", subtitle: "Control is for the house owner. Core checks the role on every request.")
                if console.environment == nil {
                    MCUnavailable("No staging connection", reason: console.environmentError ?? "This device has no staging state.",
                                  dependency: "the owner places this device's staging state file in the app's Documents folder")
                } else {
                    MCCard {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Isolated staging").font(MC.body(16, weight: .bold))
                            Text("Signs in to the staging Core with its own owner identity. No production account or password is used or stored.").font(MC.body(13)).foregroundStyle(MC.muted)
                            Button { Task { await console.signIn() } } label: {
                                Text("Sign in as staging owner").font(MC.body(16, weight: .bold)).frame(maxWidth: .infinity).padding(.vertical, 12)
                                    .background(MC.gold, in: Capsule()).foregroundStyle(MC.ink)
                            }.disabled(console.busy != nil)
                        }
                    }
                }
                MCUnavailable("Production sign-in", reason: "The native owner sign-in to production is not released. The owner backend needs PR #821's enrollment and owner-workspace release first.",
                              dependency: "production release of #821 (owner workspace) and an approved native auth client")
                if let error = console.lastError { Text(error).font(MC.body(13)).foregroundStyle(MC.ruby) }
            }.padding(16)
        }
    }
}

// MARK: - Ask McCluster

struct ChatListView: View {
    @ObservedObject var store: OwnerStore
    @State private var openThread: ChatThread?
    var body: some View {
        List {
            if !store.has("core.ai.turn.submit") && !store.tools.isEmpty {
                MCUnavailable("Chat unavailable", reason: "This Core does not offer resident AI turns.", dependency: "core.ai.turn.submit / core.ai.turn.get").listRowBackground(Color.clear)
            }
            Section {
                Button { Task { if let thread = await store.newThread() { openThread = thread } } } label: { Label("New chat", systemImage: "square.and.pencil") }
            }.listRowBackground(MC.surface)
            Section("Saved chats") {
                if store.threads.isEmpty { Text("No saved chats yet.").foregroundStyle(MC.muted) }
                ForEach(store.threads) { thread in
                    Button { openThread = thread } label: {
                        VStack(alignment: .leading) {
                            Text(thread.title ?? "Chat").font(MC.body(15, weight: .medium)).foregroundStyle(MC.text)
                            Text(thread.lastMessageAt ?? thread.createdAt ?? "").font(MC.body(11)).foregroundStyle(MC.muted)
                        }
                    }
                }
            }.listRowBackground(MC.surface)
            if let error = store.chatError { Text(error).font(MC.body(12)).foregroundStyle(MC.ruby).listRowBackground(Color.clear) }
        }
        .scrollContentBackground(.hidden).mcPage()
        .navigationTitle("Ask McCluster")
        .navigationDestination(item: $openThread) { ChatThreadView(store: store, thread: $0) }
        .task {
            await store.loadThreads()
            // Automated screenshots only: open the newest saved chat.
            if CommandLine.arguments.contains("--open-latest-thread"), openThread == nil { openThread = store.threads.first }
        }
    }
}

extension ChatThread: Hashable { public func hash(into hasher: inout Hasher) { hasher.combine(id) } }

struct ChatThreadView: View {
    @ObservedObject var store: OwnerStore
    let thread: ChatThread
    @State private var draft = ""
    @State private var route = "auto"
    var body: some View {
        let messages = store.messages[thread.id] ?? []
        let turn = store.activeTurn[thread.id]
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if messages.isEmpty { Text("Ask McCluster anything. Your chat is saved and the answer keeps going if you leave.").font(MC.body(13)).foregroundStyle(MC.muted).padding(.top, 20) }
                    ForEach(messages) { message in MessageBubble(message: message) }
                    if let turn, !turn.isFinished {
                        MCCard {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack { ProgressView().controlSize(.small); Text("Turn \(turn.status)").font(MC.body(13, weight: .medium)) }
                                if let progress = turn.progressText, !progress.isEmpty { Text(progress).font(MC.body(14)) }
                                if store.eligibleDevices.isEmpty { Text("No device can take this right now. Core keeps the turn queued until one advertises a ready model.").font(MC.body(12)).foregroundStyle(MC.muted) }
                                Button("Stop", role: .destructive) { Task { await store.stop(threadId: thread.id) } }.font(MC.body(13, weight: .bold))
                            }
                        }
                    }
                    if let error = store.chatError { Text(error).font(MC.body(12)).foregroundStyle(MC.ruby) }
                }.padding(16)
            }
            VStack(spacing: 8) {
                Picker("Route", selection: $route) {
                    Text("Auto").tag("auto")
                    ForEach(store.eligibleDevices) { Text($0.displayName).tag($0.nodeId) }
                }.pickerStyle(.segmented)
                HStack {
                    TextField("Message McCluster", text: $draft, axis: .vertical).lineLimit(1...4).accessibilityIdentifier("chat-input")
                        .padding(10).background(MC.surface2, in: RoundedRectangle(cornerRadius: 14))
                    Button {
                        let text = draft; draft = ""
                        Task { await store.send(text, in: thread.id, nodeId: route == "auto" ? nil : route) }
                    } label: { Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)) }
                        .disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty || (turn.map { !$0.isFinished } ?? false))
                        .accessibilityLabel("Send").accessibilityIdentifier("chat-send")
                }
            }.padding(12).background(MC.surface)
        }
        .mcPage()
        .navigationTitle(thread.title ?? "Chat").navigationBarTitleDisplayMode(.inline)
        .task { await store.loadMessages(thread.id) }
    }
}

struct MessageBubble: View {
    let message: ChatMessage
    var body: some View {
        let mine = message.role == "user"
        HStack {
            if mine { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 4) {
                Text(message.content ?? "").font(MC.body(15)).textSelection(.enabled)
                if !mine {
                    // Core's own local runner reports node "core-local"; only a named enrolled device is a worker.
                    let worker = message.deviceName.flatMap { $0.lowercased().contains("core-local") || $0.isEmpty ? nil : $0 }
                    HStack(spacing: 6) {
                        Text(worker != nil ? "WORKER" : "CORE-LOCAL").font(MC.body(10, weight: .bold)).kerning(0.6)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background((worker != nil ? MC.green : MC.amber).opacity(0.18), in: Capsule())
                            .foregroundStyle(worker != nil ? MC.green : MC.amber)
                        Text([message.model, message.deviceName].compactMap { $0 }.joined(separator: " · ")).font(MC.body(11)).foregroundStyle(MC.muted)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(worker != nil ? "Answered on worker \(worker!)" : "Answered by Core locally, not a signed worker receipt")
                    .accessibilityIdentifier(worker != nil ? "route-worker" : "route-core-local")
                    if worker == nil { Text("Core-local answer, not a signed worker receipt.").font(MC.body(10)).foregroundStyle(MC.muted) }
                }
                if mine, let status = message.taskStatus { Text(status).font(MC.body(11)).foregroundStyle(MC.muted) }
            }
            .padding(12)
            .background(mine ? MC.gold.opacity(0.18) : MC.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            if !mine { Spacer(minLength: 40) }
        }
    }
}

// MARK: - Devices, clusters, jobs

struct DevicesView: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        List {
            ForEach(store.console.devices) { device in
                NavigationLink { DeviceDetailView(store: store, device: device) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack { Text(device.displayName).font(MC.body(16, weight: .bold)); Spacer(); MCPill(device.stateLabel, color: device.eligible ? MC.green : device.isFresh ? MC.gold : MC.muted) }
                        Text(device.heartbeatAge().map { "Signed heartbeat \($0)s ago" } ?? "No heartbeat yet").font(MC.body(12)).foregroundStyle(MC.muted)
                        Text(device.models.isEmpty ? "No model advertised" : device.models.map { $0.model ?? $0.implementation }.joined(separator: ", ")).font(MC.body(12)).foregroundStyle(MC.muted)
                    }
                }.listRowBackground(MC.surface)
            }
        }
        .overlay { if store.console.devices.isEmpty { MCEmptyState(systemImage: "desktopcomputer", "No devices yet", message: "Add a Mac or PC from Settings with a one-time code.").padding() } }
        .scrollContentBackground(.hidden).mcPage().navigationTitle("Devices & models")
        .refreshable { await store.console.refresh() }
    }
}

struct DeviceDetailView: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    let device: Device
    init(store: OwnerStore, device: Device) { self.store = store; self.console = store.console; self.device = device }
    var body: some View {
        let current = store.console.devices.first { $0.nodeId == device.nodeId } ?? device
        List {
            Section("Status") {
                LabeledContent("State", value: current.stateLabel)
                LabeledContent("Heartbeat", value: current.heartbeatAge().map { "\($0)s ago" } ?? "never")
                LabeledContent("Role", value: current.isClusterHost ? "Cluster host" : "Worker")
                LabeledContent("Hardware", value: "\(current.platform)/\(current.arch) · \(current.hardwareMode)")
                LabeledContent("Node", value: current.nodeId).font(MC.body(11))
            }.listRowBackground(MC.surface)
            Section("Models") {
                if current.models.isEmpty { Text("None advertised. \(current.recovery)").font(MC.body(13)).foregroundStyle(MC.muted) }
                ForEach(current.models, id: \.implementation) { LabeledContent($0.model ?? $0.implementation, value: $0.ready ? "ready" : "not ready") }
            }.listRowBackground(MC.surface)
            Section("Controls") {
                if current.eligible {
                    Button { Task { await store.console.runTest(on: current) } } label: { Label("Run test job", systemImage: "play.circle") }.accessibilityIdentifier("device-run-test")
                } else {
                    Button { Task { await store.console.requestTest(on: current) } } label: { Label("Ask Core to run a test anyway", systemImage: "questionmark.circle") }
                        .accessibilityIdentifier("device-request-test")
                }
                if let busy = store.console.busy { HStack { ProgressView().controlSize(.small); Text(busy).font(MC.body(12)) } }
                if let error = store.console.lastError {
                    Text("Core answered: \(error)").font(MC.body(12)).foregroundStyle(MC.ruby).accessibilityIdentifier("device-core-answer")
                }
                if let receipt = store.console.receipt { NavigationLink("Open latest receipt (\(receipt.task.status))") { JobsView(store: store) } }
                if current.state == "paused" { Button("Resume") { Task { await store.control(current, action: "resume") } } }
                else { Button("Pause new jobs") { Task { await store.control(current, action: "pause") } }.disabled(!store.has("core.compute.device.update")) }
                if !current.eligible { Text("Core only queues a job for a device that advertises a ready model.").font(MC.body(12)).foregroundStyle(MC.muted) }
            }.listRowBackground(MC.surface)
        }
        .scrollContentBackground(.hidden).mcPage().navigationTitle(current.displayName)
    }
}

struct ClustersView: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if store.console.clusters.isEmpty { MCUnavailable("No clusters", reason: "No device has set its role to Cluster host.") }
                ForEach(store.console.clusters) { cluster in
                    MCCard {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(cluster.name).font(MC.body(17, weight: .bold))
                            Text("Host \(cluster.hostDisplayName) · \(cluster.size) devices · \(cluster.link == "thunderbolt" ? "Thunderbolt" : cluster.link == "lan" ? "LAN" : "no link yet")").font(MC.body(13)).foregroundStyle(MC.muted)
                            ForEach(cluster.members, id: \.nodeId) { Text("• \($0.displayName ?? $0.nodeId) (\($0.link))").font(MC.body(13)) }
                            Text(cluster.inference.enabled ? "Sharded inference available" : "Sharded inference not enabled yet").font(MC.body(12, weight: .medium)).foregroundStyle(MC.gold)
                        }
                    }
                }
                if !store.has("core.compute.pairs.list") && !store.tools.isEmpty {
                    MCUnavailable("Two-Mac pairs", reason: "This Core does not list pairs.", dependency: "core.compute.pairs.list")
                } else if let pairs = store.pairs {
                    MCCard { VStack(alignment: .leading, spacing: 4) { Text("Two-Mac pairs").font(MC.body(15, weight: .bold)); Text(pairsSummary(pairs)).font(MC.body(13)).foregroundStyle(MC.muted) } }
                }
            }.padding(16)
        }.mcPage().navigationTitle("Clusters & pairs")
    }
    private func pairsSummary(_ value: JSONValue) -> String {
        if case .array(let items) = value["pairs"] ?? value { return items.isEmpty ? "None created. Pairs need the supported two-Mac runtime and a verified shared-model benchmark." : "\(items.count) pair(s)" }
        return "Core returned no pair list."
    }
}

struct JobsView: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    init(store: OwnerStore) { self.store = store; self.console = store.console }
    var body: some View {
        let tested = store.console.devices.compactMap { device in device.test.map { (device, $0) } }
        List {
            if let receipt = store.console.receipt { Section("Latest receipt") { ReceiptRows(receipt: receipt) }.listRowBackground(MC.surface) }
            Section("Device tests") {
                if tested.isEmpty { Text("No device test has run in this staging Core yet. Run one from an eligible device.").font(MC.body(13)).foregroundStyle(MC.muted) }
                ForEach(tested, id: \.0.nodeId) { device, test in
                    Button { Task { await store.console.loadReceipt(test.taskId) } } label: {
                        VStack(alignment: .leading) { Text(device.displayName).font(MC.body(15, weight: .medium)); Text("\(test.status)\(test.passed ? " · passed" : "") · \(test.taskId.prefix(8))…").font(MC.body(12)).foregroundStyle(MC.muted) }
                    }
                }
            }.listRowBackground(MC.surface)
        }
        .scrollContentBackground(.hidden).mcPage().navigationTitle("Jobs & receipts")
    }
}

struct ReceiptRows: View {
    let receipt: JobReceipt
    var body: some View {
        LabeledContent("Status", value: receipt.task.status)
        LabeledContent("Model", value: receipt.model ?? receipt.task.implementation)
        Text(receipt.content ?? receipt.task.lastError ?? "No output yet").font(MC.body(14))
        Text(receipt.ranOnPinnedNode ? "Completed on the pinned device" : receipt.isFinished ? "Not verified on the pinned device" : "Waiting for the worker").font(MC.body(12, weight: .bold))
            .foregroundStyle(receipt.ranOnPinnedNode ? MC.green : receipt.isFinished ? MC.ruby : MC.gold)
        ForEach(receipt.task.leases, id: \.id) { Text("Lease \($0.id.prefix(8))… · \($0.status) · \($0.nodeId ?? "—") · attempt \($0.attempt ?? 0)").font(MC.body(11)) }
        ForEach(receipt.nodes, id: \.id) { Text("Worker key \($0.displayName) · \($0.keyFingerprint ?? "—")").font(MC.body(11)).textSelection(.enabled) }
    }
}

// MARK: - Command, projects, settings

struct CommandView: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                let approvalTools = store.tools.filter { $0.contains("approval") || $0.hasPrefix("core.resume") || $0.contains("objective") }
                ApprovalsProbe(store: store)
                if approvalTools.isEmpty {
                    MCUnavailable("Approvals and objectives", reason: "This staging Core does not expose approvals or objectives. The production Control Room shows them under System › Command.",
                                  dependency: "core.resume (pending approvals) and objective tools on an authorized staging Core; the isolated staging gateway allowlist omits them")
                } else {
                    MCCard { VStack(alignment: .leading) { Text("Available here").font(MC.body(15, weight: .bold)); ForEach(approvalTools.sorted(), id: \.self) { Text($0).font(MC.body(12)) } } }
                }
            }.padding(16)
        }.mcPage().navigationTitle("Approvals & objectives")
    }
}

struct ApprovalsProbe: View {
    @ObservedObject var store: OwnerStore
    @State private var answer: (Int, String)?
    var body: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("PENDING APPROVALS").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                if let answer { Text(answer.0 == 200 ? "Connected" : "HTTP \(answer.0) · \(answer.1)").font(MC.body(13)).foregroundStyle(answer.0 == 200 ? MC.green : MC.muted).accessibilityIdentifier("approvals-answer") }
                else { ProgressView().controlSize(.small) }
                Text("Route the web Control Room uses: GET /v1/ai/approvals, POST /v1/ai/approvals/:id/decision.").font(MC.body(11)).foregroundStyle(MC.muted)
            }
        }
        .task { answer = await store.console.client?.probe("v1/ai/approvals") }
    }
}

struct ProjectsView: View {
    @ObservedObject var store: OwnerStore
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                MCUnavailable("Project controls", reason: "Project and workstream controls live in the web Control Room (System › Command and Create › Build). The staging Core this app is connected to does not expose them.",
                              dependency: "core.workstream / build tools on an authorized staging Core")
                if !store.tools.isEmpty {
                    MCCard { VStack(alignment: .leading, spacing: 4) { Text("Core tools visible to this owner session").font(MC.body(14, weight: .bold)); Text(store.tools.sorted().joined(separator: "\n")).font(MC.body(11)).foregroundStyle(MC.muted) } }
                }
            }.padding(16)
        }.mcPage().navigationTitle("Projects")
    }
}

struct OwnerSettingsView: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    init(store: OwnerStore) { self.store = store; self.console = store.console }
    var body: some View {
        List {
            Section("Environment") {
                LabeledContent("Core", value: console.environment.map { "Isolated staging · \($0.computeURL.host ?? "")" } ?? "—")
                LabeledContent("Owner", value: console.session?.email ?? "—")
                LabeledContent("Production", value: "Not released")
            }.listRowBackground(MC.surface)
            Section("Add a Mac or PC") {
                if let shown = console.shownCode {
                    Text(console.revealCode ? shown.code : "mcen1_" + String(repeating: "•", count: 12)).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    Button(console.revealCode ? "Hide" : "Reveal") { console.revealCode.toggle() }
                    #if canImport(UIKit)
                    Button("Copy (clears in 90 s)") { UIPasteboard.general.setItems([["public.utf8-plain-text": shown.code]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(90)]) }
                    #endif
                    Button("Done", role: .destructive) { console.dismissShownCode() }
                } else {
                    TextField("Device name", text: $console.newDeviceName)
                    Button("Issue one-time code") { Task { await console.issueCode() } }
                }
            }.listRowBackground(MC.surface)
            Section { Button("Sign out", role: .destructive) { Task { await console.signOut() } } }.listRowBackground(MC.surface)
        }
        .scrollContentBackground(.hidden).mcPage().navigationTitle("Settings")
    }
}

// MARK: - Entry points for the app shell and automated checks

public enum OwnerScreens {
    /// One Owner destination by name, for deep links and automated screenshots.
    @MainActor @ViewBuilder
    public static func screen(_ name: String, store: OwnerStore) -> some View {
        switch name {
        case "chat": ChatListView(store: store)
        case "devices": DevicesView(store: store)
        case "clusters": ClustersView(store: store)
        case "jobs": JobsView(store: store)
        case "command": CommandView(store: store)
        case "projects": ProjectsView(store: store)
        case "settings": OwnerSettingsView(store: store)
        case "system": SystemStatusView(store: store)
        default: OwnerRootView(store: store)
        }
    }

    /// Opens (or creates) the newest saved chat and sends one message through the normal send path.
    @MainActor public static func sendFromLaunch(_ text: String, store: OwnerStore) async -> String {
        await store.refreshAll()
        guard store.signedIn else { return "not signed in" }
        let thread: ChatThread?
        if let existing = store.threads.first { thread = existing } else { thread = await store.newThread() }
        guard let thread else { return "no thread: \(store.chatError ?? "")" }
        await store.send(text, in: thread.id, nodeId: nil)
        let state = store.activeTurn[thread.id]
        return "thread \(thread.id) turn \(state?.turnId ?? "-") status \(state?.status ?? "-") error \(store.chatError ?? "-")"
    }
}


// MARK: - System status

/// Production's public health (read-only, anonymous) beside the staging Core's owner-only status.
struct SystemStatusView: View {
    @ObservedObject var store: OwnerStore
    @State private var production: JSONValue?
    @State private var productionError: String?
    @State private var staging: JSONValue?
    @State private var stagingError: String?
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                MCCard {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack { Text("Production Core").font(MC.body(16, weight: .bold)); Spacer(); MCPill(production?["ok"] == .bool(true) ? "Healthy" : production == nil ? "Checking" : "Unhealthy", color: production?["ok"] == .bool(true) ? MC.green : MC.gold) }
                        Text("Public health from api.mccluster.org · read-only").font(MC.body(12)).foregroundStyle(MC.muted)
                        if let sha = production?["deployment_sha"]?.stringValue { LabeledContent("Deployed", value: String(sha.prefix(12))).font(MC.body(13)) }
                        if case .object(let caps)? = production?["capabilities"] {
                            Text(caps.filter { $0.value == .bool(true) }.keys.sorted().map { $0.replacingOccurrences(of: "_", with: " ") }.joined(separator: " · ")).font(MC.body(11)).foregroundStyle(MC.muted)
                        }
                        if let productionError { Text(productionError).font(MC.body(12)).foregroundStyle(MC.ruby) }
                    }
                }
                MCCard {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack { Text("Staging Core").font(MC.body(16, weight: .bold)); Spacer(); MCPill(staging?["ok"] == .bool(true) ? "Connected" : staging == nil ? "Checking" : "Unavailable", color: staging?["ok"] == .bool(true) ? MC.green : MC.gold) }
                        Text("Owner-only /v1/status on the isolated staging Core").font(MC.body(12)).foregroundStyle(MC.muted)
                        if let summary = staging?["summary"]?.stringValue { Text(summary).font(MC.body(13)) }
                        if let deployment = staging?["deployment"]?.stringValue { LabeledContent("Deployment", value: deployment).font(MC.body(13)) }
                        if let stagingError { Text(stagingError).font(MC.body(12)).foregroundStyle(MC.ruby) }
                    }
                }
                Text("Analytics, logs and resource spend stay on the web Control Room.").font(MC.body(11)).foregroundStyle(MC.muted)
            }.padding(16)
        }
        .mcPage().navigationTitle("Status")
        .task { await load() }
        .refreshable { await load() }
    }
    private func load() async {
        do {
            var request = URLRequest(url: URL(string: "https://api.mccluster.org/v1/health")!); request.timeoutInterval = 15
            let (data, _) = try await URLSession.shared.data(for: request)
            production = try JSONDecoder().decode(JSONValue.self, from: data); productionError = nil
        } catch { productionError = error.localizedDescription }
        guard let client = store.console.client else { stagingError = "Sign in first."; return }
        do { staging = try await client.coreStatus(); stagingError = nil } catch { stagingError = error.localizedDescription }
    }
}

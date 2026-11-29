import SwiftUI
import McClusterKit

struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationSplitView {
            List(selection: $model.section) {
                Section("System") {
                    ForEach(AppModel.Section.allCases) { section in
                        Label(section.rawValue, systemImage: section.symbol).tag(section)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 190, ideal: 210)
        } detail: {
            VStack(spacing: 0) {
                EnvironmentBanner()
                ScrollView {
                    Group {
                        switch model.section ?? .pair {
                        case .pair: PairThisMacView()
                        case .devices: DevicesView()
                        case .jobs: JobsView()
                        }
                    }
                    .padding(24)
                    .frame(maxWidth: 820, alignment: .leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .navigationTitle(model.section?.rawValue ?? "McCluster")
            .toolbar {
                ToolbarItem { Button { Task { await model.refresh() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }.keyboardShortcut("r") }
            }
        }
    }
}

struct EnvironmentBanner: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        HStack(spacing: 10) {
            Text("STAGING").font(.caption.bold()).padding(.horizontal, 8).padding(.vertical, 3)
                .background(.orange.opacity(0.85), in: Capsule()).foregroundStyle(.black)
            if let environment = model.environment {
                Text("Isolated staging Core · \(environment.computeURL.absoluteString) · synthetic owner identity · expires \(environment.expiresAt.formatted(date: .omitted, time: .shortened))")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            } else {
                Text("No staging Core running").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Text("Production pairing: not released").font(.caption).foregroundStyle(.secondary)
                .help("Production Core does not yet run owner enrollment (PR #821 is an unmerged draft and its schema is unapplied). This build pairs only with an isolated staging Core.")
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(.bar)
    }
}

struct StatePill: View {
    let state: PairingState
    var color: Color {
        switch state { case .online: return .green; case .paired: return .blue; case .unpaired: return .gray; case .error: return .red }
    }
    var body: some View {
        Label(state.title, systemImage: "circle.fill").labelStyle(.titleAndIcon)
            .font(.headline).foregroundStyle(color)
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(color.opacity(0.12), in: Capsule())
    }
}

struct PairThisMacView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Pair This Mac").font(.largeTitle.bold())
                    Text("Enroll this Mac as a McCluster worker. It keeps its own device key; Core signs nothing on its behalf.")
                        .foregroundStyle(.secondary)
                }
                Spacer()
                StatePill(state: model.state)
            }

            if let error = model.environmentError {
                Callout(title: "No staging Core", message: error, tint: .orange)
            }

            GroupBox("Environment") {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                    row("Environment", model.environment.map { "\($0.name) (loopback only)" } ?? "Unavailable")
                    row("Coordinator", model.environment?.computeURL.absoluteString ?? "—")
                    row("Workspace", model.environment?.orgId ?? "—")
                    row("Production", "Pairing not released — requires PR #821's enrollment schema, Core and edge release")
                    row("Owner", model.session.map { "Signed in as \($0.email) (session in Keychain)" } ?? "Not signed in")
                }.frame(maxWidth: .infinity, alignment: .leading).padding(4)
            }

            GroupBox("This Mac") {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                    GridRow { Text("Device name").foregroundStyle(.secondary); TextField("Name", text: $model.deviceName).frame(maxWidth: 260).disabled(model.local?.enrollmentRecorded == true) }
                    row("State", stateDetail)
                    row("Local worker", localSummary)
                    if let device = model.thisDevice {
                        row("Core device", "\(device.displayName) · \(device.nodeId)")
                        row("Last heartbeat", heartbeat(device))
                        row("Model", device.models.map { "\($0.model ?? $0.implementation) \($0.ready ? "ready" : "not ready")" }.joined(separator: ", ").ifEmpty("None admitted yet"))
                        row("Hardware", "\(device.platform)/\(device.arch) · \(device.hardwareMode)")
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(4)
            }

            if model.session == nil {
                Callout(title: "Owner sign-in required", message: "Pairing codes are issued only to the signed-in house owner. Core checks the role on every request.", tint: .blue)
                Button("Sign in as staging owner") { Task { await model.signIn() } }.buttonStyle(.borderedProminent).disabled(model.environment == nil || model.busy != nil)
            } else {
                GroupBox("Pair") {
                    VStack(alignment: .leading, spacing: 12) {
                        Button { Task { await model.pairWithNewCode() } } label: { Label("Issue a one-time code and pair this Mac", systemImage: "key.horizontal") }
                            .buttonStyle(.borderedProminent).disabled(model.busy != nil)
                        Text("Core issues a single-use code valid for ten minutes. The app passes it once to the worker's hidden prompt and never displays, logs or stores it.")
                            .font(.caption).foregroundStyle(.secondary)
                        Divider()
                        HStack {
                            SecureField("Or paste a code from Control Room → Devices", text: $model.pastedCode).frame(maxWidth: 360)
                            Button("Pair") { let code = model.pastedCode; model.pastedCode = ""; Task { await model.pair(withPastedCode: code) } }
                                .disabled(model.pastedCode.isEmpty || model.busy != nil)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(4)
                }
                HStack {
                    Button { Task { await model.runTestJob() } } label: { Label("Run harmless test job on this Mac", systemImage: "play.circle") }
                        .disabled(model.thisDevice?.eligible != true || model.busy != nil)
                    Button("Stop local worker") { Task { await model.stopWorker() } }.disabled(model.local?.installed != true || model.busy != nil)
                    Spacer()
                    Button("Sign out") { Task { await model.signOut() } }
                }
            }

            if let busy = model.busy { HStack { ProgressView().controlSize(.small); Text(busy) } }
            if let error = model.lastError { Callout(title: "Refused", message: error, tint: .red) }
            if !model.progress.isEmpty {
                GroupBox("Activity") {
                    ScrollView { Text(model.progress.suffix(200).joined(separator: "\n")).font(.system(.caption, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                        .frame(maxHeight: 220)
                }
            }
        }
    }

    private var stateDetail: String {
        switch model.state {
        case .unpaired: return "No device identity has been enrolled with this Core."
        case .paired(let detail): return detail
        case .online(let seen, let detail): return "\(detail) · heartbeat \(Int(Date().timeIntervalSince(seen)))s ago"
        case .error(let message): return message
        }
    }
    private var localSummary: String {
        guard let local = model.local else { return model.localError ?? "Not installed" }
        var parts = [local.installed ? "installed" : "not installed", local.deviceIdentityPresent ? "device key present (0600, never leaves this Mac)" : "no device key",
                     local.adapterReady ? "Ollama adapter ready" : "adapter not ready"]
        if let benchmark = local.benchmark { parts.append(benchmark.benchmarkPassed == true ? "benchmark passed" : "benchmark not passed") }
        return parts.joined(separator: " · ")
    }
    private func heartbeat(_ device: Device) -> String {
        guard let seen = device.lastSeen else { return "Never" }
        let age = Int(Date().timeIntervalSince(seen))
        return "\(seen.formatted(date: .omitted, time: .standard)) (\(age)s ago, \(TimeInterval(age) <= PairingState.freshHeartbeat ? "fresh" : "stale"))"
    }
    @ViewBuilder private func row(_ label: String, _ value: String) -> some View {
        GridRow { Text(label).foregroundStyle(.secondary); Text(value).textSelection(.enabled) }
    }
}

struct DevicesView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Devices").font(.largeTitle.bold())
            if model.session == nil { Text("Sign in on Pair This Mac to read devices from Core.").foregroundStyle(.secondary) }
            ForEach(model.devices) { device in
                GroupBox {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack { Text(device.displayName).font(.headline); Spacer(); Text(device.stateLabel).foregroundStyle(device.eligible ? .green : .secondary) }
                        Text("\(device.nodeId) · \(device.platform)/\(device.arch) · last seen \(device.lastSeenAt ?? "never")").font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        Text(device.recovery).font(.caption)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if !model.pending.isEmpty {
                Text("Pending enrollments").font(.headline)
                ForEach(model.pending) { entry in
                    Text("\(entry.displayName) · \(entry.expired ? "expired" : "expires \(entry.expiresAt)")").font(.caption)
                }
            }
        }
    }
}

struct JobsView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Jobs").font(.largeTitle.bold())
            guard let receipt = model.receipt else { return AnyView(Text("Run the test job from Pair This Mac to see its result and receipt.").foregroundStyle(.secondary)) }
            return AnyView(VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Job \(receipt.task.id)").font(.headline).textSelection(.enabled)
                    Spacer()
                    Text(receipt.task.status.capitalized).font(.headline).foregroundStyle(receipt.task.status == "done" ? .green : receipt.isFinished ? .red : .orange)
                }
                if receipt.isFinished {
                    Callout(title: receipt.ranOnPinnedNode ? "Ran on the pinned Mac" : "Not verified on the pinned Mac",
                            message: receipt.ranOnPinnedNode ? "Core recorded a completed lease from the same node the job was pinned to." : "Core has no completed lease from the pinned node.",
                            tint: receipt.ranOnPinnedNode ? .green : .red)
                } else { HStack { ProgressView().controlSize(.small); Text("Waiting for the worker…") } }
                GroupBox("Result") {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(receipt.content ?? receipt.task.lastError ?? "No output yet").textSelection(.enabled)
                        if let modelName = receipt.model { Text("Model: \(modelName)").font(.caption).foregroundStyle(.secondary) }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
                GroupBox("Receipt (Core's record)") {
                    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                        GridRow { Text("Capability").foregroundStyle(.secondary); Text("\(receipt.task.capability) / \(receipt.task.implementation)") }
                        GridRow { Text("Pinned to").foregroundStyle(.secondary); Text(receipt.pinnedNodeId ?? "—").textSelection(.enabled) }
                        ForEach(receipt.task.leases, id: \.id) { lease in
                            GridRow { Text("Lease").foregroundStyle(.secondary); Text("\(lease.id) · \(lease.status) · node \(lease.nodeId ?? "—") · attempt \(lease.attempt.map(String.init) ?? "—") · \(lease.startedAt ?? "") → \(lease.completedAt ?? "")").textSelection(.enabled) }
                        }
                        ForEach(receipt.nodes, id: \.id) { node in
                            GridRow { Text("Worker key").foregroundStyle(.secondary); Text("\(node.displayName) · fingerprint \(node.keyFingerprint ?? "—") · \(node.protocolVersion ?? "")").textSelection(.enabled) }
                        }
                        GridRow { Text("Signatures").foregroundStyle(.secondary); Text(receipt.signaturePolicy).font(.caption) }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
            })
        }
    }
}

struct Callout: View {
    let title: String, message: String, tint: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 4) { Text(title).font(.headline); Text(message).font(.callout).textSelection(.enabled) }
            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(tint.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(tint.opacity(0.4)))
    }
}

extension String { func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self } }

import SwiftUI
import McClusterKit
#if canImport(UIKit)
import UIKit
#endif

// McCluster for iPhone (staging). Owner console: sign in, see devices and their signed heartbeats,
// clusters, issue a one-time code for a Mac or PC, and run a test job pinned to an eligible device.
// An iPhone never runs the worker itself.
@main
struct McClusterPhoneApp: App {
    @StateObject private var console = OwnerConsole()
    @StateObject private var router = PhoneRouter()
    var body: some Scene {
        WindowGroup {
            PhoneRootView()
                .environmentObject(console)
                .environmentObject(router)
                .onAppear {
                    console.start()
                    // Automated checks (simulator, CI) can sign in without tapping; a person taps the button.
                    if CommandLine.arguments.contains("--staging-sign-in") { Task { await console.signIn() } }
                }
        }
    }
}

/// Selected tab; `--tab devices|clusters|jobs|account` picks the first one for automated screenshots.
@MainActor
final class PhoneRouter: ObservableObject {
    enum Tab: String { case devices, clusters, jobs, account }
    @Published var tab: Tab
    init(arguments: [String] = CommandLine.arguments) {
        let index = arguments.firstIndex(of: "--tab")
        tab = index.flatMap { arguments.indices.contains($0 + 1) ? Tab(rawValue: arguments[$0 + 1]) : nil } ?? .devices
    }
}

struct PhoneRootView: View {
    @EnvironmentObject var console: OwnerConsole
    @EnvironmentObject var router: PhoneRouter
    var body: some View {
        TabView(selection: $router.tab) {
            NavigationStack { DevicesTab() }.tabItem { Label("Devices", systemImage: "desktopcomputer") }.tag(PhoneRouter.Tab.devices)
            NavigationStack { ClustersTab() }.tabItem { Label("Clusters", systemImage: "point.3.connected.trianglepath.dotted") }.tag(PhoneRouter.Tab.clusters)
            NavigationStack { JobsTab() }.tabItem { Label("Jobs", systemImage: "checklist") }.tag(PhoneRouter.Tab.jobs)
            NavigationStack { AccountTab() }.tabItem { Label("Account", systemImage: "person.crop.circle") }.tag(PhoneRouter.Tab.account)
        }
        .safeAreaInset(edge: .top, spacing: 0) { StagingBanner() }
    }
}

struct StagingBanner: View {
    @EnvironmentObject var console: OwnerConsole
    var body: some View {
        HStack(spacing: 8) {
            Text("STAGING").font(.caption2.bold()).padding(.horizontal, 6).padding(.vertical, 2)
                .background(Color.orange, in: Capsule()).foregroundStyle(.black)
            Text(console.environment == nil ? "No staging Core" : "Isolated staging · production pairing not released")
                .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            Spacer()
            if let busy = console.busy { ProgressView().controlSize(.mini).accessibilityLabel(busy) }
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(.bar)
    }
}

struct SignInGate<Content: View>: View {
    @EnvironmentObject var console: OwnerConsole
    let content: () -> Content
    var body: some View {
        if console.environment == nil {
            ContentUnavailableView("No staging Core", systemImage: "network.slash",
                                   description: Text(console.environmentError ?? "Place this device's staging state file in the app's Documents folder."))
        } else if console.session == nil {
            ContentUnavailableView {
                Label("Owner sign-in", systemImage: "person.badge.key")
            } description: {
                Text("Devices, codes and jobs are available only to the signed-in house owner. Core checks the role on every request.")
            } actions: {
                Button("Sign in as staging owner") { Task { await console.signIn() } }
                    .buttonStyle(.borderedProminent).disabled(console.busy != nil)
            }
        } else {
            content()
        }
    }
}

struct DevicesTab: View {
    @EnvironmentObject var console: OwnerConsole
    var body: some View {
        SignInGate {
            List {
                if let error = console.lastError { Section { Text(error).foregroundStyle(.red).font(.footnote) } }
                Section("Devices") {
                    ForEach(console.devices) { device in
                        NavigationLink { DeviceDetail(device: device) } label: { DeviceRow(device: device) }
                    }
                }
                if !console.pending.isEmpty {
                    Section("Pending enrollments") {
                        ForEach(console.pending) { entry in
                            Text("\(entry.displayName) · \(entry.expired ? "expired" : "expires \(entry.expiresAt)")").font(.footnote)
                        }
                    }
                }
            }
            .refreshable { await console.refresh() }
        }
        .navigationTitle("Devices")
    }
}

struct DeviceRow: View {
    let device: Device
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(device.displayName).font(.headline)
                Spacer()
                Text(device.stateLabel).font(.caption.bold())
                    .foregroundStyle(device.eligible ? .green : device.isFresh ? .blue : .secondary)
            }
            Text(heartbeat).font(.caption).foregroundStyle(.secondary)
            Text("\(device.isClusterHost ? "Cluster host" : "Worker")\(nearby)").font(.caption2).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
    private var heartbeat: String {
        guard let age = device.heartbeatAge() else { return "No heartbeat yet" }
        return "Signed heartbeat \(age)s ago\(device.isFresh ? "" : " · stale")"
    }
    private var nearby: String {
        let peers = (device.nearby ?? []).map { "\($0.displayName ?? $0.nodeId) (\($0.link == "thunderbolt" ? "Thunderbolt" : "LAN"))" }
        return peers.isEmpty ? "" : " · near " + peers.joined(separator: ", ")
    }
}

struct DeviceDetail: View {
    @EnvironmentObject var console: OwnerConsole
    let device: Device
    var body: some View {
        List {
            Section("Status") {
                LabeledContent("State", value: device.stateLabel)
                LabeledContent("Node", value: device.nodeId).font(.footnote).textSelection(.enabled)
                LabeledContent("Platform", value: "\(device.platform)/\(device.arch)")
                LabeledContent("Hardware", value: device.hardwareMode)
                LabeledContent("Heartbeat", value: device.heartbeatAge().map { "\($0)s ago" } ?? "never")
                LabeledContent("Role", value: device.isClusterHost ? "Cluster host\(device.clusterName.map { " · \($0)" } ?? "")" : "Worker")
                LabeledContent("Models", value: device.models.isEmpty ? "None advertised" : device.models.map { "\($0.model ?? $0.implementation)\($0.ready ? "" : " (not ready)")" }.joined(separator: ", "))
            }
            Section { Text(device.recovery).font(.footnote) }
            Section {
                Button { Task { await console.runTest(on: device) } } label: { Label("Run test job on this device", systemImage: "play.circle") }
                    .disabled(!device.eligible || console.busy != nil)
                if !device.eligible { Text("Not eligible: Core only queues a job for a device that advertises a ready model.").font(.caption).foregroundStyle(.secondary) }
            }
        }
        .navigationTitle(device.displayName)
    }
}

struct ClustersTab: View {
    @EnvironmentObject var console: OwnerConsole
    var body: some View {
        SignInGate {
            List {
                if console.clusters.isEmpty {
                    Text("No device is hosting a cluster.").foregroundStyle(.secondary)
                }
                ForEach(console.clusters) { cluster in
                    Section(cluster.name) {
                        LabeledContent("Host", value: cluster.hostDisplayName)
                        LabeledContent("Devices", value: "\(cluster.size)")
                        LabeledContent("Link", value: cluster.link == "thunderbolt" ? "Thunderbolt" : cluster.link == "lan" ? "LAN" : "None yet")
                        LabeledContent("Combined memory", value: ByteCountFormatter.string(fromByteCount: Int64(cluster.combinedMemoryBytes), countStyle: .memory))
                        ForEach(cluster.members, id: \.nodeId) { member in
                            Text("\(member.displayName ?? member.nodeId) · \(member.link == "thunderbolt" ? "Thunderbolt" : "LAN")").font(.footnote)
                        }
                        Text(cluster.inference.enabled ? "Sharded inference available" : "Sharded inference not enabled: \(cluster.inference.reason)")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .refreshable { await console.refresh() }
        }
        .navigationTitle("Clusters")
    }
}

struct JobsTab: View {
    @EnvironmentObject var console: OwnerConsole
    var body: some View {
        SignInGate {
            List {
                if let receipt = console.receipt {
                    Section("Job") {
                        LabeledContent("Status", value: receipt.task.status.capitalized)
                        LabeledContent("Job ID", value: receipt.task.id).font(.footnote).textSelection(.enabled)
                        LabeledContent("Model", value: receipt.model ?? receipt.task.implementation)
                        Text(receipt.isFinished ? (receipt.ranOnPinnedNode ? "Completed on the pinned device" : "Not verified on the pinned device") : "Waiting for the worker…")
                            .foregroundStyle(receipt.ranOnPinnedNode ? .green : receipt.isFinished ? .red : .orange)
                    }
                    Section("Result") { Text(receipt.content ?? receipt.task.lastError ?? "No output yet").textSelection(.enabled) }
                    Section("Receipt (Core's record)") {
                        LabeledContent("Pinned to", value: receipt.pinnedNodeId ?? "—").font(.footnote)
                        ForEach(receipt.task.leases, id: \.id) { lease in
                            Text("Lease \(lease.id.prefix(8))… · \(lease.status) · node \(lease.nodeId ?? "—") · attempt \(lease.attempt.map(String.init) ?? "—")").font(.footnote)
                        }
                        ForEach(receipt.nodes, id: \.id) { node in
                            Text("Worker key \(node.displayName) · \(node.keyFingerprint ?? "—")").font(.footnote).textSelection(.enabled)
                        }
                        Text(receipt.signaturePolicy).font(.caption2).foregroundStyle(.secondary)
                    }
                } else {
                    Text("Run a test job from a device's detail screen. Only eligible devices take jobs.").foregroundStyle(.secondary)
                }
            }
            .refreshable { await console.refresh() }
        }
        .navigationTitle("Jobs")
    }
}

struct AccountTab: View {
    @EnvironmentObject var console: OwnerConsole
    var body: some View {
        List {
            Section("Environment") {
                LabeledContent("Core", value: console.environment.map { "Isolated staging (\($0.computeURL.host ?? ""))" } ?? "Unavailable")
                LabeledContent("Production", value: "Pairing not released")
                LabeledContent("Owner", value: console.session?.email ?? "Not signed in")
                if let refreshed = console.lastRefresh { LabeledContent("Updated", value: refreshed.formatted(date: .omitted, time: .standard)) }
            }
            if console.session != nil {
                Section("Add a Mac or PC") {
                    if let shown = console.shownCode {
                        Text(console.revealCode ? shown.code : "mcen1_" + String(repeating: "•", count: 12))
                            .font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                        Button(console.revealCode ? "Hide" : "Reveal") { console.revealCode.toggle() }
                        #if canImport(UIKit)
                        Button("Copy (clears in 90 s)") {
                            UIPasteboard.general.setItems([["public.utf8-plain-text": shown.code]],
                                                          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(90)])
                        }
                        #endif
                        Button("Done", role: .destructive) { console.dismissShownCode() }
                        Text("Single use for \(shown.deviceName), expires \(shown.expiresAt). Enter it only at that device's hidden installer prompt.")
                            .font(.caption).foregroundStyle(.secondary)
                    } else {
                        TextField("Device name", text: $console.newDeviceName)
                        Button("Issue one-time code") { Task { await console.issueCode() } }.disabled(console.busy != nil)
                    }
                }
                Section { Button("Sign out", role: .destructive) { Task { await console.signOut() } } }
            } else if console.environment != nil {
                Section { Button("Sign in as staging owner") { Task { await console.signIn() } } }
            }
            if let error = console.lastError { Section { Text(error).foregroundStyle(.red).font(.footnote) } }
        }
        .navigationTitle("Account")
    }
}

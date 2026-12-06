import Foundation
import Combine

/// Platform-neutral owner console: sign-in, devices, clusters, one-time codes for other devices, and
/// device tests with Core's receipt. Used by the iPhone app (and future iPad, Watch and Vision targets).
/// It talks only to the staging owner API through `StagingClient`; it never runs a worker itself.
@MainActor
public final class OwnerConsole: ObservableObject {
    /// A pairing code issued for another device, shown once and wiped when dismissed.
    public struct ShownCode: Equatable, Sendable {
        public let deviceName: String
        public let enrollmentId: String
        public let expiresAt: String
        public var code: String
    }

    @Published public private(set) var environment: StagingEnvironment?
    @Published public private(set) var environmentError: String?
    @Published public private(set) var session: StagingClient.OwnerSession?
    @Published public private(set) var devices: [Device] = []
    @Published public private(set) var pending: [PendingEnrollment] = []
    @Published public private(set) var clusters: [ClusterCandidate] = []
    @Published public private(set) var receipt: JobReceipt?
    @Published public private(set) var busy: String?
    @Published public private(set) var lastError: String?
    @Published public private(set) var lastRefresh: Date?
    @Published public var shownCode: ShownCode?
    @Published public var revealCode = false
    @Published public var newDeviceName = "iMac"

    private let stateFile: URL
    private let keychain: KeychainStore
    /// The signed-in staging client, shared with owner features built on top (chat, pairs).
    public private(set) var client: StagingClient?
    private var timer: Timer?

    public init(stateFile: URL = StagingEnvironment.defaultStateFile, keychain: KeychainStore = KeychainStore()) {
        self.stateFile = stateFile
        self.keychain = keychain
    }

    private var keychainAccount: String? { environment.map { "\($0.baseURL.absoluteString)#\(Int($0.expiresAt.timeIntervalSince1970))" } }

    public func start() {
        loadEnvironment()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in Task { @MainActor in await self?.refresh() } }
        Task { await refresh() }
    }

    public func stop() { timer?.invalidate(); timer = nil }

    public func loadEnvironment() {
        do {
            let loaded = try StagingEnvironment.load(from: stateFile)
            if loaded != environment {
                environment = loaded
                client = StagingClient(environment: loaded)
                session = nil
                if let account = keychainAccount, let data = keychain.load(account: account),
                   let saved = try? JSONDecoder().decode(StagingClient.OwnerSession.self, from: data) {
                    session = saved
                    Task { await client?.restore(saved) }
                }
            }
            environmentError = nil
        } catch {
            environment = nil; client = nil; session = nil
            environmentError = error.localizedDescription
        }
    }

    public func signIn() async {
        guard let client else { return }
        await perform("Signing in to staging…") {
            let signedIn = try await client.signIn()
            guard try await client.ownerStatus() else { throw McClusterError.refused("Core did not grant this identity owner access.") }
            if let account = self.keychainAccount { try self.keychain.save(try JSONEncoder().encode(signedIn), account: account) }
            self.session = signedIn
        }
        await refresh()
    }

    public func signOut() async {
        await client?.signOut()
        if let account = keychainAccount { keychain.delete(account: account) }
        session = nil; devices = []; pending = []; clusters = []; receipt = nil
        dismissShownCode()
    }

    public func refresh() async {
        loadEnvironment()
        guard session != nil, let client else { lastRefresh = Date(); return }
        do {
            let list = try await client.devices()
            devices = list.devices; pending = list.enrollments; clusters = list.clusters ?? []
            lastError = nil
        } catch McClusterError.http(let status, _) where status == 401 || status == 403 {
            // The staging session expired or the Core restarted with new fixture tokens: sign in again.
            await signOut()
            lastError = "Your staging session ended. Sign in again."
        } catch {
            lastError = error.localizedDescription
        }
        if let current = receipt, !current.isFinished { await loadReceipt(current.task.id) }
        lastRefresh = Date()
    }

    /// Issues a single-use, ten-minute code for a Mac or PC. It is held only in memory for display.
    public func issueCode() async {
        guard let client else { return }
        let name = newDeviceName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { lastError = "Name the device first."; return }
        await perform("Requesting a one-time code for \(name)…") {
            let (issued, secret) = try await client.issueEnrollment(displayName: name)
            let code = secret.consume { String(decoding: $0, as: UTF8.self) }
            self.revealCode = false
            self.shownCode = ShownCode(deviceName: name, enrollmentId: issued.enrollmentId, expiresAt: issued.expiresAt, code: code)
        }
        await refresh()
    }

    public func dismissShownCode() { shownCode = nil; revealCode = false }

    /// Queues Core's harmless device test pinned to `device` and follows its receipt.
    public func runTest(on device: Device) async {
        guard let client else { return }
        guard device.eligible else { lastError = "\(device.displayName) is not eligible for jobs: \(device.recovery)"; return }
        await perform("Queuing a test job pinned to \(device.displayName)…") {
            let job = try await client.runDeviceTest(nodeId: device.nodeId)
            self.receipt = try await client.receipt(taskId: job.taskId)
        }
    }

    /// Asks Core for a pinned test even when this app thinks the device is not eligible, so the owner sees
    /// Core's own answer. Core keeps its memory and readiness guards; nothing here bypasses them.
    public func requestTest(on device: Device) async {
        guard let client else { return }
        await perform("Asking Core to queue a test pinned to \(device.displayName)…") {
            let job = try await client.runDeviceTest(nodeId: device.nodeId)
            self.receipt = try await client.receipt(taskId: job.taskId)
        }
    }

    public func loadReceipt(_ taskId: String) async {
        guard let client else { return }
        do { receipt = try await client.receipt(taskId: taskId) } catch { lastError = error.localizedDescription }
    }

    private func perform(_ label: String, _ work: @escaping () async throws -> Void) async {
        busy = label; lastError = nil
        do { try await work() } catch { lastError = redactCredentials(error.localizedDescription) }
        busy = nil
    }
}

public extension Device {
    /// Seconds since Core last saw a signed heartbeat, if ever.
    func heartbeatAge(now: Date = Date()) -> Int? { lastSeen.map { max(0, Int(now.timeIntervalSince($0))) } }
    var isFresh: Bool { (heartbeatAge() ?? .max) <= Int(PairingState.freshHeartbeat) }
}

import Foundation
import SwiftUI
import AppKit
import McClusterKit

@MainActor
final class AppModel: ObservableObject {
    enum Section: String, CaseIterable, Identifiable {
        case pair = "Pair This Mac", devices = "Devices", jobs = "Jobs"
        var id: String { rawValue }
        var symbol: String { ["Pair This Mac": "link.badge.plus", "Devices": "desktopcomputer", "Jobs": "checklist"][rawValue]! }
    }

    @Published var section: Section? = .pair
    @Published var environment: StagingEnvironment?
    @Published var environmentError: String?
    @Published var session: StagingClient.OwnerSession?
    @Published var deviceName = Host.current().localizedName ?? "This Mac"
    @Published var devices: [Device] = []
    @Published var pending: [PendingEnrollment] = []
    @Published var local: LocalWorkerStatus?
    @Published var localError: String?
    @Published var state: PairingState = .unpaired
    @Published var progress: [String] = []
    @Published var busy: String?
    @Published var lastError: String?
    @Published var receipt: JobReceipt?
    @Published var lastRefresh: Date?
    /// Bound to the SecureField only; cleared as soon as Pair is pressed and never persisted.
    @Published var pastedCode = ""
    @Published var clusters: [ClusterCandidate] = []
    /// A pairing code issued for another device, shown once on this screen and wiped when dismissed.
    struct ShownCode: Equatable { let name: String; let enrollmentId: String; let expiresAt: String; var code: String }
    @Published var otherDeviceName = "iMac"
    @Published var shownCode: ShownCode?
    @Published var revealCode = false
    private var clipboardChange: Int?
    @Published var chosenRole = "worker"
    @Published var clusterName = ""

    private var client: StagingClient?
    /// True while the owner is changing the role, so a background refresh does not overwrite it.
    var roleEdited = false
    private let keychain = KeychainStore()
    private var timer: Timer?

    var thisDevice: Device? { PairingState.match(devices, name: deviceName) }
    private var installer: WorkerInstaller? {
        guard let environment else { return nil }
        return WorkerInstaller(paths: .init(node: environment.macWorker.nodePath, installer: environment.macWorker.installer,
                                            stateRoot: StagingEnvironment.workerStateRoot.path))
    }
    private var keychainAccount: String? { environment.map { "\($0.baseURL.absoluteString)#\(Int($0.expiresAt.timeIntervalSince1970))" } }

    func start() {
        loadEnvironment()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in Task { @MainActor in await self?.refresh() } }
        Task { await refresh() }
    }

    func loadEnvironment() {
        do {
            let environment = try StagingEnvironment.load()
            if environment != self.environment {
                self.environment = environment
                client = StagingClient(environment: environment)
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

    func signIn() async {
        guard let client else { return }
        await perform("Signing in to staging…") {
            let signedIn = try await client.signIn()
            guard try await client.ownerStatus() else { throw McClusterError.refused("Core did not grant this identity owner access.") }
            if let account = self.keychainAccount { try self.keychain.save(try JSONEncoder().encode(signedIn), account: account) }
            self.session = signedIn
        }
        await refresh()
    }

    func signOut() async {
        await client?.signOut()
        if let account = keychainAccount { keychain.delete(account: account) }
        session = nil; devices = []; pending = []
        await refresh()
    }

    func refresh() async {
        loadEnvironment()
        guard let environment else { state = .error(environmentError ?? "No staging Core."); return }
        if let installer {
            do { local = try await installer.status(name: deviceName, orgId: environment.orgId, computeURL: environment.computeURL); localError = nil }
            catch { local = nil; localError = error.localizedDescription }
        }
        if session != nil, let client {
            do {
                let list = try await client.devices()
                devices = list.devices; pending = list.enrollments; clusters = list.clusters ?? []
            } catch {
                lastError = error.localizedDescription
            }
        }
        state = session == nil && local?.enrollmentRecorded == true
            ? .paired(detail: "Sign in as the owner to read this Mac's heartbeat from Core.")
            : PairingState.derive(local: local, localError: localError, device: thisDevice)
        lastRefresh = Date()
        if !roleEdited { syncRoleFromLocal() }
        if let current = receipt, !current.isFinished { await loadReceipt(current.task.id) }
    }

    /// Owner issues a fresh one-time code from Core and hands it straight to the worker, unseen.
    func pairWithNewCode() async {
        guard let client else { return }
        await perform("Requesting a one-time pairing code from Core…") {
            let (issued, credential) = try await client.issueEnrollment(displayName: self.deviceName)
            self.progress.append("Core issued pairing code for enrollment \(issued.enrollmentId.prefix(8))…, valid until \(issued.expiresAt). It is not displayed.")
            try await self.install(with: credential)
        }
        await refresh()
    }

    /// Owner pastes a code issued elsewhere (Control Room → Devices → Add this device).
    func pair(withPastedCode code: String) async {
        let credential = SecretBytes(code.trimmingCharacters(in: .whitespacesAndNewlines))
        await perform("Pairing with the pasted code…") { try await self.install(with: credential) }
        await refresh()
    }

    private func install(with credential: SecretBytes) async throws {
        guard let environment, let installer else { credential.wipe(); throw McClusterError.environmentMissing(StagingEnvironment.defaultStateFile.path) }
        busy = "Pairing this Mac and benchmarking its local model (about a minute)…"
        let outcome = try await installer.install(name: deviceName, orgId: environment.orgId, computeURL: environment.computeURL,
                                    caFile: environment.caFile, credential: credential) { line in
            Task { @MainActor in self.progress.append(line) }
        }
        progress.append("Worker paired. Waiting for its first signed heartbeat…")
        if !outcome.benchmarkPassed {
            progress.append("Paired, but the local model benchmark did not pass, so this Mac will not take model jobs yet: \(outcome.message ?? "see the benchmark receipt").")
        }
    }

    func applyRole() async {
        guard let environment, let installer else { return }
        let role = chosenRole, name = clusterName
        await perform("Saving this Mac's role…") {
            self.roleEdited = false
            try await installer.setRole(role, clusterName: name, name: self.deviceName, orgId: environment.orgId, computeURL: environment.computeURL)
            self.progress.append(role == "cluster_host" ? "This Mac now offers to host \(name.isEmpty ? "a cluster" : "“\(name)”"). Core lists nearby devices as members once they report in." : "This Mac is a worker: it takes whole jobs from the network.")
        }
        await refresh()
    }

    func syncRoleFromLocal() {
        guard busy == nil, let role = local?.cluster else { return }
        chosenRole = role.role
        if let name = role.clusterName { clusterName = name }
    }

    /// Issues a single-use, ten-minute code for a different Mac. It is displayed only here, for the owner
    /// to enter at that Mac's hidden installer prompt; it is never logged or saved.
    func issueCodeForAnotherDevice() async {
        guard let client else { return }
        let name = otherDeviceName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != deviceName else { lastError = "Name the other device (it must differ from this Mac's name)."; return }
        await perform("Requesting a one-time code for \(name)…") {
            let (issued, secret) = try await client.issueEnrollment(displayName: name)
            let code = secret.consume { String(decoding: $0, as: UTF8.self) }
            self.revealCode = false
            self.shownCode = ShownCode(name: name, enrollmentId: issued.enrollmentId, expiresAt: issued.expiresAt, code: code)
            self.progress.append("Core issued a one-time code for \(name) (enrollment \(issued.enrollmentId.prefix(8))…), valid until \(issued.expiresAt). It is shown only on the Devices screen.")
        }
        await refresh()
    }

    func copyShownCode() {
        guard let code = shownCode?.code else { return }
        let board = NSPasteboard.general
        board.clearContents(); board.setString(code, forType: .string)
        let change = board.changeCount
        clipboardChange = change
        // Clear the clipboard after 90 s unless something else was copied since.
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { [weak self] in
            if NSPasteboard.general.changeCount == change { NSPasteboard.general.clearContents() }
            if self?.clipboardChange == change { self?.clipboardChange = nil }
        }
    }

    func dismissShownCode() {
        if let change = clipboardChange, NSPasteboard.general.changeCount == change { NSPasteboard.general.clearContents() }
        clipboardChange = nil
        shownCode = nil
        revealCode = false
    }

    func stopWorker() async {
        guard let environment, let installer else { return }
        await perform("Stopping the local worker…") {
            try await installer.stop(name: self.deviceName, orgId: environment.orgId, computeURL: environment.computeURL)
            self.progress.append("Worker stopped locally. Core still owns its pause/revoke state.")
        }
        await refresh()
    }

    func runTestJob() async {
        guard let client, let device = thisDevice else { return }
        await perform("Queuing a harmless test job pinned to \(device.displayName)…") {
            let job = try await client.runDeviceTest(nodeId: device.nodeId)
            self.progress.append("Core queued job \(job.taskId) pinned to \(job.nodeId).")
            self.section = .jobs
            await self.loadReceipt(job.taskId)
        }
    }

    func loadReceipt(_ taskId: String) async {
        guard let client else { return }
        do { receipt = try await client.receipt(taskId: taskId) } catch { lastError = error.localizedDescription }
    }

    private func perform(_ label: String, _ work: @escaping () async throws -> Void) async {
        busy = label; lastError = nil
        do { try await work() } catch { lastError = redactCredentials(error.localizedDescription) }
        busy = nil
    }
}

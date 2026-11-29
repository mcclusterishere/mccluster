#if os(macOS)
import Foundation

/// Drives the reviewed Mac worker (`core/macos/mccluster-node.mjs`) instead of re-implementing it.
/// The worker generates and keeps its own Ed25519 device key, consumes the one-time credential,
/// benchmarks the local model and signs every check-in and job with that key.
///
/// The worker reads the credential only from its controlling terminal with echo off. This app gives
/// it one through `/usr/bin/script` (a private pseudo-terminal) and types the credential there once,
/// after the hidden prompt appears — the same path as an owner typing it. The credential is never an
/// argument, environment variable, file or log line.
public final class WorkerInstaller: @unchecked Sendable {
    public struct Paths: Equatable, Sendable {
        public let node: String
        public let installer: String
        public let stateRoot: String
        public init(node: String, installer: String, stateRoot: String) { self.node = node; self.installer = installer; self.stateRoot = stateRoot }
    }

    public static let credentialPrompt = "Paste the one-time enrollment credential"
    public let paths: Paths
    public init(paths: Paths) { self.paths = paths }

    /// Arguments for a worker command. Identity and coordinator only; never a credential.
    public func arguments(_ command: String, name: String, orgId: String, computeURL: URL, caFile: String? = nil) -> [String] {
        var arguments = [paths.installer, command, "--name", name, "--org-id", orgId,
                         "--compute-url", computeURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
                         "--state-root", paths.stateRoot]
        if let caFile { arguments += ["--ca-file", caFile] }
        return arguments
    }

    static var childEnvironment: [String: String] {
        // Do not hand the worker this app's environment (it could hold unrelated secrets).
        ["PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
         "HOME": FileManager.default.homeDirectoryForCurrentUser.path, "LANG": "en_US.UTF-8", "TERM": "dumb"]
    }

    public func status(name: String, orgId: String, computeURL: URL) async throws -> LocalWorkerStatus {
        let output = try await run(arguments("status", name: name, orgId: orgId, computeURL: computeURL))
        guard output.exitCode == 0, let start = output.text.firstIndex(of: "{") else {
            throw McClusterError.unexpected(Self.lastMeaningfulLine(output.text) ?? "The Mac worker could not report its status.")
        }
        return try JSONDecoder().decode(LocalWorkerStatus.self, from: Data(output.text[start...].utf8))
    }

    /// Installs (or reinstalls) the worker for this staging Core, enrolls with `credential`, runs the
    /// local benchmark and starts the user LaunchAgents. Streams redacted progress lines.
    /// Pairing succeeds once the worker enrolls; the model benchmark is a separate gate for taking jobs.
    public struct InstallOutcome: Equatable, Sendable {
        public let enrolled: Bool
        public let benchmarkPassed: Bool
        public let message: String?
    }

    @discardableResult
    public func install(name: String, orgId: String, computeURL: URL, caFile: String, credential: SecretBytes,
                        onLine: @escaping @Sendable (String) -> Void) async throws -> InstallOutcome {
        guard credential.hasEnrollmentShape else { credential.wipe(); throw McClusterError.refused("That is not a McCluster pairing code. Issue a fresh one.") }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/script")
        // -q: no banner; /dev/null: keep no typescript; -k is not used, so typed input is never recorded.
        process.arguments = ["-q", "/dev/null", paths.node] + arguments("install", name: name, orgId: orgId, computeURL: computeURL, caFile: caFile)
        process.environment = Self.childEnvironment
        let input = Pipe(), output = Pipe()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = output

        let state = InstallStream(credential: credential, input: input.fileHandleForWriting, onLine: onLine)
        output.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            state.receive(data)
        }
        let exit: Int32 = try await withCheckedThrowingContinuation { continuation in
            process.terminationHandler = { finished in continuation.resume(returning: finished.terminationStatus) }
            do { try process.run() } catch { credential.wipe(); continuation.resume(throwing: error) }
        }
        output.fileHandleForReading.readabilityHandler = nil
        state.finish()
        try? input.fileHandleForWriting.close()
        guard state.credentialSent else { throw McClusterError.refused(state.lastLine ?? "The worker stopped before it asked for the pairing code.") }
        if exit == 0 { return InstallOutcome(enrolled: true, benchmarkPassed: true, message: nil) }
        guard state.enrolled else { throw McClusterError.refused(state.lastLine ?? "Pairing failed. Issue a fresh code; a used or expired code cannot be retried.") }
        return InstallOutcome(enrolled: true, benchmarkPassed: false, message: state.lastLine)
    }

    /// Sets this device's role. The running worker reports it in its next signed heartbeat.
    public func setRole(_ role: String, clusterName: String?, name: String, orgId: String, computeURL: URL) async throws {
        guard ["worker", "cluster_host"].contains(role) else { throw McClusterError.refused("Choose Worker or Cluster host.") }
        var arguments = arguments("role", name: name, orgId: orgId, computeURL: computeURL) + ["--set", role]
        if role == "cluster_host", let clusterName, !clusterName.trimmingCharacters(in: .whitespaces).isEmpty { arguments += ["--cluster-name", clusterName] }
        let output = try await run(arguments)
        guard output.exitCode == 0 else { throw McClusterError.unexpected(Self.lastMeaningfulLine(output.text) ?? "The role could not be saved.") }
    }

    public func stop(name: String, orgId: String, computeURL: URL) async throws {
        let output = try await run(arguments("stop", name: name, orgId: orgId, computeURL: computeURL))
        guard output.exitCode == 0 else { throw McClusterError.unexpected(Self.lastMeaningfulLine(output.text) ?? "The worker could not stop.") }
    }

    private func run(_ arguments: [String]) async throws -> (exitCode: Int32, text: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: paths.node)
        process.arguments = arguments
        process.environment = Self.childEnvironment
        let output = Pipe()
        process.standardOutput = output
        process.standardError = output
        process.standardInput = FileHandle.nullDevice
        return try await withCheckedThrowingContinuation { continuation in
            process.terminationHandler = { finished in
                let data = output.fileHandleForReading.readDataToEndOfFile()
                continuation.resume(returning: (finished.terminationStatus, redactCredentials(String(decoding: data, as: UTF8.self))))
            }
            do { try process.run() } catch { continuation.resume(throwing: error) }
        }
    }

    static func lastMeaningfulLine(_ text: String) -> String? {
        text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
            .last { !$0.isEmpty && !$0.hasPrefix("at ") && !$0.hasPrefix("^") && !$0.hasPrefix("node:") }
            .map { $0.replacingOccurrences(of: "Error: ", with: "") }
    }
}

/// Watches installer output for the hidden prompt and types the credential exactly once.
final class InstallStream: @unchecked Sendable {
    private let lock = NSLock()
    private let credential: SecretBytes
    private let input: FileHandle
    private let onLine: @Sendable (String) -> Void
    private var pending = ""
    private(set) var credentialSent = false
    /// The worker prints this only after Core accepted the credential and the device key.
    private(set) var enrolled = false
    private(set) var lastLine: String?

    init(credential: SecretBytes, input: FileHandle, onLine: @escaping @Sendable (String) -> Void) {
        self.credential = credential; self.input = input; self.onLine = onLine
    }

    func receive(_ data: Data) {
        lock.lock(); defer { lock.unlock() }
        pending += String(decoding: data, as: UTF8.self).replacingOccurrences(of: "\r", with: "")
        if !credentialSent, pending.contains(WorkerInstaller.credentialPrompt) {
            credentialSent = true
            emit("Pairing code requested by the worker; sending it through its hidden prompt.")
            pending = pending.components(separatedBy: WorkerInstaller.credentialPrompt).last.map { String($0.drop { $0 != "\n" }) } ?? ""
            let handle = input, secret = credential
            // The worker turns echo off right after printing its prompt; give it that moment first.
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) {
                secret.consume { bytes in
                    var line = bytes + [13]
                    handle.write(Data(line))
                    for index in line.indices { line[index] = 0 }
                }
            }
        }
        while let newline = pending.firstIndex(of: "\n") {
            emit(String(pending[..<newline]))
            pending = String(pending[pending.index(after: newline)...])
        }
    }

    func finish() {
        lock.lock(); defer { lock.unlock() }
        if !pending.isEmpty { emit(pending); pending = "" }
        if !credentialSent { credential.wipe() }
    }

    private func emit(_ raw: String) {
        let line = redactCredentials(raw).trimmingCharacters(in: .whitespaces)
        guard !line.isEmpty, !line.hasPrefix("mcen1_") else { return }
        if line.hasPrefix("Device enrolled.") { enrolled = true }
        lastLine = WorkerInstaller.lastMeaningfulLine(line) ?? lastLine
        onLine(line)
    }
}
#endif

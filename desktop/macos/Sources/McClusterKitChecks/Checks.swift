import Foundation
@testable import McClusterKit

private let fakeCode = "mcen1_" + String(repeating: "A", count: 43)

enum SecretTests {
    static func credentialShapeAndRedaction() {
        let secret = SecretBytes(fakeCode)
        check(secret.hasEnrollmentShape)
        check(!SecretBytes("mcen1_short").hasEnrollmentShape)
        check(!SecretBytes("mcen1_" + String(repeating: "/", count: 43)).hasEnrollmentShape)
        check("\(secret)" == "<pairing credential redacted>")
        check(String(reflecting: secret) == "<pairing credential redacted>")
        check(redactCredentials("refused \(fakeCode) twice") == "refused mcen1_[redacted] twice")
    }

    static func consumeHandsBytesOnceThenWipes() {
        let secret = SecretBytes(fakeCode)
        let seen = secret.consume { String(decoding: $0, as: UTF8.self) }
        check(seen == fakeCode)
        check(secret.isWiped)
        check(secret.consume { $0.count } == 0)
    }
}

enum EnvironmentTests {
    static func json(compute: String = "https://localhost:51936", expires: String = "2099-01-01T00:00:00.000Z") -> Data {
        Data("""
        {"url":null,"access_code":"code","expires_at":"\(expires)","port":51959,"workers":[],"evidence":"x",
         "org_id":"00000000-0000-4000-8000-000000000001","compute_url":"\(compute)","ca_file":"/private/var/x/fixture-tls.crt",
         "mac_worker":{"node_path":"/opt/node","installer":"/repo/core/macos/mccluster-node.mjs"}}
        """.utf8)
    }

    static func decodesLoopbackStagingOnly() throws {
        let environment = try StagingEnvironment.decode(Self.json())
        check(environment.baseURL.absoluteString == "http://127.0.0.1:51959")
        check(environment.coordinatorIsLoopback)
        check(environment.macWorker.installer.hasSuffix("mccluster-node.mjs"))
        expectThrows(McClusterError.self) { try StagingEnvironment.decode(Self.json(compute: "https://compute.mccluster.org")) }
        expectThrows(McClusterError.self) { try StagingEnvironment.decode(Self.json(compute: "http://localhost:1")) }
    }

    static func refusesReadableOrExpiredStateFiles() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("state.json")
        expectThrows(McClusterError.environmentMissing(file.path)) { try StagingEnvironment.load(from: file) }
        try Self.json().write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path)
        expectThrows(McClusterError.self) { try StagingEnvironment.load(from: file) }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        try check(try StagingEnvironment.load(from: file).port == 51959)
        try Self.json(expires: "2001-01-01T00:00:00.000Z").write(to: file)
        expectThrows(McClusterError.environmentExpired) { try StagingEnvironment.load(from: file) }
    }
}

enum ToolReplyTests {
    static func reply(_ text: String, isError: Bool = false) -> Data {
        let object: [String: Any] = ["jsonrpc": "2.0", "id": 1, "result": ["isError": isError, "content": [["type": "text", "text": text]]]]
        return try! JSONSerialization.data(withJSONObject: object)
    }

    static func unwrapsNestedResults() throws {
        let value = try StagingClient.unwrapToolResult(Self.reply(#"{"result":{"result":{"task_id":"t","status":"queued"}}}"#)) as? [String: Any]
        check(value?["task_id"] as? String == "t")
    }

    static func surfacesRefusalsWithoutCredentials() {
        expectThrows(McClusterError.refused("McCluster house owner access required")) {
            try StagingClient.unwrapToolResult(Self.reply(#"{"error":{"message":"McCluster house owner access required"}}"#, isError: true))
        }
        expectThrows(McClusterError.refused("bad mcen1_[redacted]")) {
            try StagingClient.unwrapToolResult(Self.reply("bad \(fakeCode)", isError: true))
        }
    }
}

enum PairingStateTests {
    static func device(state: String = "model_ready", seen: Date?, name: String = "Hitman", enrolled: String = "2026-11-29T18:00:00Z") -> Device {
        let object: [String: Any?] = ["node_id": "node_" + String(repeating: "a", count: 24), "display_name": name, "state": state, "state_label": state,
                                      "recovery": "r", "platform": "darwin", "arch": "arm64", "hardware_mode": "apple-metal",
                                      "last_seen_at": seen.map { ISO8601DateFormatter.withFractionalSeconds.string(from: $0) }, "enrolled_at": enrolled,
                                      "active_jobs": 0, "eligible": true, "models": [], "test": nil]
        return try! JSONDecoder().decode(Device.self, from: JSONSerialization.data(withJSONObject: object.compactMapValues { $0 }))
    }
    static let local = LocalWorkerStatus(installed: true, deviceIdentityPresent: true, enrollmentRecorded: true, adapterReady: true, model: "qwen3:8b", benchmark: nil)

    static func derivesEachState() {
        let now = Date()
        check(PairingState.derive(local: nil, localError: nil, device: nil, now: now) == .unpaired)
        if case .online = PairingState.derive(local: Self.local, localError: nil, device: Self.device(seen: now.addingTimeInterval(-20)), now: now) {} else { fail("expected online") }
        if case .paired = PairingState.derive(local: Self.local, localError: nil, device: Self.device(seen: now.addingTimeInterval(-300)), now: now) {} else { fail("stale heartbeat is paired, not online") }
        if case .paired = PairingState.derive(local: Self.local, localError: nil, device: Self.device(state: "offline", seen: now), now: now) {} else { fail("offline is not online") }
        if case .error = PairingState.derive(local: Self.local, localError: nil, device: Self.device(state: "revoked", seen: now), now: now) {} else { fail("revoked is an error") }
        if case .error = PairingState.derive(local: Self.local, localError: nil, device: nil, now: now) {} else { fail("local enrollment without Core device is an error") }
        if case .error = PairingState.derive(local: nil, localError: "boom", device: nil, now: now) {} else { fail("local failure is an error") }
    }

    static func matchesNewestMacWithThisName() {
        let older = Self.device(seen: nil, enrolled: "2026-11-29T17:00:00Z"), newer = Self.device(seen: nil, enrolled: "2026-11-29T18:00:00Z")
        let other = Self.device(seen: nil, name: "Ink")
        check(PairingState.match([older, other, newer], name: "Hitman")?.enrolledAt == newer.enrolledAt)
        check(PairingState.match([other], name: "Hitman") == nil)
    }
}

enum ReceiptTests {
    static func receipt(leaseNode: String, status: String = "done") -> JobReceipt {
        let json = """
        {"schema":"mccluster-staging-job-receipt/1","environment":"isolated-staging","signature_policy":"p",
         "task":{"id":"5a1f0b5e-0000-4000-8000-000000000001","status":"\(status)","capability":"ai.chat","implementation":"qwen3.8b.local",
           "requirements":{"node_id":"node_hitman"},"attempts":1,"max_attempts":1,"output":{"content":"Hello.","model":"qwen3:8b"},
           "metadata":{"purpose":"owner-device-test"},"ops_compute_leases":[{"id":"l1","node_id":"\(leaseNode)","status":"done","attempt":1}]},
         "nodes":[{"id":"\(leaseNode)","display_name":"Hitman","key_fingerprint":"sha256:abc"}]}
        """
        return try! JSONDecoder().decode(JobReceipt.self, from: Data(json.utf8))
    }

    static func verifiesPinnedNodeFromCoreLease() {
        let good = Self.receipt(leaseNode: "node_hitman")
        check(good.ranOnPinnedNode && good.isFinished)
        check(good.content == "Hello." && good.model == "qwen3:8b")
        check(!Self.receipt(leaseNode: "node_other").ranOnPinnedNode)
        check(!Self.receipt(leaseNode: "node_hitman", status: "running").ranOnPinnedNode)
    }
}

#if os(macOS)
enum InstallerTests {
    static func argumentsNeverCarryACredential() {
        let installer = WorkerInstaller(paths: .init(node: "/n", installer: "/i.mjs", stateRoot: "/s"))
        let arguments = installer.arguments("install", name: "Hitman", orgId: "o", computeURL: URL(string: "https://localhost:9")!, caFile: "/c.pem")
        check(arguments == ["/i.mjs", "install", "--name", "Hitman", "--org-id", "o", "--compute-url", "https://localhost:9", "--state-root", "/s", "--ca-file", "/c.pem"])
        check(!arguments.joined().contains("mcen1"))
        check(WorkerInstaller.childEnvironment.keys.sorted() == ["HOME", "LANG", "PATH", "TERM"])
    }

    static func typesTheCredentialOnceAfterThePromptAndRedactsOutput() async throws {
        let pipe = Pipe()
        let lines = LockedLines()
        let secret = SecretBytes(fakeCode)
        let stream = InstallStream(credential: secret, input: pipe.fileHandleForWriting) { lines.append($0) }
        stream.receive(Data("Preparing\r\n\(WorkerInstaller.credentialPrompt) (hidden), then press Return: ".utf8))
        stream.receive(Data("\(WorkerInstaller.credentialPrompt) again\n".utf8))
        try await Task.sleep(nanoseconds: 1_200_000_000)
        try pipe.fileHandleForWriting.close()
        let written = pipe.fileHandleForReading.readDataToEndOfFile()
        check(written == Data((fakeCode + "\r").utf8))
        check(secret.isWiped)
        stream.receive(Data("echo \(fakeCode)\nDevice enrolled.\n".utf8))
        stream.finish()
        check(!lines.all.joined().contains(fakeCode))
        check(lines.all.contains("Device enrolled."))
    }
}

final class LockedLines: @unchecked Sendable {
    private let lock = NSLock(); private var lines: [String] = []
    func append(_ line: String) { lock.lock(); lines.append(line); lock.unlock() }
    var all: [String] { lock.lock(); defer { lock.unlock() }; return lines }
}
#endif

enum ClusterTests {
    static func decodesRolesNearbyAndClusters() throws {
        let json = """
        {"devices":[{"node_id":"node_a","display_name":"Hitman","state":"connected","state_label":"Connected","recovery":"r","platform":"darwin","arch":"arm64",
          "hardware_mode":"apple-metal","last_seen_at":null,"enrolled_at":null,"active_jobs":0,"eligible":false,"models":[],"test":null,
          "role":"cluster_host","cluster_name":"Studio","nearby":[{"node_id":"node_b","link":"thunderbolt","display_name":"iMac"}]}],
         "enrollments":[],"enrollment_available":true,
         "clusters":[{"host_node_id":"node_a","name":"Studio","host_display_name":"Hitman","size":2,"link":"thunderbolt","combined_memory_bytes":34359738368,
           "members":[{"node_id":"node_b","display_name":"iMac","link":"thunderbolt","role":"worker","memory_bytes":17179869184,"platform":"darwin"}],
           "inference":{"enabled":false,"reason":"not verified"}}]}
        """
        let list = try JSONDecoder().decode(DeviceList.self, from: Data(json.utf8))
        check(list.devices[0].isClusterHost && list.devices[0].clusterName == "Studio")
        check(list.devices[0].nearby?.first?.link == "thunderbolt")
        check(list.clusters?.first?.size == 2 && list.clusters?.first?.inference.enabled == false)
        let older = #"{"devices":[],"enrollments":[]}"#
        try check(try JSONDecoder().decode(DeviceList.self, from: Data(older.utf8)).clusters == nil, "older Core without clusters still decodes")
    }
}

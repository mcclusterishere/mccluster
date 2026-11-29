import Foundation
import McClusterKit

/// Headless staging proof using the screen's own model. Prints and saves evidence; never a credential.
@MainActor
struct ProofRunner {
    let output: String?
    private let model = AppModel()

    private func log(_ line: String) { print(redactCredentials(line)); fflush(stdout) }

    func run() async -> Int32 {
        var evidence: [String: Any] = ["schema": "mccluster-hitman-staging-proof/1", "started_at": ISO8601DateFormatter().string(from: Date())]
        func finish(_ code: Int32, _ reason: String) -> Int32 {
            evidence["finished_at"] = ISO8601DateFormatter().string(from: Date()); evidence["result"] = reason
            evidence["activity"] = model.progress.map(redactCredentials)
            if let output, let data = try? JSONSerialization.data(withJSONObject: evidence, options: [.prettyPrinted, .sortedKeys]) {
                FileManager.default.createFile(atPath: output, contents: data, attributes: [.posixPermissions: 0o600])
            }
            log("RESULT: \(reason)")
            return code
        }

        model.loadEnvironment()
        guard let environment = model.environment else { return finish(2, model.environmentError ?? "No staging Core") }
        evidence["environment"] = ["name": environment.name, "coordinator": environment.computeURL.absoluteString, "org_id": environment.orgId, "expires_at": "\(environment.expiresAt)"]
        evidence["device_name"] = model.deviceName
        log("Environment: \(environment.name) at \(environment.computeURL.absoluteString)")

        // Unauthorized account: the member identity must be refused by Core.
        let member = StagingClient(environment: environment)
        do {
            _ = try await member.signIn(email: "member@staging.invalid")
            let ownerStatus = try await member.ownerStatus()
            do { let (_, secret) = try await member.issueEnrollment(displayName: "Member must be refused"); secret.wipe(); evidence["member_refusal"] = ["refused": false]; return finish(1, "Core issued a pairing code to a member") }
            catch { evidence["member_refusal"] = ["refused": true, "owner_status_allowed": ownerStatus, "core_message": error.localizedDescription] }
            log("Member identity refused by Core: \(error_text(evidence))")
        } catch { return finish(1, "Member sign-in check failed: \(error.localizedDescription)") }

        await model.refresh()
        evidence["state_before"] = model.state.title
        log("State before pairing: \(model.state.title)")

        await model.signIn()
        guard let session = model.session else { return finish(1, model.lastError ?? "Owner sign-in failed") }
        evidence["owner"] = ["email": session.email, "session_storage": "login Keychain (this device only)"]
        log("Signed in as \(session.email)")

        if model.thisDevice == nil {
            await model.pairWithNewCode()
            if let error = model.lastError { return finish(1, "Pairing failed: \(error)") }
        } else { log("This Mac is already paired with this staging Core; reusing its identity.") }

        var online: Device?
        for _ in 0..<36 {
            await model.refresh()
            if case .online = model.state, let device = model.thisDevice { online = device; break }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
        guard let device = online else { return finish(1, "This Mac did not report a fresh, eligible heartbeat. Last state: \(model.state.title) \(model.thisDevice?.recovery ?? model.localError ?? "")") }
        evidence["device"] = ["node_id": device.nodeId, "display_name": device.displayName, "state": device.stateLabel, "last_seen_at": device.lastSeenAt ?? "",
                              "heartbeat_age_seconds": Int(Date().timeIntervalSince(device.lastSeen ?? .distantPast)), "platform": device.platform, "arch": device.arch,
                              "hardware_mode": device.hardwareMode, "models": device.models.map { "\($0.model ?? $0.implementation) ready=\($0.ready)" }]
        evidence["state_after_pairing"] = model.state.title
        if let local = model.local { evidence["local_worker"] = ["installed": local.installed, "device_key_present": local.deviceIdentityPresent, "enrollment_recorded": local.enrollmentRecorded, "adapter_ready": local.adapterReady, "benchmark_passed": local.benchmark?.benchmarkPassed as Any, "model_digest": local.benchmark?.modelDigest as Any, "tokens_per_second": local.benchmark?.generationTokensPerSecond as Any] }
        log("Online: \(device.displayName) \(device.nodeId), heartbeat \(evidence["device"].flatMap { ($0 as? [String: Any])?["heartbeat_age_seconds"] } ?? "?")s ago")

        if let role = model.local?.cluster { evidence["role"] = ["local": role.role, "core": device.role ?? "unknown", "cluster_name": role.clusterName as Any] }
        evidence["nearby"] = (device.nearby ?? []).map { ["node_id": $0.nodeId, "display_name": $0.displayName ?? "", "link": $0.link] }
        evidence["clusters"] = model.clusters.map { ["name": $0.name, "host": $0.hostDisplayName, "size": $0.size, "link": $0.link ?? "none", "members": $0.members.map { "\($0.displayName ?? $0.nodeId) (\($0.link))" }, "inference_enabled": $0.inference.enabled] }
        guard device.eligible else {
            log("Paired and online, but not eligible for jobs: \(device.recovery)")
            return finish(3, "PAIRED_ONLINE_JOB_BLOCKED: \(device.recovery)")
        }
        await model.runTestJob()
        if let error = model.lastError { return finish(1, "Test job refused: \(error)") }
        for _ in 0..<60 {
            if let receipt = model.receipt, receipt.isFinished { break }
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            if let id = model.receipt?.task.id { await model.loadReceipt(id) }
        }
        guard let receipt = model.receipt else { return finish(1, "No receipt") }
        evidence["job"] = [
            "task_id": receipt.task.id, "status": receipt.task.status, "capability": receipt.task.capability, "implementation": receipt.task.implementation,
            "pinned_node_id": receipt.pinnedNodeId ?? "", "ran_on_pinned_node": receipt.ranOnPinnedNode, "model": receipt.model ?? "", "content": receipt.content ?? "",
            "attempts": receipt.task.attempts as Any, "last_error": receipt.task.lastError as Any,
            "leases": receipt.task.leases.map { ["id": $0.id, "node_id": $0.nodeId ?? "", "status": $0.status, "attempt": $0.attempt as Any, "started_at": $0.startedAt ?? "", "completed_at": $0.completedAt ?? ""] },
            "worker_keys": receipt.nodes.map { ["node_id": $0.id, "display_name": $0.displayName, "key_fingerprint": $0.keyFingerprint ?? "", "protocol": $0.protocolVersion ?? "", "agent_version": $0.agentVersion ?? ""] },
            "signature_policy": receipt.signaturePolicy,
        ]
        log("Job \(receipt.task.id): \(receipt.task.status), ran on pinned node: \(receipt.ranOnPinnedNode)")
        log("Result: \(receipt.content ?? receipt.task.lastError ?? "none")")
        return receipt.ranOnPinnedNode ? finish(0, "PASS") : finish(1, "Job did not complete on the pinned Mac")
    }

    private func error_text(_ evidence: [String: Any]) -> String { ((evidence["member_refusal"] as? [String: Any])?["core_message"] as? String) ?? "" }
}

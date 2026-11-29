import Foundation

/// One device as `core.compute.devices.list` reports it. Core never returns credentials or keys here.
public struct Device: Decodable, Equatable, Identifiable, Sendable {
    public struct Model: Decodable, Equatable, Sendable {
        public let implementation: String
        public let model: String?
        public let ready: Bool
    }
    public struct Test: Decodable, Equatable, Sendable {
        public let taskId: String
        public let status: String
        public let passed: Bool
        public let completedAt: String?
        enum CodingKeys: String, CodingKey { case taskId = "task_id", status, passed, completedAt = "completed_at" }
    }

    public let nodeId: String
    public let displayName: String
    public let state: String
    public let stateLabel: String
    public let recovery: String
    public let platform: String
    public let arch: String
    public let hardwareMode: String
    public let lastSeenAt: String?
    public let enrolledAt: String?
    public let activeJobs: Int?
    public let eligible: Bool
    public let models: [Model]
    public let test: Test?

    public var id: String { nodeId }
    public var lastSeen: Date? { parseCoreDate(lastSeenAt) }

    enum CodingKeys: String, CodingKey {
        case nodeId = "node_id", displayName = "display_name", state, stateLabel = "state_label", recovery, platform, arch
        case hardwareMode = "hardware_mode", lastSeenAt = "last_seen_at", enrolledAt = "enrolled_at", activeJobs = "active_jobs"
        case eligible, models, test
    }
}

public struct PendingEnrollment: Decodable, Equatable, Identifiable, Sendable {
    public let enrollmentId: String
    public let displayName: String
    public let platform: String?
    public let expiresAt: String
    public let expired: Bool
    public var id: String { enrollmentId }
    enum CodingKeys: String, CodingKey { case enrollmentId = "enrollment_id", displayName = "display_name", platform, expiresAt = "expires_at", expired }
}

public struct DeviceList: Decodable, Equatable, Sendable {
    public let devices: [Device]
    public let enrollments: [PendingEnrollment]
    public let enrollmentAvailable: Bool?
    public let enrollmentUnavailableReason: String?
    enum CodingKeys: String, CodingKey {
        case devices, enrollments, enrollmentAvailable = "enrollment_available", enrollmentUnavailableReason = "enrollment_unavailable_reason"
    }
}

/// The nonsecret part of an enrollment Core issued. The credential travels separately as `SecretBytes`.
public struct IssuedEnrollment: Equatable, Sendable {
    public let enrollmentId: String
    public let expiresAt: String
    public let computeURL: String
}

public struct QueuedJob: Decodable, Equatable, Sendable {
    public let taskId: String
    public let status: String
    public let nodeId: String
    enum CodingKeys: String, CodingKey { case taskId = "task_id", status, nodeId = "node_id" }
}

/// Core's own record of one job and the worker key that completed it.
public struct JobReceipt: Decodable, Equatable, Sendable {
    public struct Lease: Decodable, Equatable, Sendable {
        public let id: String
        public let nodeId: String?
        public let status: String
        public let attempt: Int?
        public let startedAt: String?
        public let completedAt: String?
        public let lastError: String?
        enum CodingKeys: String, CodingKey { case id, nodeId = "node_id", status, attempt, startedAt = "started_at", completedAt = "completed_at", lastError = "last_error" }
    }
    public struct Task: Decodable, Equatable, Sendable {
        public let id: String
        public let status: String
        public let capability: String
        public let implementation: String
        public let requirements: JSONValue?
        public let attempts: Int?
        public let maxAttempts: Int?
        public let output: JSONValue?
        public let lastError: String?
        public let metadata: JSONValue?
        public let createdAt: String?
        public let updatedAt: String?
        public let leases: [Lease]
        enum CodingKeys: String, CodingKey {
            case id, status, capability, implementation, requirements, attempts, maxAttempts = "max_attempts", output
            case lastError = "last_error", metadata, createdAt = "created_at", updatedAt = "updated_at", leases = "ops_compute_leases"
        }
    }
    public struct Node: Decodable, Equatable, Sendable {
        public let id: String
        public let displayName: String
        public let keyFingerprint: String?
        public let protocolVersion: String?
        public let agentVersion: String?
        public let state: String?
        public let lastSeenAt: String?
        enum CodingKeys: String, CodingKey {
            case id, displayName = "display_name", keyFingerprint = "key_fingerprint", protocolVersion = "protocol_version"
            case agentVersion = "agent_version", state, lastSeenAt = "last_seen_at"
        }
    }

    public let schema: String
    public let environment: String
    public let task: Task
    public let nodes: [Node]
    public let signaturePolicy: String
    enum CodingKeys: String, CodingKey { case schema, environment, task, nodes, signaturePolicy = "signature_policy" }

    public var isFinished: Bool { ["done", "failed", "canceled", "cancelled"].contains(task.status) }
    public var completedLease: Lease? { task.leases.first { $0.status == "done" } }
    public var pinnedNodeId: String? { task.requirements?["node_id"]?.stringValue }
    public var content: String? { task.output?["content"]?.stringValue }
    public var model: String? { task.output?["model"]?.stringValue }
    /// True only when Core recorded a completed lease from the exact node the job was pinned to.
    public var ranOnPinnedNode: Bool {
        guard let pinned = pinnedNodeId, let lease = completedLease else { return false }
        return lease.nodeId == pinned && task.status == "done"
    }
}

/// What the reviewed Mac worker reports about itself (`mccluster-node.mjs status`).
public struct LocalWorkerStatus: Decodable, Equatable, Sendable {
    public struct Benchmark: Decodable, Equatable, Sendable {
        public let benchmarkPassed: Bool?
        public let modelDigest: String?
        public let generationTokensPerSecond: Double?
        enum CodingKeys: String, CodingKey { case benchmarkPassed = "benchmark_passed", modelDigest = "model_digest", generationTokensPerSecond = "generation_tokens_per_second" }
    }
    public let installed: Bool
    public let deviceIdentityPresent: Bool
    public let enrollmentRecorded: Bool
    public let adapterReady: Bool
    public let model: String?
    public let benchmark: Benchmark?
    enum CodingKeys: String, CodingKey {
        case installed, deviceIdentityPresent = "device_identity_present", enrollmentRecorded = "enrollment_recorded"
        case adapterReady = "adapter_ready", model, benchmark
    }
}

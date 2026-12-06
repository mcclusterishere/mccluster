import Foundation

// Owner contracts the Control Room uses (js/control-room-v2.js at main 251dde77, PR #821 owner workspace):
// saved chat threads and messages (ops_ai_threads / ops_ai_messages, owner RLS), durable resident AI turns
// (core.ai.turn.submit / get / stop), device controls (core.compute.device.update) and two-device pairs
// (core.compute.pairs.list). Core authorizes the owner on every call; this client only carries the session.

public struct ChatThread: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String?
    public let status: String?
    public let lastMessageAt: String?
    public let createdAt: String?
    enum CodingKeys: String, CodingKey { case id, title, status, lastMessageAt = "last_message_at", createdAt = "created_at" }
}

public struct ChatMessage: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let threadId: String
    public let role: String
    public let content: String?
    public let model: String?
    public let implementation: String?
    public let metadata: JSONValue?
    public let createdAt: String?
    enum CodingKeys: String, CodingKey {
        case id, threadId = "thread_id", role, content, model, implementation, metadata, createdAt = "created_at"
    }
    /// The durable resident job this message belongs to, when Core recorded one.
    public var jobId: String? { metadata?["agent_job_id"]?.stringValue }
    public var taskStatus: String? { metadata?["task_status"]?.stringValue }
    /// The device that produced an assistant answer, when Core's receipt names one.
    public var deviceName: String? {
        metadata?["node"]?["node_name"]?.stringValue ?? metadata?["receipt"]?["node_name"]?.stringValue ?? metadata?["node_name"]?.stringValue
    }
}

/// Result of submitting or reading one resident AI turn. Kept loose: Core versions add fields.
public struct TurnState: Equatable, Sendable {
    public let raw: JSONValue
    public init(raw: JSONValue) { self.raw = raw }
    private var job: JSONValue? { raw["job"] ?? raw["task"] ?? raw["turn"] }
    public var turnId: String? { raw["turn_id"]?.stringValue ?? job?["id"]?.stringValue ?? raw["job_id"]?.stringValue ?? raw["id"]?.stringValue }
    public var status: String { job?["status"]?.stringValue ?? raw["status"]?.stringValue ?? "unknown" }
    public var isFinished: Bool { ["done", "completed", "failed", "canceled", "cancelled", "stopped"].contains(status) }
    public var progressText: String? { raw["progress"]?["content"]?.stringValue ?? job?["progress"]?["content"]?.stringValue }
    public var error: String? { job?["last_error"]?.stringValue ?? raw["error"]?.stringValue ?? raw["error"]?["message"]?.stringValue }
}

public extension StagingClient {
    /// The Core tools this owner session may see. Staging additionally refuses calls outside its allowlist.
    func toolNames() async throws -> Set<String> {
        var request = try authorized("v1/core/mcp")
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": [:] as [String: Any]] as [String: Any])
        let (data, response) = try await send(request)
        guard response.statusCode == 200, let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let result = object["result"] as? [String: Any], let tools = result["tools"] as? [[String: Any]] else {
            throw McClusterError.http(response.statusCode, Self.message(data))
        }
        return Set(tools.compactMap { $0["name"] as? String })
    }

    func threads() async throws -> [ChatThread] {
        let orgId = environment.orgId
        return try await rest([ChatThread].self, "rest/v1/ops_ai_threads", query: [
            "select": "*", "org_id": "eq.\(orgId)", "status": "eq.active", "order": "last_message_at.desc.nullslast", "limit": "50"])
    }

    func createThread(title: String = "New chat") async throws -> ChatThread {
        let rows = try await rest([ChatThread].self, "rest/v1/ops_ai_threads", query: ["select": "*"], method: "POST",
                                  body: ["org_id": environment.orgId, "title": title], prefer: "return=representation")
        guard let thread = rows.first else { throw McClusterError.unexpected("Core did not create the chat.") }
        return thread
    }

    func messages(threadId: String) async throws -> [ChatMessage] {
        try await rest([ChatMessage].self, "rest/v1/ops_ai_messages", query: [
            "select": "*", "thread_id": "eq.\(threadId)", "order": "created_at.asc", "limit": "200"])
    }

    /// Persists the owner's message and queues Core-owned inference. Safe to leave: Core keeps the turn.
    func submitTurn(threadId: String, content: String, nodeId: String? = nil) async throws -> TurnState {
        var args: [String: Any] = ["org_id": environment.orgId, "thread_id": threadId, "message_id": UUID().uuidString.lowercased(),
                                   "content": content, "input_mode": "text"]
        if let nodeId { args["route"] = ["mode": "node", "node_id": nodeId] }
        return TurnState(raw: try await json(callTool("core.ai.turn.submit", args)))
    }

    func turn(_ turnId: String) async throws -> TurnState {
        TurnState(raw: try await json(callTool("core.ai.turn.get", ["org_id": environment.orgId, "turn_id": turnId])))
    }

    func stopTurn(_ turnId: String) async throws -> TurnState {
        TurnState(raw: try await json(callTool("core.ai.turn.stop", ["org_id": environment.orgId, "turn_id": turnId])))
    }

    /// Owner device controls Core supports: pause, resume, rename, revoke.
    func updateDevice(nodeId: String, action: String, displayName: String? = nil) async throws {
        var args: [String: Any] = ["org_id": environment.orgId, "node_id": nodeId, "action": action]
        if let displayName { args["display_name"] = displayName }
        _ = try await callTool("core.compute.device.update", args)
    }

    /// Staging Core's owner-only status (`GET /v1/status`); a member session gets 403.
    func coreStatus() async throws -> JSONValue {
        let (data, response) = try await send(try authorized("v1/status"))
        guard response.statusCode == 200 else { throw McClusterError.http(response.statusCode, Self.message(data)) }
        return try JSONDecoder().decode(JSONValue.self, from: data)
    }

    /// Reads one route with this session and reports exactly what staging answered (status and message),
    /// so a screen can show the real rejection instead of a guess.
    func probe(_ path: String) async -> (status: Int, message: String) {
        do {
            let (data, response) = try await send(try authorized(path))
            return (response.statusCode, Self.message(data))
        } catch { return (0, error.localizedDescription) }
    }

    /// Calls the labeled isolated-staging companion (fixture data for routes real staging answers 503) with this
    /// same staging session. The companion re-checks the session against staging Core before answering.
    func companion(_ path: String, method: String = "GET", body: [String: Any]? = nil,
                   origin: URL = URL(string: "http://127.0.0.1:57673/")!) async -> (status: Int, json: JSONValue?, message: String) {
        do {
            var request = try authorized(path)
            request.url = URL(string: path, relativeTo: origin)?.absoluteURL
            request.setValue(nil, forHTTPHeaderField: "cookie")
            request.httpMethod = method
            if let body { request.setValue("application/json", forHTTPHeaderField: "content-type"); request.httpBody = try JSONSerialization.data(withJSONObject: body) }
            let (data, response) = try await send(request)
            return (response.statusCode, try? JSONDecoder().decode(JSONValue.self, from: data), Self.message(data))
        } catch { return (0, nil, "The isolated staging companion is not running on 127.0.0.1:57673.") }
    }

    func pairs() async throws -> JSONValue {
        try await json(callTool("core.compute.pairs.list", ["org_id": environment.orgId]))
    }

    // MARK: helpers

    private func json(_ value: Any) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]))
    }

    private func rest<T: Decodable>(_ type: T.Type, _ path: String, query: [String: String], method: String = "GET",
                                    body: [String: Any]? = nil, prefer: String? = nil) async throws -> T {
        var components = URLComponents(url: environment.baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = try authorized(path)
        request.url = components.url
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        if let prefer { request.setValue(prefer, forHTTPHeaderField: "Prefer") }
        let (data, response) = try await send(request)
        guard (200..<300).contains(response.statusCode) else { throw McClusterError.http(response.statusCode, Self.message(data)) }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

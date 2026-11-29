import Foundation

/// The signed-in owner's connection to the isolated staging Core. It uses the staging server's
/// existing access gate, owner sign-in and Core tool endpoint; it adds no enrollment service.
public actor StagingClient {
    public struct OwnerSession: Codable, Equatable, Sendable {
        public let cookie: String
        public let accessToken: String
        public let userId: String
        public let email: String
    }

    public let environment: StagingEnvironment
    private let session: URLSession
    private var owner: OwnerSession?
    private var requestId = 0

    public init(environment: StagingEnvironment, session: URLSession? = nil) {
        self.environment = environment
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        self.session = session ?? URLSession(configuration: configuration)
    }

    public var signedInSession: OwnerSession? { owner }
    public func restore(_ session: OwnerSession) { owner = session }
    public func signOut() { owner = nil }

    // MARK: Sign-in

    /// Opens the staging gate with its access code, then signs in as the owner test identity.
    /// Core, not this app, decides whether that identity may manage devices.
    public func signIn(email: String = "owner@staging.invalid", password: String = "staging-fixture") async throws -> OwnerSession {
        var unlock = URLRequest(url: environment.baseURL.appendingPathComponent("__staging/unlock"))
        unlock.httpMethod = "POST"
        unlock.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "content-type")
        var form = URLComponents(); form.queryItems = [URLQueryItem(name: "code", value: environment.accessCode)]
        unlock.httpBody = Data((form.percentEncodedQuery ?? "").utf8)
        let (_, unlockResponse) = try await send(unlock, followRedirects: false)
        guard unlockResponse.statusCode == 303,
              let setCookie = unlockResponse.value(forHTTPHeaderField: "Set-Cookie"),
              let cookie = setCookie.split(separator: ";").first.map(String.init), cookie.contains("=") else {
            throw McClusterError.refused("The staging gate refused its access code (HTTP \(unlockResponse.statusCode)).")
        }

        var components = URLComponents(url: environment.baseURL.appendingPathComponent("auth/v1/token"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "grant_type", value: "password")]
        var token = URLRequest(url: components.url!)
        token.httpMethod = "POST"
        token.setValue("application/json", forHTTPHeaderField: "content-type")
        token.setValue(cookie, forHTTPHeaderField: "Cookie")
        token.httpBody = try JSONSerialization.data(withJSONObject: ["email": email, "password": password])
        let (data, response) = try await send(token)
        guard response.statusCode == 200,
              let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let accessToken = body["access_token"] as? String,
              let user = body["user"] as? [String: Any], let id = user["id"] as? String else {
            throw McClusterError.refused("Staging sign-in was refused (HTTP \(response.statusCode)).")
        }
        let signedIn = OwnerSession(cookie: cookie, accessToken: accessToken, userId: id, email: (user["email"] as? String) ?? email)
        owner = signedIn
        return signedIn
    }

    /// Core's owner-only status endpoint; a member session gets 403.
    public func ownerStatus() async throws -> Bool {
        let (_, response) = try await send(try authorized("v1/status"))
        return response.statusCode == 200
    }

    // MARK: Core device tools (house owner only, enforced by Core)

    public func devices() async throws -> DeviceList {
        try decode(DeviceList.self, from: try await callTool("core.compute.devices.list", ["org_id": environment.orgId]))
    }

    /// Asks Core for a fresh, single-use, ten-minute enrollment credential for this Mac.
    public func issueEnrollment(displayName: String) async throws -> (IssuedEnrollment, SecretBytes) {
        let value = try await callTool("core.compute.enrollment.create", ["org_id": environment.orgId, "display_name": displayName, "platform": "darwin"])
        guard var object = value as? [String: Any], let credential = object.removeValue(forKey: "credential") as? String,
              let id = object["enrollment_id"] as? String, let expires = object["expires_at"] as? String,
              let setup = object["setup"] as? [String: Any], let computeURL = setup["compute_url"] as? String else {
            throw McClusterError.unexpected("Core did not return an enrollment credential.")
        }
        let secret = SecretBytes(credential)
        guard secret.hasEnrollmentShape else { secret.wipe(); throw McClusterError.unexpected("Core returned an unexpected credential format.") }
        return (IssuedEnrollment(enrollmentId: id, expiresAt: expires, computeURL: computeURL), secret)
    }

    /// Queues Core's harmless qwen3:8b device test, pinned to exactly this node.
    public func runDeviceTest(nodeId: String) async throws -> QueuedJob {
        try decode(QueuedJob.self, from: try await callTool("core.compute.device.test", ["org_id": environment.orgId, "node_id": nodeId]))
    }

    public func receipt(taskId: String) async throws -> JobReceipt {
        guard UUID(uuidString: taskId) != nil else { throw McClusterError.unexpected("Invalid job ID.") }
        let (data, response) = try await send(try authorized("__staging/receipts/\(taskId.lowercased())"))
        guard response.statusCode == 200 else { throw McClusterError.http(response.statusCode, Self.message(data)) }
        let decoder = JSONDecoder()
        return try decoder.decode(JobReceipt.self, from: data)
    }

    // MARK: Transport

    func callTool(_ name: String, _ arguments: [String: Any]) async throws -> Any {
        requestId += 1
        var request = try authorized("v1/core/mcp")
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "jsonrpc": "2.0", "id": requestId, "method": "tools/call", "params": ["name": name, "arguments": arguments],
        ] as [String: Any])
        let (data, response) = try await send(request)
        guard response.statusCode == 200 else { throw McClusterError.http(response.statusCode, Self.message(data)) }
        return try Self.unwrapToolResult(data)
    }

    /// Core tools reply with JSON text inside an MCP content block, sometimes nested under `result`.
    static func unwrapToolResult(_ data: Data) throws -> Any {
        guard let rpc = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw McClusterError.unexpected("Core sent an unreadable reply.") }
        if let error = rpc["error"] as? [String: Any] { throw McClusterError.refused((error["message"] as? String) ?? "Core refused the request.") }
        guard let result = rpc["result"] as? [String: Any], let content = result["content"] as? [[String: Any]],
              let text = content.first?["text"] as? String else { throw McClusterError.unexpected("Core sent an empty reply.") }
        var value: Any = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) ?? text
        if result["isError"] as? Bool == true {
            if let object = value as? [String: Any] {
                let message = (object["error"] as? [String: Any])?["message"] as? String ?? object["error"] as? String ?? object["message"] as? String
                throw McClusterError.refused(redactCredentials(message ?? text))
            }
            throw McClusterError.refused(redactCredentials(text))
        }
        while let object = value as? [String: Any], let inner = object["result"] { value = inner }
        if let object = value as? [String: Any], object["ok"] as? Bool == false {
            let message = (object["error"] as? [String: Any])?["message"] as? String ?? object["error"] as? String
            throw McClusterError.refused(message ?? "Core refused the request.")
        }
        return value
    }

    private func authorized(_ path: String) throws -> URLRequest {
        guard let owner else { throw McClusterError.refused("Sign in as the owner first.") }
        var request = URLRequest(url: environment.baseURL.appendingPathComponent(path))
        request.setValue(owner.cookie, forHTTPHeaderField: "Cookie")
        request.setValue("Bearer \(owner.accessToken)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func decode<T: Decodable>(_ type: T.Type, from value: Any) throws -> T {
        try JSONDecoder().decode(type, from: try JSONSerialization.data(withJSONObject: value))
    }

    private static func message(_ data: Data) -> String {
        if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let error = object["error"] as? String { return redactCredentials(error) }
        return "No details."
    }

    private func send(_ request: URLRequest, followRedirects: Bool = true) async throws -> (Data, HTTPURLResponse) {
        guard request.url?.host == "127.0.0.1" else { throw McClusterError.unexpected("The staging owner API must be on this Mac's loopback interface.") }
        let (data, response) = try await session.data(for: request, delegate: followRedirects ? nil : NoRedirects())
        guard let http = response as? HTTPURLResponse else { throw McClusterError.unexpected("Core sent a non-HTTP reply.") }
        return (data, http)
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

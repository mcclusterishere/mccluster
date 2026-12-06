import Foundation

/// The one client every native area uses: the Worker API (api.mccluster.org), Supabase rpcs and edge functions.
/// Member calls carry the member's access token, refreshed first when it is about to expire, and retried once after a
/// 401 with a fresh token. Anonymous calls carry only the publishable key.
public struct PlatformAPI: Sendable {
    public typealias TokenProvider = @Sendable (_ forceRefresh: Bool) async throws -> String?
    let transport: Transport
    let token: TokenProvider

    public init(transport: @escaping Transport = Transports.live, token: @escaping TokenProvider) { self.transport = transport; self.token = token }

    public enum Access: Sendable { case anonymous, member, optionalMember }

    /// GET or send JSON to the Worker, e.g. `api.worker("/v1/workspaces/me")`.
    public func worker<T: Decodable>(_ path: String, method: String = "GET", body: Encodable? = nil, access: Access = .member, as type: T.Type = T.self) async throws -> T {
        let url = URL(string: path, relativeTo: Platform.apiURL)!.absoluteURL
        return try await decode(send(url: url, method: method, body: body, access: access, supabase: false))
    }

    /// A Supabase rpc, e.g. `api.rpc("m_my_uid")`.
    public func rpc<T: Decodable>(_ name: String, _ params: [String: JSONValue] = [:], access: Access = .member, as type: T.Type = T.self) async throws -> T {
        let url = Platform.supabaseURL.appendingPathComponent("rest/v1/rpc/\(name)")
        return try await decode(send(url: url, method: "POST", body: params, access: access, supabase: true))
    }

    /// A Supabase edge function, e.g. `api.function("music-access", ["action": .string("stream")])`.
    public func function<T: Decodable>(_ name: String, _ body: [String: JSONValue] = [:], access: Access = .member, as type: T.Type = T.self) async throws -> T {
        let url = Platform.supabaseURL.appendingPathComponent("functions/v1/\(name)")
        return try await decode(send(url: url, method: "POST", body: body, access: access, supabase: true))
    }

    func send(url: URL, method: String, body: Encodable?, access: Access, supabase: Bool) async throws -> Data {
        func attempt(force: Bool) async throws -> (Data, HTTPURLResponse) {
            var request = URLRequest(url: url)
            request.httpMethod = method
            request.timeoutInterval = 20
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            if supabase { request.setValue(Platform.publishableKey, forHTTPHeaderField: "apikey") }
            if let body { request.setValue("application/json", forHTTPHeaderField: "Content-Type"); request.httpBody = try JSONEncoder().encode(AnyEncodable(body)) }
            if access != .anonymous, let bearer = try await token(force) { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
            else if access == .member { throw PlatformError(.signInRequired, "Sign in to continue.", status: 401) }
            return try await transport(request)
        }
        do {
            var (data, response) = try await attempt(force: false)
            if response.statusCode == 401, access != .anonymous { (data, response) = try await attempt(force: true) }
            guard (200..<300).contains(response.statusCode) else { throw PlatformError.from(status: response.statusCode, body: data) }
            return data
        } catch { throw PlatformError.from(error) }
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        if T.self == EmptyResponse.self, let empty = EmptyResponse() as? T { return empty }
        do { return try JSONDecoder().decode(T.self, from: data.isEmpty ? Data("null".utf8) : data) }
        catch { throw PlatformError(.server, "McCluster answered in a form the app doesn’t understand yet.") }
    }
}

/// For calls whose answer is not needed.
public struct EmptyResponse: Decodable, Sendable { public init() {} }

struct AnyEncodable: Encodable {
    let value: Encodable
    init(_ value: Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}

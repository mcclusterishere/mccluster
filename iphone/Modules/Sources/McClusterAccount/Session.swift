import Foundation
import Security

/// The signed-in member as Supabase Auth reports them.
public struct AuthUser: Codable, Equatable, Sendable {
    public let id: String
    public let email: String?
    public let userMetadata: [String: JSONValue]?
    enum CodingKeys: String, CodingKey { case id, email; case userMetadata = "user_metadata" }
    public init(id: String, email: String?, userMetadata: [String: JSONValue]? = nil) { self.id = id; self.email = email; self.userMetadata = userMetadata }

    /// The name the member gave, if any (the site stores it as full_name or name).
    public var displayName: String? {
        for key in ["full_name", "name", "display_name"] { if case .string(let value)? = userMetadata?[key], !value.isEmpty { return value } }
        return nil
    }
}

/// A Supabase Auth session. The expiry is measured on the phone's own clock (expires_in from now), as the website
/// does since #795, so a phone with a wrong clock still refreshes on time.
public struct AuthSession: Codable, Equatable, Sendable {
    public let accessToken: String
    public let refreshToken: String
    public var expiresAt: Date
    public let user: AuthUser
    enum CodingKeys: String, CodingKey { case accessToken = "access_token", refreshToken = "refresh_token", expiresAt = "expires_at_local", user }
    public init(accessToken: String, refreshToken: String, expiresAt: Date, user: AuthUser) {
        self.accessToken = accessToken; self.refreshToken = refreshToken; self.expiresAt = expiresAt; self.user = user
    }
    /// Valid for at least another minute.
    public func isFresh(now: Date = Date()) -> Bool { expiresAt.timeIntervalSince(now) > 60 }
}

/// GoTrue's token answer, turned into a session stamped on this phone's clock.
struct TokenResponse: Decodable {
    let access_token: String
    let refresh_token: String
    let expires_in: Double?
    let user: AuthUser?
    func session(now: Date = Date(), fallbackUser: AuthUser? = nil) throws -> AuthSession {
        guard let user = user ?? fallbackUser else { throw PlatformError(.server, "Sign-in answered without an account.") }
        return AuthSession(accessToken: access_token, refreshToken: refresh_token, expiresAt: now.addingTimeInterval(expires_in ?? 3600), user: user)
    }
}

/// Any JSON value (user metadata, rpc answers).
public enum JSONValue: Codable, Equatable, Sendable {
    case string(String), number(Double), bool(Bool), object([String: JSONValue]), array([JSONValue]), null
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .object(let o): try c.encode(o)
        case .array(let a): try c.encode(a)
        case .null: try c.encodeNil()
        }
    }
    public var stringValue: String? { if case .string(let s) = self { return s }; return nil }
}

/// Where the session is kept between launches.
public protocol SessionStore: Sendable {
    func load() -> AuthSession?
    func save(_ session: AuthSession)
    func clear()
}

/// The device-only Keychain: never synced to iCloud, readable after the first unlock so background refresh works.
public struct KeychainSessionStore: SessionStore {
    let service: String, account: String
    public init(service: String = "org.mccluster.account", account: String = "m-session") { self.service = service; self.account = account }
    private var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] }
    public func load() -> AuthSession? {
        var q = query; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(AuthSession.self, from: data)
    }
    public func save(_ session: AuthSession) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        SecItemDelete(query as CFDictionary)
        var q = query
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    public func clear() { SecItemDelete(query as CFDictionary) }
}

/// For tests and previews.
public final class MemorySessionStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var session: AuthSession?
    public init(_ session: AuthSession? = nil) { self.session = session }
    public func load() -> AuthSession? { lock.lock(); defer { lock.unlock() }; return session }
    public func save(_ session: AuthSession) { lock.lock(); self.session = session; lock.unlock() }
    public func clear() { lock.lock(); session = nil; lock.unlock() }
}

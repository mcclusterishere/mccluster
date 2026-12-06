import Foundation
import CryptoKit

/// Supabase Auth (GoTrue) over plain HTTP, exactly as js/mcc-auth.js uses it: password sign-in and sign-up, refresh,
/// sign-out, password reset, Sign in with Apple (id_token) and the other providers by PKCE.
public struct AuthClient: Sendable {
    public enum SignUpResult: Equatable, Sendable { case signedIn(AuthSession), confirmEmail, existingAccount }

    let transport: Transport
    let now: @Sendable () -> Date
    public init(transport: @escaping Transport = Transports.live, now: @escaping @Sendable () -> Date = { Date() }) { self.transport = transport; self.now = now }

    public func signIn(email: String, password: String) async throws -> AuthSession {
        let email = Self.normalize(email)
        guard !email.isEmpty, !password.isEmpty else { throw PlatformError(.invalidInput, "Enter your email and password.") }
        let data = try await post("token?grant_type=password", ["email": email, "password": password])
        return try decodeSession(data)
    }

    /// A new M Account. The Privacy Policy agreement is recorded with the account, as the website records it, and
    /// only when the member ticked the box: a notice only seen is never recorded as agreed.
    public func signUp(email: String, password: String, agreedToPrivacy: Bool) async throws -> SignUpResult {
        let email = Self.normalize(email)
        guard !email.isEmpty, !password.isEmpty else { throw PlatformError(.invalidInput, "Enter your email and a password.") }
        guard password.count >= 8 else { throw PlatformError(.invalidInput, "Use at least 8 characters for your password.") }
        guard agreedToPrivacy else { throw PlatformError(.invalidInput, "Tick the box to agree to the Privacy Policy.") }
        let ack: [String: Any] = ["privacy_policy_version": Platform.privacyPolicyVersion,
                                  "privacy_acknowledged_at": ISO8601DateFormatter().string(from: now())]
        let data = try await post("signup", ["email": email, "password": password, "data": ack])
        if let session = try? decodeSession(data) { return .signedIn(session) }
        // GoTrue answers with the user alone when the email must be confirmed; an empty identities list means the
        // email already has an account (it does not say so, to avoid revealing accounts).
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let user = (json["user"] as? [String: Any]) ?? json
        if let identities = user["identities"] as? [Any], identities.isEmpty { return .existingAccount }
        return .confirmEmail
    }

    public func refresh(_ session: AuthSession) async throws -> AuthSession {
        let data = try await post("token?grant_type=refresh_token", ["refresh_token": session.refreshToken])
        return try decodeSession(data, fallbackUser: session.user)
    }

    /// Ends the session on the server too. A failure here never keeps the member signed in on the phone.
    public func signOut(_ session: AuthSession) async {
        var request = request("logout", method: "POST")
        request.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
        _ = try? await transport(request)
    }

    /// Emails a reset link that opens the website's reset page.
    public func requestPasswordReset(email: String) async throws {
        let email = Self.normalize(email)
        guard !email.isEmpty else { throw PlatformError(.invalidInput, "Enter your email address.") }
        _ = try await post("recover", ["email": email, "redirect_to": Platform.passwordResetURL.absoluteString])
    }

    /// Sign in with Apple: the identity token Apple returned, and the raw nonce whose SHA-256 was sent to Apple.
    public func signInWithApple(idToken: String, rawNonce: String) async throws -> AuthSession {
        let data = try await post("token?grant_type=id_token", ["provider": "apple", "id_token": idToken, "nonce": rawNonce])
        return try decodeSession(data)
    }

    /// Social providers enabled on the project (google, apple, facebook, x), as the website asks.
    public func enabledProviders() async -> Set<String> {
        guard let (data, response) = try? await transport(request("settings", method: "GET")), response.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let external = json["external"] as? [String: Any] else { return [] }
        var out = Set<String>()
        for (key, value) in external where (value as? Bool) == true { out.insert(key == "twitter" ? "x" : key) }
        return out
    }

    // MARK: PKCE for Google and the other web providers

    public struct PKCE: Sendable { public let verifier: String; public let challenge: String }
    public static func makePKCE() -> PKCE {
        let verifier = randomURLSafe(bytes: 32)
        return PKCE(verifier: verifier, challenge: base64URL(Data(SHA256.hash(data: Data(verifier.utf8)))))
    }
    public func authorizeURL(provider: String, pkce: PKCE) -> URL {
        var c = URLComponents(url: Platform.supabaseURL.appendingPathComponent("auth/v1/authorize"), resolvingAgainstBaseURL: false)!
        c.queryItems = [.init(name: "provider", value: provider), .init(name: "redirect_to", value: Platform.authCallbackURL.absoluteString),
                        .init(name: "code_challenge", value: pkce.challenge), .init(name: "code_challenge_method", value: "s256")]
        return c.url!
    }
    /// The callback carries ?code= on success or ?error_description= when the member or the provider declined.
    public func exchange(callback: URL, pkce: PKCE) async throws -> AuthSession {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let reason = items.first(where: { $0.name == "error_description" })?.value { throw PlatformError(.signInRequired, reason) }
        guard let code = items.first(where: { $0.name == "code" })?.value else { throw PlatformError(.server, "Sign-in returned without a code.") }
        let data = try await post("token?grant_type=pkce", ["auth_code": code, "code_verifier": pkce.verifier])
        return try decodeSession(data)
    }

    // MARK: Nonce for Sign in with Apple

    public static func makeNonce() -> (raw: String, sha256: String) {
        let raw = randomURLSafe(bytes: 32)
        let hash = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
        return (raw, hash)
    }

    // MARK: Plumbing

    static func normalize(_ email: String) -> String { email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    private func request(_ path: String, method: String) -> URLRequest {
        var request = URLRequest(url: URL(string: "auth/v1/" + path, relativeTo: Platform.supabaseURL)!.absoluteURL)
        request.httpMethod = method
        request.timeoutInterval = 20
        request.setValue(Platform.publishableKey, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        return request
    }

    private func post(_ path: String, _ body: [String: Any]) async throws -> Data {
        var request = request(path, method: "POST")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        do {
            let (data, response) = try await transport(request)
            guard (200..<300).contains(response.statusCode) else { throw PlatformError.from(status: response.statusCode, body: data) }
            return data
        } catch { throw PlatformError.from(error) }
    }

    private func decodeSession(_ data: Data, fallbackUser: AuthUser? = nil) throws -> AuthSession {
        try JSONDecoder().decode(TokenResponse.self, from: data).session(now: now(), fallbackUser: fallbackUser)
    }

    static func randomURLSafe(bytes count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return base64URL(Data(bytes))
    }
    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

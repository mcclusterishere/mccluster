import Foundation

/// The production platform the app talks to, the same one mccluster.org uses (js/mcc-auth.js, js/backend.js).
/// The Supabase key is the publishable (client) key the website ships; it grants nothing on its own. Every member
/// call carries the member's own access token, and the Worker and the database check it.
public enum Platform {
    public static let supabaseURL = URL(string: "https://zmnhbrjyhxzhkxmhkexs.supabase.co")!
    public static let publishableKey = "sb_publishable_kr5NujBZ1n518IUMDoa2dQ_tqQAJef4"
    public static let apiURL = URL(string: "https://api.mccluster.org")!
    public static let siteURL = URL(string: "https://mccluster.org")!
    public static let privacyURL = URL(string: "https://mccluster.org/privacy.html")!
    /// The Privacy Policy version a new account agrees to (workers/mccluster/src/world-cctv.js PRIVACY_VERSION).
    public static let privacyPolicyVersion = "2026-10-19"
    /// The app as M Account records it (rpc m_touch_app).
    public static let appKey = "mccluster-ios"
    /// Where social sign-in returns. The scheme is the app's own (McCluster-Info.plist); Supabase Auth must list
    /// this exact URL among its allowed redirect URLs before Google sign-in can complete.
    public static let authCallbackScheme = "mcclusterstaging"
    public static let authCallbackURL = URL(string: "mcclusterstaging://auth-callback")!
    /// The website's page that finishes a password reset sent by email.
    public static let passwordResetURL = URL(string: "https://mccluster.org/reset-password.html")!
}

/// A failure the member can read: what happened, in plain words, never a raw server body.
public struct PlatformError: LocalizedError, Equatable, Sendable {
    public enum Kind: String, Sendable { case invalidCredentials, emailNotConfirmed, rateLimited, signInRequired, offline, server, invalidInput, cancelled }
    public let kind: Kind
    public let message: String
    public var status: Int?
    public init(_ kind: Kind, _ message: String, status: Int? = nil) { self.kind = kind; self.message = message; self.status = status }
    public var errorDescription: String? { message }

    static func from(status: Int, body: Data) -> PlatformError {
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        let code = (json["error_code"] as? String) ?? (json["code"] as? String) ?? (json["error"] as? String) ?? ""
        let text = (json["error_description"] as? String) ?? (json["msg"] as? String) ?? (json["message"] as? String) ?? (json["error"] as? String) ?? ""
        let lower = (code + " " + text).lowercased()
        if lower.contains("invalid_credentials") || lower.contains("invalid login credentials") || (status == 400 && lower.contains("invalid_grant")) {
            return PlatformError(.invalidCredentials, "That email and password don’t match an account.", status: status)
        }
        if lower.contains("email_not_confirmed") || lower.contains("email not confirmed") {
            return PlatformError(.emailNotConfirmed, "Confirm your email first: open the link we sent you, then sign in.", status: status)
        }
        if status == 429 || lower.contains("rate limit") || lower.contains("over_email_send_rate_limit") {
            return PlatformError(.rateLimited, "Too many tries for now. Wait a minute and try again.", status: status)
        }
        if status == 401 || status == 403 { return PlatformError(.signInRequired, text.isEmpty ? "Sign in to continue." : text, status: status) }
        if status == 422 || status == 400 { return PlatformError(.invalidInput, text.isEmpty ? "Check what you entered and try again." : text, status: status) }
        return PlatformError(.server, "McCluster couldn’t finish that (\(status)). Try again in a moment.", status: status)
    }

    static func from(_ error: Error) -> PlatformError {
        if let platform = error as? PlatformError { return platform }
        switch (error as? URLError)?.code {
        case .notConnectedToInternet?, .networkConnectionLost?, .dataNotAllowed?, .timedOut?, .cannotFindHost?, .cannotConnectToHost?:
            return PlatformError(.offline, "You’re offline or McCluster can’t be reached. Check your connection and try again.")
        case .cancelled?: return PlatformError(.cancelled, "Cancelled.")
        default: return PlatformError(.server, error.localizedDescription)
        }
    }
}

/// How requests leave the app. Injectable so the account logic is tested without a network.
public typealias Transport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

public enum Transports {
    public static let live: Transport = { request in
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

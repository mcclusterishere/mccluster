import Foundation
import SwiftUI
import McClusterKit

// Equity Uprise hosted mini-app: one creator's branded workspace, shareable invite links, and the visitor's own home.
// Talks to the labeled STAGING FIXTURE (scripts/staging/eu-invite-fixture.mjs) on loopback. Its identity and
// workspace answers use the production shapes (/auth/v1/token, /v1/workspaces/me); invite links with expiry,
// branding, saved artists and discovery are fixture-only until the backend has them. No credentials in the build.

public struct UpriseBrand: Decodable, Equatable, Sendable {
    public let accent: String, ink: String, surface: String
}

public struct UprisePost: Decodable, Equatable, Identifiable, Sendable {
    public let id: String, title: String, body: String
}

public struct UpriseWorkspace: Decodable, Equatable, Identifiable, Sendable {
    public let slug: String
    public let name: String
    public let tagline: String?
    public let brand: UpriseBrand
    public let creator: String?
    public let publicPosts: [UprisePost]
    public let previewUrl: String?
    public var id: String { slug }
}

public struct UpriseInvite: Decodable, Equatable, Sendable {
    public let state: String          // valid | expired | used | not_found
    public let expiresAt: String?
    public let workspace: UpriseWorkspace?
}

public struct UpriseMembership: Decodable, Equatable, Sendable {
    public let workspace: UpriseWorkspace
    public let role: String
    public let permissions: [String]
    public let privatePosts: [UprisePost]
}

public struct UpriseHome: Decodable, Equatable, Sendable {
    public let savedArtists: [UpriseWorkspace]
    public let joined: [UpriseWorkspace]
    public let discoveryOptIn: Bool
}

public struct UpriseUser: Decodable, Equatable, Sendable { public let id: String, email: String, name: String }

public struct UpriseError: LocalizedError, Equatable {
    public let status: Int, message: String
    public var errorDescription: String? { message }
}

struct UpriseAPI {
    let base: URL
    let token: String?

    func call<T: Decodable>(_ type: T.Type, _ method: String = "GET", _ path: String, body: [String: Any]? = nil) async throws -> T {
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = method
        request.timeoutInterval = 15
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, response: URLResponse
        do { (data, response) = try await URLSession.shared.data(for: request) }
        catch { throw UpriseError(status: 0, message: "The Equity Uprise staging fixture is not reachable at \(base.absoluteString).") }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw UpriseError(status: status, message: message ?? "Request failed (\(status)).")
        }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(T.self, from: data)
    }
}

private struct TokenResponse: Decodable { let accessToken: String; let user: UpriseUser }
private struct UserEnvelope: Decodable { let user: UpriseUser }
private struct AcceptResponse: Decodable { let role: String; let workspace: UpriseWorkspace }
private struct PublicEnvelope: Decodable { let workspace: UpriseWorkspace }
private struct DiscoverEnvelope: Decodable { let artists: [UpriseWorkspace] }
private struct Ignored: Decodable {}

public struct PendingInvite: Equatable {
    public let code: String
    public var info: UpriseInvite?
}

@MainActor
public final class UpriseStore: ObservableObject {
    public static let scheme = "mcclusterstaging"
    private static let pendingKey = "eu.pendingInvite", installedKey = "eu.installed", baseKey = "eu.fixtureURL"

    @Published public private(set) var user: UpriseUser?
    @Published public private(set) var home: UpriseHome?
    @Published public private(set) var discover: [UpriseWorkspace] = []
    @Published public var invite: PendingInvite?
    @Published public var path: [String] = []
    @Published public var error: String?
    @Published public private(set) var busy = false
    @Published public private(set) var landedWorkspace: String?

    public let base: URL
    private let keychain = KeychainStore(service: "org.mccluster.staging.equity-uprise-fixture")
    private var token: String?
    private var api: UpriseAPI { UpriseAPI(base: base, token: token) }
    public var signedIn: Bool { token != nil }

    public init(defaults: UserDefaults = .standard) {
        base = defaults.string(forKey: Self.baseKey).flatMap(URL.init(string:)) ?? URL(string: "http://127.0.0.1:57670")!
        // A fresh install starts signed out, even if the simulator kept an older Keychain item.
        if !defaults.bool(forKey: Self.installedKey) { keychain.deleteAll(); defaults.set(true, forKey: Self.installedKey) }
        token = keychain.load(account: base.absoluteString).flatMap { String(data: $0, encoding: .utf8) }
        if let code = defaults.string(forKey: Self.pendingKey) { invite = PendingInvite(code: code) }
    }

    public func bootstrap() async {
        if token != nil {
            do { user = try await api.call(UserEnvelope.self, "GET", "auth/v1/user").user; await refreshHome() }
            catch let failure as UpriseError where failure.status == 401 { signOut() }
            catch { self.error = error.localizedDescription }
        }
        if let invite, invite.info == nil { await loadInvite(invite.code) }
    }

    /// Opens `mcclusterstaging://invite/CODE`, `mcclusterstaging://w/SLUG`, or the web preview `…/w/SLUG?invite=CODE`.
    @discardableResult
    public func handle(_ url: URL) -> Bool {
        let parts = url.pathComponents.filter { $0 != "/" }
        if url.scheme == Self.scheme, url.host == "w", let slug = parts.first { invite = nil; path = [slug]; return true }
        var code: String?
        if url.scheme == Self.scheme, url.host == "invite" { code = parts.first }
        else if parts.first == "w" { code = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "invite" }?.value }
        guard let code, !code.isEmpty else { return false }
        UserDefaults.standard.set(code, forKey: Self.pendingKey)
        invite = PendingInvite(code: code)
        path = []
        landedWorkspace = nil
        Task { await loadInvite(code) }
        return true
    }

    func loadInvite(_ code: String) async {
        do { invite = PendingInvite(code: code, info: try await api.call(UpriseInvite.self, "GET", "v1/eu/invites/\(code)")) }
        catch { self.error = error.localizedDescription }
    }

    public func signIn(email: String, password: String) async {
        busy = true; defer { busy = false }
        do {
            let result = try await api.call(TokenResponse.self, "POST", "auth/v1/token", body: ["email": email.trimmingCharacters(in: .whitespaces).lowercased(), "password": password])
            token = result.accessToken
            try? keychain.save(Data(result.accessToken.utf8), account: base.absoluteString)
            user = result.user; error = nil
            // A pending invite is the reason they signed in: finish joining and land in that workspace.
            if let invite, let state = invite.info?.state, state == "valid" || state == "used" { await accept() } else { await refreshHome() }
        } catch { self.error = error.localizedDescription }
    }

    public func accept() async {
        guard let code = invite?.code else { return }
        busy = true; defer { busy = false }
        do {
            let result = try await api.call(AcceptResponse.self, "POST", "v1/eu/invites/\(code)/accept")
            clearInvite()
            await refreshHome()
            landedWorkspace = result.workspace.slug
            path = [result.workspace.slug]
        } catch {
            self.error = error.localizedDescription
            await loadInvite(code)
        }
    }

    public func clearInvite() { invite = nil; UserDefaults.standard.removeObject(forKey: Self.pendingKey) }

    public func signOut() {
        token = nil; user = nil; home = nil; discover = []; path = []; landedWorkspace = nil
        keychain.delete(account: base.absoluteString)
    }

    public func refreshHome() async {
        guard token != nil else { return }
        do {
            let value = try await api.call(UpriseHome.self, "GET", "v1/eu/me/home")
            home = value
            discover = value.discoveryOptIn ? (try await api.call(DiscoverEnvelope.self, "GET", "v1/eu/discover").artists) : []
        } catch { self.error = error.localizedDescription }
    }

    public func setDiscovery(_ on: Bool) async {
        do { _ = try await api.call(Ignored.self, "PUT", "v1/eu/me/discovery", body: ["opt_in": on]); await refreshHome() }
        catch { self.error = error.localizedDescription }
    }

    public func isSaved(_ slug: String) -> Bool { home?.savedArtists.contains { $0.slug == slug } ?? false }

    public func setSaved(_ slug: String, _ saved: Bool) async {
        do { _ = try await api.call(Ignored.self, saved ? "PUT" : "DELETE", "v1/eu/me/saved/\(slug)"); await refreshHome() }
        catch { self.error = error.localizedDescription }
    }

    func publicWorkspace(_ slug: String) async throws -> UpriseWorkspace {
        try await api.call(PublicEnvelope.self, "GET", "v1/eu/workspaces/\(slug)/public").workspace
    }

    func membership(_ slug: String) async throws -> UpriseMembership {
        try await api.call(UpriseMembership.self, "GET", "v1/eu/workspaces/\(slug)/private")
    }
}

extension Color {
    init(hex: String) {
        let value = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
        self.init(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
    }
}

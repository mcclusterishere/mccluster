import Foundation
import SwiftUI
import McClusterKit

// Equity Uprise hosted mini-app: one creator's branded workspace, shareable invite links, and the visitor's own home.
// Talks to the labeled STAGING FIXTURE (scripts/staging/eu-invite-fixture.mjs) on loopback. Its identity and
// workspace answers use the production shapes (/auth/v1/token, /v1/workspaces/me); invite links with expiry,
// branding, saved artists and discovery are fixture-only until the backend has them. No credentials in the build.

public struct UpriseBrand: Codable, Equatable, Sendable {
    public var accent: String, ink: String, surface: String
}

public struct UprisePost: Codable, Equatable, Identifiable, Sendable {
    public var id: String, title: String, body: String
}

/// The creator's editable mini app (fixture contract: GET/PUT /v1/eu/workspaces/:slug/studio, POST …/studio/publish).
public struct UpriseStudioDraft: Codable, Equatable, Sendable {
    public var name: String
    public var tagline: String
    public var brand: UpriseBrand
    public var discoverable: Bool
    public var announcement: UprisePost?
}

public struct UpriseStudio: Decodable, Equatable, Sendable {
    public let draft: UpriseStudioDraft
    public let published: UpriseStudioDraft
    public let publishedAt: String?
    public let hasUnpublishedChanges: Bool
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
    public let owned: [UpriseWorkspace]?
    public let discoveryOptIn: Bool
}

public struct UpriseUser: Decodable, Equatable, Sendable { public let id: String; public let email, name: String? }

public struct UpriseError: LocalizedError, Equatable {
    public let status: Int, message: String
    public var errorDescription: String? { message }
}

struct UpriseAPI {
    let base: URL
    let token: String?

    func call<T: Decodable>(_ type: T.Type, _ method: String = "GET", _ path: String, body: [String: Any]? = nil, fields: [String: String] = [:], query: [URLQueryItem] = []) async throws -> T {
        var url = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { url.queryItems = query }
        var request = URLRequest(url: url.url!)
        request.httpMethod = method
        request.timeoutInterval = 15
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        for (name, value) in fields { request.setValue(value, forHTTPHeaderField: name) }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, response: URLResponse
        do { (data, response) = try await URLSession.shared.data(for: request) }
        catch { throw UpriseError(status: 0, message: "The Equity Uprise staging service is not reachable.") }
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
private struct IssuedInvite: Decodable { let url: URL }
private struct DiscoverEnvelope: Decodable { let artists: [UpriseWorkspace] }
private struct Ignored: Decodable {}

public struct PendingInvite: Equatable {
    public let code: String
    public var info: UpriseInvite?
    public var workspaceSlug: String? = nil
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
    private let authBase: URL?
    private let publishableKey: String?
    private let keychain: KeychainStore
    public var fixtureMode: Bool { authBase == nil }
    private var auth: UpriseAPI { UpriseAPI(base: authBase ?? base, token: token) }
    private var authFields: [String: String] { publishableKey.map { ["apikey": $0] } ?? [:] }
    private var inviteAccount: String { base.absoluteString + "/pending-invite" }
    private let defaults: UserDefaults
    private var token: String?
    private var api: UpriseAPI { UpriseAPI(base: base, token: token) }
    public var signedIn: Bool { token != nil }

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        func stageOrigin(_ key: String) -> URL? {
            guard let url = defaults.string(forKey: key).flatMap(URL.init(string:)), url.scheme == "https",
                  let host = url.host?.lowercased(), url.user == nil, url.password == nil, url.query == nil,
                  url.fragment == nil, url.path.isEmpty || url.path == "/",
                  !["mccluster.org", "api.mccluster.org", "matthew.mccluster.org", "zmnhbrjyhxzhkxmhkexs.supabase.co"].contains(host)
            else { return nil }
            return url
        }
        if let stage = stageOrigin("eu.stagingApiURL"), let issuer = stageOrigin("eu.stagingAuthURL"),
           issuer.host?.hasSuffix(".supabase.co") == true,
           let key = defaults.string(forKey: "eu.stagingPublishableKey"), key.hasPrefix("sb_publishable_") {
            base = stage; authBase = issuer; publishableKey = key
        } else {
            let fixture = defaults.string(forKey: Self.baseKey).flatMap(URL.init(string:))
            base = fixture.flatMap { ["127.0.0.1", "localhost"].contains($0.host ?? "") ? $0 : nil } ?? URL(string: "http://127.0.0.1:57670")!
            authBase = nil; publishableKey = nil
        }
        let service = "org.mccluster.staging.equity-uprise-" + (authBase == nil ? "fixture" : "private")
        keychain = KeychainStore(service: service)
        // A fresh install starts signed out, even if the simulator kept an older Keychain item.
        let installed = Self.installedKey + service
        if !defaults.bool(forKey: installed) { keychain.deleteAll(); defaults.set(true, forKey: installed) }
        token = keychain.load(account: base.absoluteString).flatMap { String(data: $0, encoding: .utf8) }
        if authBase == nil, let code = defaults.string(forKey: Self.pendingKey) { invite = PendingInvite(code: code) }
        if authBase != nil, let data = keychain.load(account: base.absoluteString + "/pending-invite"),
           let saved = try? JSONDecoder().decode([String: String].self, from: data), let code = saved["code"] {
            invite = PendingInvite(code: code, workspaceSlug: saved["slug"])
        }
    }

    public func bootstrap() async {
        if token != nil {
            do {
                if fixtureMode { user = try await auth.call(UserEnvelope.self, "GET", "auth/v1/user").user }
                else { user = try await auth.call(UpriseUser.self, "GET", "auth/v1/user", fields: authFields) }
                await refreshHome()
            }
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
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        var code: String?, slug: String?
        if url.scheme == Self.scheme, url.host == "invite" {
            code = parts.first; slug = query?.first { $0.name == "workspace" }?.value
        } else if parts.first == "w", url.host == base.host {
            if fixtureMode { code = query?.first { $0.name == "invite" }?.value }
            else if url.scheme == "https" {
                var fragment = URLComponents(); fragment.percentEncodedQuery = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedFragment
                code = fragment.queryItems?.first { $0.name == "invite" }?.value
                slug = parts.dropFirst().first
            }
        }
        guard let code, let _ = code.range(of: fixtureMode ? "^[A-Za-z0-9_-]{1,128}$" : "^[A-Za-z0-9_-]{43}$", options: .regularExpression),
              slug == nil || slug?.range(of: "^[a-z0-9-]{1,80}$", options: .regularExpression) != nil else { return false }
        if fixtureMode { defaults.set(code, forKey: Self.pendingKey) }
        else if let data = try? JSONEncoder().encode(["code": code, "slug": slug].compactMapValues { $0 }) {
            try? keychain.save(data, account: inviteAccount)
        }
        invite = PendingInvite(code: code, workspaceSlug: slug)
        path = []
        landedWorkspace = nil
        Task { await loadInvite(code) }
        return true
    }

    func loadInvite(_ code: String) async {
        do {
            let slug = invite?.workspaceSlug
            let info = try await api.call(UpriseInvite.self, "GET", fixtureMode ? "v1/eu/invites/\(code)" : "v1/eu/invite",
                                          fields: fixtureMode ? [:] : inviteFields(code, slug))
            guard invite?.code == code else { return }
            invite = PendingInvite(code: code, info: info, workspaceSlug: slug)
        }
        catch { self.error = error.localizedDescription }
    }

    private func inviteFields(_ code: String, _ slug: String?) -> [String: String] {
        var fields = ["x-eu-invite": code]
        if let slug { fields["x-eu-workspace"] = slug }
        return fields
    }

    public func signIn(email: String, password: String) async {
        busy = true; defer { busy = false }
        do {
            let result = try await UpriseAPI(base: authBase ?? base, token: nil).call(TokenResponse.self, "POST", "auth/v1/token",
                body: ["email": email.trimmingCharacters(in: .whitespaces).lowercased(), "password": password],
                fields: authFields, query: fixtureMode ? [] : [URLQueryItem(name: "grant_type", value: "password")])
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
            let result = try await api.call(AcceptResponse.self, "POST", fixtureMode ? "v1/eu/invites/\(code)/accept" : "v1/eu/invite/accept",
                                            fields: fixtureMode ? [:] : inviteFields(code, invite?.workspaceSlug))
            clearInvite()
            await refreshHome()
            landedWorkspace = result.workspace.slug
            path = [result.workspace.slug]
        } catch {
            self.error = error.localizedDescription
            await loadInvite(code)
        }
    }

    public func clearInvite() { invite = nil; defaults.removeObject(forKey: Self.pendingKey); keychain.delete(account: inviteAccount) }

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
        guard fixtureMode else { return }
        do { _ = try await api.call(Ignored.self, "PUT", "v1/eu/me/discovery", body: ["opt_in": on]); await refreshHome() }
        catch { self.error = error.localizedDescription }
    }

    public func isSaved(_ slug: String) -> Bool { home?.savedArtists.contains { $0.slug == slug } ?? false }

    public func setSaved(_ slug: String, _ saved: Bool) async {
        guard fixtureMode else { return }
        do { _ = try await api.call(Ignored.self, saved ? "PUT" : "DELETE", "v1/eu/me/saved/\(slug)"); await refreshHome() }
        catch { self.error = error.localizedDescription }
    }

    func issueInvite(_ slug: String) async throws -> URL {
        try await api.call(IssuedInvite.self, "POST", "v1/eu/workspaces/\(slug)/invites").url
    }

    func studio(_ slug: String) async throws -> UpriseStudio {
        try await api.call(UpriseStudio.self, "GET", "v1/eu/workspaces/\(slug)/studio")
    }

    func saveDraft(_ slug: String, _ draft: UpriseStudioDraft) async throws {
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft)) as? [String: Any] ?? [:]
        _ = try await api.call(Ignored.self, "PUT", "v1/eu/workspaces/\(slug)/studio", body: body)
    }

    func publish(_ slug: String) async throws -> URL? {
        struct Published: Decodable { let previewUrl: String? }
        let result = try await api.call(Published.self, "POST", "v1/eu/workspaces/\(slug)/studio/publish")
        await refreshHome()
        return result.previewUrl.flatMap(URL.init(string:))
    }

    func publicWorkspace(_ slug: String) async throws -> UpriseWorkspace {
        try await api.call(PublicEnvelope.self, "GET", "v1/eu/workspaces/\(slug)/public").workspace
    }

    func membership(_ slug: String) async throws -> UpriseMembership {
        try await api.call(UpriseMembership.self, "GET", "v1/eu/workspaces/\(slug)/private")
    }
}

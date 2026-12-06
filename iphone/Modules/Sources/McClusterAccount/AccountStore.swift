import Foundation
import SwiftUI

/// The member's M Account in the app. One instance, shared by every screen: who is signed in, their M ID, whether they
/// own the house workspace, and the platform API client every area uses.
@MainActor public final class AccountStore: ObservableObject {
    public enum State: Equatable { case loading, signedOut, signedIn }

    @Published public private(set) var state: State = .loading
    @Published public private(set) var session: AuthSession?
    /// The M Account id (public.m_people), from rpc m_my_uid. Network data is keyed by it.
    @Published public private(set) var mUid: String?
    /// House owner, as the Worker answers /v1/workspaces/me: the `mccluster` workspace with role owner. Server truth
    /// only; nothing in the token or on the phone can grant it.
    @Published public private(set) var isOwner = false
    @Published public private(set) var deletion: DeletionStatus?
    @Published public var lastError: String?

    public struct DeletionStatus: Decodable, Equatable, Sendable {
        public let status: String?
        public let dueBy: String?
        enum CodingKeys: String, CodingKey { case status; case dueBy = "due_by" }
        public var isPending: Bool { status == "pending" }
    }

    public let auth: AuthClient
    private let store: SessionStore
    private let transport: Transport
    private var refreshing: Task<AuthSession, Error>?

    public init(store: SessionStore = KeychainSessionStore(), transport: @escaping Transport = Transports.live, now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.transport = transport
        self.auth = AuthClient(transport: transport, now: now)
    }

    /// The API client, signed in as this member when they are.
    public nonisolated var api: PlatformAPI {
        PlatformAPI(transport: transport) { [weak self] force in try await self?.validToken(forceRefresh: force) }
    }

    public var user: AuthUser? { session?.user }

    // MARK: Lifecycle

    /// At launch: the kept session, refreshed if it is about to expire, then who this member is.
    public func bootstrap() async {
        guard restoreKeptSession() else { return }
        do { _ = try await validToken(forceRefresh: false) } catch let error as PlatformError where error.kind == .signInRequired || error.kind == .invalidCredentials {
            // The refresh token was revoked or expired: the member signs in again.
            await signOutLocally(); return
        } catch { /* offline: keep the session and try again on the next call */ }
        await loadIdentity()
    }

    /// Adopts the session kept in the store, without network. False when there is none.
    @discardableResult func restoreKeptSession() -> Bool {
        guard let kept = store.load() else { state = .signedOut; return false }
        session = kept
        state = .signedIn
        return true
    }

    public func signIn(email: String, password: String) async -> Bool {
        await run { try await self.auth.signIn(email: email, password: password) }
    }

    /// Returns what happened so the screen can say "check your email" or "you already have an account".
    public func signUp(email: String, password: String, agreedToPrivacy: Bool) async -> AuthClient.SignUpResult? {
        lastError = nil
        do {
            let result = try await auth.signUp(email: email, password: password, agreedToPrivacy: agreedToPrivacy)
            if case .signedIn(let session) = result { await adopt(session) }
            return result
        } catch { lastError = PlatformError.from(error).message; return nil }
    }

    public func signInWithApple(idToken: String, rawNonce: String) async -> Bool {
        await run { try await self.auth.signInWithApple(idToken: idToken, rawNonce: rawNonce) }
    }

    public func completeWebSignIn(callback: URL, pkce: AuthClient.PKCE) async -> Bool {
        await run { try await self.auth.exchange(callback: callback, pkce: pkce) }
    }

    public func requestPasswordReset(email: String) async -> Bool {
        lastError = nil
        do { try await auth.requestPasswordReset(email: email); return true } catch { lastError = PlatformError.from(error).message; return false }
    }

    public func signOut() async {
        if let session { await auth.signOut(session) }
        await signOutLocally()
    }

    // MARK: Tokens

    /// A token valid for at least a minute. Concurrent callers share one refresh; GoTrue rotates refresh tokens, so two
    /// parallel refreshes would sign the member out.
    public func validToken(forceRefresh: Bool) async throws -> String? {
        guard let current = session else { return nil }
        if !forceRefresh && current.isFresh() { return current.accessToken }
        if let refreshing { return try await refreshing.value.accessToken }
        let task = Task { try await auth.refresh(current) }
        refreshing = task
        defer { refreshing = nil }
        do {
            let renewed = try await task.value
            session = renewed
            store.save(renewed)
            return renewed.accessToken
        } catch let error as PlatformError where error.kind == .signInRequired || error.kind == .invalidCredentials || error.kind == .invalidInput {
            await signOutLocally()
            throw PlatformError(.signInRequired, "Your session ended. Sign in again.", status: 401)
        }
    }

    // MARK: Identity

    /// The member's M ID, owner status and deletion state. Each read stands alone: one failing never hides the others.
    public func loadIdentity() async {
        guard session != nil else { return }
        let api = self.api
        if let uid = try? await api.rpc("m_my_uid", as: JSONValue.self) { mUid = uid.stringValue }
        await refreshOwner()
        deletion = try? await api.rpc("my_account_deletion", as: DeletionStatus?.self) ?? nil
        // Record that this member uses the iPhone app, as the website records each app (rpc m_touch_app).
        _ = try? await api.rpc("m_touch_app", ["p_app_key": .string(Platform.appKey), "p_device_key": .string(Self.deviceKey),
                                               "p_org_slug": .string("mccluster"), "p_meta": .object(["platform": .string("ios")])], as: JSONValue.self)
    }

    public func refreshOwner() async {
        struct Workspaces: Decodable { struct Row: Decodable { let slug: String?; let role: String?; let enabled: Bool? }; let workspaces: [Row]? }
        guard let answer = try? await api.worker("/v1/workspaces/me", as: Workspaces.self) else { isOwner = false; return }
        isOwner = (answer.workspaces ?? []).contains { $0.slug == "mccluster" && $0.role == "owner" && $0.enabled == true }
    }

    // MARK: Account deletion (App Store 5.1.1(v)): recorded at once, completed by the desk within 30 days

    public func requestDeletion(reason: String?) async -> Bool {
        lastError = nil
        let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        do {
            deletion = try await api.rpc("request_account_deletion", ["p_reason": trimmed.isEmpty ? .null : .string(trimmed)], as: DeletionStatus.self)
            return true
        } catch { lastError = PlatformError.from(error).message; return false }
    }

    public func cancelDeletion() async -> Bool {
        lastError = nil
        do { _ = try await api.rpc("cancel_account_deletion", as: JSONValue.self); deletion = nil; return true }
        catch { lastError = PlatformError.from(error).message; return false }
    }

    // MARK: Internals

    private func run(_ body: @escaping () async throws -> AuthSession) async -> Bool {
        lastError = nil
        do { await adopt(try await body()); return true } catch { lastError = PlatformError.from(error).message; return false }
    }

    private func adopt(_ session: AuthSession) async {
        self.session = session
        store.save(session)
        state = .signedIn
        await loadIdentity()
    }

    private func signOutLocally() async {
        store.clear()
        session = nil; mUid = nil; isOwner = false; deletion = nil
        state = .signedOut
    }

    /// One stable, random id per install (not the hardware id), as the website keeps one per browser.
    static var deviceKey: String {
        let key = "mccluster.device-key"
        if let kept = UserDefaults.standard.string(forKey: key) { return kept }
        let made = UUID().uuidString.lowercased()
        UserDefaults.standard.set(made, forKey: key)
        return made
    }
}

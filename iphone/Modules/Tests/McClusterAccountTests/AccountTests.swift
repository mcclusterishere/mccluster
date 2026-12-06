import XCTest
@testable import McClusterAccount

/// A scripted network: each request is answered by the first route whose test matches, and every request is kept.
final class FakeNetwork: @unchecked Sendable {
    struct Route { let match: (URLRequest) -> Bool; let status: Int; let body: String }
    private let lock = NSLock()
    private var routes: [Route] = []
    private(set) var requests: [URLRequest] = []
    func on(_ path: String, status: Int = 200, _ body: String) { lock.lock(); routes.append(Route(match: { $0.url!.absoluteString.contains(path) }, status: status, body: body)); lock.unlock() }
    func count(_ path: String) -> Int { lock.lock(); defer { lock.unlock() }; return requests.filter { $0.url!.absoluteString.contains(path) }.count }
    func last(_ path: String) -> URLRequest? { lock.lock(); defer { lock.unlock() }; return requests.last { $0.url!.absoluteString.contains(path) } }
    var transport: Transport {
        { [self] request in
            lock.lock(); requests.append(request); let route = routes.first { $0.match(request) }; lock.unlock()
            guard let route else { throw URLError(.cannotFindHost) }
            try await Task.sleep(nanoseconds: 5_000_000)
            return (Data(route.body.utf8), HTTPURLResponse(url: request.url!, statusCode: route.status, httpVersion: nil, headerFields: nil)!)
        }
    }
    static func body(_ request: URLRequest) -> [String: Any] { (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any] ?? [:] }
}

let USER = #"{"id":"11111111-1111-4111-8111-111111111111","email":"fan@example.com","user_metadata":{"full_name":"Fan One"}}"#
func token(_ access: String, refresh: String = "r1", expires: Int = 3600) -> String {
    #"{"access_token":"\#(access)","refresh_token":"\#(refresh)","expires_in":\#(expires),"user":\#(USER)}"#
}
let OWNER = #"{"workspaces":[{"slug":"mccluster","role":"owner","enabled":true}]}"#
let MEMBER = #"{"workspaces":[{"slug":"someone-else","role":"owner","enabled":true},{"slug":"mccluster","role":"viewer","enabled":true}]}"#

final class AuthClientTests: XCTestCase {
    func testPasswordSignInNormalizesEmailAndStampsExpiryOnThePhoneClock() async throws {
        let net = FakeNetwork(); net.on("grant_type=password", token("a1", expires: 3600))
        let now = Date(timeIntervalSince1970: 1_000_000)
        let session = try await AuthClient(transport: net.transport, now: { now }).signIn(email: "  Fan@Example.com ", password: "secret123")
        XCTAssertEqual(session.accessToken, "a1")
        XCTAssertEqual(session.expiresAt, now.addingTimeInterval(3600))
        XCTAssertEqual(session.user.displayName, "Fan One")
        let request = try XCTUnwrap(net.last("grant_type=password"))
        XCTAssertEqual(FakeNetwork.body(request)["email"] as? String, "fan@example.com")
        XCTAssertEqual(request.value(forHTTPHeaderField: "apikey"), Platform.publishableKey)
    }

    func testWrongPasswordReadsPlainly() async {
        let net = FakeNetwork(); net.on("grant_type=password", status: 400, #"{"error_code":"invalid_credentials","msg":"Invalid login credentials"}"#)
        do { _ = try await AuthClient(transport: net.transport).signIn(email: "a@b.c", password: "x"); XCTFail() }
        catch let e as PlatformError { XCTAssertEqual(e.kind, .invalidCredentials); XCTAssertEqual(e.message, "That email and password don’t match an account.") }
        catch { XCTFail("\(error)") }
    }

    func testSignUpRecordsThePrivacyAgreementOnlyWhenAgreed() async throws {
        let net = FakeNetwork(); net.on("/signup", #"{"id":"u","email":"n@e.w","identities":[{"id":"i"}]}"#)
        let client = AuthClient(transport: net.transport)
        do { _ = try await client.signUp(email: "n@e.w", password: "longenough", agreedToPrivacy: false); XCTFail("must refuse without agreement") }
        catch let e as PlatformError { XCTAssertEqual(e.kind, .invalidInput) }
        XCTAssertEqual(net.count("/signup"), 0, "nothing is sent without the agreement")
        let result = try await client.signUp(email: "n@e.w", password: "longenough", agreedToPrivacy: true)
        XCTAssertEqual(result, .confirmEmail)
        let data = try XCTUnwrap(FakeNetwork.body(try XCTUnwrap(net.last("/signup")))["data"] as? [String: Any])
        XCTAssertEqual(data["privacy_policy_version"] as? String, Platform.privacyPolicyVersion)
        XCTAssertNotNil(data["privacy_acknowledged_at"])
    }

    func testSignUpRecognizesAnExistingAccountAndShortPasswords() async throws {
        let net = FakeNetwork(); net.on("/signup", #"{"id":"u","email":"n@e.w","identities":[]}"#)
        let client = AuthClient(transport: net.transport)
        let existing = try await client.signUp(email: "n@e.w", password: "longenough", agreedToPrivacy: true)
        XCTAssertEqual(existing, .existingAccount)
        do { _ = try await client.signUp(email: "n@e.w", password: "short", agreedToPrivacy: true); XCTFail() } catch {}
    }

    func testPKCEAndNonce() async throws {
        let pkce = AuthClient.makePKCE()
        XCTAssertNotEqual(pkce.verifier, pkce.challenge)
        XCTAssertFalse(pkce.challenge.contains("="))
        let url = AuthClient().authorizeURL(provider: "google", pkce: pkce).absoluteString
        XCTAssertTrue(url.contains("provider=google") && url.contains("code_challenge_method=s256") && url.contains("mcclusterstaging"))
        let nonce = AuthClient.makeNonce()
        XCTAssertEqual(nonce.sha256.count, 64)
        let net = FakeNetwork(); net.on("grant_type=pkce", token("g1"))
        let session = try await AuthClient(transport: net.transport).exchange(callback: URL(string: "mcclusterstaging://auth-callback?code=abc")!, pkce: pkce)
        XCTAssertEqual(session.accessToken, "g1")
        XCTAssertEqual(FakeNetwork.body(try XCTUnwrap(net.last("grant_type=pkce")))["code_verifier"] as? String, pkce.verifier)
        do { _ = try await AuthClient(transport: net.transport).exchange(callback: URL(string: "mcclusterstaging://auth-callback?error_description=denied")!, pkce: pkce); XCTFail() } catch {}
    }
}

@MainActor final class AccountStoreTests: XCTestCase {
    func stale(_ net: FakeNetwork) -> MemorySessionStore {
        MemorySessionStore(AuthSession(accessToken: "old", refreshToken: "r0", expiresAt: Date().addingTimeInterval(10),
                                       user: AuthUser(id: "11111111-1111-4111-8111-111111111111", email: "fan@example.com")))
    }

    func testSignInLoadsIdentityOwnerAndKeepsTheSession() async {
        let net = FakeNetwork()
        net.on("grant_type=password", token("a1")); net.on("rpc/m_my_uid", #""22222222-2222-4222-8222-222222222222""#)
        net.on("/v1/workspaces/me", OWNER); net.on("rpc/my_account_deletion", "null"); net.on("rpc/m_touch_app", "{}")
        let store = MemorySessionStore()
        let account = AccountStore(store: store, transport: net.transport)
        let ok = await account.signIn(email: "fan@example.com", password: "secret123")
        XCTAssertTrue(ok)
        XCTAssertEqual(account.state, .signedIn)
        XCTAssertEqual(account.mUid, "22222222-2222-4222-8222-222222222222")
        XCTAssertTrue(account.isOwner)
        XCTAssertEqual(store.load()?.accessToken, "a1")
        XCTAssertEqual(net.last("/v1/workspaces/me")?.value(forHTTPHeaderField: "Authorization"), "Bearer a1")
        XCTAssertEqual(FakeNetwork.body(net.last("rpc/m_touch_app")!)["p_app_key"] as? String, Platform.appKey)
    }

    func testOwnerComesOnlyFromTheHouseWorkspace() async {
        let net = FakeNetwork()
        net.on("grant_type=password", token("a1")); net.on("rpc/", "null"); net.on("/v1/workspaces/me", MEMBER)
        let account = AccountStore(store: MemorySessionStore(), transport: net.transport)
        _ = await account.signIn(email: "a@b.c", password: "secret123")
        XCTAssertFalse(account.isOwner, "owning another workspace or viewing the house is not owning the house")
    }

    func testConcurrentCallersShareOneRefresh() async throws {
        let net = FakeNetwork(); net.on("grant_type=refresh_token", token("fresh", refresh: "r1"))
        let account = AccountStore(store: stale(net), transport: net.transport)
        account.restoreKeptSession()
        async let a = account.validToken(forceRefresh: false)
        async let b = account.validToken(forceRefresh: false)
        async let c = account.validToken(forceRefresh: false)
        let tokens = try await [a, b, c]
        XCTAssertEqual(tokens, ["fresh", "fresh", "fresh"])
        XCTAssertEqual(net.count("grant_type=refresh_token"), 1, "refresh tokens rotate: one refresh, shared")
    }

    func testARevokedSessionSignsOutAndClearsTheKeychain() async {
        let net = FakeNetwork(); net.on("grant_type=refresh_token", status: 400, #"{"error_code":"refresh_token_not_found","msg":"Invalid Refresh Token"}"#)
        let store = stale(net)
        let account = AccountStore(store: store, transport: net.transport)
        await account.bootstrap()
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertNil(store.load())
    }

    func testOfflineAtLaunchKeepsTheMemberSignedIn() async {
        let net = FakeNetwork()   // no routes: every request fails as if offline
        let store = stale(net)
        let account = AccountStore(store: store, transport: net.transport)
        await account.bootstrap()
        XCTAssertEqual(account.state, .signedIn)
        XCTAssertNotNil(store.load())
    }

    func testAPIRetriesOnceWithAFreshTokenAfter401() async throws {
        let net = FakeNetwork()
        net.on("grant_type=refresh_token", token("fresh"))
        let account = AccountStore(store: MemorySessionStore(AuthSession(accessToken: "old", refreshToken: "r0", expiresAt: Date().addingTimeInterval(3600),
                                                                         user: AuthUser(id: "u", email: nil))), transport: { request in
            let bearer = request.value(forHTTPHeaderField: "Authorization")
            if request.url!.path == "/v1/me" {
                let status = bearer == "Bearer fresh" ? 200 : 401
                return (Data(#"{"ok":true}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
            }
            return try await net.transport(request)
        })
        account.restoreKeptSession()
        struct OK: Decodable { let ok: Bool }
        let answer = try await account.api.worker("/v1/me", as: OK.self)
        XCTAssertTrue(answer.ok)
    }

    func testMemberCallsRequireSignIn() async {
        let account = AccountStore(store: MemorySessionStore(), transport: FakeNetwork().transport)
        await account.bootstrap()
        do { let _: EmptyResponse = try await account.api.worker("/v1/me"); XCTFail() }
        catch let e as PlatformError { XCTAssertEqual(e.kind, .signInRequired) } catch { XCTFail("\(error)") }
    }

    func testDeletionRequestAndCancel() async {
        let net = FakeNetwork()
        net.on("rpc/request_account_deletion", #"{"status":"pending","requested_at":"2026-12-06T10:00:00Z","due_by":"2027-01-05T10:00:00Z"}"#)
        net.on("rpc/cancel_account_deletion", "{}")
        let account = AccountStore(store: MemorySessionStore(AuthSession(accessToken: "a", refreshToken: "r", expiresAt: Date().addingTimeInterval(3600),
                                                                         user: AuthUser(id: "u", email: nil))), transport: net.transport)
        account.restoreKeptSession()
        let requested = await account.requestDeletion(reason: "  moving on  ")
        XCTAssertTrue(requested)
        XCTAssertEqual(account.deletion?.isPending, true)
        XCTAssertEqual(FakeNetwork.body(net.last("rpc/request_account_deletion")!)["p_reason"] as? String, "moving on")
        let kept = await account.cancelDeletion()
        XCTAssertTrue(kept)
        XCTAssertNil(account.deletion)
    }
}


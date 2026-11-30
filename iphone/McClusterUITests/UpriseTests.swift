import XCTest

/// Equity Uprise against the labeled loopback staging fixture, driven with real taps and typing.
/// Two creators (Nova Reign, Dex Atlas) and one member (Jordan). The fixture is reset before each test.
final class UpriseTests: MCTestCase {
    let fixture = URL(string: "http://127.0.0.1:57670")!

    override func setUp() {
        continueAfterFailure = false
        // iOS may offer to save the typed test password at any moment after sign-in; always decline.
        addUIInterruptionMonitor(withDescription: "Save Password") { alert in
            let notNow = alert.buttons["Not Now"]
            if notNow.exists { notNow.tap(); return true }
            return false
        }
        var request = URLRequest(url: fixture.appendingPathComponent("__fixture/reset")); request.httpMethod = "POST"
        let done = expectation(description: "reset")
        URLSession.shared.dataTask(with: request) { _, response, _ in
            XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "Start the Equity Uprise fixture on 127.0.0.1:57670")
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 10)
    }

    private var password: String { ProcessInfo.processInfo.environment["EU_FIXTURE_PASSWORD"] ?? "" }

    private func any(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id] }

    private func settle(_ app: XCUIApplication) {
        // Any interaction lets the interruption monitor clear a pending system prompt.
        app.swipeDown(velocity: .slow)
    }

    private func signIn(_ app: XCUIApplication, _ email: String) {
        any(app, "signin-email").waitTap()
        app.typeText(email)
        any(app, "signin-password").tap()
        app.typeText(password)
        any(app, "signin-submit").tap()
        // iOS offers to save the typed password; decline it (nothing is stored).
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<15 {
            if app.buttons["Not Now"].exists { app.buttons["Not Now"].tap(); break }
            if springboard.buttons["Not Now"].exists { springboard.buttons["Not Now"].tap(); break }
            sleep(1)
        }
    }

    private func publicBrand(_ slug: String) -> String? {
        var accent: String?
        let done = expectation(description: "public")
        URLSession.shared.dataTask(with: fixture.appendingPathComponent("v1/eu/workspaces/\(slug)/public")) { data, _, _ in
            let object = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            accent = ((object?["workspace"] as? [String: Any])?["brand"] as? [String: Any])?["accent"] as? String
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 10)
        return accent
    }

    /// One artist invites one fan: invite link → progress → typed sign-in → member-only join → the artist's space,
    /// then save the artist, return home, and come back to the artist from the saved list.
    func testFanJoinsSavesAndReturns() {
        let app = launchApp(["--eu-reset", "--eu-open-url", "mcclusterstaging://invite/nova-fan-invite"])
        XCTAssertTrue(any(app, "invite-progress").waitForExistence(timeout: 10))
        shot("uprise-1-invite-signed-out")
        signIn(app, "jordan@member.fixture.invalid")
        XCTAssertTrue(any(app, "joined-banner").waitForExistence(timeout: 10), "Lands in Nova's space after sign-in")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] 'read only'")).firstMatch.exists, "Member role, read only")
        XCTAssertFalse(any(app, "create-invite").exists, "Members cannot invite")
        shot("uprise-2-landed-member")
        any(app, "save-artist").waitTap()
        XCTAssertTrue(app.buttons["Saved"].waitForExistence(timeout: 5))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(any(app, "artist-nova-reign").waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Save an artist from their space to find them here."].exists, "Saved artists is not empty")
        shot("uprise-3-home-saved")
        app.terminate()
        let again = launchApp(["--tab", "uprise"])
        let savedAgain = again.descendants(matching: .any).matching(identifier: "artist-nova-reign").firstMatch
        XCTAssertTrue(savedAgain.waitForExistence(timeout: 10), "Saved artist survives relaunch")
        XCTAssertFalse(again.staticTexts["Save an artist from their space to find them here."].exists)
        savedAgain.tap()
        XCTAssertTrue(any(again, "workspace-title").waitForExistence(timeout: 10), "Returns to the artist's space")
    }

    /// Discovery is off until the member turns it on; then only creators who chose to be listed appear.
    func testDiscoveryIsOptIn() {
        // Typed sign-in is covered by the join and expiry tests; this one signs in at launch to avoid iOS's save-password sheet.
        let app = launchApp(["--eu-reset", "--tab", "uprise", "--eu-sign-in", "jordan@member.fixture.invalid"])
        let toggle = app.switches["discovery-toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertEqual(toggle.value as? String, "0", "Discovery starts off")
        XCTAssertFalse(any(app, "artist-nova-reign").exists)
        settle(app)
        app.swipeUp()
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        XCTAssertTrue(any(app, "artist-nova-reign").waitForExistence(timeout: 10), "Listed creator appears")
        XCTAssertFalse(any(app, "artist-dex-atlas").exists, "Unlisted creator does not")
        shot("uprise-4-discovery-on")
    }

    /// Expired link, a link reused by someone else, and another creator's private posts are all refused.
    func testExpiredReusedAndCrossWorkspaceDenied() {
        var app = launchApp(["--eu-reset", "--eu-open-url", "mcclusterstaging://invite/nova-expired-invite"])
        XCTAssertTrue(any(app, "invite-expired").waitForExistence(timeout: 10))
        shot("uprise-5-expired")
        any(app, "invite-dismiss").tap()
        signIn(app, "jordan@member.fixture.invalid")
        XCTAssertTrue(any(app, "home-joined").waitForExistence(timeout: 10))
        app.terminate()

        // Jordan redeems the one-use link; then Dex tries the same link.
        app = launchApp(["--eu-open-url", "mcclusterstaging://invite/nova-fan-invite"])
        any(app, "invite-join").waitTap()
        XCTAssertTrue(any(app, "joined-banner").waitForExistence(timeout: 10))
        app.terminate()
        app = launchApp(["--eu-reset", "--eu-open-url", "mcclusterstaging://invite/nova-fan-invite"])
        signIn(app, "dex@creator.fixture.invalid")
        XCTAssertTrue(any(app, "uprise-error").waitForExistence(timeout: 10), "Reused link is refused")
        XCTAssertTrue((any(app, "uprise-error").label).contains("already used"))
        shot("uprise-6-reused-refused")

        // Dex (creator B) and the member cannot read Nova's / Dex's private posts respectively.
        app.terminate()
        app = launchApp(["--eu-reset", "--tab", "uprise"])
        signIn(app, "nova@creator.fixture.invalid")
        app.terminate()
        app = launchApp(["--eu-open-workspace", "dex-atlas"])
        XCTAssertTrue(any(app, "private-denied").waitForExistence(timeout: 10), "Creator A is denied creator B's private posts")
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'North Line'")).firstMatch.exists)
        shot("uprise-7-creator-denied-other-space")
    }

    /// Creator studio: change the look, preview it, publish, and create a share link. The public page changes only on publish.
    func testCreatorStudioPublishAndShare() {
        let app = launchApp(["--eu-reset", "--tab", "uprise", "--eu-sign-in", "nova@creator.fixture.invalid"])
        any(app, "open-studio").waitTap()
        XCTAssertTrue(any(app, "studio-preview").waitForExistence(timeout: 10))
        shot("uprise-8-studio-before")
        any(app, "swatch-2").tap()                      // Mint
        any(app, "studio-tagline-clear").waitTap()
        any(app, "studio-tagline").tap()
        app.typeText("Satellite Heart tour, spring 2027.")
        any(app, "studio-announcement-clear").tap()
        any(app, "studio-announcement").tap()
        app.typeText("Tour dates are live")
        any(app, "studio-preview").swipeUp()   // scrolling dismisses the keyboard
        app.swipeUp()
        any(app, "studio-save").waitTap()
        XCTAssertTrue(any(app, "studio-status").waitForExistence(timeout: 10))
        XCTAssertEqual(publicBrand("nova-reign"), "#ff6f61", "Saving a draft does not change the public page")
        any(app, "studio-publish").tap()
        let published = NSPredicate(format: "label CONTAINS 'Published'")
        expectation(for: published, evaluatedWith: any(app, "studio-status"))
        waitForExpectations(timeout: 10)
        XCTAssertEqual(publicBrand("nova-reign"), "#7cf2c8", "Publishing updates the hosted page")
        any(app, "studio-create-link").waitTap()
        XCTAssertTrue(any(app, "studio-share").waitForExistence(timeout: 10))
        XCTAssertTrue(any(app, "studio-link").label.contains("/w/nova-reign?invite="))
        shot("uprise-9-studio-published-share")
    }

    /// The shared web preview hands off to the installed app: Safari → "Reopen this invite" → iOS asks → Open → invite in the app.
    func testWebPreviewReopensInstalledApp() {
        let app = launchApp(["--eu-reset", "--tab", "m"])
        XCUIDevice.shared.system.open(URL(string: "http://127.0.0.1:57670/w/nova-reign?invite=nova-fan-invite")!)
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let reopen = safari.links["Reopen this invite"]
        XCTAssertTrue(reopen.waitForExistence(timeout: 20), "Hosted preview loads in Safari")
        shot("uprise-10-web-preview")
        safari.swipeUp()
        reopen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        // Safari asks before handing the link to the installed app.
        let open = safari.alerts.buttons["Open"].exists ? safari.alerts.buttons["Open"] : safari.buttons["Open"]
        XCTAssertTrue(open.waitForExistence(timeout: 10), "Safari offers the installed app")
        shot("uprise-11-ios-open-prompt")
        open.tap()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(any(app, "invite-progress").waitForExistence(timeout: 10), "The installed app opens the same invite")
        shot("uprise-12-app-from-link")
    }
}

import XCTest

/// The member's M Account sheet (production sign-in). No real account is used: these check the screen's own rules.
final class MemberAccountTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testAccountButtonOpensSignIn() {
        let app = launchApp(["--tab", "m"])
        app.buttons["account-button"].waitTap()
        XCTAssertTrue(app.buttons["member-submit"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.textFields["member-email"].exists)
        shot("member-sign-in")
    }

    func testCreatingAnAccountNeedsThePrivacyAgreement() {
        let app = launchApp(["--tab", "m", "--member-account"])
        app.buttons["member-mode"].waitTap()
        let submit = app.buttons["member-submit"]
        XCTAssertTrue(submit.waitForExistence(timeout: 10))
        XCTAssertFalse(submit.isEnabled, "no account without agreeing to the Privacy Policy")
        app.switches["member-privacy"].switches.firstMatch.tap()
        XCTAssertTrue(submit.isEnabled)
        shot("member-create")
    }

    func testDirectoryNamesEveryAreaAndItsPhase() {
        let app = launchApp(["--tab", "m"])
        let network = app.buttons["area-network"]
        for _ in 0..<6 where !network.exists { app.swipeUp() }
        XCTAssertTrue(network.waitForExistence(timeout: 10))
        XCTAssertTrue(network.label.contains("phase 2"))
        network.tap()
        XCTAssertTrue(app.buttons["Open on mccluster.org"].waitForExistence(timeout: 5))
        shot("m-directory")
    }
}

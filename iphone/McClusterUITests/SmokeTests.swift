import XCTest

final class SmokeTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testTabsRespondToTaps() {
        let app = launchApp()
        // The website's bar (SiteBar): Play, the M coin and the World; Uprise opens from M's launch tile.
        XCTAssertTrue(app.buttons["bar-home"].waitForExistence(timeout: 10))
        for (id, name) in [("bar-play", "play"), ("bar-world", "world"), ("bar-home", "m")] {
            app.buttons[id].waitTap()
            shot("smoke-\(name)")
        }
        app.buttons["launch-uprise"].waitTap()
        shot("smoke-uprise")
    }
}

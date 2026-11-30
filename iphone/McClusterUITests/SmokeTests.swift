import XCTest

final class SmokeTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testTabsRespondToTaps() {
        let app = launchApp()
        let bar = app.tabBars.firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        for tab in ["Play", "World", "Uprise", "M"] {
            bar.buttons[tab].waitTap()
            shot("smoke-\(tab.lowercased())")
        }
    }
}

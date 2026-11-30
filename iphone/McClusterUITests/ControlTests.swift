import XCTest

/// Owner Control Room against isolated staging (owner fixture identity), driven with real taps.
final class ControlTests: MCTestCase {
    override func setUp() { continueAfterFailure = false }
    private func any(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id] }

    private func openControl() -> XCUIApplication {
        let app = launchApp(["--staging-sign-in", "--tab", "control"])
        XCTAssertTrue(any(app, "fleet-tiles").waitForExistence(timeout: 30), "Owner dashboard loads after staging sign-in")
        return app
    }

    func testDashboardAndUnconnectedSurfacesShowRealAnswers() {
        let app = openControl()
        sleep(2)
        shot("control-1-dashboard")
        for surface in ["inbox", "sell", "create"] {
            any(app, "control-\(surface)").waitTap()
            XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'HTTP' OR label CONTAINS 'Connected'")).firstMatch.waitForExistence(timeout: 15))
            shot("control-2-\(surface)")
            app.navigationBars.buttons.firstMatch.tap()
        }
        app.swipeUp()
        any(app, "control-approvals").waitTap()
        XCTAssertTrue(any(app, "approvals-answer").waitForExistence(timeout: 15))
        shot("control-3-approvals")
    }

    /// An ineligible device: the app asks Core anyway and shows Core's own rejection (the memory guard stays in Core).
    func testIneligibleDeviceShowsCoreRejection() {
        let app = openControl()
        let attention = app.descendants(matching: .any).matching(identifier: "attention-device").firstMatch
        guard attention.waitForExistence(timeout: 10) else {
            // Every device is eligible: run the pinned test and expect a receipt instead.
            any(app, "control-devices").waitTap(); app.cells.firstMatch.waitTap()
            any(app, "device-run-test").waitTap()
            XCTAssertTrue(app.buttons.containing(NSPredicate(format: "label BEGINSWITH 'Open latest receipt'")).firstMatch.waitForExistence(timeout: 60))
            shot("control-4-device-receipt"); return
        }
        attention.tap()
        any(app, "device-request-test").waitTap()
        XCTAssertTrue(any(app, "device-core-answer").waitForExistence(timeout: 30), "Core's answer is shown")
        shot("control-4-device-core-rejection")
    }

    /// A real chat turn through staging Core; the reply is labeled Core-local or Worker.
    func testAskMcClusterRealTurn() {
        let app = openControl()
        any(app, "control-ask").waitTap()
        app.buttons["New chat"].waitTap()
        any(app, "chat-input").waitTap()
        app.typeText("In one short sentence, what is McCluster?")
        any(app, "chat-send").tap()
        let labeled = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN {'route-core-local', 'route-worker'}")).firstMatch
        XCTAssertTrue(labeled.waitForExistence(timeout: 180), "The answer arrives and names its route")
        shot("control-5-chat-turn")
    }

    /// Analytics and approvals: real staging's answer and the labeled isolated-staging fixture data, side by side.
    func testAnalyticsAndApprovalDecision() {
        var reset = URLRequest(url: URL(string: "http://127.0.0.1:57673/__fixture/reset")!); reset.httpMethod = "POST"
        let done = expectation(description: "reset"); URLSession.shared.dataTask(with: reset) { _, _, _ in done.fulfill() }.resume(); wait(for: [done], timeout: 10)
        let app = openControl()
        app.swipeUp()
        any(app, "control-analytics").waitTap()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "fixture-data").firstMatch.waitForExistence(timeout: 20))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "route-answer").firstMatch.exists)
        shot("control-6-analytics")
        app.navigationBars.buttons.firstMatch.tap()
        any(app, "control-approvals").waitTap()
        any(app, "approve-ap-1").waitTap(20)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'approved'")).firstMatch.waitForExistence(timeout: 10))
        shot("control-7-approval-decided")
    }
}

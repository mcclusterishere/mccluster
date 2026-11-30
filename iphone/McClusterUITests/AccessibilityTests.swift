import XCTest

/// Apple's accessibility audit (VoiceOver labels, hit regions, contrast, Dynamic Type clipping) on each main screen,
/// plus the offline state for Equity Uprise. Run with CONTENT_SIZE=… for large-text screenshots.
final class AccessibilityTests: MCTestCase {
    override func setUp() { continueAfterFailure = true }

    private func audit(_ app: XCUIApplication, _ screen: String) {
        var issues: [String] = []
        do {
            try app.performAccessibilityAudit(for: [.sufficientElementDescription, .hitRegion, .contrast, .dynamicType, .textClipped]) { issue in
                let line = "\(screen): \(issue.auditType) · \(issue.compactDescription) · \(issue.element?.debugDescription.prefix(120) ?? "")"
                issues.append(line)
                // Report, don't fail, for system-owned elements (map tiles, tab bar internals).
                return issue.element == nil || issue.element?.elementType == .map
            }
        } catch { issues.append("\(screen): audit error \(error)") }
        let note = XCTAttachment(string: issues.isEmpty ? "\(screen): no issues" : issues.joined(separator: "\n"))
        note.name = "audit-\(screen)"; note.lifetime = .keepAlways; add(note)
        if let dir = ProcessInfo.processInfo.environment["SHOT_DIR"] {
            let prefix = ProcessInfo.processInfo.environment["SHOT_PREFIX"] ?? ""
            try? (issues.isEmpty ? "no issues\n" : issues.joined(separator: "\n") + "\n").write(toFile: "\(dir)/\(prefix)audit-\(screen).txt", atomically: true, encoding: .utf8)
        }
        shot("a11y-\(screen)")
    }

    func testAuditMainScreens() {
        let app = launchApp(["--tab", "m"])
        XCTAssertTrue(app.buttons["launch-world"].waitForExistence(timeout: 15))
        audit(app, "m")
        app.tabBars.buttons["Play"].tap()
        _ = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'album-'")).firstMatch.waitForExistence(timeout: 30)
        audit(app, "music")
        app.tabBars.buttons["World"].tap()
        _ = app.buttons.matching(identifier: "country-chip").firstMatch.waitForExistence(timeout: 30)
        audit(app, "world-globe")
        app.segmentedControls.buttons["Feed"].tap()
        audit(app, "world-feed")
        app.tabBars.buttons["Uprise"].tap()
        audit(app, "uprise")
    }

    func testAuditControl() {
        let app = launchApp(["--staging-sign-in", "--tab", "control"])
        XCTAssertTrue(app.descendants(matching: .any)["fleet-tiles"].waitForExistence(timeout: 30))
        audit(app, "control")
    }

    /// Equity Uprise when its service is unreachable: a clear offline message instead of a blank screen.
    func testUpriseOfflineState() {
        let offline = launchAppOffline()
        XCTAssertTrue(offline.staticTexts["Space unavailable"].waitForExistence(timeout: 25), "Shows the offline state")
        shot("state-uprise-offline")
    }

    private func launchAppOffline() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--eu-open-workspace", "nova-reign", "-eu.fixtureURL", "http://127.0.0.1:59999"]
        app.launch()
        return app
    }
}

import XCTest

/// Shared helpers for the McCluster UI tests. These drive the installed app with real taps in the simulator.
extension XCTestCase {
    /// Saves a full-screen PNG to SHOT_DIR (pass TEST_RUNNER_SHOT_DIR to xcodebuild) and attaches it to the result.
    func shot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["SHOT_DIR"], !dir.isEmpty {
            let device = ProcessInfo.processInfo.environment["SHOT_PREFIX"] ?? ""
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(device)\(name).png"))
        }
    }

    func launchApp(_ arguments: [String] = [], environment: [String: String] = [:]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments
        var env = environment
        if let size = ProcessInfo.processInfo.environment["CONTENT_SIZE"] { app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] }
        if let password = ProcessInfo.processInfo.environment["EU_FIXTURE_PASSWORD"] { env["EU_FIXTURE_PASSWORD"] = password }
        app.launchEnvironment = env
        app.launch()
        return app
    }
}

extension XCUIElement {
    @discardableResult
    func waitTap(_ timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(waitForExistence(timeout: timeout), "Missing \(self)", file: file, line: line)
        tap()
        return self
    }
}

/// Base class that keeps a screenshot of the screen whenever a test fails.
class MCTestCase: XCTestCase {
    override func tearDown() {
        if let run = testRun, run.totalFailureCount > 0 { shot("FAIL-\(name.components(separatedBy: " ").last?.dropLast() ?? "")") }
        super.tearDown()
    }
}

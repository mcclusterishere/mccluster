import XCTest

/// Public and member experience, driven with real taps.
final class PublicTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    /// Globe: heat by country → tap a country → its stories → pick one → one story card with the article link.
    func testGlobeHeatDrilldownAndStory() {
        let app = launchApp(["--tab", "world"])
        let chip = app.buttons.matching(identifier: "country-chip").firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 30), "Globe heat did not load")
        shot("world-1-globe-heat")
        chip.tap()
        let story = app.descendants(matching: .any).matching(identifier: "country-story").firstMatch
        XCTAssertTrue(story.waitForExistence(timeout: 10))
        shot("world-2-country-drilldown")
        story.tap()
        XCTAssertTrue(app.descendants(matching: .any)["story-title"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["read-story"].exists)
        shot("world-3-story-selected")
        app.buttons["globe-back"].tap()
        XCTAssertTrue(story.waitForExistence(timeout: 5), "Back returns to the country's stories")
        app.buttons["globe-back"].tap()
        XCTAssertTrue(chip.waitForExistence(timeout: 5), "Back again returns to the world overview")
        // Map annotations are real buttons too.
        let heatPin = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'heat-'")).firstMatch
        XCTAssertTrue(heatPin.exists, "Country heat markers are tappable")
        heatPin.tap()
        XCTAssertTrue(story.waitForExistence(timeout: 5))
        app.segmentedControls.buttons["Feed"].tap()
        shot("world-4-feed")
    }

    /// Music: featured → album → track plays → dock → full player → pause.
    func testAlbumToPlayer() {
        let app = launchApp(["--tab", "music"])
        let album = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'album-' AND identifier != 'album-play'")).firstMatch
        XCTAssertTrue(album.waitForExistence(timeout: 30), "Catalog did not load")
        shot("music-1-catalog")
        album.tap()
        app.buttons["album-play"].waitTap()
        let title = app.staticTexts["player-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 10), "Play opens the full player")
        sleep(3)
        shot("music-2-player")
        app.buttons["player-toggle"].tap()
        XCTAssertEqual(app.buttons["player-toggle"].label, "Play", "Tapping pauses")
        app.swipeDown(velocity: .fast)
        XCTAssertTrue(app.buttons["dock-open-player"].waitForExistence(timeout: 10), "Dock stays above the tab bar")
        shot("music-3-album-with-dock")
        app.buttons["dock-open-player"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "Dock reopens the player")
    }

    func testHomeLaunchTiles() {
        let app = launchApp(["--tab", "m"])
        app.buttons["launch-world"].waitTap()
        XCTAssertTrue(app.segmentedControls.buttons["Globe"].waitForExistence(timeout: 10))
        app.tabBars.buttons["M"].tap()
        app.buttons["launch-uprise"].waitTap()
        XCTAssertTrue(app.descendants(matching: .any)["fixture-badge"].waitForExistence(timeout: 10))
        app.tabBars.buttons["M"].tap()
        shot("m-home")
    }

    /// Member routes: signs in as the staging member and records each route's real answer.
    func testMemberRoutesShowRealAnswers() {
        let app = launchApp(["--tab", "world", "--world-feed"])
        app.buttons["member-check"].waitTap(30)
        let answered = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'HTTP' OR label CONTAINS 'Connected' OR label CONTAINS 'staging'")).firstMatch
        XCTAssertTrue(answered.waitForExistence(timeout: 20))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "member-fixture").firstMatch.waitForExistence(timeout: 10),
                      "Labeled isolated-staging fixture items appear below the real answers")
        shot("world-5-member-routes")
    }

    /// No connection: Music and World show a clear offline state with Try again instead of a blank screen.
    func testOfflineStates() {
        let app = launchApp(["--tab", "music", "--simulate-offline"])
        XCTAssertTrue(app.staticTexts["The catalog is offline"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["Try again"].exists)
        shot("state-music-offline")
        app.tabBars.buttons["World"].tap()
        XCTAssertTrue(app.staticTexts["World news is offline"].waitForExistence(timeout: 15))
        shot("state-world-offline")
    }
}

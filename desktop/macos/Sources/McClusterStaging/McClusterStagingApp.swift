import SwiftUI
import AppKit

struct McClusterStagingApp: App {
    @StateObject private var model = AppModel()

    init() {
        // A SwiftPM executable launched outside a bundle still needs a regular Dock presence.
        NSApplication.shared.setActivationPolicy(.regular)
    }

    var body: some Scene {
        WindowGroup("McCluster Staging") {
            RootView()
                .environmentObject(model)
                .frame(minWidth: 860, minHeight: 640)
                .onAppear { model.start(); NSApplication.shared.activate(ignoringOtherApps: true) }
        }
        .commands {
            CommandGroup(replacing: .newItem) {}
        }
    }
}

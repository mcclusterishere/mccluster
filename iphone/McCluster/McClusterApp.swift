import SwiftUI
import McClusterDesign
import McClusterPublic
import McClusterOwner
import McClusterKit

@main
struct McClusterApp: App {
    @StateObject private var store = OwnerStore(console: OwnerConsole())
    init() { MC.registerFonts(); MC.applyNavigationAppearance() }
    var body: some Scene {
        WindowGroup { AppShell(store: store).preferredColorScheme(.dark) }
    }
}

/// Launch options used only by automated checks (simulator screenshots). A person uses the buttons.
struct LaunchOptions {
    let arguments = CommandLine.arguments
    func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
    var tab: AppTab? { value("--tab").flatMap(AppTab.init(rawValue:)) }
    var ownerScreen: String? { value("--owner-screen") }
    var signIn: Bool { arguments.contains("--staging-sign-in") }
    var memberCheck: Bool { arguments.contains("--staging-member-check") }
    var chatMessage: String? { value("--chat-send") }
    var album: String? { value("--open-album") }
}

enum AppTab: String { case music, m, world, control }

struct AppShell: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    @ObservedObject private var nowPlaying = NowPlaying.shared
    @State private var tab: AppTab
    @State private var showAccount = false
    @State private var automationNote: String?
    private let launch = LaunchOptions()

    init(store: OwnerStore) {
        self.store = store; self.console = store.console
        _tab = State(initialValue: LaunchOptions().tab ?? .m)
    }

    var body: some View {
        TabView(selection: $tab) {
            Tab("Play", systemImage: "play.circle", value: AppTab.music) { stack { MusicView() } }
            Tab("M", systemImage: "m.circle.fill", value: AppTab.m) { stack { MHomeView() } }
            Tab("World", systemImage: "globe.americas", value: AppTab.world) { stack { WorldView() } }
            if console.session != nil {
                Tab("Control", systemImage: "square.grid.2x2", value: AppTab.control) {
                    stack {
                        if let screen = launch.ownerScreen { OwnerScreens.screen(screen, store: store) } else { OwnerRootView(store: store) }
                    }
                }
            }
        }
        .tint(MC.gold)
        .tabViewBottomAccessory(isEnabled: nowPlaying.track != nil) { NowPlayingDock() }
        .sheet(isPresented: $showAccount) {
            NavigationStack { OwnerRootView(store: store).toolbar { Button("Done") { showAccount = false } } }.presentationDetents([.large])
        }
        .onChange(of: console.session) { _, session in if session != nil { showAccount = false; if launch.tab == .control { tab = .control } } }
        .task { await automation() }
        .overlay(alignment: .bottom) {
            if let note = automationNote { Text(note).font(MC.body(10)).padding(6).background(.black.opacity(0.7)).foregroundStyle(MC.gold).padding(.bottom, 90).accessibilityIdentifier("automation-note") }
        }
    }

    private func stack<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        NavigationStack {
            content().toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { if console.session != nil { tab = .control } else { showAccount = true } } label: {
                        Image(systemName: console.session != nil ? "person.crop.circle.fill.badge.checkmark" : "person.crop.circle")
                    }.accessibilityLabel(console.session != nil ? "Owner account" : "Sign in")
                }
            }
        }
    }

    private func automation() async {
        store.console.loadEnvironment()
        if launch.memberCheck, let environment = console.environment {
            let member = StagingClient(environment: environment)
            do {
                _ = try await member.signIn(email: "member@staging.invalid")
                let owner = try await member.ownerStatus()
                do { _ = try await member.devices(); automationNote = "MEMBER CHECK FAILED: member listed devices" }
                catch { automationNote = "Member refused by Core (owner status \(owner)): \(error.localizedDescription)" }
            } catch { automationNote = "Member sign-in error: \(error.localizedDescription)" }
            print("MCCLUSTER_AUTOMATION", automationNote ?? "")
        }
        if launch.signIn { await console.signIn(); await store.refreshAll() }
        if let message = launch.chatMessage {
            let result = await OwnerScreens.sendFromLaunch(message, store: store)
            print("MCCLUSTER_AUTOMATION chat:", result)
        }
    }
}

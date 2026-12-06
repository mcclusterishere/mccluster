import SwiftUI
import McClusterDesign
import McClusterPublic
import McClusterOwner
import McClusterKit
import McClusterUprise

@main
struct McClusterApp: App {
    @StateObject private var store = OwnerStore(console: OwnerConsole())
    @StateObject private var uprise = UpriseStore()
    @StateObject private var experience = ExperienceStore()
    init() { MC.registerFonts(); MC.applyNavigationAppearance() }
    var body: some Scene {
        WindowGroup { AppShell(store: store, uprise: uprise, experience: experience).preferredColorScheme(.dark) }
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
    // Equity Uprise checks. The fixture password comes from the EU_FIXTURE_PASSWORD environment (SIMCTL_CHILD_…), never the build.
    var upriseURL: URL? { value("--eu-open-url").flatMap(URL.init(string:)) }
    var upriseSignIn: String? { value("--eu-sign-in") }
    var upriseWorkspace: String? { value("--eu-open-workspace") }
    var upriseSave: Bool { arguments.contains("--eu-save") }
    var upriseJoin: Bool { arguments.contains("--eu-join") }
    var upriseDiscovery: Bool { arguments.contains("--eu-discovery-on") }
}

enum AppTab: String { case music, m, world, uprise, control }

struct AppShell: View {
    @ObservedObject var store: OwnerStore
    @ObservedObject var console: OwnerConsole
    @ObservedObject var uprise: UpriseStore
    @ObservedObject var experience: ExperienceStore
    @ObservedObject private var nowPlaying = NowPlaying.shared
    @State private var tab: AppTab
    @State private var showAccount = false
    @State private var automationNote: String?
    private let launch = LaunchOptions()

    init(store: OwnerStore, uprise: UpriseStore, experience: ExperienceStore) {
        self.store = store; self.console = store.console; self.uprise = uprise; self.experience = experience
        _tab = State(initialValue: LaunchOptions().tab ?? .m)
    }

    var body: some View {
        TabView(selection: $tab) {
            // Each public section shows the native screens or the website page, as the owner set it in Control.
            Tab("Play", systemImage: "play.circle", value: AppTab.music) { chrome { stack { section(.play) { MusicView() } } } }
            Tab("M", systemImage: "m.circle.fill", value: AppTab.m) { chrome { stack { section(.home) { MHomeView { tab = AppTab(rawValue: $0) ?? .m } } } } }
            Tab("World", systemImage: "globe.americas", value: AppTab.world) { chrome { stack { section(.world) { WorldView() } } } }
            Tab("Uprise", systemImage: "person.2.crop.square.stack", value: AppTab.uprise) {
                chrome {
                    // An invite link always opens the native invite flow, whatever the setting, so no invite is lost.
                    if experience.mode(.uprise) == .web && uprise.invite == nil { stack { WebSectionView(section: .uprise, url: experience.webURL(.uprise)) } }
                    else { UpriseRootView(store: uprise).safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: barClearance).allowsHitTesting(false) } }
                }
            }
            if console.session != nil {
                Tab("Control", systemImage: "square.grid.2x2", value: AppTab.control) {
                    chrome {
                        stack {
                            if let screen = launch.ownerScreen { OwnerScreens.screen(screen, store: store) } else { OwnerRootView(store: store) }
                        }
                    }
                }
            }
        }
        .tint(MC.gold)
        // The website's bar, not the system tab bar: one pill in native and website mode alike (SiteBar.swift).
        .overlay(alignment: .bottom) { SiteBar(tab: $tab).ignoresSafeArea(.keyboard) }
        .sheet(isPresented: $nowPlaying.showPlayer) { PlayerView().presentationDragIndicator(.hidden) }
        .sheet(isPresented: $showAccount) {
            NavigationStack { OwnerRootView(store: store).toolbar { Button("Done") { showAccount = false } } }.presentationDetents([.large])
        }
        .onChange(of: console.session) { _, session in if session != nil { showAccount = false; if launch.tab == .control { tab = .control } } }
        .task { await automation() }
        .task { await experience.refresh() }   // the owner's native/web choice; runs beside the automation above
        .onOpenURL { url in if uprise.handle(url) { tab = .uprise } }
        .overlay(alignment: .bottom) {
            if let note = automationNote { Text(note).font(MC.body(10)).padding(6).background(.black.opacity(0.7)).foregroundStyle(MC.gold).padding(.bottom, 90).accessibilityIdentifier("automation-note") }
        }
    }

    /// Every tab hides the system tab bar and keeps its content clear of the floating site bar.
    private func chrome<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content().toolbar(.hidden, for: .tabBar)
    }

    /// Room for the floating site bar, applied inside each navigation stack, where screens lay out against it.
    private var barClearance: CGFloat { nowPlaying.track == nil ? 76 : 136 }

    @ViewBuilder private func section<Content: View>(_ which: AppSection, @ViewBuilder native: () -> Content) -> some View {
        if experience.mode(which) == .web { WebSectionView(section: which, url: experience.webURL(which)) } else { native() }
    }

    private func stack<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        NavigationStack {
            content()
                .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: barClearance).allowsHitTesting(false) }
                .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { if console.session != nil { tab = .control } else { showAccount = true } } label: {
                        Image(systemName: console.session != nil ? "person.crop.circle.fill.badge.checkmark" : "person.crop.circle")
                    }.accessibilityLabel(console.session != nil ? "Owner account" : "Sign in")
                }
            }
        }
    }

    private func upriseAutomation() async {
        if launch.arguments.contains("--eu-reset") { uprise.signOut(); uprise.clearInvite() }
        await uprise.bootstrap()
        if uprise.invite != nil, launch.tab == nil { tab = .uprise }   // an invite kept from a link opens where it left off
        if let url = launch.upriseURL, uprise.handle(url) { tab = .uprise }
        if let email = launch.upriseSignIn {
            let password = ProcessInfo.processInfo.environment["EU_FIXTURE_PASSWORD"] ?? ""
            try? await Task.sleep(for: .milliseconds(600))   // let the invite load so sign-in can finish joining
            await uprise.signIn(email: email, password: password)
        }
        if launch.upriseJoin { await uprise.accept() }
        if launch.upriseDiscovery { await uprise.setDiscovery(true) }
        if let slug = launch.upriseWorkspace { tab = .uprise; uprise.path = [slug] }
        if launch.upriseSave, let slug = uprise.path.last { await uprise.setSaved(slug, true) }
        print("MCCLUSTER_AUTOMATION uprise:", uprise.user?.email ?? "signed out", uprise.path, uprise.home?.savedArtists.map(\.slug) ?? [], uprise.error ?? "")
    }

    private func automation() async {
        await upriseAutomation()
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

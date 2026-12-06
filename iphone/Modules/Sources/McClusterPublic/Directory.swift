import SwiftUI
import McClusterDesign

/// Everything McCluster, as the native build plan stands (iphone/NATIVE-ROADMAP.md). Areas already in the app open
/// their tab; the rest say which phase brings them and can open the website in Safari, outside the app.
public struct PlatformArea: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let detail: String
    public let icon: String
    /// The app tab that shows it natively, when it is native.
    public let tab: String?
    /// The phase that builds it natively; nil when it is native now or stays on the website.
    public let phase: Int?
    public let webPath: String?
    public var isNative: Bool { tab != nil }
}

public enum PlatformDirectory {
    public static let groups: [(String, [PlatformArea])] = [
        ("Music", [
            .init(id: "listen", name: "Listen", detail: "Albums, singles and the player", icon: "play.circle.fill", tab: "music", phase: nil, webPath: "listen.html"),
            .init(id: "albums", name: "Albums, lyrics and comments", detail: "Synced lyrics, comments, the song test", icon: "text.quote", tab: nil, phase: 1, webPath: "album.html"),
            .init(id: "artists", name: "Artists and catalogue", detail: "Artist pages, credits, music videos", icon: "music.mic", tab: nil, phase: 1, webPath: "catalogue.html"),
            .init(id: "creator", name: "Creator Studio", detail: "Upload releases, stems and rights", icon: "waveform.badge.plus", tab: nil, phase: 1, webPath: "creator.html"),
        ]),
        ("World and community", [
            .init(id: "world", name: "World", detail: "News heat on the globe and the feed", icon: "globe.americas.fill", tab: "world", phase: nil, webPath: "world-news.html"),
            .init(id: "network", name: "The network", detail: "Feed, people, messages, groups, notifications", icon: "person.3.fill", tab: nil, phase: 2, webPath: "mnet.html"),
            .init(id: "create", name: "Post a video", detail: "Record, trim, caption, schedule", icon: "video.fill", tab: nil, phase: 2, webPath: "create.html"),
            .init(id: "front", name: "Front pages", detail: "Your own page: films, links, 360° room", icon: "rectangle.on.rectangle", tab: nil, phase: 2, webPath: "front-studio.html"),
        ]),
        ("Equity Uprise", [
            .init(id: "uprise", name: "Creator spaces and invites", detail: "Your artists, invites and creator space", icon: "person.2.crop.square.stack.fill", tab: "uprise", phase: nil, webPath: "equity-uprise.html"),
            .init(id: "missions", name: "Campaigns and missions", detail: "Act, claim bounties, receipts, the League", icon: "flag.checkered", tab: nil, phase: 3, webPath: "action/"),
            .init(id: "hq", name: "Equity Uprise HQ", detail: "Stations, the free diagnosis lab, cohort pilots", icon: "building.columns.fill", tab: nil, phase: 3, webPath: "hq/"),
            .init(id: "verify", name: "Identity verification", detail: "Verify your profile", icon: "checkmark.seal.fill", tab: nil, phase: 3, webPath: "identity-verify.html"),
            .init(id: "fbi", name: "FBI legit-check", detail: "File a kicks case, vote, see your cases", icon: "magnifyingglass", tab: nil, phase: 3, webPath: "fbi.html"),
        ]),
        ("Shop and services", [
            .init(id: "hire", name: "Hire McCluster", detail: "Photography, web builds, music services", icon: "briefcase.fill", tab: nil, phase: 4, webPath: "hire.html"),
            .init(id: "gallery", name: "Gallery and prints", detail: "Prints, files, films and the clothing drop", icon: "photo.on.rectangle", tab: nil, phase: 4, webPath: "gallery.html"),
            .init(id: "give", name: "Give", detail: "Donations and sponsorships", icon: "heart.fill", tab: nil, phase: 4, webPath: "give.html"),
            .init(id: "sites", name: "Creator websites", detail: "Design, preview and publish your site", icon: "safari.fill", tab: nil, phase: 4, webPath: "mccluster-platform.html"),
        ]),
        ("Games and 3D", [
            .init(id: "halo", name: "Hitman’s Halo", detail: "World · Missions · People · Intelligence", icon: "scope", tab: nil, phase: 6, webPath: "action-globe.html?explore=1&halo=1"),
            .init(id: "prim3", name: "PRIM3", detail: "Learning and tactics", icon: "graduationcap.fill", tab: nil, phase: 6, webPath: "prim3.html"),
            .init(id: "games", name: "Game Hub and City Arcade", detail: "Course mini games and McCluster City", icon: "gamecontroller.fill", tab: nil, phase: 6, webPath: "game-hub.html"),
        ]),
        ("More", [
            .init(id: "whip", name: "Whip", detail: "Rides and rentals (its own app)", icon: "car.fill", tab: nil, phase: nil, webPath: "whip.html"),
            .init(id: "corp", name: "McCluster Corp", detail: "About the company", icon: "building.2.fill", tab: nil, phase: nil, webPath: "mccluster-corp.html"),
            .init(id: "privacy", name: "Privacy", detail: "How McCluster handles your data", icon: "hand.raised.fill", tab: nil, phase: nil, webPath: "privacy.html"),
        ]),
    ]
}

/// The directory section on M.
struct DirectorySection: View {
    let openTab: (String) -> Void
    @Environment(\.openURL) private var openURL
    @State private var pending: PlatformArea?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("EVERYTHING MCCLUSTER").font(MC.ui(12, weight: .bold)).kerning(1.6).foregroundStyle(MC.gold)
            ForEach(PlatformDirectory.groups, id: \.0) { group in
                VStack(alignment: .leading, spacing: 8) {
                    Text(group.0).font(MC.body(15, weight: .bold)).foregroundStyle(MC.text).accessibilityAddTraits(.isHeader)
                    ForEach(group.1) { area in row(area) }
                }
            }
        }
        .confirmationDialog(pending?.name ?? "", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }), titleVisibility: .visible, presenting: pending) { area in
            if let path = area.webPath, let url = URL(string: path, relativeTo: PublicAPI.site)?.absoluteURL {
                Button("Open on mccluster.org") { openURL(url) }   // Safari, outside the app
            }
            Button("Not now", role: .cancel) {}
        } message: { area in
            Text(area.phase.map { "Coming to the app in phase \($0) of the native build. Until then it’s on the website." } ?? "This one lives on the website.")
        }
    }

    private func row(_ area: PlatformArea) -> some View {
        Button { if let tab = area.tab { openTab(tab) } else { pending = area } } label: {
            HStack(spacing: 12) {
                Image(systemName: area.icon).frame(width: 28).foregroundStyle(area.isNative ? MC.gold : MC.muted).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(area.name).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text)
                    Text(area.detail).font(MC.body(13)).foregroundStyle(MC.muted).lineLimit(2)
                }
                Spacer(minLength: 8)
                if area.isNative { Image(systemName: "chevron.right").foregroundStyle(MC.gold).accessibilityHidden(true) }
                else { MCPill(area.phase.map { "Phase \($0)" } ?? "Website", color: MC.muted) }
            }
            .padding(14).background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(area.isNative ? area.name : "\(area.name), \(area.phase.map { "coming in phase \($0)" } ?? "on the website")")
        .accessibilityIdentifier("area-\(area.id)")
    }
}

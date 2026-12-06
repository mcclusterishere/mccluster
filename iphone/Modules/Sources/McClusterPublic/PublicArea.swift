import SwiftUI
import AVFoundation
import MapKit
import McClusterDesign
import McClusterKit
#if canImport(SafariServices)
import SafariServices
#endif

/// The public site's anonymous contracts (verified at main 251dde77):
/// - GET https://api.mccluster.org/v1/world/news?limit=N  → { items: [{ id, title, url, domain, seen_at, place, lat, lon, country }], attribution }
/// - GET https://mccluster.org/data/albums.json             → { albums: [{ slug, name, tag, art, by, tracks: [{ title, credit, src, poster, seconds }] }] }
/// Member feed, live and missions need a signed-in member (401 anonymously) or the site's database client,
/// which this app does not embed.
public enum PublicAPI {
    public static let site = URL(string: "https://mccluster.org/")!
    public static let api = URL(string: "https://api.mccluster.org/")!
    static func get<T: Decodable>(_ url: URL, as type: T.Type) async throws -> T {
        // UI tests only: --simulate-offline makes every public read fail as if the phone had no connection.
        if CommandLine.arguments.contains("--simulate-offline") { throw URLError(.notConnectedToInternet) }
        var request = URLRequest(url: url); request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse, userInfo: [NSLocalizedDescriptionKey: "The site answered \((response as? HTTPURLResponse)?.statusCode ?? 0)."])
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
    /// Plain-language reason for a failed read (offline, timeout, server) instead of the raw system error.
    static func friendly(_ error: Error) -> String {
        switch (error as? URLError)?.code {
        case .notConnectedToInternet?, .networkConnectionLost?, .dataNotAllowed?: return "You're offline. Check Wi-Fi or cellular data, then try again."
        case .timedOut?: return "mccluster.org took too long to answer. Try again in a moment."
        case .cannotFindHost?, .cannotConnectToHost?, .dnsLookupFailed?: return "mccluster.org can't be reached right now."
        default: return error.localizedDescription
        }
    }
    static func asset(_ path: String?) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        if path.hasPrefix("http") { return URL(string: path) }
        return URL(string: path.hasPrefix("/") ? String(path.dropFirst()) : path, relativeTo: site)?.absoluteURL
    }
}

// MARK: - World

struct NewsItem: Decodable, Identifiable, Hashable {
    let id: String; let title: String; let url: String?; let domain: String?; let seen_at: String?; let place: String?; let country: String?
    let lat: Double?; let lon: Double?
    var coordinate: CLLocationCoordinate2D? {
        guard let lat, let lon, (-90...90).contains(lat), (-180...180).contains(lon) else { return nil }
        return CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }
}
struct NewsPage: Decodable { let items: [NewsItem]; let attribution: Attribution?; let next_before: String?; struct Attribution: Decodable, Hashable { let name: String; let url: String } }

@MainActor final class WorldModel: ObservableObject {
    @Published var items: [NewsItem] = []
    @Published var attribution: NewsPage.Attribution?
    @Published var error: String?
    @Published var loading = false
    /// The API serves at most 50 stories per page (`limit must be 1 to 50`); like the site, follow
    /// `next_before` for one more page so the heat map counts up to 100 stories.
    func load() async {
        loading = true; defer { loading = false }
        do {
            var all: [NewsItem] = [], cursor: String? = nil
            for _ in 0..<2 {
                var components = URLComponents(url: PublicAPI.api.appendingPathComponent("v1/world/news"), resolvingAgainstBaseURL: false)!
                components.queryItems = [URLQueryItem(name: "limit", value: "50")] + (cursor.map { [URLQueryItem(name: "before", value: $0)] } ?? [])
                let page = try await PublicAPI.get(components.url!, as: NewsPage.self)
                all += page.items; attribution = page.attribution ?? attribution
                guard let next = page.next_before, !next.isEmpty, !page.items.isEmpty else { break }
                cursor = next
            }
            var seen = Set<String>(); items = all.filter { seen.insert($0.id).inserted }; error = nil
        } catch { self.error = PublicAPI.friendly(error) }
    }
}

public struct WorldView: View {
    enum Mode: String, CaseIterable { case globe = "Globe", feed = "Feed" }
    @StateObject private var model = WorldModel()
    @State private var mode: Mode = CommandLine.arguments.contains("--world-feed") ? .feed : .globe
    @State private var opened: URL?
    public init() {}
    public var body: some View {
        ZStack(alignment: .top) {
            switch mode {
            case .globe: GlobeView(model: model, opened: $opened).ignoresSafeArea(edges: .top)
            case .feed: feed
            }
            header
        }
        .task { if model.items.isEmpty { await model.load() } }
        .mcPage()
        .toolbar(.hidden, for: .navigationBar)
        .sheet(item: $opened) { url in SafariSheet(url: url) }
    }

    /// Floating title and Globe/Feed switch over the full-bleed globe.
    private var header: some View {
        HStack(alignment: .center) {
            // The website's World headline, in its Playfair serif.
            Text("The world is your feed.").font(MC.serif(26)).foregroundStyle(MC.text).lineLimit(2).minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Picker("World view", selection: $mode.animation(MC.spring)) { ForEach(Mode.allCases, id: \.self) { Text($0.rawValue) } }
                .pickerStyle(.segmented).frame(maxWidth: 180)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background { if mode == .globe { LinearGradient(colors: [MC.page.opacity(0.85), .clear], startPoint: .top, endPoint: .bottom).ignoresSafeArea() } }
    }

    private var feed: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Color.clear.frame(height: 44)
                MemberFeedCard()
                Text("WORLD NEWS").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold).padding(.top, 6)
                if let error = model.error {
                    MCEmptyState(systemImage: "wifi.slash", "World news is offline", message: error) { Task { await model.load() } }
                } else if model.loading && model.items.isEmpty { MCSkeleton(rows: 4) }
                ForEach(model.items) { item in
                    Button { opened = item.url.flatMap(URL.init(string:)) } label: { NewsCard(item: item) }.buttonStyle(.plain)
                }
                if let attribution = model.attribution { Text("News locations from \(attribution.name).").font(MC.body(11)).foregroundStyle(MC.muted) }
            }.padding(16)
        }
        .refreshable { await model.load() }
    }
}

/// Members-only feed, live rooms and missions. Signs in with the staging member identity and shows exactly
/// what the backend answers for each member route (production needs a member session from the released auth client).
struct MemberFeedCard: View {
    @State private var results: [(String, Int, String)] = []
    @State private var fixtureItems: [(String, [String])] = []
    @State private var running = false
    @State private var note: String?
    private let routes = [("Feed", "v1/mnet/feed"), ("Live rooms", "v1/mnet/live"), ("Missions", "v1/mnet/missions")]
    var body: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack { Image(systemName: "person.2.fill").foregroundStyle(MC.gold); Text("Members").font(MC.body(16, weight: .bold)) }
                Text("Posts, live rooms and missions are for signed-in members.").font(MC.body(14)).foregroundStyle(MC.muted)
                ForEach(results, id: \.0) { name, status, message in
                    HStack(alignment: .top) {
                        Text(name).font(MC.body(13, weight: .bold)).frame(width: 82, alignment: .leading)
                        Text(status == 200 ? "Connected" : "\(status == 0 ? "No answer" : "HTTP \(status)") · \(message)").font(MC.body(12)).foregroundStyle(status == 200 ? MC.green : MC.muted)
                    }
                    .accessibilityElement(children: .combine)
                }
                if !fixtureItems.isEmpty {
                    Text("ISOLATED STAGING FIXTURE").font(MC.body(10, weight: .bold)).padding(.horizontal, 6).padding(.vertical, 2)
                        .background(MC.gold.opacity(0.2), in: Capsule()).foregroundStyle(MC.gold)
                    ForEach(fixtureItems, id: \.0) { name, titles in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(name.uppercased()).font(MC.body(11, weight: .bold)).foregroundStyle(MC.gold)
                            ForEach(titles, id: \.self) { Text("• \($0)").font(MC.body(13)) }
                        }
                        .accessibilityElement(children: .combine).accessibilityIdentifier("member-fixture")
                    }
                }
                if let note { Text(note).font(MC.body(12)).foregroundStyle(MC.muted) }
                Button(running ? "Checking…" : results.isEmpty ? "Sign in as staging member" : "Check again") { Task { await check() } }
                    .buttonStyle(.bordered).tint(MC.gold).disabled(running).accessibilityIdentifier("member-check")
            }
        }
        .task { if CommandLine.arguments.contains("--member-feed-check") { await check() } }
    }

    @MainActor private func check() async {
        running = true; defer { running = false }
        let console = OwnerConsole(); console.loadEnvironment()
        guard let environment = console.environment else { note = "No staging environment on this device. Needs: the staging state file from Hitman."; return }
        let member = StagingClient(environment: environment)
        do { _ = try await member.signIn(email: "member@staging.invalid") } catch { note = "Member sign-in failed: \(error.localizedDescription)"; return }
        var out: [(String, Int, String)] = []
        var fixture: [(String, [String])] = []
        for (name, path) in routes {
            let r = await member.probe(path); out.append((name, r.status, r.message))
            let f = await member.companion(path)
            if f.status == 200 { fixture.append((name, (f.json?["items"]?.arrayValue ?? []).compactMap { $0["title"]?.stringValue })) }
        }
        results = out; fixtureItems = fixture
        note = "Signed in as the real staging member. REAL STAGING lines are what isolated staging answers; fixture items come from the labeled companion. Production needs a member session from the released native auth client (PR #821)."
    }
}

struct NewsCard: View {
    let item: NewsItem
    var body: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 6) {
                Text(item.title).font(MC.body(16, weight: .medium)).foregroundStyle(MC.text).multilineTextAlignment(.leading)
                HStack(spacing: 6) {
                    if let place = item.place ?? item.country { MCPill(place, color: MC.gold) }
                    Text(item.domain ?? "").font(MC.body(12)).foregroundStyle(MC.muted)
                }
            }
        }
    }
}

/// One country's heat on the Globe (the site's js/heat-scale.js rule): level = half rank, half log size.
struct CountryHeat: Identifiable, Hashable {
    let id: String            // country code as the news API reports it
    let label: String
    let coordinate: CLLocationCoordinate2D
    let stories: [NewsItem]
    let level: Double         // 0.15...1
    static func == (a: CountryHeat, b: CountryHeat) -> Bool { a.id == b.id }
    func hash(into h: inout Hasher) { h.combine(id) }

    /// Deep red through orange to pale yellow, lightness rising with heat (site: World news ramp).
    var color: Color {
        let stops: [(Double, Double, Double)] = [(0.48, 0.05, 0.05), (0.80, 0.20, 0.08), (0.95, 0.50, 0.12), (0.99, 0.78, 0.36), (1.0, 0.95, 0.72)]
        let x = min(max(level, 0), 1) * Double(stops.count - 1)
        let i = min(Int(x), stops.count - 2), t = x - Double(i)
        let a = stops[i], b = stops[i + 1]
        return Color(red: a.0 + (b.0 - a.0) * t, green: a.1 + (b.1 - a.1) * t, blue: a.2 + (b.2 - a.2) * t)
    }

    static func build(_ items: [NewsItem]) -> [CountryHeat] {
        let groups = Dictionary(grouping: items.filter { $0.coordinate != nil }) { $0.country ?? "??" }
        let counts = groups.mapValues(\.count)
        let ranked = Set(counts.values).sorted()
        let maxLog = log(Double(counts.values.max() ?? 1) + 1)
        return groups.map { code, stories in
            let n = Double(stories.count)
            let rank = ranked.count > 1 ? Double(ranked.firstIndex(of: stories.count) ?? 0) / Double(ranked.count - 1) : 1
            let size = maxLog > 0 ? log(n + 1) / maxLog : 1
            let lat = stories.compactMap(\.lat).reduce(0, +) / n, lon = stories.compactMap(\.lon).reduce(0, +) / n
            let label = stories.first?.place?.split(separator: ",").last.map { $0.trimmingCharacters(in: .whitespaces) } ?? code
            return CountryHeat(id: code, label: label, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon),
                               stories: stories, level: max(0.15, 0.5 * rank + 0.5 * size))
        }.sorted { $0.stories.count > $1.stories.count }
    }
}

/// The interactive Globe, matching the website's World: news is shown as country heat (not a pin per story);
/// tapping a country drills into its stories; choosing a story places the one story pin and opens its card.
/// Drag to spin, pinch to zoom. A bottom panel carries the same steps for VoiceOver and one-handed use.
struct GlobeView: View {
    @ObservedObject var model: WorldModel
    @Binding var opened: URL?
    @State private var drill: CountryHeat?
    @State private var story: NewsItem?
    @State private var position: MapCameraPosition = .camera(MapCamera(centerCoordinate: CLLocationCoordinate2D(latitude: 25, longitude: -40), distance: 26_000_000))

    var body: some View {
        let heat = CountryHeat.build(model.items)
        ZStack(alignment: .bottom) {
            Map(position: $position) {
                ForEach(heat) { country in
                    MapCircle(center: country.coordinate, radius: 180_000 + 650_000 * country.level)
                        .foregroundStyle(country.color.opacity(drill == nil || drill == country ? 0.55 : 0.2)).stroke(country.color, lineWidth: 1)
                    Annotation(country.label, coordinate: country.coordinate, anchor: .center) {
                        Button { select(country) } label: {
                            Text("\(country.stories.count)").font(MC.body(12, weight: .bold)).foregroundStyle(MC.ink)
                                .frame(minWidth: 28, minHeight: 28).background(country.color, in: Circle())
                                .overlay(Circle().stroke(drill == country ? MC.text : .clear, lineWidth: 2))
                        }
                        .accessibilityLabel("\(country.label), \(country.stories.count) stories").accessibilityIdentifier("heat-\(country.id)")
                    }
                }
                if let story, let coordinate = story.coordinate {
                    Marker(story.place ?? "Story", systemImage: "newspaper.fill", coordinate: coordinate).tint(MC.gold)
                }
            }
            .mapStyle(.imagery(elevation: .realistic))
            .mapControls { }   // the floating header owns the top edge; pinch, two-finger tilt and rotate still work
            panel(heat)
                .padding(.horizontal, 10).padding(.bottom, 8)
                .animation(MC.spring, value: drill?.id)
                .animation(MC.spring, value: story?.id)
        }
        .onChange(of: model.items) { _, items in automate(CountryHeat.build(items)) }
        .onAppear { automate(heat) }
    }

    private func select(_ country: CountryHeat) {
        drill = country; story = nil
        withAnimation(.easeInOut(duration: 0.8)) { position = .camera(MapCamera(centerCoordinate: country.coordinate, distance: 9_000_000)) }
    }
    private func pick(_ item: NewsItem) {
        story = item
        if let c = item.coordinate { withAnimation(.easeInOut(duration: 0.8)) { position = .camera(MapCamera(centerCoordinate: c, distance: 5_000_000)) } }
    }
    private func back() {
        if story != nil { story = nil } else {
            drill = nil
            withAnimation(.easeInOut(duration: 0.8)) { position = .camera(MapCamera(centerCoordinate: CLLocationCoordinate2D(latitude: 25, longitude: -40), distance: 26_000_000)) }
        }
    }

    /// Overview (hottest countries) → country (its stories) → story (the card), one step at a time.
    @ViewBuilder private func panel(_ heat: [CountryHeat]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Capsule().fill(MC.muted.opacity(0.5)).frame(width: 36, height: 4).frame(maxWidth: .infinity).accessibilityHidden(true)
            if let story {
                HStack { backButton("Stories"); Spacer(); if let place = story.place { MCPill(place) } }
                Text(story.title).font(MC.body(18, weight: .bold)).foregroundStyle(MC.text).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("story-title")
                Text([story.domain, story.seen_at.map { String($0.prefix(10)) }].compactMap { $0 }.joined(separator: " · ")).font(MC.body(12)).foregroundStyle(MC.muted)
                if let url = story.url.flatMap(URL.init(string:)) {
                    Button("Read the story") { opened = url }.buttonStyle(MCPrimaryButtonStyle()).accessibilityIdentifier("read-story")
                }
            } else if let drill {
                HStack { backButton("World"); Spacer() }
                Text("\(drill.label.uppercased()) · \(drill.stories.count)").font(MC.display(24)).accessibilityAddTraits(.isHeader)
                ScrollView {
                    VStack(spacing: 6) {
                        ForEach(drill.stories) { item in
                            Button { pick(item) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title).font(MC.body(15, weight: .medium)).foregroundStyle(MC.text).multilineTextAlignment(.leading).lineLimit(3)
                                    Text([item.place, item.domain].compactMap { $0 }.joined(separator: " · ")).font(MC.body(12)).foregroundStyle(MC.muted).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                                .background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius))
                            }
                            .buttonStyle(.plain).accessibilityIdentifier("country-story")
                        }
                    }
                }
                .frame(maxHeight: 260)
            } else if let error = model.error {
                MCEmptyState(systemImage: "wifi.slash", "World news is offline", message: error) { Task { await model.load() } }
            } else if model.loading && model.items.isEmpty {
                Text("Loading world news…").font(MC.body(14, weight: .medium)); MCSkeleton(rows: 1)
            } else {
                Text("\(heat.count) countries · \(model.items.count) stories").font(MC.body(13, weight: .medium)).foregroundStyle(MC.muted)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(heat.prefix(12)) { country in
                            Button { select(country) } label: {
                                HStack(spacing: 6) {
                                    Circle().fill(country.color).frame(width: 10, height: 10)
                                    Text(country.label).font(MC.body(14, weight: .bold)).lineLimit(1)
                                    Text("\(country.stories.count)").font(MC.body(13)).foregroundStyle(MC.muted)
                                }
                                .padding(.horizontal, 12).padding(.vertical, 9).background(MC.surface2, in: Capsule())
                            }
                            .buttonStyle(.plain).accessibilityLabel("\(country.label), \(country.stories.count) stories").accessibilityIdentifier("country-chip")
                        }
                    }
                }
                if let attribution = model.attribution { Text("Heat by country, like the website. News locations from \(attribution.name).").font(MC.body(10)).foregroundStyle(MC.muted) }
            }
        }
        .padding(14)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(MC.line))
        .accessibilityElement(children: .contain)
    }

    private func backButton(_ title: String) -> some View {
        Button { back() } label: { Label(title, systemImage: "chevron.left").font(MC.body(14, weight: .bold)) }
            .foregroundStyle(MC.gold).accessibilityIdentifier("globe-back")
    }

    /// Automated screenshots only: --globe-drill-top opens the hottest country; --globe-select-first also picks its first story.
    private func automate(_ heat: [CountryHeat]) {
        let args = CommandLine.arguments
        guard let top = heat.first, drill == nil, story == nil else { return }
        if args.contains("--globe-drill-top") || args.contains("--globe-select-first") { select(top) }
        if args.contains("--globe-select-first"), let first = top.stories.first { pick(first) }
    }
}

// MARK: - Music

public struct Track: Decodable, Hashable, Identifiable { public let title: String; public let credit: String?; public let src: String?; public let poster: String?; public let seconds: Double?; public var id: String { (src ?? "") + title } }
public struct Album: Decodable, Hashable, Identifiable { public let slug: String; public let name: String?; public let tag: String?; public let art: String?; public let by: String?; public let tracks: [Track]; public var id: String { slug } }
struct Catalog: Decodable { let albums: [Album] }

/// The one player for the app's life, like the site's Now Playing owner.
@MainActor public final class NowPlaying: ObservableObject {
    public static let shared = NowPlaying()
    @Published public private(set) var track: Track?
    @Published public private(set) var album: Album?
    @Published public private(set) var isPlaying = false
    @Published public private(set) var elapsed: Double = 0
    @Published public private(set) var duration: Double = 0
    @Published public var showPlayer = false
    private let player = AVPlayer()
    private var queue: [Track] = []
    private var observer: Any?
    private var endObserver: NSObjectProtocol?

    init() {
        observer = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.elapsed = time.seconds.isFinite ? time.seconds : 0
                if let d = self.player.currentItem?.duration.seconds, d.isFinite, d > 0 { self.duration = d }
            }
        }
    }

    public func play(_ track: Track, in album: Album) {
        guard let url = PublicAPI.asset(track.src) else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        self.track = track; self.album = album; queue = album.tracks.filter { $0.src != nil }
        elapsed = 0; duration = track.seconds ?? 0
        let item = AVPlayerItem(url: url)
        player.replaceCurrentItem(with: item); player.play(); isPlaying = true
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.next() }
        }
    }
    public func toggle() { if isPlaying { player.pause() } else { player.play() }; isPlaying.toggle() }
    public func next() { step(1) }
    public func previous() { if elapsed > 3 { seek(to: 0) } else { step(-1) } }
    public func seek(to seconds: Double) { player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600)); elapsed = seconds }
    public var hasNext: Bool { track.flatMap { queue.firstIndex(of: $0) }.map { $0 + 1 < queue.count } ?? false }
    private func step(_ delta: Int) {
        guard let track, let album, let index = queue.firstIndex(of: track), queue.indices.contains(index + delta) else { return }
        play(queue[index + delta], in: album)
    }
}

func timeText(_ seconds: Double) -> String { let s = max(0, Int(seconds.isFinite ? seconds : 0)); return String(format: "%d:%02d", s / 60, s % 60) }

@MainActor final class MusicModel: ObservableObject {
    @Published var albums: [Album] = []
    @Published var error: String?
    @Published var loading = false
    func load() async {
        loading = true; defer { loading = false }
        do { albums = try await PublicAPI.get(URL(string: "data/albums.json", relativeTo: PublicAPI.site)!.absoluteURL, as: Catalog.self).albums.filter { !$0.tracks.isEmpty }; error = nil }
        catch { self.error = PublicAPI.friendly(error) }
    }
}

struct AlbumArt: View {
    let album: Album
    var radius: CGFloat = 14
    var body: some View {
        Color.clear.aspectRatio(1, contentMode: .fit)
            .overlay { AsyncImage(url: PublicAPI.asset(album.art)) { $0.resizable().scaledToFill() } placeholder: {
                ZStack { MC.surface2; Image(systemName: "music.note").font(.largeTitle).foregroundStyle(MC.muted) } } }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .accessibilityHidden(true)
    }
}

public struct MusicView: View {
    @StateObject private var model = MusicModel()
    @ObservedObject private var nowPlaying = NowPlaying.shared
    @State private var autoOpen: Album?
    @Environment(\.dynamicTypeSize) private var typeSize
    public init() {}
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                // The website's Listen page headline and line (listen.html).
                MCHero(eyebrow: "Music", "Listen now.", subtitle: "McCluster’s albums and independent creators, all in one player.")
                if let error = model.error {
                    MCEmptyState(systemImage: "wifi.slash", "The catalog is offline", message: error) { Task { await model.load() } }
                } else if model.loading && model.albums.isEmpty { MCSkeleton(rows: 3) }
                if let featured = model.albums.first {
                    NavigationLink(value: featured) {
                        HStack(spacing: 14) {
                            AlbumArt(album: featured, radius: 12).frame(width: 120)
                            VStack(alignment: .leading, spacing: 6) {
                                Text("FEATURED").font(MC.body(11, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                                Text(featured.name ?? featured.slug).font(MC.display(26)).foregroundStyle(MC.text).lineLimit(2).minimumScaleFactor(0.7)
                                Text(featured.tag ?? "\(featured.tracks.count) tracks").font(MC.body(13)).foregroundStyle(MC.muted).lineLimit(2)
                                Button { if let t = featured.tracks.first(where: { $0.src != nil }) { nowPlaying.play(t, in: featured) } } label: {
                                    Label("Play", systemImage: "play.fill").font(MC.body(14, weight: .bold)).padding(.horizontal, 14).padding(.vertical, 8)
                                        .background(MC.gold, in: Capsule()).foregroundStyle(MC.onAccent)
                                }.buttonStyle(.plain).accessibilityIdentifier("featured-play")
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(12).background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
                    }.buttonStyle(.plain)
                }
                if !model.albums.isEmpty { Text("ALL RELEASES").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold) }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 16) {
                    ForEach(model.albums) { album in
                        NavigationLink(value: album) {
                            VStack(alignment: .leading, spacing: 6) {
                                AlbumArt(album: album)
                                Text(album.name ?? album.slug).font(MC.body(15, weight: .bold)).foregroundStyle(MC.text).lineLimit(2)
                                Text(album.tag ?? "\(album.tracks.count) tracks").font(MC.body(12)).foregroundStyle(MC.muted).lineLimit(1)
                            }
                            .accessibilityElement(children: .combine)
                        }
                        .buttonStyle(.plain).accessibilityIdentifier("album-\(album.slug)")
                    }
                }
            }.padding(16)
        }
        .refreshable { await model.load() }
        .navigationDestination(for: Album.self) { AlbumView(album: $0) }
        .navigationDestination(item: $autoOpen) { AlbumView(album: $0) }
        .task {
            if model.albums.isEmpty { await model.load() }
            // Automated checks only: --open-album <slug> [--play-first] [--open-player].
            let args = CommandLine.arguments
            if let i = args.firstIndex(of: "--open-album"), args.indices.contains(i + 1), autoOpen == nil,
               let album = model.albums.first(where: { $0.slug == args[i + 1] }) {
                autoOpen = album
                if args.contains("--play-first"), let track = album.tracks.first(where: { $0.src != nil }) { NowPlaying.shared.play(track, in: album) }
                if args.contains("--open-player") { NowPlaying.shared.showPlayer = true }
            }
        }
        .mcPage()
        .toolbarTitleDisplayMode(.inline)
    }
}

struct AlbumView: View {
    let album: Album
    @ObservedObject private var nowPlaying = NowPlaying.shared
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                AlbumArt(album: album, radius: MC.radius).padding(.horizontal, 28).shadow(color: .black.opacity(0.5), radius: 24, y: 10)
                VStack(alignment: .leading, spacing: 4) {
                    Text((album.name ?? album.slug).uppercased()).font(MC.display(34)).foregroundStyle(MC.text).accessibilityAddTraits(.isHeader)
                    if let tag = album.tag { Text(tag).font(MC.body(14)).foregroundStyle(MC.gold) }
                    if let by = album.by { Text(by).font(MC.body(14)).foregroundStyle(MC.muted) }
                }
                HStack(spacing: 10) {
                    Button { if let t = album.tracks.first(where: { $0.src != nil }) { nowPlaying.play(t, in: album); nowPlaying.showPlayer = true } } label: {
                        Label("Play", systemImage: "play.fill")
                    }.buttonStyle(MCPrimaryButtonStyle()).accessibilityIdentifier("album-play")
                    Button { if let t = album.tracks.filter({ $0.src != nil }).randomElement() { nowPlaying.play(t, in: album); nowPlaying.showPlayer = true } } label: {
                        Label("Shuffle", systemImage: "shuffle").font(MC.body(16, weight: .bold)).frame(maxWidth: .infinity, minHeight: 50)
                            .background(MC.surface2, in: Capsule()).foregroundStyle(MC.text)
                    }.buttonStyle(.plain)
                }
                VStack(spacing: 0) {
                    ForEach(Array(album.tracks.enumerated()), id: \.element.id) { index, track in
                        let current = nowPlaying.track == track
                        Button { nowPlaying.play(track, in: album) } label: {
                            HStack(spacing: 12) {
                                Group {
                                    if current && nowPlaying.isPlaying { Image(systemName: "waveform").symbolEffect(.variableColor.iterative) }
                                    else { Text("\(index + 1)").font(MC.body(14, weight: .medium)) }
                                }.frame(width: 26).foregroundStyle(current ? MC.gold : MC.muted)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(track.title).font(MC.body(15, weight: .medium)).foregroundStyle(current ? MC.gold : MC.text).multilineTextAlignment(.leading)
                                    if let credit = track.credit { Text(credit).font(MC.body(12)).foregroundStyle(MC.muted).lineLimit(1) }
                                }
                                Spacer()
                                if let s = track.seconds { Text(timeText(s)).font(MC.body(12)).foregroundStyle(MC.muted) }
                            }
                            .padding(.vertical, 12).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).disabled(track.src == nil).accessibilityIdentifier("track-\(index)")
                        .accessibilityLabel("\(track.title)\(current && nowPlaying.isPlaying ? ", playing" : "")")
                        Divider().overlay(MC.line)
                    }
                }
            }
            .padding(16)
        }
        .mcPage()
        .navigationTitle(album.name ?? album.slug).navigationBarTitleDisplayMode(.inline)
    }
}

/// The compact Now Playing dock that sits above the bottom bar (site: installed-app music bar). Tap to open the player.
public struct NowPlayingDock: View {
    @ObservedObject private var nowPlaying = NowPlaying.shared
    public init() {}
    public var body: some View {
        if let track = nowPlaying.track {
            HStack(spacing: 10) {
                Button { nowPlaying.showPlayer = true } label: {
                    HStack(spacing: 10) {
                        if let album = nowPlaying.album { AlbumArt(album: album, radius: 6).frame(width: 34) } else { Image(systemName: "music.note").foregroundStyle(MC.gold) }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(track.title).font(MC.body(13, weight: .bold)).lineLimit(1)
                            Text(nowPlaying.album?.name ?? "").font(MC.body(11)).foregroundStyle(MC.muted).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel("Now playing: \(track.title). Open player").accessibilityIdentifier("dock-open-player")
                Button { nowPlaying.toggle() } label: { Image(systemName: nowPlaying.isPlaying ? "pause.fill" : "play.fill") }
                    .frame(width: 44, height: 44).accessibilityLabel(nowPlaying.isPlaying ? "Pause" : "Play")
                Button { nowPlaying.next() } label: { Image(systemName: "forward.fill") }.frame(width: 44, height: 44).accessibilityLabel("Next")
            }
            .padding(.horizontal, 12).foregroundStyle(MC.text)
        }
    }
}

/// Full-screen player: artwork, scrubber, previous / play / next.
public struct PlayerView: View {
    @ObservedObject private var nowPlaying = NowPlaying.shared
    @Environment(\.dismiss) private var dismiss
    @State private var scrub: Double?
    public init() {}
    public var body: some View {
        VStack(spacing: 22) {
            Capsule().fill(MC.muted.opacity(0.5)).frame(width: 40, height: 5).padding(.top, 8).accessibilityHidden(true)
            if let album = nowPlaying.album {
                AlbumArt(album: album, radius: 22).padding(.horizontal, 28)
                    .scaleEffect(nowPlaying.isPlaying ? 1 : 0.9).animation(MC.spring, value: nowPlaying.isPlaying)
                    .shadow(color: .black.opacity(0.6), radius: 30, y: 14)
            }
            VStack(spacing: 4) {
                Text(nowPlaying.track?.title ?? "Nothing playing").font(MC.body(22, weight: .bold)).multilineTextAlignment(.center).accessibilityIdentifier("player-title")
                Text(nowPlaying.album?.name ?? "").font(MC.body(15)).foregroundStyle(MC.gold)
            }
            VStack(spacing: 4) {
                Slider(value: Binding(get: { scrub ?? nowPlaying.elapsed }, set: { scrub = $0 }), in: 0...max(nowPlaying.duration, 1)) { editing in
                    if !editing, let scrub { nowPlaying.seek(to: scrub); self.scrub = nil }
                }
                .tint(MC.gold).accessibilityLabel("Position")
                HStack { Text(timeText(scrub ?? nowPlaying.elapsed)); Spacer(); Text("-" + timeText(max(0, nowPlaying.duration - (scrub ?? nowPlaying.elapsed)))) }
                    .font(MC.body(12)).foregroundStyle(MC.muted).monospacedDigit()
            }.padding(.horizontal, 24)
            HStack(spacing: 44) {
                Button { nowPlaying.previous() } label: { Image(systemName: "backward.fill").font(.title) }.accessibilityLabel("Previous")
                Button { nowPlaying.toggle() } label: {
                    Image(systemName: nowPlaying.isPlaying ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 72)).foregroundStyle(MC.gold)
                        .contentTransition(.symbolEffect(.replace))
                }.accessibilityLabel(nowPlaying.isPlaying ? "Pause" : "Play").accessibilityIdentifier("player-toggle")
                Button { nowPlaying.next() } label: { Image(systemName: "forward.fill").font(.title) }.accessibilityLabel("Next").disabled(!nowPlaying.hasNext)
            }
            .foregroundStyle(MC.text)
            Spacer()
        }
        .frame(maxWidth: .infinity)
        .background(LinearGradient(colors: [MC.surface2, MC.page], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .foregroundStyle(MC.text)
    }
}

// MARK: - M (home and product doors)

public struct MHomeView: View {
    @State private var opened: URL?
    let openTab: (String) -> Void
    @ObservedObject private var nowPlaying = NowPlaying.shared
    public init(openTab: @escaping (String) -> Void = { _ in }) { self.openTab = openTab }
    private let doors: [(String, String, String, String)] = [
        ("Hitman’s Halo", "World · Missions · People · Intelligence", "action-globe.html?explore=1&halo=1", "scope"),
        ("PRIM3", "Learning", "prim3.html", "graduationcap.fill"),
        ("Game Hub", "Course mini games", "game-hub.html", "gamecontroller.fill"),
        ("Whip", "Mobility", "whip.html", "car.fill"),
        ("WE Manufacture", "Manufacturing", "we-manufacture.html", "hammer.fill"),
        ("McCluster Corp", "About the company", "mccluster-corp.html", "building.2.fill"),
        ("Privacy", "How McCluster handles your data", "privacy.html", "hand.raised.fill"),
    ]
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MCHero(eyebrow: "Equity Uprise", "McCluster", subtitle: "Music, creators and the world, in one place.").padding(.top, 8)
                VStack(spacing: 10) {
                    launch("Listen", "Albums, singles and the player", "play.circle.fill", "music")
                    launch("World", "Live news heat on the globe", "globe.americas.fill", "world")
                    launch("Equity Uprise", "Your artists, invites and creator space", "person.2.crop.square.stack.fill", "uprise")
                }
                if let track = nowPlaying.track {
                    Button { nowPlaying.showPlayer = true } label: {
                        HStack { Image(systemName: "waveform").foregroundStyle(MC.gold); Text("Continue: \(track.title)").font(MC.body(14, weight: .bold)).lineLimit(1); Spacer(); Image(systemName: "chevron.right") }
                            .padding(14).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.radius))
                    }.buttonStyle(.plain)
                }
                Text("MORE FROM MCCLUSTER").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                ForEach(doors, id: \.0) { door in
                    Button { opened = URL(string: door.2, relativeTo: PublicAPI.site)?.absoluteURL } label: {
                        HStack(spacing: 12) {
                            Image(systemName: door.3).frame(width: 28).foregroundStyle(MC.gold).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(door.0).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text)
                                Text(door.1).font(MC.body(13)).foregroundStyle(MC.muted)
                            }
                            Spacer(); Image(systemName: "arrow.up.right").foregroundStyle(MC.muted).accessibilityHidden(true)
                        }
                        .padding(14).background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
                    }
                    .buttonStyle(.plain).accessibilityHint("Opens the website")
                }
                Text("These open the live website until they have a native screen.").font(MC.body(11)).foregroundStyle(MC.muted)
            }.padding(16)
        }
        .mcPage()
        .toolbarTitleDisplayMode(.inline)
        .sheet(item: $opened) { SafariSheet(url: $0) }
    }

    private func launch(_ title: String, _ subtitle: String, _ icon: String, _ tab: String) -> some View {
        Button { openTab(tab) } label: {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.system(size: 28)).foregroundStyle(MC.gold).frame(width: 40).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title.uppercased()).font(MC.display(22)).foregroundStyle(MC.text)
                    Text(subtitle).font(MC.body(13)).foregroundStyle(MC.muted)
                }
                Spacer(); Image(systemName: "chevron.right").foregroundStyle(MC.gold).accessibilityHidden(true)
            }
            .padding(16)
            .background(LinearGradient(colors: [MC.surface2, MC.surface], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(MC.gold.opacity(0.18)))
        }
        .buttonStyle(.plain).accessibilityIdentifier("launch-\(tab)")
    }
}

extension URL: @retroactive Identifiable { public var id: String { absoluteString } }

struct SafariSheet: View {
    let url: URL
    var body: some View {
        #if canImport(SafariServices) && os(iOS)
        SafariRepresentable(url: url).ignoresSafeArea()
        #else
        Link(url.absoluteString, destination: url)
        #endif
    }
}
#if canImport(SafariServices) && os(iOS)
struct SafariRepresentable: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
#endif

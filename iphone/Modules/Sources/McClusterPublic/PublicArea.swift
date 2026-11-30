import SwiftUI
import AVFoundation
import MapKit
import McClusterDesign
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
        var request = URLRequest(url: url); request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse, userInfo: [NSLocalizedDescriptionKey: "The site answered \((response as? HTTPURLResponse)?.statusCode ?? 0)."])
        }
        return try JSONDecoder().decode(T.self, from: data)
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
        } catch { self.error = error.localizedDescription }
    }
}

public struct WorldView: View {
    enum Mode: String, CaseIterable { case globe = "Globe", feed = "Feed" }
    @StateObject private var model = WorldModel()
    @State private var mode: Mode = CommandLine.arguments.contains("--world-feed") ? .feed : .globe
    @State private var opened: URL?
    public init() {}
    public var body: some View {
        VStack(spacing: 0) {
            MCSectionTitle("World", subtitle: mode == .globe ? "News heat by country. Tap a country, then a story." : nil)
                .padding(.horizontal, 16).padding(.top, 4)
            Picker("World view", selection: $mode) { ForEach(Mode.allCases, id: \.self) { Text($0.rawValue) } }
                .pickerStyle(.segmented).padding(.horizontal, 16).padding(.vertical, 8)
            switch mode {
            case .globe: GlobeView(model: model, opened: $opened)
            case .feed: feed
            }
        }
        .task { if model.items.isEmpty { await model.load() } }
        .mcPage()
        .toolbarTitleDisplayMode(.inline)
        .sheet(item: $opened) { url in SafariSheet(url: url) }
    }

    private var feed: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MCUnavailable("Member feed and missions", reason: "Posts, live rooms and open missions are shown to signed-in members. The public API answers 401 without a member session.",
                              dependency: "member sign-in for /v1/mnet/feed, or a public missions endpoint on api.mccluster.org")
                Text("WORLD NEWS").font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(MC.gold).padding(.top, 6)
                if let error = model.error { MCUnavailable("World news unavailable", reason: error, dependency: "GET api.mccluster.org/v1/world/news") }
                if model.loading && model.items.isEmpty { ProgressView().frame(maxWidth: .infinity) }
                ForEach(model.items) { item in
                    Button { opened = item.url.flatMap(URL.init(string:)) } label: { NewsCard(item: item) }.buttonStyle(.plain)
                }
                if let attribution = model.attribution { Text("News locations from \(attribution.name).").font(MC.body(11)).foregroundStyle(MC.muted) }
            }.padding(16)
        }
        .refreshable { await model.load() }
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
/// Drag to spin, pinch to zoom.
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
                        .foregroundStyle(country.color.opacity(0.55)).stroke(country.color, lineWidth: 1)
                    Annotation(country.label, coordinate: country.coordinate, anchor: .center) {
                        Button { drill = country; story = nil } label: {
                            Text("\(country.stories.count)").font(MC.body(12, weight: .bold)).foregroundStyle(MC.ink)
                                .frame(minWidth: 26, minHeight: 26).background(country.color, in: Circle())
                        }.accessibilityLabel("\(country.label), \(country.stories.count) stories")
                    }
                }
                if let story, let coordinate = story.coordinate {
                    Marker(story.place ?? "Story", systemImage: "newspaper.fill", coordinate: coordinate).tint(MC.gold)
                }
            }
            .mapStyle(.imagery(elevation: .realistic))
            .mapControls { MapCompass(); MapPitchToggle() }
            VStack(spacing: 8) {
                if let story {
                    Button { opened = story.url.flatMap(URL.init(string:)) } label: { NewsCard(item: story) }.buttonStyle(.plain)
                } else if let error = model.error {
                    MCUnavailable("World news unavailable", reason: error, dependency: "GET api.mccluster.org/v1/world/news")
                } else {
                    Text(model.loading && model.items.isEmpty ? "Loading world news…" : "\(heat.count) countries · \(model.items.count) stories · tap a country")
                        .font(MC.body(12, weight: .medium)).padding(.horizontal, 12).padding(.vertical, 6)
                        .background(MC.ink.opacity(0.75), in: Capsule()).foregroundStyle(MC.text)
                }
                if let attribution = model.attribution { Text("News locations from \(attribution.name)").font(MC.body(10)).foregroundStyle(MC.muted) }
            }
            .padding(.horizontal, 16).padding(.bottom, 96)
        }
        .sheet(item: $drill) { country in
            CountryStories(country: country) { picked in
                story = picked; drill = nil
                if let c = picked.coordinate { withAnimation { position = .camera(MapCamera(centerCoordinate: c, distance: 6_000_000)) } }
            }
            .presentationDetents([.medium, .large])
        }
        .onChange(of: model.items) { _, items in automate(CountryHeat.build(items)) }
        .onAppear { automate(heat) }
    }

    /// Automated screenshots only: --globe-drill-top opens the hottest country; --globe-select-first also picks its first story.
    private func automate(_ heat: [CountryHeat]) {
        let args = CommandLine.arguments
        guard let top = heat.first, drill == nil, story == nil else { return }
        if args.contains("--globe-select-first"), let first = top.stories.first {
            story = first; if let c = first.coordinate { position = .camera(MapCamera(centerCoordinate: c, distance: 6_000_000)) }
        } else if args.contains("--globe-drill-top") { drill = top }
    }
}

struct CountryStories: View {
    let country: CountryHeat
    let select: (NewsItem) -> Void
    var body: some View {
        NavigationStack {
            List(country.stories) { item in
                Button { select(item) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(item.title).font(MC.body(15, weight: .medium)).foregroundStyle(MC.text)
                        Text([item.place, item.domain].compactMap { $0 }.joined(separator: " · ")).font(MC.body(12)).foregroundStyle(MC.muted)
                    }
                }.listRowBackground(MC.surface)
            }
            .scrollContentBackground(.hidden).mcPage()
            .navigationTitle("\(country.label) · \(country.stories.count)").navigationBarTitleDisplayMode(.inline)
        }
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
    private let player = AVPlayer()
    private var queue: [Track] = []
    public func play(_ track: Track, in album: Album) {
        guard let url = PublicAPI.asset(track.src) else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        self.track = track; self.album = album; queue = album.tracks
        player.replaceCurrentItem(with: AVPlayerItem(url: url)); player.play(); isPlaying = true
    }
    public func toggle() { if isPlaying { player.pause() } else { player.play() }; isPlaying.toggle() }
    public func next() {
        guard let track, let album, let index = queue.firstIndex(of: track), queue.indices.contains(index + 1) else { return }
        play(queue[index + 1], in: album)
    }
}

@MainActor final class MusicModel: ObservableObject {
    @Published var albums: [Album] = []
    @Published var error: String?
    func load() async {
        do { albums = try await PublicAPI.get(URL(string: "data/albums.json", relativeTo: PublicAPI.site)!.absoluteURL, as: Catalog.self).albums.filter { !$0.tracks.isEmpty }; error = nil }
        catch { self.error = error.localizedDescription }
    }
}

public struct MusicView: View {
    @StateObject private var model = MusicModel()
    @State private var autoOpen: Album?
    public init() {}
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MCSectionTitle("Music", subtitle: "Albums and singles from the McCluster catalog.")
                if let error = model.error { MCUnavailable("Catalog unavailable", reason: error, dependency: "GET mccluster.org/data/albums.json") }
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                    ForEach(model.albums) { album in
                        NavigationLink(value: album) {
                            VStack(alignment: .leading, spacing: 6) {
                                // Fill a fixed square cell; the image never sizes the grid column.
                                Color.clear.aspectRatio(1, contentMode: .fit)
                                    .overlay { AsyncImage(url: PublicAPI.asset(album.art)) { $0.resizable().scaledToFill() } placeholder: { MC.surface2 } }
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                Text(album.name ?? album.slug).font(MC.body(15, weight: .bold)).foregroundStyle(MC.text).lineLimit(1)
                                Text(album.tag ?? "\(album.tracks.count) tracks").font(MC.body(12)).foregroundStyle(MC.muted).lineLimit(1)
                            }
                        }.buttonStyle(.plain)
                    }
                }
            }.padding(16)
        }
        .navigationDestination(for: Album.self) { AlbumView(album: $0) }
        .navigationDestination(item: $autoOpen) { AlbumView(album: $0) }
        .task {
            if model.albums.isEmpty { await model.load() }
            // Automated checks only: --open-album <slug> [--play-first].
            let args = CommandLine.arguments
            if let i = args.firstIndex(of: "--open-album"), args.indices.contains(i + 1), autoOpen == nil,
               let album = model.albums.first(where: { $0.slug == args[i + 1] }) {
                autoOpen = album
                if args.contains("--play-first"), let track = album.tracks.first(where: { $0.src != nil }) { NowPlaying.shared.play(track, in: album) }
            }
        }
        .mcPage()
    }
}

struct AlbumView: View {
    let album: Album
    @ObservedObject private var nowPlaying = NowPlaying.shared
    var body: some View {
        List {
            Section {
                AsyncImage(url: PublicAPI.asset(album.art)) { $0.resizable().scaledToFit() } placeholder: { MC.surface2.frame(height: 220) }
                    .clipShape(RoundedRectangle(cornerRadius: MC.radius, style: .continuous)).listRowBackground(Color.clear)
            }
            Section(album.by ?? "Tracks") {
                ForEach(album.tracks) { track in
                    Button { nowPlaying.play(track, in: album) } label: {
                        HStack {
                            Image(systemName: nowPlaying.track == track && nowPlaying.isPlaying ? "speaker.wave.2.fill" : "play.fill").foregroundStyle(MC.gold)
                            VStack(alignment: .leading) {
                                Text(track.title).font(MC.body(15, weight: .medium)).foregroundStyle(MC.text)
                                if let credit = track.credit { Text(credit).font(MC.body(12)).foregroundStyle(MC.muted) }
                            }
                            Spacer()
                            if let s = track.seconds { Text(String(format: "%d:%02d", Int(s) / 60, Int(s) % 60)).font(MC.body(12)).foregroundStyle(MC.muted) }
                        }
                    }.disabled(track.src == nil).listRowBackground(MC.surface)
                }
            }
        }
        .scrollContentBackground(.hidden).mcPage()
        .navigationTitle(album.name ?? album.slug).navigationBarTitleDisplayMode(.inline)
    }
}

/// The compact Now Playing dock that sits above the bottom bar (site: installed-app music bar).
public struct NowPlayingDock: View {
    @ObservedObject private var nowPlaying = NowPlaying.shared
    public init() {}
    public var body: some View {
        if let track = nowPlaying.track {
            HStack(spacing: 10) {
                Image(systemName: "music.note").foregroundStyle(MC.gold)
                VStack(alignment: .leading, spacing: 1) {
                    Text(track.title).font(MC.body(13, weight: .bold)).lineLimit(1)
                    Text(nowPlaying.album?.name ?? "").font(MC.body(11)).foregroundStyle(MC.muted).lineLimit(1)
                }
                Spacer()
                Button { nowPlaying.toggle() } label: { Image(systemName: nowPlaying.isPlaying ? "pause.fill" : "play.fill") }
                    .frame(width: 44, height: 44).accessibilityLabel(nowPlaying.isPlaying ? "Pause" : "Play")
                Button { nowPlaying.next() } label: { Image(systemName: "forward.fill") }.frame(width: 44, height: 44).accessibilityLabel("Next")
            }
            .padding(.horizontal, 14).padding(.vertical, 4)
            .background(MC.surface2, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.horizontal, 10).foregroundStyle(MC.text)
        }
    }
}

// MARK: - M (home and product doors)

public struct MHomeView: View {
    @State private var opened: URL?
    public init() {}
    private let doors: [(String, String, String)] = [
        ("Equity Uprise", "World, globe and the public feed", "index.html"),
        ("Hitman’s Halo", "World · Missions · People · Intelligence", "action-globe.html?explore=1&halo=1"),
        ("Music", "Listen on the web player", "listen.html"),
        ("PRIM3", "Learning", "prim3.html"),
        ("Game Hub", "Course mini games", "game-hub.html"),
        ("Whip", "Mobility", "whip.html"),
        ("WE Manufacture", "Manufacturing", "we-manufacture.html"),
        ("McCluster Corp", "About the company", "mccluster-corp.html"),
        ("Privacy", "How McCluster handles your data", "privacy.html"),
    ]
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("MCCLUSTER").font(MC.display(44)).foregroundStyle(MC.text)
                    Text("Equity Uprise. Music, missions and the world, in one place.").font(MC.body(16)).foregroundStyle(MC.muted)
                }.padding(.top, 8)
                Text("EXPLORE").font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(MC.gold)
                ForEach(doors, id: \.0) { door in
                    Button { opened = URL(string: door.2, relativeTo: PublicAPI.site)?.absoluteURL } label: {
                        MCCard {
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(door.0).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text)
                                    Text(door.1).font(MC.body(13)).foregroundStyle(MC.muted)
                                }
                                Spacer(); Image(systemName: "arrow.up.right").foregroundStyle(MC.gold)
                            }
                        }
                    }.buttonStyle(.plain)
                }
                Text("Pages without a native screen yet open the live site.").font(MC.body(11)).foregroundStyle(MC.muted)
            }.padding(16)
        }
        .mcPage()
        .sheet(item: $opened) { SafariSheet(url: $0) }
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

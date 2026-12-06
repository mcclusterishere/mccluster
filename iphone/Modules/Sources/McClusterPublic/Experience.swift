import SwiftUI
import McClusterDesign
#if canImport(WebKit)
import WebKit
#endif

/// Which experience each section of the app shows: the native screens, or that part of the website inside the app.
/// The owner sets it in Control › System › iPhone app (`GET /v1/app/experience`, owner-only `PATCH`;
/// docs/control-plane/APP-EXPERIENCE.md). The owner area (Control) is not a section: it is always native, so the
/// screen that switches back can never be switched away.
public enum AppSection: String, CaseIterable, Sendable { case play, home, world, uprise }
public enum ExperienceMode: String, Sendable { case native, web }

public struct ExperienceSettings: Codable, Equatable, Sendable {
    public var sections: [String: String]
    public var webURLs: [String: String]
    enum CodingKeys: String, CodingKey { case sections; case webURLs = "web_urls" }

    /// Native everywhere: what the app shows before the first answer, offline, or when the setting is not live.
    public static let native = ExperienceSettings(sections: [:], webURLs: [:])

    public func mode(_ section: AppSection) -> ExperienceMode { ExperienceMode(rawValue: sections[section.rawValue] ?? "") ?? .native }

    /// The page a section opens in web mode. Only https pages on the site's own host are accepted; anything else
    /// falls back to the built-in page for that section, so a bad answer can never point the app somewhere else.
    public func webURL(_ section: AppSection) -> URL {
        if let text = webURLs[section.rawValue], let url = URL(string: text), url.scheme == "https", url.host == PublicAPI.site.host { return url }
        return ExperienceSettings.defaultPage(section)
    }

    static func defaultPage(_ section: AppSection) -> URL {
        switch section {
        case .play: return PublicAPI.site.appendingPathComponent("listen.html")
        case .home: return PublicAPI.site.appendingPathComponent("index.html")   // the M front door; the root is the World
        case .world: return PublicAPI.site.appendingPathComponent("world-news.html")
        case .uprise: return PublicAPI.site.appendingPathComponent("equity-uprise.html")
        }
    }
}

/// Reads the owner's setting once when the app opens and keeps the last answer, so a launch without a connection
/// shows what the owner chose last time. Any failure keeps what is already shown; the first launch starts native.
@MainActor public final class ExperienceStore: ObservableObject {
    @Published public private(set) var settings: ExperienceSettings
    private let defaults: UserDefaults
    private static let key = "mccluster.experience.v1"

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        if let data = defaults.data(forKey: Self.key), let saved = try? JSONDecoder().decode(ExperienceSettings.self, from: data) { settings = saved }
        else { settings = .native }
        applyLaunchOverride()
    }

    public func mode(_ section: AppSection) -> ExperienceMode { settings.mode(section) }
    public func webURL(_ section: AppSection) -> URL { settings.webURL(section) }

    public func refresh() async {
        // UI tests pin the experience with launch options instead of the network.
        if CommandLine.arguments.contains("--experience-web") || CommandLine.arguments.contains("--experience-native") { return }
        guard let fetched = try? await PublicAPI.get(PublicAPI.api.appendingPathComponent("v1/app/experience"), as: ExperienceSettings.self) else { return }
        if let data = try? JSONEncoder().encode(fetched) { defaults.set(data, forKey: Self.key) }
        if fetched != settings { settings = fetched }
    }

    /// `--experience-web play,world` or `--experience-native` (automated checks only; a person uses Control).
    private func applyLaunchOverride() {
        let args = CommandLine.arguments
        if args.contains("--experience-native") { settings = .native; return }
        guard let i = args.firstIndex(of: "--experience-web"), args.indices.contains(i + 1) else { return }
        var sections = settings.sections
        for name in args[i + 1].split(separator: ",") where AppSection(rawValue: String(name)) != nil { sections[String(name)] = ExperienceMode.web.rawValue }
        settings = ExperienceSettings(sections: sections, webURLs: settings.webURLs)
    }
}

/// One section of the website inside the app. Pages on the site's own host stay here; any other link opens in Safari.
public struct WebSectionView: View {
    let section: AppSection
    let url: URL
    @State private var loading = true
    @State private var failure: String?
    @State private var reload = 0

    public init(section: AppSection, url: URL) { self.section = section; self.url = url }

    public var body: some View {
        ZStack {
            MC.page.ignoresSafeArea()
            #if canImport(WebKit) && os(iOS)
            SiteWebView(url: url, reload: reload, loading: $loading, failure: $failure)
                .id(url)
                .accessibilityIdentifier("web-section-\(section.rawValue)")
            #else
            Link(url.absoluteString, destination: url)
            #endif
            if let failure {
                VStack(spacing: 12) {
                    Text(failure).font(MC.body(15)).foregroundStyle(MC.text).multilineTextAlignment(.center)
                    Button("Try again") { self.failure = nil; loading = true; reload += 1 }.buttonStyle(.borderedProminent).tint(MC.gold)
                }
                .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity).background(MC.page)
                .accessibilityIdentifier("web-section-error")
            } else if loading {
                ProgressView().tint(MC.gold).accessibilityLabel("Loading")
            }
        }
    }
}

#if canImport(WebKit) && os(iOS)
struct SiteWebView: UIViewRepresentable {
    let url: URL
    let reload: Int
    @Binding var loading: Bool
    @Binding var failure: String?

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    /// mccluster.org and every host under it (www, matthew, ...): the site's own pages stay in the app.
    static func isMcCluster(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), let site = PublicAPI.site.host?.lowercased() else { return false }
        return host == site || host.hasSuffix("." + site)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // The site recognizes the app by this suffix and hides its own bottom bar (js/shell-boot.js); it grants nothing.
        configuration.applicationNameForUserAgent = "McClusterApp/1"
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        view.isOpaque = false
        view.backgroundColor = .clear
        view.load(URLRequest(url: url))
        context.coordinator.lastReload = reload
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        if context.coordinator.lastReload != reload { context.coordinator.lastReload = reload; view.load(URLRequest(url: url)) }
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: SiteWebView
        var lastReload = 0
        init(_ parent: SiteWebView) { self.parent = parent }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let target = action.request.url else { return .cancel }
            let scheme = target.scheme ?? ""
            if ["about", "blob", "data"].contains(scheme) { return .allow }
            // Frames inside a page (the World the site opens over its music, a map, a video) load as they do in Safari.
            // Blocking one strands the page: the site's World frame then says "World is taking longer to open".
            if let frame = action.targetFrame, !frame.isMainFrame { return ["https", "http"].contains(scheme) ? .allow : .cancel }
            // The page itself stays here on any McCluster host; another site, or a mail or phone link, opens in the system.
            if scheme == "https" && SiteWebView.isMcCluster(target), action.targetFrame != nil { return .allow }
            if scheme == "https" && SiteWebView.isMcCluster(target) { webView.load(URLRequest(url: target)); return .cancel }   // a new-window link to the site
            await UIApplication.shared.open(target)
            return .cancel
        }
        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { parent.loading = true }
        // The spinner goes as soon as the page starts to draw, not when its last image, globe tile or feed has arrived.
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { parent.loading = false; parent.failure = nil }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { parent.loading = false; parent.failure = nil }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
        private func fail(_ error: Error) {
            parent.loading = false
            let ns = error as NSError
            // Cancelled loads (a link handed to Safari, a tap before the last page finished) are not failures.
            if ns.code == NSURLErrorCancelled || (ns.domain == "WebKitErrorDomain" && ns.code == 102) { return }
            parent.failure = PublicAPI.friendly(error)
        }
    }
}
#endif

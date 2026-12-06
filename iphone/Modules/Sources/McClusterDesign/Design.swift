import SwiftUI
import CoreText
#if canImport(UIKit)
import UIKit
#endif

/// The McCluster site's visual language (mccluster.org, css/style.css :root): near-black ink, warm off-white text,
/// the ruby accent and its metal gradient, warm dark surfaces, 18 pt radius, Anton display, Archivo body, Manrope for
/// controls and Playfair Display for the World's serif headlines. The app and the website share one look.
public enum MC {
    /// Editable brand tokens, loaded from Resources/Brand.json (falls back to the site values if the file is missing).
    public struct Tokens: Decodable, Sendable {
        public struct Colors: Decodable, Sendable {
            public var ink, page, surface, surface2, text, accent, danger, success, warning: String
            /// Optional so an older Brand.json still loads: the metal gradient's ends and the text drawn on the accent.
            public var accentDeep, accentHot, onAccent: String?
        }
        public struct Fonts: Decodable, Sendable {
            public var display, body, bodyMedium, bodyBold: String
            /// Optional: Manrope for controls (chips, buttons, the bar) and Playfair Display for serif headlines.
            public var ui, uiSemiBold, uiBold, serif: String?
        }
        public struct Shape: Decodable, Sendable { public var radius, smallRadius, spacing: Double }
        public struct Motion: Decodable, Sendable { public var spring, damping: Double }
        public var name: String, colors: Colors, fonts: Fonts, shape: Shape, motion: Motion
        static let site = Tokens(name: "McCluster",
            colors: .init(ink: "#0a0807", page: "#050507", surface: "#141110", surface2: "#1c1816", text: "#f4efe6", accent: "#e5383b", danger: "#ff6a6c", success: "#4ac984", warning: "#f0a04b",
                          accentDeep: "#b3121b", accentHot: "#ff5a5c", onAccent: "#f4efe6"),
            fonts: .init(display: "Anton-Regular", body: "ArchivoSemiBold-Regular", bodyMedium: "ArchivoSemiBold-Medium", bodyBold: "ArchivoSemiBold-Bold",
                         ui: "ManropeExtraLight-Regular", uiSemiBold: "ManropeExtraLight-SemiBold", uiBold: "ManropeExtraLight-ExtraBold", serif: "PlayfairDisplay-Medium"),
            shape: .init(radius: 18, smallRadius: 12, spacing: 16), motion: .init(spring: 0.38, damping: 0.82))
    }
    public static let tokens: Tokens = {
        let url = Bundle.module.url(forResource: "Brand", withExtension: "json") ?? Bundle.module.url(forResource: "Brand", withExtension: "json", subdirectory: "Resources")
        return url.flatMap { try? JSONDecoder().decode(Tokens.self, from: Data(contentsOf: $0)) } ?? .site
    }()

    public static let ink = Color(hex: tokens.colors.ink)
    public static let page = Color(hex: tokens.colors.page)
    public static let surface = Color(hex: tokens.colors.surface)
    public static let surface2 = Color(hex: tokens.colors.surface2)
    public static let text = Color(hex: tokens.colors.text)
    public static let muted = Color(hex: tokens.colors.text).opacity(0.78)   // ≥4.5:1 on surfaces
    /// The brand accent: the site's ruby. (Named `gold` for the screens written before the app took the site's look.)
    public static let gold = Color(hex: tokens.colors.accent)
    public static let accent = gold
    public static let accentDeep = Color(hex: tokens.colors.accentDeep ?? "#b3121b")
    public static let accentHot = Color(hex: tokens.colors.accentHot ?? "#ff5a5c")
    /// Text and icons drawn on the accent (the site's --on-ruby).
    public static let onAccent = Color(hex: tokens.colors.onAccent ?? tokens.colors.text)
    /// The site's --metal: the active tab, the primary buttons.
    public static let metal = LinearGradient(stops: [.init(color: accentHot, location: 0), .init(color: gold, location: 0.34),
                                                     .init(color: accentDeep, location: 0.58), .init(color: accentHot, location: 1)],
                                             startPoint: UnitPoint(x: 0.25, y: 0), endPoint: UnitPoint(x: 0.75, y: 1))
    public static let ruby = Color(hex: tokens.colors.danger)
    public static let green = Color(hex: tokens.colors.success)
    public static let amber = Color(hex: tokens.colors.warning)
    public static let line = Color.white.opacity(0.09)
    public static let radius = CGFloat(tokens.shape.radius)
    public static let smallRadius = CGFloat(tokens.shape.smallRadius)
    public static let spacing = CGFloat(tokens.shape.spacing)
    public static let spring = Animation.spring(response: tokens.motion.spring, dampingFraction: tokens.motion.damping)

    public static func display(_ size: CGFloat) -> Font { .custom(tokens.fonts.display, size: size, relativeTo: .largeTitle) }
    public static func body(_ size: CGFloat = 16, weight: Font.Weight = .regular) -> Font {
        // PostScript names inside the repo's Archivo files (native/assets/fonts) are the SemiBold family's.
        let name = weight == .bold || weight == .semibold || weight == .heavy ? tokens.fonts.bodyBold : weight == .medium ? tokens.fonts.bodyMedium : tokens.fonts.body
        // Scale with the closest text style so small labels grow as much as body text does under Dynamic Type.
        let style: Font.TextStyle = size <= 11 ? .caption2 : size <= 12 ? .caption : size <= 13 ? .footnote : size <= 15 ? .subheadline : size <= 17 ? .body : size <= 22 ? .title3 : .title2
        return .custom(name, size: size, relativeTo: style)
    }

    /// Manrope, the site's control type (chips, buttons, the bar). Falls back to Archivo if Manrope is not bundled.
    public static func ui(_ size: CGFloat = 15, weight: Font.Weight = .semibold) -> Font {
        let fonts = tokens.fonts
        let name = weight == .bold || weight == .heavy || weight == .black ? fonts.uiBold : weight == .semibold || weight == .medium ? fonts.uiSemiBold : fonts.ui
        guard let name else { return body(size, weight: weight) }
        return .custom(name, size: size, relativeTo: size <= 13 ? .footnote : size <= 17 ? .body : .title3)
    }
    /// Playfair Display, the site's serif headlines (the World's "The world is your feed.").
    public static func serif(_ size: CGFloat) -> Font {
        guard let name = tokens.fonts.serif else { return display(size) }
        return .custom(name, size: size, relativeTo: .largeTitle)
    }

    /// The site's M coin (assets/img/m-mark.png), the middle of the bar.
    public static var mCoin: Image {
        #if canImport(UIKit)
        if let image = UIImage(named: "m-mark", in: .module, with: nil) { return Image(uiImage: image) }
        #endif
        return Image(systemName: "m.circle.fill")
    }

    /// Registers the bundled fonts once (no Info.plist entry needed).
    @MainActor public static func registerFonts() {
        guard !registered else { return }
        registered = true
        for name in ["Anton", "Archivo-Regular", "Archivo-Medium", "Archivo-Bold", "Manrope-Regular", "Manrope-SemiBold", "Manrope-ExtraBold", "PlayfairDisplay-Medium"] {
            if let url = Bundle.module.url(forResource: name, withExtension: "ttf") ?? Bundle.module.url(forResource: name, withExtension: "ttf", subdirectory: "Resources") {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
    }
    @MainActor private static var registered = false

    /// Navigation titles in the site's type: Anton for large titles, Archivo for inline titles.
    @MainActor public static func applyNavigationAppearance() {
        #if canImport(UIKit)
        let text = UIColor(red: 244/255, green: 239/255, blue: 230/255, alpha: 1)
        let appearance = UINavigationBar.appearance()
        if let anton = UIFont(name: "Anton-Regular", size: 34) { appearance.largeTitleTextAttributes = [.font: anton, .foregroundColor: text] }
        if let archivo = UIFont(name: "ArchivoSemiBold-Bold", size: 17) { appearance.titleTextAttributes = [.font: archivo, .foregroundColor: text] }
        #endif
    }
}

/// A card in the site's style.
public struct MCCard<Content: View>: View {
    let content: Content
    public init(@ViewBuilder _ content: () -> Content) { self.content = content() }
    public var body: some View {
        content
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(MC.line))
    }
}

public struct MCPill: View {
    let text: String, color: Color
    public init(_ text: String, color: Color = MC.gold) { self.text = text; self.color = color }
    public var body: some View {
        Text(text.uppercased()).font(MC.ui(11, weight: .bold)).kerning(0.6)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .foregroundStyle(color).background(color.opacity(0.14), in: Capsule())
    }
}

public struct MCSectionTitle: View {
    let title: String, subtitle: String?
    public init(_ title: String, subtitle: String? = nil) { self.title = title; self.subtitle = subtitle }
    public var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title.uppercased()).font(MC.display(30)).foregroundStyle(MC.text)
            if let subtitle { Text(subtitle).font(MC.body(14)).foregroundStyle(MC.muted) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Honest "not available" state that names the missing dependency.
public struct MCUnavailable: View {
    let title: String, reason: String, dependency: String?
    public init(_ title: String, reason: String, dependency: String? = nil) { self.title = title; self.reason = reason; self.dependency = dependency }
    public var body: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack { Image(systemName: "pause.circle").foregroundStyle(MC.gold); Text(title).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text) }
                Text(reason).font(MC.body(14)).foregroundStyle(MC.muted)
                if let dependency { Text("Needs: \(dependency)").font(MC.body(12, weight: .medium)).foregroundStyle(MC.gold) }
            }
        }
    }
}

public extension View {
    /// The site's dark page.
    func mcPage() -> some View {
        self.background(MC.page.ignoresSafeArea()).foregroundStyle(MC.text).tint(MC.gold)
    }
}

public extension Color {
    /// #RRGGBB → Color (used for brand tokens and creator brands).
    init(hex: String) {
        let value = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
        self.init(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
    }
}

/// Big type-led header used at the top of each main screen.
public struct MCHero<Accessory: View>: View {
    let eyebrow: String?, title: String, subtitle: String?
    let accessory: Accessory
    public init(eyebrow: String? = nil, _ title: String, subtitle: String? = nil, @ViewBuilder accessory: () -> Accessory = { EmptyView() }) {
        self.eyebrow = eyebrow; self.title = title; self.subtitle = subtitle; self.accessory = accessory()
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let eyebrow { Text(eyebrow.uppercased()).font(MC.ui(12, weight: .bold)).kerning(1.6).foregroundStyle(MC.gold) }
            Text(title.uppercased()).font(MC.display(40)).foregroundStyle(MC.text).minimumScaleFactor(0.6).lineLimit(2)
                .accessibilityAddTraits(.isHeader)
            if let subtitle { Text(subtitle).font(MC.body(15)).foregroundStyle(MC.muted) }
            accessory
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A compact number tile for dashboards.
public struct MCStatTile: View {
    let label: String, value: String, tint: Color, systemImage: String
    public init(_ label: String, value: String, tint: Color = MC.gold, systemImage: String) { self.label = label; self.value = value; self.tint = tint; self.systemImage = systemImage }
    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: systemImage).font(.headline).foregroundStyle(tint)
            Text(value).font(MC.display(30)).foregroundStyle(MC.text).contentTransition(.numericText())
            Text(label).font(MC.body(12, weight: .medium)).foregroundStyle(MC.muted).lineLimit(2)
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(tint.opacity(0.25)))
        .accessibilityElement(children: .ignore).accessibilityLabel("\(label): \(value)")
    }
}

/// Primary call-to-action button in the brand accent, as the site's red Join button: cream Manrope on ruby.
public struct MCPrimaryButtonStyle: ButtonStyle {
    var tint: Color, foreground: Color
    public init(tint: Color = MC.gold, foreground: Color = MC.onAccent) { self.tint = tint; self.foreground = foreground }
    public func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(MC.ui(16, weight: .bold)).foregroundStyle(foreground)
            .frame(maxWidth: .infinity, minHeight: 50).padding(.horizontal, 16)
            .background(tint.opacity(configuration.isPressed ? 0.75 : 1), in: Capsule())
            .scaleEffect(configuration.isPressed ? 0.98 : 1).animation(MC.spring, value: configuration.isPressed)
    }
}

/// Loading placeholder rows that shimmer gently (reduced-motion aware).
public struct MCSkeleton: View {
    let rows: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false
    public init(rows: Int = 3) { self.rows = rows }
    public var body: some View {
        VStack(spacing: 10) {
            ForEach(0..<rows, id: \.self) { _ in RoundedRectangle(cornerRadius: MC.radius).fill(MC.surface2).frame(height: 72) }
        }
        .opacity(pulse ? 0.55 : 1)
        .onAppear { if !reduceMotion { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { pulse = true } } }
        .accessibilityElement(children: .ignore).accessibilityLabel("Loading")
    }
}

/// Empty or offline state with an optional retry.
public struct MCEmptyState: View {
    let systemImage: String, title: String, message: String, retry: (() -> Void)?
    public init(systemImage: String, _ title: String, message: String, retry: (() -> Void)? = nil) {
        self.systemImage = systemImage; self.title = title; self.message = message; self.retry = retry
    }
    public var body: some View {
        VStack(spacing: 10) {
            Image(systemName: systemImage).font(.system(size: 34)).foregroundStyle(MC.gold).accessibilityHidden(true)
            Text(title).font(MC.body(17, weight: .bold)).multilineTextAlignment(.center)
            Text(message).font(MC.body(14)).foregroundStyle(MC.muted).multilineTextAlignment(.center)
            if let retry { Button("Try again", action: retry).buttonStyle(.bordered).tint(MC.gold) }
        }
        .padding(24).frame(maxWidth: .infinity)
        .background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

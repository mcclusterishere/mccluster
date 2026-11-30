import SwiftUI
import CoreText
#if canImport(UIKit)
import UIKit
#endif

/// The McCluster site's visual language (mccluster.org at main 251dde77): near-black ink, warm off-white text,
/// McCluster gold, warm dark surfaces, ruby for errors, 18 pt radius, Archivo body and Anton display type.
public enum MC {
    public static let ink = Color(red: 10/255, green: 8/255, blue: 7/255)          // --ink #0a0807
    public static let page = Color(red: 5/255, green: 5/255, blue: 7/255)          // body #050507
    public static let surface = Color(red: 20/255, green: 17/255, blue: 16/255)    // --mcc-surface #141110
    public static let surface2 = Color(red: 28/255, green: 24/255, blue: 22/255)   // --mcc-surface-2 #1c1816
    public static let text = Color(red: 244/255, green: 239/255, blue: 230/255)    // --cs-text #f4efe6
    public static let muted = Color(red: 244/255, green: 239/255, blue: 230/255).opacity(0.62)
    public static let gold = Color(red: 232/255, green: 200/255, blue: 119/255)    // --mcc-gold #e8c877
    public static let ruby = Color(red: 230/255, green: 62/255, blue: 65/255)      // --ruby-text #e63e41
    public static let green = Color(red: 74/255, green: 201/255, blue: 132/255)
    public static let line = Color.white.opacity(0.09)
    public static let radius: CGFloat = 18                                          // --mcc-radius

    public static func display(_ size: CGFloat) -> Font { .custom("Anton-Regular", size: size, relativeTo: .largeTitle) }
    public static func body(_ size: CGFloat = 16, weight: Font.Weight = .regular) -> Font {
        // PostScript names inside the repo's Archivo files (native/assets/fonts) are the SemiBold family's.
        let name = weight == .bold || weight == .semibold ? "ArchivoSemiBold-Bold" : weight == .medium ? "ArchivoSemiBold-Medium" : "ArchivoSemiBold-Regular"
        return .custom(name, size: size, relativeTo: .body)
    }

    /// Registers the bundled fonts once (no Info.plist entry needed).
    @MainActor public static func registerFonts() {
        guard !registered else { return }
        registered = true
        for name in ["Anton", "Archivo-Regular", "Archivo-Medium", "Archivo-Bold"] {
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
        Text(text.uppercased()).font(MC.body(11, weight: .bold)).tracking(0.6)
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

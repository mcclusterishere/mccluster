import SwiftUI
import McClusterDesign
import McClusterPublic

/// The website's bottom bar (css/style.css `.appbar`), in the app: one floating glass pill with Play, the M coin and
/// the World, 54 pt circles, the active tab in the site's red metal. It replaces the system tab bar so the native
/// screens and the website pages share one bar. Uprise opens from M (its launch tile) and from invite links;
/// Control opens from the account button, as before.
struct SiteBar: View {
    @Binding var tab: AppTab
    @ObservedObject private var nowPlaying = NowPlaying.shared

    var body: some View {
        VStack(spacing: 8) {
            if nowPlaying.track != nil {
                NowPlayingDock()
                    .frame(height: 52)
                    .background(glass, in: Capsule())
                    .background(.ultraThinMaterial, in: Capsule())   // blur behind, tint on top
                    .overlay(Capsule().stroke(Color.white.opacity(0.12)))
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            HStack(spacing: 5) {
                item(.music, label: "Play", id: "bar-play") { Image(systemName: nowPlaying.isPlaying ? "waveform" : "play.fill").font(.system(size: 20, weight: .semibold)) }
                item(.m, label: "Home", id: "bar-home") { MC.mCoin.resizable().scaledToFit().frame(width: 30, height: 30) }
                item(.world, label: "World", id: "bar-world") { Image(systemName: "globe").font(.system(size: 22, weight: .regular)) }
            }
            .padding(7)
            // the site's tinted glass over backdrop-filter: blur(22px) (a later background draws behind)
            .background(glass, in: Capsule())
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(LinearGradient(colors: [Color.white.opacity(0.14), .clear], startPoint: .top, endPoint: .bottom), lineWidth: 1))
            .shadow(color: .black.opacity(0.85), radius: 25, y: 18)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("site-bar")
        }
        .padding(.bottom, 6)
        .animation(MC.spring, value: nowPlaying.track?.title)
    }

    /// rgba(34,28,23,.82) → rgba(16,13,11,.86) over a blur, as the site draws it.
    private var glass: some ShapeStyle {
        LinearGradient(colors: [Color(red: 34/255, green: 28/255, blue: 23/255).opacity(0.82), Color(red: 16/255, green: 13/255, blue: 11/255).opacity(0.86)],
                       startPoint: .top, endPoint: .bottom)
    }

    private func item<Icon: View>(_ target: AppTab, label: String, id: String, @ViewBuilder icon: () -> Icon) -> some View {
        let here = tab == target
        return Button {
            // Play again on Play opens the player when a song is loaded, as the site's Music tab does.
            if here, target == .music, nowPlaying.track != nil { nowPlaying.showPlayer = true } else { tab = target }
        } label: {
            icon()
                .foregroundStyle(here && target != .m ? Color.white : MC.text)
                .frame(width: 54, height: 54)
                .background {
                    if here && target == .m {
                        Circle().fill(Color.white.opacity(0.15)).overlay(Circle().stroke(Color.white.opacity(0.2), lineWidth: 0.5))
                    } else if here {
                        Circle().fill(MC.metal)
                            .overlay(Circle().strokeBorder(LinearGradient(colors: [Color.white.opacity(0.6), .clear], startPoint: .top, endPoint: .center), lineWidth: 1))
                            .shadow(color: MC.gold.opacity(0.6), radius: 13, y: 10)
                    }
                }
                .contentShape(Circle())
        }
        .buttonStyle(BarPress())
        .accessibilityLabel(label)
        .accessibilityAddTraits(here ? .isSelected : [])
        .accessibilityIdentifier(id)
    }
}

/// The site's tap feedback: the tab shrinks to 92 % while pressed.
private struct BarPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.92 : 1).animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

import SwiftUI
import McClusterDesign
#if canImport(UIKit)
import UIKit
#endif

/// Clear label on every Equity Uprise screen while it runs against staging.
struct FixtureBadge: View {
    let fixture: Bool
    var body: some View {
        Label(fixture ? "STAGING FIXTURE · not production" : "PRIVATE STAGING · verified account", systemImage: "testtube.2")
            .font(MC.body(11, weight: .bold)).kerning(0.5)
            .padding(.horizontal, 9).padding(.vertical, 4)
            .foregroundStyle(MC.onAccent).background(MC.gold, in: Capsule())
            .accessibilityIdentifier("fixture-badge")
    }
}

/// The Equity Uprise tab: an invite in progress first, then a landing page and sign-in, or the visitor's own home.
public struct UpriseRootView: View {
    @ObservedObject var store: UpriseStore
    public init(store: UpriseStore) { self.store = store }

    public var body: some View {
        NavigationStack(path: $store.path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    FixtureBadge(fixture: store.fixtureMode)
                    if let error = store.error {
                        Label(error, systemImage: "exclamationmark.triangle.fill").font(MC.body(13)).foregroundStyle(MC.ruby)
                            .accessibilityIdentifier("uprise-error")
                    }
                    if let invite = store.invite {
                        InviteProgress(step: inviteStep(invite), failed: !["valid", "used", nil].contains(invite.info?.state))
                        InviteCard(store: store, invite: invite)
                        if !store.signedIn { SignInCard(store: store, reason: "Sign in to join. You'll land in the artist's space.") }
                    } else if !store.signedIn {
                        Landing()
                        SignInCard(store: store, reason: "Sign in to see your artists and spaces.")
                    }
                    if store.signedIn { HomeSections(store: store) }
                }
                .padding(16)
                .animation(MC.spring, value: store.signedIn)
                .animation(MC.spring, value: store.invite?.info?.state)
            }
            .mcPage()
            .toolbarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { route in
                if route.hasPrefix("studio:") { CreatorStudioView(store: store, slug: String(route.dropFirst(7))) }
                else { WorkspaceView(store: store, slug: route) }
            }
            .refreshable { await store.refreshHome() }
        }
    }

    private func inviteStep(_ invite: PendingInvite) -> Int {
        guard invite.info != nil else { return 0 }
        return store.signedIn ? 2 : 1
    }
}

/// Signed-out landing page: what Equity Uprise is and how an invite works.
struct Landing: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            MCHero(eyebrow: "Equity Uprise", "Your artists, up close", subtitle: "Artists run their own branded space. Fans join from the artist's link and get the members-only posts.")
            VStack(alignment: .leading, spacing: 12) {
                step("link", "Get a link", "An artist shares a one-use invite link.")
                step("person.crop.circle.badge.checkmark", "Sign in", "Use your account. Joining gives read-only member access.")
                step("sparkles", "Land in their space", "Members-only posts, and the artist saved to your home.")
            }
            .padding(16).background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
        }
    }
    private func step(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).font(.title3).foregroundStyle(MC.gold).frame(width: 30).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) { Text(title).font(MC.body(16, weight: .bold)); Text(text).font(MC.body(14)).foregroundStyle(MC.muted) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Preview → Sign in → Join → Space.
struct InviteProgress: View {
    let step: Int, failed: Bool
    private let steps = ["Preview", "Sign in", "Join", "Space"]
    var body: some View {
        HStack(spacing: 6) {
            ForEach(steps.indices, id: \.self) { i in
                VStack(spacing: 4) {
                    Capsule().fill(failed && i == step ? MC.ruby : i <= step ? MC.gold : MC.surface2).frame(height: 5)
                    Text(steps[i]).font(MC.body(11, weight: i == step ? .bold : .regular)).foregroundStyle(i <= step ? MC.text : MC.muted)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Invite progress: step \(step + 1) of 4, \(steps[step])\(failed ? ", needs attention" : "")")
        .accessibilityIdentifier("invite-progress")
    }
}

struct InviteCard: View {
    @ObservedObject var store: UpriseStore
    let invite: PendingInvite

    var body: some View {
        if let info = invite.info, let workspace = info.workspace {
            let brand = workspace.brand
            VStack(alignment: .leading, spacing: 10) {
                Text("INVITATION").font(MC.body(11, weight: .bold)).kerning(1).foregroundStyle(Color(hex: brand.accent))
                Text(workspace.name.uppercased()).font(MC.display(38)).foregroundStyle(Color(hex: brand.accent)).minimumScaleFactor(0.6)
                if let tagline = workspace.tagline { Text(tagline).font(MC.body(14)).foregroundStyle(MC.muted) }
                switch info.state {
                case "valid", "used":
                    Text(info.state == "used" ? "This link was already used. If it was you, open it to go back to the space."
                         : "You're invited to join \(workspace.name)'s space as a member. Members read members-only posts; only \(workspace.name) can post or invite.")
                        .font(MC.body(15))
                    if store.signedIn {
                        Button { Task { await store.accept() } } label: { Text(info.state == "used" ? "Open space" : "Join \(workspace.name)") }
                            .buttonStyle(MCPrimaryButtonStyle(tint: Color(hex: brand.accent))).disabled(store.busy)
                            .accessibilityIdentifier("invite-join")
                    }
                case "expired":
                    Label("This invitation has expired. Ask \(workspace.name) for a new link.", systemImage: "clock.badge.xmark")
                        .font(MC.body(15, weight: .medium)).foregroundStyle(Color(red: 1, green: 0.54, blue: 0.5)).accessibilityIdentifier("invite-expired")
                    Button("Dismiss") { store.clearInvite() }.font(MC.body(14)).accessibilityIdentifier("invite-dismiss")
                default:
                    Text("This invitation is not valid.").font(MC.body(15)).foregroundStyle(MC.ruby)
                    Button("Dismiss") { store.clearInvite() }.font(MC.body(14)).accessibilityIdentifier("invite-dismiss")
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(hex: brand.ink), in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(Color(hex: brand.accent).opacity(0.5)))
        } else if let state = invite.info?.state, state != "valid" {
            MCEmptyState(systemImage: "link.badge.plus", "This invitation is not valid", message: "Ask the artist for a new link.") { store.clearInvite() }
        } else {
            MCCard { HStack { ProgressView(); Text("Opening invitation…").font(MC.body(14)) } }
        }
    }
}

struct SignInCard: View {
    @ObservedObject var store: UpriseStore
    let reason: String
    @State private var email = ""
    @State private var password = ""

    var body: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("SIGN IN").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                Text(reason).font(MC.body(14)).foregroundStyle(MC.muted)
                TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(12).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius)).accessibilityIdentifier("signin-email")
                SecureField("Password", text: $password).textContentType(.password)
                    .padding(12).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius)).accessibilityIdentifier("signin-password")
                Button { Task { await store.signIn(email: email, password: password) } } label: { Text(store.busy ? "Signing in…" : "Sign in") }
                    .buttonStyle(MCPrimaryButtonStyle()).disabled(email.isEmpty || password.isEmpty || store.busy).opacity(email.isEmpty || password.isEmpty ? 0.5 : 1)
                    .accessibilityIdentifier("signin-submit")
                Text(store.fixtureMode ? "Staging fixture accounts only (*.fixture.invalid)." : "Use an account provisioned in private staging, not a production account.").font(MC.body(11)).foregroundStyle(MC.muted)
            }
        }
    }
}

struct HomeSections: View {
    @ObservedObject var store: UpriseStore

    var body: some View {
        let home = store.home
        MCHero(eyebrow: "Equity Uprise", store.user?.name.map { "Hi, \($0.components(separatedBy: " ").first ?? $0)" } ?? "Your home",
               subtitle: "Your artists and the spaces you belong to.")
        if let owned = home?.owned, !owned.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("YOUR CREATOR SPACE").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
                ForEach(owned) { space in
                    VStack(alignment: .leading, spacing: 10) {
                        artistRow(space)
                        if store.fixtureMode {
                            NavigationLink(value: "studio:\(space.slug)") { Label("Open creator studio", systemImage: "paintbrush.pointed.fill") }
                                .buttonStyle(MCPrimaryButtonStyle(tint: Color(hex: space.brand.accent))).accessibilityIdentifier("open-studio")
                        }
                    }
                }
            }
        }
        if store.fixtureMode { section("Saved artists", empty: "Save an artist from their space to find them here.", items: home?.savedArtists ?? [], id: "saved") }
        section("Spaces you joined", empty: "Open an invite link from an artist to join their space.", items: home?.joined ?? [], id: "joined")
        if store.fixtureMode { MCCard {
            VStack(alignment: .leading, spacing: 10) {
                Toggle(isOn: Binding(get: { home?.discoveryOptIn ?? false }, set: { on in Task { await store.setDiscovery(on) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Discover artists").font(MC.body(16, weight: .bold))
                        Text("Off unless you turn it on. Only artists who chose to be listed appear.").font(MC.body(12)).foregroundStyle(MC.muted)
                    }
                }
                .tint(MC.gold).accessibilityIdentifier("discovery-toggle")
                ForEach(store.discover) { artist in artistRow(artist) }
            }
        } }
        Button("Sign out") { store.signOut() }.font(MC.body(14)).foregroundStyle(MC.muted).frame(minHeight: 44).contentShape(Rectangle()).accessibilityIdentifier("uprise-sign-out")
    }

    @ViewBuilder
    private func section(_ title: String, empty: String, items: [UpriseWorkspace], id: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
            if items.isEmpty { Text(empty).font(MC.body(14)).foregroundStyle(MC.muted) }
            ForEach(items) { artist in artistRow(artist) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-\(id)")
    }

    private func artistRow(_ artist: UpriseWorkspace) -> some View {
        NavigationLink(value: artist.slug) {
            HStack(spacing: 12) {
                Circle().fill(Color(hex: artist.brand.accent)).frame(width: 40, height: 40)
                    .overlay(Text(String(artist.name.prefix(1))).font(.custom(MC.tokens.fonts.display, fixedSize: 20)).foregroundStyle(Color(hex: artist.brand.ink)).accessibilityHidden(true))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(artist.name).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text)
                    if let tagline = artist.tagline { Text(tagline).font(MC.body(12)).foregroundStyle(MC.muted).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer()
                Image(systemName: "chevron.right").foregroundStyle(MC.muted).accessibilityHidden(true)
            }
            .padding(12).background(MC.surface, in: RoundedRectangle(cornerRadius: 14))
        }
        .accessibilityIdentifier("artist-\(artist.slug)")
    }
}

/// One creator's space. Branding and data stay scoped to this screen; members-only posts need membership.
struct WorkspaceView: View {
    @ObservedObject var store: UpriseStore
    let slug: String
    @State private var workspace: UpriseWorkspace?
    @State private var membership: UpriseMembership?
    @State private var denied: String?
    @State private var failure: String?
    @State private var shareURL: URL?
    @State private var issueError: String?

    var body: some View {
        let brand = workspace?.brand
        let accent = brand.map { Color(hex: $0.accent) } ?? MC.gold
        let surface = brand.map { Color(hex: $0.surface) } ?? MC.surface
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                FixtureBadge(fixture: store.fixtureMode)
                if let workspace {
                    Text("EQUITY UPRISE").font(MC.body(11, weight: .bold)).kerning(1).foregroundStyle(MC.muted)
                    Text(workspace.name.uppercased()).font(MC.display(46)).foregroundStyle(accent).minimumScaleFactor(0.5)
                        .accessibilityAddTraits(.isHeader).accessibilityIdentifier("workspace-title")
                    if let tagline = workspace.tagline { Text(tagline).font(MC.body(15)).foregroundStyle(MC.muted) }
                    HStack(spacing: 8) {
                        if let membership {
                            MCPill(membership.role == "owner" ? "Creator" : "Member · read only", color: accent)
                        } else { MCPill("Public preview", color: MC.muted) }
                        Spacer()
                        if store.signedIn && store.fixtureMode && membership?.role != "owner" {
                            let saved = store.isSaved(slug)
                            Button { Task { await store.setSaved(slug, !saved) } } label: {
                                Label(saved ? "Saved" : "Save artist", systemImage: saved ? "bookmark.fill" : "bookmark").font(MC.body(14, weight: .bold))
                                    .contentTransition(.symbolEffect(.replace))
                            }
                            .buttonStyle(.bordered).tint(accent).accessibilityIdentifier("save-artist")
                        }
                    }
                    if membership?.role == "owner" {
                        VStack(alignment: .leading, spacing: 8) {
                            if store.fixtureMode {
                                NavigationLink(value: "studio:\(slug)") { Label("Creator studio", systemImage: "paintbrush.pointed.fill") }
                                    .buttonStyle(MCPrimaryButtonStyle(tint: accent))
                            }
                            if let shareURL {
                                ShareLink(item: shareURL) { Label("Share one-use invite", systemImage: "square.and.arrow.up").font(MC.body(15, weight: .bold)) }
                                    .tint(accent).accessibilityIdentifier("share-invite")
                                Text(shareURL.absoluteString).font(MC.body(11)).foregroundStyle(MC.muted).textSelection(.enabled).lineLimit(2)
                            }
                            Button(shareURL == nil ? (store.fixtureMode ? "Create 7-day invite" : "Create 24-hour invite") : "Create another invite") {
                                Task {
                                    do { shareURL = try await store.issueInvite(slug); issueError = nil }
                                    catch { issueError = error.localizedDescription }
                                }
                            }
                            .buttonStyle(.bordered).tint(accent).accessibilityIdentifier("create-invite")
                            if let issueError { Text(issueError).font(MC.body(12)).foregroundStyle(MC.ruby) }
                        }
                    }
                    if store.landedWorkspace == slug, membership?.role == "member" {
                        Label("You joined \(workspace.name) from their invite.", systemImage: "checkmark.seal.fill").font(MC.body(13, weight: .medium)).foregroundStyle(accent)
                            .accessibilityIdentifier("joined-banner")
                    }
                    Text("MEMBERS").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(accent).padding(.top, 6)
                    if let membership {
                        if membership.privatePosts.isEmpty { Text("No members-only posts yet.").font(MC.body(14)).foregroundStyle(MC.muted) }
                        ForEach(membership.privatePosts) { post($0, surface: surface, locked: true) }
                    } else if let denied {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "lock.fill").foregroundStyle(accent).accessibilityHidden(true)
                            Text(denied).font(MC.body(14)).foregroundStyle(MC.text)
                        }
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                        .background(surface, in: RoundedRectangle(cornerRadius: MC.radius)).accessibilityElement(children: .combine).accessibilityIdentifier("private-denied")
                    }
                    Text("PUBLIC").font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(accent).padding(.top, 6)
                    ForEach(workspace.publicPosts) { post($0, surface: surface, locked: false) }
                } else if let failure {
                    MCEmptyState(systemImage: "wifi.slash", "Space unavailable", message: failure) { Task { await load() } }
                } else {
                    MCSkeleton(rows: 3)
                }
            }
            .padding(16)
        }
        .background((brand.map { Color(hex: $0.ink) } ?? MC.page).ignoresSafeArea())
        .foregroundStyle(MC.text)
        .toolbarTitleDisplayMode(.inline)
        .task(id: slug) { await load() }
    }

    private func post(_ post: UprisePost, surface: Color, locked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack { if locked { Image(systemName: "person.2.fill").font(.caption).accessibilityLabel("Members only") }; Text(post.title).font(MC.body(16, weight: .bold)) }
            Text(post.body).font(MC.body(14)).foregroundStyle(MC.muted)
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(surface, in: RoundedRectangle(cornerRadius: MC.radius))
        .accessibilityElement(children: .combine)
    }

    private func load() async {
        failure = nil
        if !store.fixtureMode && store.signedIn {
            do {
                let access = try await store.membership(slug)
                workspace = access.workspace; membership = access; denied = nil
                return
            } catch { denied = error.localizedDescription }
        }
        do { workspace = try await store.publicWorkspace(slug) } catch { failure = error.localizedDescription; return }
        guard store.signedIn else { denied = "Sign in and join to see members-only posts."; return }
        do { membership = try await store.membership(slug); denied = nil }
        catch let error as UpriseError where error.status == 403 { membership = nil; denied = error.message }
        catch { denied = error.localizedDescription }
    }
}

/// The creator's in-app builder: edit the branded mini app, preview it live, publish it and share its link.
struct CreatorStudioView: View {
    @ObservedObject var store: UpriseStore
    let slug: String
    @State private var draft: UpriseStudioDraft?
    @State private var hasChanges = false
    @State private var publishedAt: String?
    @State private var status: String?
    @State private var shareURL: URL?
    @State private var previewURL: URL?
    @State private var working = false
    @Environment(\.openURL) private var openURL

    private let palettes: [(String, UpriseBrand)] = [
        ("Coral", .init(accent: "#ff6f61", ink: "#12060a", surface: "#2a1016")),
        ("Ice", .init(accent: "#3fb6ff", ink: "#04101a", surface: "#0d2435")),
        ("Mint", .init(accent: "#7cf2c8", ink: "#061512", surface: "#0f2a24")),
        ("Gold", .init(accent: "#e8c877", ink: "#0a0807", surface: "#1c1816")),
        ("Violet", .init(accent: "#b58cff", ink: "#0c0716", surface: "#1d1430")),
    ]

    var body: some View {
        ScrollView {
            if let binding = Binding($draft) {
                VStack(alignment: .leading, spacing: 18) {
                    MCHero(eyebrow: "Creator studio", "Your mini app", subtitle: hasChanges ? "Draft has changes that aren't live yet." : "Live version matches your draft.")
                    preview(binding.wrappedValue)
                    group("Identity") {
                        field("Name", text: binding.name, id: "studio-name")
                        field("Tagline", text: binding.tagline, id: "studio-tagline")
                    }
                    group("Colors") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 10) {
                                ForEach(Array(palettes.enumerated()), id: \.offset) { index, item in
                                    Button { binding.wrappedValue.brand = item.1; hasChanges = true } label: {
                                        VStack(spacing: 4) {
                                            Circle().fill(Color(hex: item.1.accent)).frame(width: 40, height: 40)
                                                .overlay(Circle().stroke(binding.wrappedValue.brand == item.1 ? MC.text : .clear, lineWidth: 3))
                                            Text(item.0).font(MC.body(11))
                                        }
                                    }
                                    .buttonStyle(.plain).accessibilityLabel("\(item.0) palette").accessibilityIdentifier("swatch-\(index)")
                                    .accessibilityAddTraits(binding.wrappedValue.brand == item.1 ? .isSelected : [])
                                }
                            }
                        }
                        #if canImport(UIKit)
                        ColorPicker("Custom accent", selection: Binding(get: { Color(hex: binding.wrappedValue.brand.accent) },
                                                                         set: { binding.wrappedValue.brand.accent = $0.hexString; hasChanges = true }), supportsOpacity: false)
                            .font(MC.body(15))
                        #endif
                    }
                    group("Announcement") {
                        field("Title", text: Binding(get: { binding.wrappedValue.announcement?.title ?? "" },
                                                     set: { binding.wrappedValue.announcement = $0.isEmpty ? nil : UprisePost(id: "ann", title: $0, body: binding.wrappedValue.announcement?.body ?? "") }),
                              id: "studio-announcement")
                        field("Details", text: Binding(get: { binding.wrappedValue.announcement?.body ?? "" },
                                                       set: { if binding.wrappedValue.announcement != nil { binding.wrappedValue.announcement?.body = $0 } }), id: "studio-announcement-body")
                    }
                    group("Discovery") {
                        Toggle("List me in Discover artists", isOn: binding.discoverable).font(MC.body(15)).tint(MC.gold).accessibilityIdentifier("studio-discoverable")
                        Text("Fans see you only if they turned discovery on. Invite links work either way.").font(MC.body(12)).foregroundStyle(MC.muted)
                    }
                    if let status { Label(status, systemImage: "info.circle").font(MC.body(13)).foregroundStyle(MC.gold).accessibilityIdentifier("studio-status") }
                    VStack(spacing: 10) {
                        Button { Task { await save() } } label: { Text(working ? "Saving…" : "Save draft") }
                            .buttonStyle(MCPrimaryButtonStyle(tint: MC.surface2, foreground: MC.text)).disabled(working).accessibilityIdentifier("studio-save")
                        Button { Task { await publish() } } label: { Label("Publish", systemImage: "paperplane.fill") }
                            .buttonStyle(MCPrimaryButtonStyle(tint: Color(hex: binding.wrappedValue.brand.accent))).disabled(working).accessibilityIdentifier("studio-publish")
                        if let previewURL {
                            Button { openURL(previewURL) } label: { Label("View hosted page", systemImage: "safari") }.buttonStyle(.bordered).tint(MC.gold)
                                .accessibilityIdentifier("studio-open-page")
                        }
                        Button { Task { do { shareURL = try await store.issueInvite(slug) } catch { status = error.localizedDescription } } } label: {
                            Label(shareURL == nil ? "Create invite link" : "Create another link", systemImage: "link")
                        }.buttonStyle(.bordered).tint(MC.gold).accessibilityIdentifier("studio-create-link")
                        if let shareURL {
                            ShareLink(item: shareURL, subject: Text("Join \(binding.wrappedValue.name) on Equity Uprise")) {
                                Label("Share invite link", systemImage: "square.and.arrow.up").font(MC.body(15, weight: .bold))
                            }.accessibilityIdentifier("studio-share")
                            Text(shareURL.absoluteString).font(MC.body(11)).foregroundStyle(MC.muted).textSelection(.enabled).accessibilityIdentifier("studio-link")
                        }
                    }
                }
                .padding(16)
                .onChange(of: draft) { old, _ in if old != nil { hasChanges = true } }
            } else if let status {
                MCEmptyState(systemImage: "lock.fill", "Studio unavailable", message: status).padding(16)
            } else { MCSkeleton(rows: 4).padding(16) }
        }
        .scrollDismissesKeyboard(.immediately)
        .mcPage()
        .navigationTitle("Creator studio").navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    /// Live preview of the public page in the draft's brand.
    private func preview(_ d: UpriseStudioDraft) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack { Text("PREVIEW").font(MC.body(11, weight: .bold)).kerning(1).foregroundStyle(Color(hex: d.brand.accent)); Spacer(); MCPill(hasChanges ? "Draft" : "Live", color: Color(hex: d.brand.accent)) }
            Text(d.name.isEmpty ? "YOUR NAME" : d.name.uppercased()).font(MC.display(34)).foregroundStyle(Color(hex: d.brand.accent)).lineLimit(2).minimumScaleFactor(0.6)
            if !d.tagline.isEmpty { Text(d.tagline).font(MC.body(14)).foregroundStyle(MC.text.opacity(0.8)) }
            if let a = d.announcement, !a.title.isEmpty {
                VStack(alignment: .leading, spacing: 4) { Text(a.title).font(MC.body(15, weight: .bold)); if !a.body.isEmpty { Text(a.body).font(MC.body(13)).foregroundStyle(MC.muted) } }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Color(hex: d.brand.surface), in: RoundedRectangle(cornerRadius: 14))
            }
            Text("Join with an invite").font(MC.body(14, weight: .bold)).foregroundStyle(.black).frame(maxWidth: .infinity, minHeight: 40)
                .background(Color(hex: d.brand.accent), in: Capsule())
        }
        .padding(16)
        .background(Color(hex: d.brand.ink), in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(Color(hex: d.brand.accent).opacity(0.5)))
        .animation(MC.spring, value: d)
        .accessibilityElement(children: .combine).accessibilityLabel("Preview of \(d.name)").accessibilityIdentifier("studio-preview")
    }

    private func group<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title.uppercased()).font(MC.body(12, weight: .bold)).kerning(1).foregroundStyle(MC.gold)
            content()
        }
        .padding(14).background(MC.surface, in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
    }

    private func field(_ label: String, text: Binding<String>, id: String) -> some View {
        HStack(alignment: .top) {
            TextField(label, text: text, axis: .vertical).font(MC.body(15)).accessibilityLabel(label).accessibilityIdentifier(id)
            if !text.wrappedValue.isEmpty {
                Button { text.wrappedValue = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(MC.muted) }
                    .buttonStyle(.plain).accessibilityLabel("Clear \(label)").accessibilityIdentifier("\(id)-clear")
            }
        }
        .padding(12).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius))
    }

    private func load() async {
        do {
            let studio = try await store.studio(slug)
            draft = studio.draft; hasChanges = studio.hasUnpublishedChanges; publishedAt = studio.publishedAt
            if let url = URL(string: store.base.absoluteString + "/w/\(slug)") { previewURL = url }
        } catch { status = error.localizedDescription }
    }
    private func save() async {
        guard let draft else { return }
        working = true; defer { working = false }
        do { try await store.saveDraft(slug, draft); hasChanges = true; status = "Draft saved. Fans still see the live version until you publish." }
        catch { status = error.localizedDescription }
    }
    private func publish() async {
        guard let draft else { return }
        working = true; defer { working = false }
        do {
            try await store.saveDraft(slug, draft)
            previewURL = try await store.publish(slug) ?? previewURL
            hasChanges = false; status = "Published. Your hosted page and space now use this look."
        } catch { status = error.localizedDescription }
    }
}

#if canImport(UIKit)
extension Color {
    var hexString: String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02x%02x%02x", Int(max(0, min(1, r)) * 255), Int(max(0, min(1, g)) * 255), Int(max(0, min(1, b)) * 255))
    }
}
#endif

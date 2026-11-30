import SwiftUI
import McClusterDesign

/// Clear label on every Equity Uprise screen while it runs against the staging fixture.
struct FixtureBadge: View {
    let fixture: Bool
    var body: some View {
        Label(fixture ? "STAGING FIXTURE · not production" : "PRIVATE STAGING · verified account", systemImage: "testtube.2")
            .font(MC.body(11, weight: .bold)).tracking(0.5)
            .padding(.horizontal, 9).padding(.vertical, 4)
            .foregroundStyle(.black).background(MC.gold, in: Capsule())
            .accessibilityIdentifier("fixture-badge")
    }
}

/// The Equity Uprise tab: a pending invite first, then sign-in or the visitor's own home.
public struct UpriseRootView: View {
    @ObservedObject var store: UpriseStore
    public init(store: UpriseStore) { self.store = store }

    public var body: some View {
        NavigationStack(path: $store.path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    FixtureBadge(fixture: store.fixtureMode)
                    MCSectionTitle("Equity Uprise", subtitle: store.user.map { "Signed in as \($0.name)" } ?? "Creator workspaces and invites")
                    if let error = store.error {
                        Text(error).font(MC.body(13)).foregroundStyle(MC.ruby).accessibilityIdentifier("uprise-error")
                    }
                    if let invite = store.invite { InviteCard(store: store, invite: invite) }
                    if !store.signedIn { SignInCard(store: store, reason: store.invite == nil ? "Sign in to see your artists." : "Sign in to join.") }
                    else { HomeSections(store: store) }
                }
                .padding(16)
            }
            .mcPage()
            .toolbarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { slug in WorkspaceView(store: store, slug: slug) }
            .refreshable { await store.refreshHome() }
        }
    }
}

struct InviteCard: View {
    @ObservedObject var store: UpriseStore
    let invite: PendingInvite

    var body: some View {
        if let info = invite.info, let workspace = info.workspace {
            let brand = workspace.brand
            VStack(alignment: .leading, spacing: 10) {
                Text("INVITATION").font(MC.body(11, weight: .bold)).tracking(1).foregroundStyle(Color(hex: brand.accent))
                Text(workspace.name.uppercased()).font(MC.display(38)).foregroundStyle(Color(hex: brand.accent))
                if let tagline = workspace.tagline { Text(tagline).font(MC.body(14)).foregroundStyle(MC.muted) }
                switch info.state {
                case "valid", "used":
                    Text(info.state == "used" ? "This link was already used. If it was you, open it to go back to the workspace."
                         : "You're invited to join \(workspace.name)'s workspace as a member. Members can read members-only posts; only \(workspace.name) can post or invite.")
                        .font(MC.body(15))
                    if store.signedIn {
                        Button { Task { await store.accept() } } label: {
                            Text(info.state == "used" ? "Open workspace" : "Join \(workspace.name)").font(MC.body(16, weight: .bold)).frame(maxWidth: .infinity).padding(.vertical, 12)
                        }
                        .buttonStyle(.borderedProminent).tint(Color(hex: brand.accent)).foregroundStyle(.black).disabled(store.busy)
                        .accessibilityIdentifier("invite-join")
                    }
                case "expired":
                    Label("This invitation has expired. Ask \(workspace.name) for a new link.", systemImage: "clock.badge.xmark")
                        .font(MC.body(15, weight: .medium)).foregroundStyle(Color(red: 1, green: 0.54, blue: 0.5)).accessibilityIdentifier("invite-expired")
                    Button("Dismiss") { store.clearInvite() }.font(MC.body(14))
                default:
                    Text("This invitation is not valid.").font(MC.body(15)).foregroundStyle(MC.ruby)
                    Button("Dismiss") { store.clearInvite() }.font(MC.body(14))
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(hex: brand.ink), in: RoundedRectangle(cornerRadius: MC.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MC.radius, style: .continuous).stroke(Color(hex: brand.accent).opacity(0.5)))
        } else if invite.info?.state == "not_found" {
            MCCard { Text("This invitation is not valid.").font(MC.body(15)).foregroundStyle(MC.ruby); Button("Dismiss") { store.clearInvite() } }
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
                Text("SIGN IN").font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(MC.gold)
                Text(reason).font(MC.body(14)).foregroundStyle(MC.muted)
                TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(12).background(MC.surface2, in: RoundedRectangle(cornerRadius: 12))
                SecureField("Password", text: $password).textContentType(.password)
                    .padding(12).background(MC.surface2, in: RoundedRectangle(cornerRadius: 12))
                Button { Task { await store.signIn(email: email, password: password) } } label: {
                    Text(store.busy ? "Signing in…" : "Sign in").font(MC.body(16, weight: .bold)).frame(maxWidth: .infinity).padding(.vertical, 10)
                }
                .buttonStyle(.borderedProminent).tint(MC.gold).foregroundStyle(.black).disabled(email.isEmpty || password.isEmpty || store.busy)
                Text(store.fixtureMode ? "Staging fixture accounts only (*.fixture.invalid)." : "Use an account provisioned in private staging, not a production account.").font(MC.body(11)).foregroundStyle(MC.muted)
            }
        }
    }
}

struct HomeSections: View {
    @ObservedObject var store: UpriseStore

    var body: some View {
        let home = store.home
        if store.fixtureMode { section("Saved artists", empty: "Save an artist from their workspace to find them here.", items: home?.savedArtists ?? [], id: "saved") }
        section("Your workspaces", empty: "Open an invite link from an artist to join their workspace.", items: home?.joined ?? [], id: "joined")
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
        Button("Sign out") { store.signOut() }.font(MC.body(13)).foregroundStyle(MC.muted)
    }

    @ViewBuilder
    private func section(_ title: String, empty: String, items: [UpriseWorkspace], id: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(MC.gold)
            if items.isEmpty { Text(empty).font(MC.body(14)).foregroundStyle(MC.muted) }
            ForEach(items) { artist in artistRow(artist) }
        }
        .accessibilityIdentifier("home-\(id)")
    }

    private func artistRow(_ artist: UpriseWorkspace) -> some View {
        NavigationLink(value: artist.slug) {
            HStack(spacing: 12) {
                Circle().fill(Color(hex: artist.brand.accent)).frame(width: 36, height: 36)
                    .overlay(Text(String(artist.name.prefix(1))).font(MC.display(18)).foregroundStyle(Color(hex: artist.brand.ink)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(artist.name).font(MC.body(16, weight: .bold)).foregroundStyle(MC.text)
                    if let tagline = artist.tagline { Text(tagline).font(MC.body(12)).foregroundStyle(MC.muted).lineLimit(1) }
                }
                Spacer()
                Image(systemName: "chevron.right").foregroundStyle(MC.muted)
            }
            .padding(12).background(MC.surface, in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

/// One creator's workspace. Branding and data stay scoped to this screen; members-only posts need membership.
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
                    Text("EQUITY UPRISE").font(MC.body(11, weight: .bold)).tracking(1).foregroundStyle(MC.muted)
                    Text(workspace.name.uppercased()).font(MC.display(46)).foregroundStyle(accent).accessibilityIdentifier("workspace-title")
                    if let tagline = workspace.tagline { Text(tagline).font(MC.body(15)).foregroundStyle(MC.muted) }
                    HStack(spacing: 8) {
                        if let membership {
                            MCPill(membership.role == "owner" ? "Creator" : "Member · read only", color: accent)
                        } else { MCPill("Public preview", color: MC.muted) }
                        Spacer()
                        if store.signedIn && store.fixtureMode {
                            let saved = store.isSaved(slug)
                            Button { Task { await store.setSaved(slug, !saved) } } label: {
                                Label(saved ? "Saved" : "Save artist", systemImage: saved ? "bookmark.fill" : "bookmark").font(MC.body(14, weight: .bold))
                            }
                            .buttonStyle(.bordered).tint(accent).accessibilityIdentifier("save-artist")
                        }
                    }
                    if !store.fixtureMode, membership?.role == "owner" {
                        if let shareURL { ShareLink(item: shareURL) { Label("Share one-use invite", systemImage: "square.and.arrow.up") } }
                        Button(shareURL == nil ? "Create 24-hour invite" : "Create another invite") {
                            Task {
                                do { shareURL = try await store.issueInvite(slug); issueError = nil }
                                catch { issueError = error.localizedDescription }
                            }
                        }.buttonStyle(.bordered)
                        if let issueError { Text(issueError).foregroundStyle(MC.muted) }
                    }
                    if store.landedWorkspace == slug, membership?.role == "member" {
                        Text("You joined \(workspace.name) from their invite.").font(MC.body(13, weight: .medium)).foregroundStyle(accent)
                    }
                    Text("MEMBERS").font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(accent).padding(.top, 6)
                    if let membership {
                        ForEach(membership.privatePosts) { post($0, surface: surface, locked: true) }
                    } else if let denied {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "lock.fill").foregroundStyle(accent)
                            Text(denied).font(MC.body(14)).foregroundStyle(MC.text)
                        }
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                        .background(surface, in: RoundedRectangle(cornerRadius: MC.radius)).accessibilityIdentifier("private-denied")
                    }
                    Text("PUBLIC").font(MC.body(12, weight: .bold)).tracking(1).foregroundStyle(accent).padding(.top, 6)
                    ForEach(workspace.publicPosts) { post($0, surface: surface, locked: false) }
                } else if let failure {
                    MCUnavailable("Workspace unavailable", reason: failure, dependency: store.fixtureMode ? "Equity Uprise staging fixture" : "Equity Uprise private staging")
                } else {
                    ProgressView().frame(maxWidth: .infinity)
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
            HStack { if locked { Image(systemName: "person.2.fill").font(.caption) }; Text(post.title).font(MC.body(16, weight: .bold)) }
            Text(post.body).font(MC.body(14)).foregroundStyle(MC.muted)
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(surface, in: RoundedRectangle(cornerRadius: MC.radius))
    }

    private func load() async {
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

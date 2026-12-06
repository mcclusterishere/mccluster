import SwiftUI
import AuthenticationServices
import McClusterDesign

/// Sign in or create an M Account: email and password, Sign in with Apple, and the other providers the project enables.
public struct MemberSignInView: View {
    @ObservedObject var account: AccountStore
    @Environment(\.webAuthenticationSession) private var webAuth
    @Environment(\.openURL) private var openURL
    @State private var creating = false
    @State private var email = ""
    @State private var password = ""
    @State private var agreed = false
    @State private var busy = false
    @State private var notice: String?
    @State private var providers: Set<String> = []
    @State private var appleNonce = AuthClient.makeNonce()

    public init(account: AccountStore) { self.account = account }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MCHero(eyebrow: "M Account", creating ? "Join McCluster" : "Sign in",
                       subtitle: creating ? "One account for music, the World, Equity Uprise and everything McCluster." : "Welcome back.")
                VStack(spacing: 12) {
                    TextField("Email", text: $email)
                        .textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(14).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius)).accessibilityIdentifier("member-email")
                    SecureField(creating ? "Password (8 characters or more)" : "Password", text: $password)
                        .textContentType(creating ? .newPassword : .password)
                        .padding(14).background(MC.surface2, in: RoundedRectangle(cornerRadius: MC.smallRadius)).accessibilityIdentifier("member-password")
                    if creating {
                        Toggle(isOn: $agreed) {
                            Text("I agree to the [Privacy Policy](\(Platform.privacyURL.absoluteString)).").font(MC.body(14)).tint(MC.gold)
                        }
                        .toggleStyle(.switch).tint(MC.gold).accessibilityIdentifier("member-privacy")
                    }
                }
                if let error = account.lastError {
                    Label(error, systemImage: "exclamationmark.triangle.fill").font(MC.body(14)).foregroundStyle(MC.ruby)
                        .accessibilityIdentifier("member-error")
                }
                if let notice { Label(notice, systemImage: "envelope.fill").font(MC.body(14)).foregroundStyle(MC.text).accessibilityIdentifier("member-notice") }
                Button(creating ? "Create account" : "Sign in") { Task { await submit() } }
                    .buttonStyle(MCPrimaryButtonStyle()).disabled(busy || (creating && !agreed)).opacity(busy || (creating && !agreed) ? 0.6 : 1)
                    .accessibilityIdentifier("member-submit")
                if !creating {
                    Button("Forgot password?") { Task { await resetPassword() } }.font(MC.ui(14)).tint(MC.gold).disabled(busy)
                        .accessibilityIdentifier("member-forgot")
                }
                if providers.contains("apple") || providers.contains("google") {
                    HStack { Rectangle().fill(MC.line).frame(height: 1); Text("or").font(MC.ui(12)).foregroundStyle(MC.muted); Rectangle().fill(MC.line).frame(height: 1) }
                }
                if providers.contains("apple") {
                    SignInWithAppleButton(creating ? .signUp : .signIn) { request in
                        appleNonce = AuthClient.makeNonce()
                        request.requestedScopes = [.email, .fullName]
                        request.nonce = appleNonce.sha256
                    } onCompletion: { result in Task { await apple(result) } }
                    .signInWithAppleButtonStyle(.white).frame(height: 50).clipShape(Capsule())
                    .accessibilityIdentifier("member-apple")
                }
                if providers.contains("google") {
                    Button { Task { await web("google") } } label: { Label("Continue with Google", systemImage: "globe") }
                        .buttonStyle(MCPrimaryButtonStyle(tint: MC.surface2, foreground: MC.text)).disabled(busy)
                        .accessibilityIdentifier("member-google")
                }
                Button(creating ? "Already have an account? Sign in" : "New here? Create an account") {
                    withAnimation(MC.spring) { creating.toggle(); account.lastError = nil; notice = nil }
                }
                .font(MC.ui(15, weight: .bold)).tint(MC.gold).frame(maxWidth: .infinity).accessibilityIdentifier("member-mode")
            }
            .padding(20)
        }
        .mcPage()
        .task { providers = await account.auth.enabledProviders() }
    }

    private func submit() async {
        busy = true; notice = nil; defer { busy = false }
        if creating {
            switch await account.signUp(email: email, password: password, agreedToPrivacy: agreed) {
            case .confirmEmail?: notice = "Check your email to confirm your account, then sign in."; creating = false
            case .existingAccount?: notice = "That email already has an account. Sign in, or use Forgot password."; creating = false
            default: break
            }
        } else {
            _ = await account.signIn(email: email, password: password)
        }
    }

    private func resetPassword() async {
        busy = true; notice = nil; defer { busy = false }
        if await account.requestPasswordReset(email: email) { notice = "If that email has an account, a reset link is on its way." }
    }

    private func apple(_ result: Result<ASAuthorization, Error>) async {
        switch result {
        case .success(let authorization):
            guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let tokenData = credential.identityToken, let token = String(data: tokenData, encoding: .utf8) else {
                account.lastError = "Apple didn’t return a sign-in token. Try again."; return
            }
            busy = true; defer { busy = false }
            _ = await account.signInWithApple(idToken: token, rawNonce: appleNonce.raw)
        case .failure(let error):
            if (error as? ASAuthorizationError)?.code != .canceled { account.lastError = "Sign in with Apple isn’t available on this build yet." }
        }
    }

    private func web(_ provider: String) async {
        let pkce = AuthClient.makePKCE()
        busy = true; defer { busy = false }
        do {
            let callback = try await webAuth.authenticate(using: account.auth.authorizeURL(provider: provider, pkce: pkce),
                                                          callbackURLScheme: Platform.authCallbackScheme, preferredBrowserSession: .ephemeral)
            _ = await account.completeWebSignIn(callback: callback, pkce: pkce)
        } catch {
            if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin { account.lastError = PlatformError.from(error).message }
        }
    }
}

/// The signed-in member: who they are, owner status, sign out, and deleting the account.
public struct MemberAccountView: View {
    @ObservedObject var account: AccountStore
    let openControl: (() -> Void)?
    @Environment(\.openURL) private var openURL
    @State private var confirmDelete = false
    @State private var reason = ""
    @State private var busy = false

    public init(account: AccountStore, openControl: (() -> Void)? = nil) { self.account = account; self.openControl = openControl }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MCHero(eyebrow: "M Account", account.user?.displayName ?? "Your account", subtitle: account.user?.email)
                MCCard {
                    VStack(alignment: .leading, spacing: 8) {
                        row("Email", account.user?.email ?? "—")
                        row("M ID", account.mUid.map { String($0.prefix(8)) + "…" } ?? "Loading…")
                        if account.isOwner { HStack { MCPill("House owner"); Spacer() } }
                    }
                }
                .accessibilityIdentifier("member-card")
                if account.isOwner, let openControl {
                    Button("Open Control", action: openControl).buttonStyle(MCPrimaryButtonStyle()).accessibilityIdentifier("member-open-control")
                }
                Button("Privacy Policy") { openURL(Platform.privacyURL) }.font(MC.ui(15)).tint(MC.gold)
                Button("Sign out") { Task { busy = true; await account.signOut(); busy = false } }
                    .buttonStyle(MCPrimaryButtonStyle(tint: MC.surface2, foreground: MC.text)).disabled(busy).accessibilityIdentifier("member-sign-out")
                deletionCard
            }
            .padding(20)
        }
        .mcPage()
        .refreshable { await account.loadIdentity() }
    }

    @ViewBuilder private var deletionCard: some View {
        MCCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Delete account").font(MC.body(16, weight: .bold))
                if let deletion = account.deletion, deletion.isPending {
                    Text("Your account is set to be deleted\(deletion.dueBy.flatMap(Self.date).map { " on \($0)" } ?? ""). Until then you can keep it.")
                        .font(MC.body(14)).foregroundStyle(MC.muted).accessibilityIdentifier("member-deletion-pending")
                    Button("Keep my account") { Task { busy = true; _ = await account.cancelDeletion(); busy = false } }.tint(MC.gold).disabled(busy)
                } else {
                    Text("We record your request now and delete your account and its data within 30 days. You can change your mind until then.")
                        .font(MC.body(14)).foregroundStyle(MC.muted)
                    Button("Delete my account…", role: .destructive) { confirmDelete = true }.accessibilityIdentifier("member-delete")
                }
                if let error = account.lastError { Text(error).font(MC.body(13)).foregroundStyle(MC.ruby) }
            }
        }
        .alert("Delete your account?", isPresented: $confirmDelete) {
            TextField("Reason (optional)", text: $reason)
            Button("Delete", role: .destructive) {
                Task { busy = true; if await account.requestDeletion(reason: reason) { await account.signOut() }; busy = false }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("You’ll be signed out. Your account is deleted within 30 days unless you sign in and keep it.") }
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack { Text(label).font(MC.body(14)).foregroundStyle(MC.muted); Spacer(); Text(value).font(MC.body(14, weight: .medium)).lineLimit(1) }
    }

    static func date(_ iso: String) -> String? {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
        return d.formatted(date: .long, time: .omitted)
    }
}

/// The account sheet: sign-in when signed out, the account when signed in.
public struct MemberAccountSheet: View {
    @ObservedObject var account: AccountStore
    let openControl: (() -> Void)?
    public init(account: AccountStore, openControl: (() -> Void)? = nil) { self.account = account; self.openControl = openControl }
    public var body: some View {
        switch account.state {
        case .loading: ProgressView().tint(MC.gold).frame(maxWidth: .infinity, maxHeight: .infinity).mcPage()
        case .signedOut: MemberSignInView(account: account)
        case .signedIn: MemberAccountView(account: account, openControl: openControl)
        }
    }
}

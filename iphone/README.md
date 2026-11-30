# McCluster for iPhone (staging build)

One native SwiftUI app with two areas:

- **Public McCluster experience:** Play (music), M (home and product doors) and World (news), with the
  site's bottom bar.
- **Owner area (Control):** chat, devices and models, clusters, jobs and receipts, approvals, projects and
  settings. It is the separate `McClusterOwner` module so it can become its own app later.

Built against the live site and owner backend at `main` **251dde77**, the revision `api.mccluster.org/v1/health`
reports as deployed.

- **Credentials:** none are compiled in. The Owner area signs in only to the **isolated staging** Core, whose
  private state file is placed in the app's own container on the device that runs it.
- **Permissions:** Core enforces owner permissions on the server. A staging member is refused with 403.

## Layout

| Path | What |
| --- | --- |
| `McCluster.xcodeproj` | One iPhone app target, minimum iOS 26.1. The `McCluster/` folder is synchronized; local packages below. |
| `McCluster/McClusterApp.swift` | App shell: bottom bar (Play · M · World · Uprise · Control), account button top-right, Now Playing in the tab-bar accessory. |
| `Modules/Sources/McClusterDesign` | Site tokens (ink `#0a0807`, text `#f4efe6`, gold `#e8c877`, surfaces, ruby, 18 pt radius), Anton/Archivo fonts (OFL, from `native/assets/fonts`), cards, pills, honest unavailable state. |
| `Modules/Sources/McClusterPublic` | World news, music catalog and player, M home and product doors (Safari view for pages without a native screen). |
| `Modules/Sources/McClusterOwner` | Owner area: `OwnerStore`, sign-in, Ask McCluster, devices, clusters, jobs, command, projects, settings. |
| `Modules/Sources/McClusterUprise` | Equity Uprise hosted mini-app: invite links (`mcclusterstaging://invite/CODE`), branded creator workspace, visitor home (saved artists, joined workspaces, opt-in discovery). Talks to the labeled staging fixture. |
| `../desktop/macos/Sources/McClusterKit` | Shared Swift client: staging environment, owner sign-in (Keychain), devices, receipts, `OwnerContracts.swift` (threads, messages, turns, device controls, pairs). |

## Build and run (Hitman)

```sh
export DEVELOPER_DIR=~/Downloads/Xcode-beta.app/Contents/Developer   # matches the iOS 27.3 simulator runtime
xcodebuild -project iphone/McCluster.xcodeproj -scheme McCluster \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' -derivedDataPath ~/Developer/.mccluster-iphone-app-derived build
xcrun simctl install booted ~/Developer/.mccluster-iphone-app-derived/Build/Products/Debug-iphonesimulator/McCluster.app
# Owner area (staging): place the staging state file in the app's container, mode 0600
install -m 600 "$HOME/Library/Application Support/McCluster Staging/staging-state.json" \
  "$(xcrun simctl get_app_container booted org.mccluster.app.ios.staging data)/Documents/staging-state.json"
xcrun simctl launch booted org.mccluster.app.ios.staging
```

These launch options exist only for automated screenshots. A person uses the buttons.
- `--tab music|m|world|control`, `--world-feed`, `--globe-select-first`, `--open-album <slug>`, `--play-first`
- `--staging-sign-in`
- `--owner-screen chat|devices|clusters|jobs|command|projects|settings`
- `--open-latest-thread`
- `--chat-send "<text>"`
- `--staging-member-check`

## Equity Uprise invite fixture

```bash
EU_FIXTURE_STATE="$HOME/Library/Application Support/McCluster Staging/eu-fixture/state.json" node scripts/staging/eu-invite-fixture.mjs --reset
node --test scripts/test/eu-invite-fixture.test.mjs
```

Synthetic accounts only (`*.fixture.invalid`); the password is supplied at run time (simulator checks pass `SIMCTL_CHILD_EU_FIXTURE_PASSWORD`), never built into the app. Launch flags for checks: `--eu-open-url`, `--eu-sign-in <email>`, `--eu-join`, `--eu-open-workspace <slug>`, `--eu-save`, `--eu-discovery-on`.

## Route-by-route coverage (site at 251dde77 → app)

| Site route / contract | App | Status |
| --- | --- | --- |
| Shared bottom bar (Play, M, Globe/World, Control for the owner; account top-right) | Tab bar + account button | Native. Analytics excluded by request. |
| Installed-app compact music dock | Tab-bar bottom accessory with title, Play/Pause, Next | Native |
| `listen.html`, `album.html` · `GET /data/albums.json` | Play → album grid → album → track playback (AVPlayer, streams from `mccluster.org/assets/audio`) | Native, live data |
| World globe (`index.html` / `action-globe.html`) · `GET /v1/world/news` places | World → **Globe**: interactive 3D satellite globe (MapKit), live news pins, tap for the story | Native, live data |
| World feed · `GET /v1/world/news` | World → Feed: news with GDELT attribution, opens articles | Native, live data |
| Member feed, live rooms, missions · `/v1/mnet/feed`, `/v1/mnet/live/*`, Supabase `action_missions` | World → unavailable card | **Unavailable:** 401 without a member session; the site reads missions through its database client, which the app does not embed. Needs member sign-in or a public missions endpoint. |
| Product doors (Equity Uprise, Hitman's Halo, PRIM3, Game Hub, Whip, WE Manufacture, Corp, Privacy) | M → doors | Live site in a Safari view |
| `account.html` / owner sign-in | Account button → Owner sign-in | Staging owner only. Production native sign-in unavailable (needs #821's owner-workspace release and an approved native auth client). |
| Control › Home › Today | Control → Today card (online, eligible, clusters, Core tools) | Native, staging |
| Control › Home › Ask McCluster · `ops_ai_threads`, `ops_ai_messages`, `core.ai.turn.submit/get/stop` | Ask McCluster → saved chats → thread (Auto or an eligible device route, Stop) | Native, staging; verified end to end |
| Devices (#821) · `core.compute.devices.list`, `device.update`, `device.test` | Devices & models → detail (models, heartbeat, role, Pause/Resume, Run test) | Native, staging. Test enabled only for eligible devices; Core also refuses. |
| Clusters (roles/locality) · `devices.list.clusters`, `core.compute.pairs.list` | Clusters & pairs | Native, staging |
| Run history / receipts · device tests + `/__staging/receipts/:id` | Jobs & receipts | Native, staging (receipt view verified earlier on the Mac with the same McClusterKit code) |
| Control › System › Command (approvals, objectives) | Approvals & objectives | **Unavailable here:** the isolated staging gateway allowlist omits `core.resume` and objective tools. |
| Project / workstream controls (System › Command, Create › Build) | Projects | **Unavailable here:** same staging allowlist. Lists the tools the session can see. |
| Add device (enrollment) · `core.compute.enrollment.create` | Settings → one-time code for a Mac or PC (shown once; local-only pasteboard, 90 s) | Native, staging |
| Control › System › Overview (health) · public `GET /v1/health`, owner `GET /v1/status` | Control → System → Status | Native: production read-only health beside staging owner status |
| Control › Inbox, Sell, Create (other), System resources/observability | — | Not in this build (see remaining gaps). |
| Control › Analytics | — | Out of scope by request |
| Equity Uprise invite link · web preview `/w/:slug?invite=CODE` | Safari preview (install offer, Reopen this invite) → app opens `mcclusterstaging://invite/CODE` → sign-in → member-only join → creator workspace | **Staging fixture** (`scripts/staging/eu-invite-fixture.mjs`, 127.0.0.1:57670). Production needs: invite links with expiry and single use (today `org_invitations` is email-only), a public preview route, universal links (associated domain + signing team), and Equity Uprise sign-in on the real auth client. |
| Equity Uprise workspace · `/v1/workspaces/me` shape, `org_members` role `viewer` | Uprise → creator workspace (brand colors scoped to the screen, members-only posts, Save artist) | Staging fixture. Private posts return 403 to anyone not a member, creators included. |
| Equity Uprise visitor home | Uprise → saved artists, your workspaces, Discover artists (off by default; only creators who opted in) | Staging fixture; no production API for saved artists or discovery yet. |

The Ask McCluster ZIP handoff was not on this Mac. Chat follows the repo's Ask McCluster design
(`docs/control-plane/OWNER-AI-WORKSPACE.md`, PR #821): saved threads, durable Core-owned turns, Stop, and device
routing with receipts.

## Creator-first invite against private staging (review candidate)

The default loopback fixture and its four tests are unchanged. A separate opt-in runs the same native
screens against the canonical Worker and a distinct staging Supabase project. It is not enabled or
deployed by this checkout. No production account, signing change, or service credential belongs on
the device.

- **iPhone defaults:** register `eu.stagingApiURL` and `eu.stagingAuthURL` as exact HTTPS origins
  (the latter a separate staging `*.supabase.co` project) and `eu.stagingPublishableKey` as that
  project's public `sb_publishable_` key. Password and token verification use that staging Auth
  directly, not the Worker. Token and pending real-stage invitation are in the device-only Keychain.
  A session that expires signs in again; refresh tokens are not retained.
- **Worker:** on a private staging origin only, set `EU_CREATOR_INVITE_STAGE=private-staging` and
  `EU_CREATOR_STAGING_ORIGIN` to the verified HTTPS origin. Configure the existing staging
  `SUPABASE_URL` and server-only `SUPABASE_SERVICE_ROLE_KEY`; code refuses the known production
  project/origins. Confirm ingress/identity policy separately; do not enable on the public Worker.
- **Database:** review and apply only with separate approval in disposable staging
  `supabase/pending/eu_creator_invite_staging_v1.sql`. It expects the existing org membership and
  Equity Uprise registry migrations. An enabled `artist` tenant and existing owner are prerequisites.
  Existing real membership roles are preserved. Only an exact scoped invite may add `viewer`.
  The RPC row lock and one transaction guard consume; a repeated request by the same still-member
  can recover the response without another grant. Tokens expire after 24 hours. Only SHA-256 is
  stored. Disable the route before rollback; rollback drops invitations, not member records.
- **Privacy:** web preview at `/w/:slug` is generic, no-store, and receives no code (the code is a
  browser fragment). The API gets the code by header, not URL. The public workspace JSON requires
  the pre-existing `public_listing` opt-in. Member workspace requires existing membership for that
  exact creator. This slice does not connect a private content source and intentionally returns no
  private posts. Saved artists and discovery remain fixture-only; private staging does not offer
  those controls. Preview uses the existing staging app scheme, not signed universal links.

Proof: `node --test scripts/test/eu-creator-invite-staging.test.mjs scripts/test/eu-invite-fixture.test.mjs`
exercises real Worker Request/Response routing with synthetic identity and mocked database replies.
It does not run the SQL or prove interaction with a running Supabase, universal links, provisioning,
or physical iPhone installation. On Hitman, the native project built for the generic iOS Simulator
with Xcode 27.3 and signing disabled. Next staged verification after separate approval: create the
owner and fan in private staging, issue a link, fail cross-workspace attempts, redeem once by the fan,
verify only their intended workspace appears in `/v1/workspaces/me`, and open it from a signed iPhone
test build. A pre-merge test must also exercise two different users redeeming concurrently against
disposable PostgreSQL and observe exactly one viewer membership grant.

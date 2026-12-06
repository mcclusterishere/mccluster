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
| `McCluster/McClusterApp.swift`, `McCluster/SiteBar.swift` | App shell with the website's floating pill bar (Play · M coin · World, active tab in the site's red metal); Uprise opens from M's launch tile and invite links, Control from the account button (top right). Now Playing sits above the pill. `McClusterUITests/` drives it with real taps (`bar-play`, `bar-home`, `bar-world`). |
| `Modules/Sources/McClusterDesign` | The website's tokens (`css/style.css :root`): ink `#0a0807`, cream `#f4efe6`, ruby accent `#e5383b` and its metal gradient, surfaces, 18 pt radius; Anton display, Archivo body, Manrope controls and Playfair Display serif (all OFL; Manrope/Playfair converted from `assets/fonts` WOFF2, licenses alongside), the M coin, cards, pills, honest unavailable state. |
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

## Native or website, per section (owner setting)

The owner chooses in Control › System › iPhone app whether Play, M, World and Uprise show the native screens or
that page of the website inside the app (`GET /v1/app/experience`). The app applies the choice when it opens and
keeps the last answer for offline launches. Control in the app is always native. An Uprise invite link always opens
the native invite flow. Launch options for checks: `--experience-web play,world`, `--experience-native`.
Contract: `docs/control-plane/APP-EXPERIENCE.md`.

## Equity Uprise invite fixture

```bash
EU_FIXTURE_STATE="$HOME/Library/Application Support/McCluster Staging/eu-fixture/state.json" node scripts/staging/eu-invite-fixture.mjs --reset
node --test scripts/test/eu-invite-fixture.test.mjs
```

Synthetic accounts only (`*.fixture.invalid`); the password is supplied at run time (simulator checks pass `SIMCTL_CHILD_EU_FIXTURE_PASSWORD`), never built into the app. Launch flags for checks: `--eu-open-url`, `--eu-sign-in <email>`, `--eu-join`, `--eu-open-workspace <slug>`, `--eu-save`, `--eu-discovery-on`.

## Route-by-route verification (site at 251dde77 → app, Hitman simulator, 2026-11-30)

Verified means a UI test drove the installed build with real taps and typing (`McClusterUITests`, run with
`xcodebuild test`), not launch flags. ✅ verified · ⚠️ verified up to the named blocker · ⛔ blocked.

| Route / contract | App | Status | Evidence / exact missing input |
| --- | --- | --- | --- |
| M home, product doors | M: launch tiles to Listen / World / Uprise; other doors open the live site | ✅ | `PublicTests.testHomeLaunchTiles` |
| `listen.html`, `album.html` · `/data/albums.json` | Play: featured release → album (Play/Shuffle) → full player (scrubber, prev/next) → dock reopens player | ✅ | `PublicTests.testAlbumToPlayer` (audio streamed, pause verified) |
| World globe · `/v1/world/news` (2×50, `before`) | Full-bleed globe, country heat (site `heat-scale.js` rule), country drilldown, one story pin + card | ✅ | `PublicTests.testGlobeHeatDrilldownAndStory` (chip and map-marker taps) |
| World feed | Feed with GDELT attribution, offline state with retry | ✅ | `world-4-feed` |
| Member feed · live · missions (`/v1/mnet/feed`, `/v1/mnet/live`, `/v1/mnet/missions`) | World › Feed › Members: signs in as the staging member and shows each answer | ⚠️ | Staging answers HTTP 503 "not connected in isolated staging". Needs those routes in staging, or production member sign-in (PR #821 release + approved native auth client). |
| Account / owner sign-in | Account button → staging owner | ✅ | `ControlTests` (staging sign-in) |
| Control › Home · dashboard | Fleet tiles, Needs attention (Core's reason per device), Ask McCluster | ✅ | `control-1-dashboard` |
| Ask McCluster · `ops_ai_threads/messages`, `core.ai.turn.*` | New chat → typed message → answer, labeled CORE-LOCAL or WORKER | ✅ | `ControlTests.testAskMcClusterRealTurn`; answer came from `core-local` (qwen3:4b), labeled “not a signed worker receipt”. |
| Devices · eligibility · `core.compute.device.test` | Device detail; ineligible device can ask Core anyway and shows Core's own refusal | ⚠️ | `ControlTests.testIneligibleDeviceShowsCoreRejection`. No worker qualifies: Mac mini connected without a ready model; iMac offline. Needs Ollama + model on a worker with ≥4 GiB headroom (memory guard kept in Core). |
| Jobs & signed receipts · `/__staging/receipts/:id` | Jobs & receipts | ⚠️ | Receipt view ready; no pinned worker job can run until a worker is eligible (above). |
| Clusters & pairs | Clusters & pairs | ✅ | 1 cluster listed |
| Approvals & objectives · `/v1/ai/approvals`, `core.resume`, objective tools | Command: live probe of the approvals route | ⛔ | Staging answers 503; `core.resume`/objective tools are not in the staging allowlist (`scripts/owner-workspace-staging.mjs` `allowedTools`). |
| Projects · workstream/build tools | Projects | ⛔ | Same allowlist. |
| Inbox · `/v1/comms/threads`, `/messages` | Control › Inbox: live probe | ⛔ | Staging answers 503 for `/v1/*` outside Core; needs the comms routes + seeded conversations. |
| Sell · orders (shop leads, work orders/bookings, music orders) | Control › Sell: live probe | ⛔ | Order datasets are not on the staging REST allowlist (only `ops_ai_threads`, `ops_ai_messages`, `ops_agent_jobs`). |
| Create · `/v1/social/accounts`, `/v1/social/campaigns`, `/v1/apps` | Control › Create: live probe | ⛔ | Staging answers 503; needs those routes + fixtures. |
| System status · `/v1/health`, `/v1/status` | System › Status | ✅ | production read-only health beside staging status |
| Equity Uprise invite link + hosted preview | Safari preview → “Reopen this invite” → iOS asks → Open → invite in app | ✅ (fixture) | `UpriseTests.testWebPreviewReopensInstalledApp`; not-installed page verified by uninstalling. |
| Invite redemption, member-only join | Progress steps → typed sign-in → join → lands in the creator's space | ✅ (fixture) | `UpriseTests.testFanJoinsSavesAndReturns` |
| Expired / reused invites, cross-workspace denial | Expired message; reused link refused (409); creator A denied creator B's private posts | ✅ (fixture) | `UpriseTests.testExpiredReusedAndCrossWorkspaceDenied` + node tests |
| Saved artists, member home, opt-in discovery | Home: creator space, saved, joined, Discover toggle | ✅ (fixture) | `testFanJoinsSavesAndReturns`, `testDiscoveryIsOptIn` |
| Creator studio: configure, preview, publish, share | Studio: name, tagline, palette/custom accent, announcement, discovery; live preview; Save draft; Publish; invite link + share sheet | ✅ (fixture) | `UpriseTests.testCreatorStudioPublishAndShare` (public page changes only after publish) |
| Equity Uprise on real staging | Same screens, private-staging mode (coordinated contract `dbaefc5c`) | ⛔ | Needs a private staging Supabase project, approval to apply `supabase/pending/eu_creator_invite_staging_v1.sql`, and the Worker deployed there with `EU_CREATOR_INVITE_STAGE=private-staging`. Studio/saved/discovery have no backend contract yet. |
| Universal links / physical iPhone | — | ⛔ | Apple signing team, associated domain + `apple-app-site-association`, and a staging address the phone can reach. |
| Separate “Billboard” issue | — | ⛔ | No reference on the site, repo or earlier sessions; needs the page and steps to reproduce. |


**Quality checks.** Apple accessibility audit on M, Music, World, Uprise and Control (`AccessibilityTests`): contrast,
Dynamic Type scaling, hit targets and clipping fixed in the design system; remaining notes are MapKit's own
“Legal” link and contrast readings over translucent bars. Largest accessibility text size, iPhone SE (3rd gen) and
iPhone 18 Pro Max pass the smoke, Globe and Music tests. Loading (skeletons), empty and offline states (Uprise
offline verified by test) are in every list screen.

**Brand tokens.** Edit `Modules/Sources/McClusterDesign/Resources/Brand.json` (colors, fonts, radius, spacing, motion)
to restyle the app; every screen reads them through `MC`.

**Running the UI tests.** Start the Equity Uprise fixture, copy the staging state into the simulator app's Documents,
then: `TEST_RUNNER_EU_FIXTURE_PASSWORD=… TEST_RUNNER_SHOT_DIR=… xcodebuild test -scheme McCluster -destination 'id=…'`.

## Real Equity Uprise staging: coordination status

The app speaks the coordinated invite contract from `dbaefc5c` (`workers/mccluster/src/eu-creator-invite.js`) whenever the
`eu.stagingApiURL`, `eu.stagingAuthURL` and `eu.stagingPublishableKey` defaults point at a private staging origin; otherwise
it uses the loopback fixture and labels every screen STAGING FIXTURE. Fixture results are never reported as real staging.

| App call | Canonical Worker route (real staging) | Fixture route |
| --- | --- | --- |
| Read invite | `GET /v1/eu/invite` + `x-eu-invite`, `x-eu-workspace` headers | `GET /v1/eu/invites/:code` |
| Redeem | `POST /v1/eu/invite/accept` (same headers) | `POST /v1/eu/invites/:code/accept` |
| Issue link (owner) | `POST /v1/eu/workspaces/:slug/invites` → `/w/:slug#invite=…` (24 h) | same path → `?invite=…` (7 days) |
| Public / member space | `GET /v1/eu/workspaces/:slug/public` · `/private` | same |
| Visitor home | `GET /v1/eu/me/home` (joined only) | same + saved, owned, discovery |
| Creator studio, saved artists, discovery | **no Worker route yet** | `/studio`, `/studio/publish`, `/me/saved/:slug`, `/me/discovery`, `/discover` |

To run the same UI tests against real staging, the owner needs: (1) a private staging Supabase project (HTTPS, not the
production project), (2) approval to apply `supabase/pending/eu_creator_invite_staging_v1.sql` after the org-membership and
Equity Uprise registry migrations, (3) the Worker deployed to a private staging origin with
`EU_CREATOR_INVITE_STAGE=private-staging`, `EU_CREATOR_STAGING_ORIGIN`, `SUPABASE_URL` and the server-only service key,
and (4) one artist owner and one fan provisioned there. Proposed next contract additions (fixture-proven, tests in
`scripts/test/eu-invite-fixture.test.mjs`): studio draft/publish, saved artists and opt-in discovery.

## Isolated staging companion (routes real staging answers 503)

`scripts/staging/owner-routes-companion.mjs` (127.0.0.1:57673) serves labeled fixture data for member feed/live/missions,
Inbox, Sell, Create, approvals and Analytics. It accepts only real isolated-staging sessions (checked against staging
Core's `/auth/v1/user` and `/v1/workspaces/me`; owner routes need the owner). The app shows **REAL STAGING** (what Core
answered) and **ISOLATED STAGING FIXTURE** (companion data) separately on every such screen.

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

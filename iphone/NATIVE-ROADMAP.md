# McCluster iPhone app: native build roadmap

**Goal.** Build the whole McCluster product natively in the iPhone app, including the features from the recent PRs. The app has its own design: the red pill bar and the ruby, Anton, Archivo, Manrope and Playfair type (`McClusterDesign`). No website page is embedded in the app. Areas that aren't native yet are listed on M with their phase, and they open in Safari, outside the app.

**Inventory (2026-12-06).**
- The website has about 30 product areas, Control has about 45 screens, and the Worker API has about 300 routes.
- Since 2026-11-01, 135 PRs have merged and 171 are open.
- Native screens are built against what is on `main`. Each open PR's feature joins its phase when that PR merges.
- The live directory of areas is in `Modules/Sources/McClusterPublic/Directory.swift`.

| Phase | Native scope | Depends on |
|---|---|---|
| **0. Foundation** | Member M Account against production (`McClusterAccount`): email and password sign-in and sign-up with the privacy agreement, password reset, Sign in with Apple and PKCE providers when enabled, Keychain session with one shared refresh, `PlatformAPI` (Worker, rpcs, edge functions), M ID, owner status from `/v1/workspaces/me`, in-app account deletion (App Store 5.1.1(v)), and the everything directory on M | none |
| 1. Music | Every track and creator, album pages (synced lyrics, comments, song test), artists and catalogue, music videos, likes and recents, the listen ledger, purchases, Creator Studio (become a creator, upload, rights) | 0 |
| 2. Social World | Network feed, discover, profiles, follow, posts with media, replies and reactions, bookmarks, notifications, messages, groups, camera posting, front pages, region feed, Policy mode | 0 |
| 3. Equity Uprise and actions | Campaigns and missions, bounties and receipts, cohorts, the League, identity verification, clipping, live missions, HQ stations, lab and pilots (without 3D), the fellowship, FBI legit-check | 2 |
| 4. Commerce and services | Hire and services intake, pay, give and receipts, gallery and store, the desk chat, creator websites | 0 |
| 5. Control | Every Control screen against production, organized as the open Control redesign has it (#912–918: Today · Inbox · Sell · Create · More) | 0 |
| 6. 3D, games, realtime | Halo owner globe layers, the HQ building tour, Server Lab, PRIM3, Game Hub, City Arcade, Chem 108, Table Read, audio rooms, the DAW, rebuilt with RealityKit, SceneKit or SpriteKit | 0 |
| C. Core and compute | The inference layer onto production: owner workspace database, Core's owner AI workspace, the Mac and Windows workers, the app's owner area on production Core (see the Track C section) | none; it runs in parallel and phase 5's owner area needs C2 |

**Out of scope for this app.** Whip has its own sign-in (`/api/auth/*`) and its own apps.

## Track C: Core and compute (the inference layer)

No second backend is needed: the inference layer already exists. **McCluster Core** is the OVH execution plane (`core/`, systemd units in `core/systemd`; `docs/control-plane/MCCLUSTER-CORE.md`). It runs long-running AI turns, the local models, the news desk, scheduled jobs and production rendering, and it routes compute jobs to owned machines with signed receipts. The Worker and Supabase stay the only edge and the only database; Core works against their contracts and never runs parallel auth or storage.

This track gets Core's owner AI workspace and the compute fabric onto production, so the app's owner area (phase 5) has a real backend to talk to. It is mostly backend and database work, so it runs in parallel with the app phases.

| Step | What | Where it stands |
|---|---|---|
| C1. Owner workspace database | Apply `compute_owner_enrollment_v1.sql`, then `compute_owner_workspace_v1.sql` (`supabase/pending/PROMOTION-ORDER.md`, section 26) | Pending and never applied. The enrollment file was amended on 2026-12-06 (compact model), so the native proof (`scripts/owner-workspace-native-check.mjs` and reconciliation `--full-reset`) must be re-run first. Needs owner approval of the exact files, after the applied-ledger reconciliation. |
| C2. Owner AI workspace in production Core | Turn on `CORE_OWNER_AI_WORKSPACE_ENABLED` on the OVH host after C1, and finish the compute backend in the open PRs | Code is flag-gated on #925. Open: #821 (draft owner AI workspace) and its rebuild #919, device jobs #823 and #834, contribution ledger #831, stale-device display #863, ComputeOS economics #921. |
| C3. Mac worker app to production | Move `desktop/macos` ("McCluster for Mac", `org.mccluster.mac.staging`) from the isolated staging Core to production enrollment, with the opt-in Contribute panel (#851) | Staging only today. Needs C1 and C2. |
| C4. Windows worker (EquityNet) to production | EquityNet 0.4.0 shipped in #824; the 0.4.2 installer with an opt-in staging origin is #909 | Staging origin only. Needs C1 and C2. |
| C5. iPhone owner area on production Core | Replace the app's staging owner client (`McClusterKit` staging) with production calls through the Worker (`/v1/core/mcp`, owner bearer), using `PlatformAPI` from phase 0 | Part of phase 5. Needs C2. |

**Order.** C1 → C2 → (C3, C4 and C5 in parallel). C1 and turning on the flag in C2 are owner decisions about production data and the live server; every other step can be prepared and proven on staging first.

## Phase 0: what is done and what is left

**Done.**
- **`McClusterAccount`** contains `AuthClient`, `AccountStore`, `PlatformAPI`, `KeychainSessionStore`, and `MemberSignInView` / `MemberAccountView`.
- **Account button.** It opens the member account. "Open Control" appears only for the house owner and leads to the existing owner area, which still uses staging until phase 5.
- **Directory.** M lists every area and its phase.
- **Tests.**
  - 13 unit tests run against a scripted network: sign-in, sign-up rules, PKCE and nonce, shared refresh, revoked and offline sessions, the 401 retry, owner detection, deletion.
  - UI tests cover the account sheet, the privacy rule and the directory.
- **Production check.** A sign-in attempt for a made-up account got Supabase's real answer, shown as "That email and password don't match an account."

**Needs the owner.**
- Production Supabase enables only email sign-in today, so the app shows only email.
- **Sign in with Apple** needs three things: Apple enabled in Supabase Auth, the Sign in with Apple capability on the app's App ID, and a signing team.
- **Google and other web providers** need two things: the provider enabled, and `mcclusterstaging://auth-callback` added to Supabase Auth's allowed redirect URLs.

**Left for phase 0 (follow-up).** Native push notifications. The platform sends web push today (`/v1/mnet/push/subscriptions`). APNs needs an APNs key, an app capability and a Worker sender.

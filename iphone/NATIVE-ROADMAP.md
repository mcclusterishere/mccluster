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

**Out of scope for this app.** Whip has its own sign-in (`/api/auth/*`) and its own apps.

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

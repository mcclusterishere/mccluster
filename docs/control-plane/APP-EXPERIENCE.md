# iPhone app experience: native or website, per section

The owner chooses, for each public section of the McCluster iPhone app, whether people see the **native
screens** or **that part of the website inside the app**. The choice is made in Control and reaches the app the
next time it opens. No app update is needed.

| Section | Tab in the app | Native screens | Website page in web mode |
| --- | --- | --- | --- |
| `play` | Play | Catalogue, albums, player | `/listen.html` |
| `home` | M | Home and product doors | `/index.html` (the front door; `/` is the World) |
| `world` | World | Globe, feed | `/world-news.html` |
| `uprise` | Uprise | Creator spaces, invites, visitor home | `/equity-uprise.html` |

Page URLs are built from the generated site table (`PLATFORM_ORIGIN` in
`workers/mccluster/src/platform/hosts.generated.js`), never from literals.

**The owner area (Control) is always native and is not a section.** The screen that switches the setting can
never be switched away.

## Where it lives

| Piece | File |
| --- | --- |
| Database (pending, never applied) | `supabase/pending/app_experience_settings_v1.sql` (+ `.rollback.sql`), proof `scripts/app-experience-sql-check.mjs` |
| Worker route | `workers/mccluster/src/app-experience.js`, tests `workers/mccluster/test/app-experience.test.mjs` |
| Control page | System › iPhone app (`#system:app-experience`, alias `#app`): `js/control-room/app-experience.js`, `css/control-app-experience.css` |
| iPhone app | `iphone/Modules/Sources/McClusterPublic/Experience.swift` (`ExperienceStore`, `WebSectionView`), used by `iphone/McCluster/McClusterApp.swift` |

## Contract

- `GET /v1/app/experience` is **public**, because the app reads it at launch before anyone signs in. It carries
  nothing private: `{ sections: { play, home, world, uprise }, web_urls, updated_at, source, owner_area: "native" }`.
  It is cacheable for 60 seconds. Any failure, including the SQL not being applied yet, answers every section
  `native` with `source: "default"`.
- `PATCH /v1/app/experience` with `{ section, mode }` is **house owner only**. The Worker checks
  (`requireHouseOwner`) and then the database checks again (`public.app_experience_set` verifies an owner
  membership of the `mccluster` organization). Unknown sections, including `control`, and unknown modes are
  refused with 400. Until the SQL is applied the answer is 503 `APP_EXPERIENCE_NOT_APPLIED`, which Control shows as
  "not live yet", never as a saved change.
- Every accepted change appends a row to `public.app_experience_changes` recording who changed which section, from
  what, to what. Both tables have RLS on and no grants. Only the two `SECURITY DEFINER` functions reach them, and only
  `service_role` may execute those.

## The app

- At launch it shows the last setting it saved, or native everywhere on a first launch. It then reads the
  setting and saves the answer. A failed read keeps what is already shown.
- Web mode embeds the page in a `WKWebView`. Pages on the site's own host stay in the app. Any other link
  opens in Safari. A load failure shows a plain-language reason and "Try again".
- The web view adds `McClusterApp/1` to its user agent. Before first paint, `js/shell-boot.js` then hides the
  site's own bottom bars and the "now lives at mccluster.org" carry note, because the app's tab bar is the
  navigation. The user agent is presentation only and grants nothing.
- Frames inside a page (the World the site opens over its music, maps, video) always load. Blocking them strands
  the page. A full-page link stays in the app on `mccluster.org` and its subdomains, and opens in Safari elsewhere.
- The loading spinner goes as soon as the page starts to draw.
- An Equity Uprise invite link always opens the native invite flow, even when Uprise is set to web, so no
  invite is lost.
- Launch options for automated checks only: `--experience-web play,world` and `--experience-native`.

## Applying

Owner approval is required (see `supabase/pending/PROMOTION-ORDER.md`, section 27). Until it is applied, the
app and Control both behave as "native everywhere", and nothing breaks.

# McCluster for Mac — staging build (System → Pair This Mac)

A native SwiftUI Mac app that pairs this Mac as a McCluster worker against an **isolated staging
Core**. It reuses the reviewed Mac worker in `core/macos/mccluster-node.mjs` for the one-time
enrollment, the device key, signed check-ins and jobs. It adds no enrollment service, no shared token
and no production path.

- `Sources/McClusterKit`: shared, platform-neutral API and state code (staging client, device and
  receipt models, pairing state, login-Keychain session store, in-memory secret handling). The
  `WorkerInstaller` bridge is macOS-only.
- `Sources/McClusterStaging`: the app. Its sidebar has **System → Pair This Mac**, **Devices** and **Jobs**.
- `Sources/McClusterKitChecks`: behavior checks that run with the Command Line Tools alone. Swift
  Testing and XCTest need Xcode's macro plugins, which the Command Line Tools leave out.

The app does not replace the installed `McCluster.app` (the 1.1.0 JavaScript for Automation website
wrapper). It builds as a separate `McCluster Staging.app` with bundle ID `org.mccluster.mac.staging`.

## Environment and state shown

The banner and the Environment panel name the environment: an isolated staging Core on this Mac's
loopback interface, a synthetic owner identity, and its expiry. **Production pairing: not released.**
Production enrollment depends on PR #821's enrollment schema (`compute_owner_enrollment_v1.sql`), the
Core/edge release and owner approval. This build refuses any coordinator that is not `https://localhost`.

The state is one of **Unpaired**, **Paired** (enrolled; Core shows no fresh heartbeat or reports
offline/paused), **Online** (Core saw a signed heartbeat in the last 60 s) or **Error** (revoked, a
local failure, or an identity enrolled with a different Core). Core is authoritative.

## How pairing works

1. Sign in as the staging owner. The app opens the staging gate with the access code from the
   private state file (mode 0600), signs in as `owner@staging.invalid`, and confirms that Core grants
   owner status. The session is stored in the login Keychain for this device only.
2. **Issue a one-time code and pair this Mac**: Core (`core.compute.enrollment.create`) issues a
   single-use `mcen1` credential that expires in 10 minutes. The app holds it in memory only. It runs
   the reviewed installer under `/usr/bin/script` (a private pseudo-terminal) and types the credential
   once at the installer's hidden prompt, after the prompt has turned echo off. It then wipes the
   bytes. The credential is never shown, logged, stored, placed in a URL or passed as an argument or
   environment variable. You can instead paste a code issued in Control Room → Devices.
3. The worker generates its own Ed25519 key (`identity.json`, mode 0600, never leaves the Mac),
   enrolls, benchmarks its model tier at 4K context (`qwen3:8b` at 24 GB and above, or
   `qwen3:4b-instruct-2507-q4_K_M` below 24 GB) and starts its user LaunchAgents. It publishes the
   model to Core only if the benchmark passes, including at least 4 GiB of available memory throughout.
4. **Run harmless test job on this Mac**: `core.compute.device.test` queues Core's fixed short
   prompt on the device's own model tier, pinned to this node. **Jobs** shows the result and Core's receipt: task, lease,
   attempt, the completing node and its key fingerprint. Core accepted each lease call only with a
   fresh Ed25519 signature from that key.

Worker state for staging lives in `~/Library/Application Support/McCluster Node Staging`, kept apart
from a production install's default directory. The LaunchAgent labels (`org.mccluster.node.adapter`,
`org.mccluster.node.agent`) are the worker's fixed labels. Stop the staging worker before installing
a production one.

## Reproduce on a Mac

Requires: Apple Silicon, the Command Line Tools (`xcode-select --install`), Node.js 20+, Ollama
running on `127.0.0.1:11434` with `qwen3:8b` pulled, and PGlite 0.5.17 outside the repo.

```sh
npm install --prefix ~/Developer/.mccluster-staging-deps --ignore-scripts --no-save @electric-sql/pglite@0.5.17
export PGLITE_MODULE_PATH=~/Developer/.mccluster-staging-deps/node_modules/@electric-sql/pglite/dist/index.js
mkdir -m 700 -p ~/Library/Application\ Support/McCluster\ Staging
MCCLUSTER_STAGING_STATE_FILE="$HOME/Library/Application Support/McCluster Staging/staging-state.json" \
  node scripts/owner-workspace-staging.mjs          # loopback only; no tunnel unless explicitly configured
```

In another terminal:

```sh
cd desktop/macos
swift run McClusterKitChecks                       # 11 behavior checks
./scripts/build-app.sh                             # .build/McCluster Staging.app, ad-hoc signed
open ".build/McCluster Staging.app"                # System → Pair This Mac
# or headless, using the same model the buttons call, writing sanitized evidence:
".build/McCluster Staging.app/Contents/MacOS/McClusterStaging" --proof ~/Library/Application\ Support/McCluster\ Staging/proof.json
```

Clean up: in the app, use **Stop local worker**, or run
`node core/macos/mccluster-node.mjs stop --state-root ~/Library/Application\ Support/McCluster\ Node\ Staging --org-id <staging org> --compute-url <staging coordinator>`.
Then remove `~/Library/LaunchAgents/org.mccluster.node.{adapter,agent}.plist` and the staging state
directory. The staging Core and its data disappear when its process exits.

## Long-term staging on Hitman

Hitman hosts the persistent staging Core (owner's decision, Nov 29 2026):

```sh
PGLITE_MODULE_PATH=~/Developer/.mccluster-staging-deps/node_modules/@electric-sql/pglite/dist/index.js \
  scripts/staging/persistent-staging.sh install 169.254.161.234   # Hitman's Thunderbolt address
scripts/staging/persistent-staging.sh status
```

- Data lives in `~/Library/Application Support/McCluster Staging/persistent`. The database, coordinator
  `https://localhost:57640` and certificate survive restarts. Delete that folder to reset staging.
- Paired devices reconnect without a new code after a restart (verified).
- Hosting staging uses about 0.7 GB, so Hitman (16 GB) stays paired and online but does not pass the
  4 GiB headroom rule for model jobs while it hosts. Other devices take the jobs.

## iPhone owner console (staging)

`Sources/McClusterPhone` is the iPhone app. `Sources/McClusterKit/OwnerConsole.swift` is the shared,
platform-neutral owner logic it uses, for iPad, Watch and Vision targets later. It signs in as the staging
owner (session in the Keychain), lists devices with their signed heartbeat age, role and Thunderbolt or LAN
neighbors, shows clusters, issues a one-time code for a Mac or PC (shown once, hidden until revealed; copying
puts it on the local-only pasteboard for 90 s), and runs Core's test job pinned to an *eligible* device with
the receipt. An iPhone never runs the worker itself.

```sh
XCODE=~/Downloads/Xcode-beta.app SIM=<iOS 27.3 simulator UDID> ./scripts/build-iphone-sim.sh
```

- The script uses an explicit Xcode (it must match the installed simulator runtime) and a separate DerivedData
  folder. It never changes `xcode-select`.
- Place the staging state file in the app's own container:
  `xcrun simctl get_app_container <UDID> org.mccluster.phone.staging data` + `/Documents/staging-state.json`,
  mode 0600. It stays on the Mac's disk and is never bundled.
- `--staging-sign-in` and `--tab devices|clusters|jobs|account` are launch options for automated screenshots
  only.
- A physical iPhone needs signing with a development team and a reachable staging origin; neither is
  configured here.

## Not covered here

No iOS build (the iPhone SDK needs Xcode), no notarized or distributable app, no production
enrollment, and no two-Mac or Prime routing.

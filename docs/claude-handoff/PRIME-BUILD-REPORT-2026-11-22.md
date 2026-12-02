# Prime build and test report, 2026-11-22

## Deliverables

| Item | Value |
| --- | --- |
| Branch | `prime/windows-desktop-compute-client` (worktree `C:\Users\Mattm\Equity Uprise App\mccluster-prime`) |
| Commits | `1608dc76` (client and panel), `a9a73111` (reasoning-output fix), `dae9f93a` (local chat through the node adapter), `4800f4e7` (LICENSES.md), based on `origin/main` `b51ede03a4faefe000749ec71630b1a584146fed` |
| Pushed | No. No GitHub credential on Prime; owner chose to stay local. Bundle `evidence\2026-11-22-prime\prime-windows-desktop-compute-client-4800f4e7.bundle` (copy in OneDrive\Documents\mccluster-backups). |
| Licences | 12 dependencies and models inventoried at pinned revisions from primary sources, each independently re-checked, all agreed. Shipped WebView2 SDK is BSD-3-Clause and its notice already ships; EXO v1.0.71 is Apache-2.0 (reuse allowed with notice, no copyleft); only the mlx-community Qwen weights lack a pinned revision. `desktop\windows\LICENSES.md` |
| Runnable build | `mccluster-prime\desktop\windows\dist\app\McCluster.exe` 0.2.0, SHA-256 `441FE9BD…D9CB`, built with the in-box compiler, 55 desktop checks |
| Installer | Not built for 0.2.0 (no NSIS, no .NET SDK). The owner's 0.1.0 preview installer was run once, user scope, and verified. |
| Evidence packet | `C:\Users\Mattm\Equity Uprise App\evidence\2026-11-22-prime\` (task, inputs, diff, tests, runs, unresolved) |

## Checkout versus live

The local checkout was at `396760eb` (2026-10-26), 1,010 commits behind `origin/main`. `origin/main` is `b51ede03` (2026-11-20). The live API reports `deployment_sha b51ede03…`, the live shell asset is versioned `b51ede03a4fa`, and GitHub Pages last published 2026-11-20 22:29 UTC. Live site and main agree; the old checkout did not, so the worktree was cut from `origin/main`.

PR #821 (draft, head `e996acf2`, 80 files) adds the owner Devices and pair routing on top of `b51ede03`. Its approved staging origin had already expired before this session (NXDOMAIN), so sign-in and owner chat against staging could not be checked. PR #821 is not merged and not deployed; its approval boundary says keep it draft.

The Windows app does not exist on `main`. Its only source was the preview zip in Downloads (`McCluster-Windows-x64-Preview-0.1.0`). It is now in the repository under `desktop/windows/`.

## What was built

The 0.1.0 shell (WinForms + WebView2 Evergreen) is kept as is: the window loads `https://mccluster.org/`, navigation is confined to `mccluster.org`, `matthew.mccluster.org` and `humanuprise.com`, social sign-in goes to the system browser, and there is no session bridge into native code. UI parity comes from reusing the site's own routes, including the owner's Ask McCluster surface at `control.html#home:ask`.

One native Compute panel was added. It shows, with distinct labels:

- Connection: the public API health with its deployment SHA, and the OVH Core compute gateway health. When the gateway is down it says so and marks remote and group targets unavailable.
- This device: CPU, memory, GPU, and `hardware_mode` derived with the node agent's rule (GPU evidence only from a model loaded in VRAM).
- Local models grouped by verified hardware (from Ollama on loopback), with an explicit "no model installed, local inference not available" state.
- Enrolled worker state from the node doctor's state root (`%ProgramData%\mccluster-node`), without ever reading the identity key.
- The fallback policy, printed in the panel.
- Run on: this device, one remote worker, a verified shared-model group. Remote and group choices are disabled with the reason when the Core is unreachable, and when available they route to the signed-in site surface, which the Core stores and streams back.
- Local jobs with stable ids, atomic JSON files, receipts, draft persistence and interrupted-job recovery.

Sources stay inside the C# 5 subset so the in-box compiler builds them. The SDK project is kept for the ordinary build.

## Evidence from real runs on Prime

| Check | Result |
| --- | --- |
| 0.1.0 preview installer, user scope | Exit 0, installed to `%LOCALAPPDATA%\McClusterDesktop\App`, WebView2 DLLs Microsoft-signed, Start menu shortcut present |
| 0.1.0 preview launch | Window "McCluster" rendered through WebView2 157, connected to Cloudflare and CloudFront over 443 |
| 0.2.0 in-box build | Success, warnings as errors, 79,872-byte exe |
| Desktop tests | 50 checks passed (navigation policy, job store recovery, JSON) |
| Node doctor tests (`core\windows\tests`) | 461 passed, 0 failed. This script was marked unverified on Windows before today. |
| Node doctor report | Radeon integrated GPU, 512 MiB registry VRAM, Vulkan capable; Ollama running CPU-only; no node files; no scheduled tasks |
| Status probe | API HTTP 200 at `b51ede03`; compute gateway HTTP 530; `hardware_mode gpu-present-unverified`; 0 local models; local inference unavailable |
| Real local job | `local.inventory` over `desktop\windows\src`: 11 files, 85,777 bytes, manifest SHA-256 `1411a81a…`, 20 ms, receipt states `hosted_inference_used: false` |
| Honest local chat (before the model) | `ai.chat` refused with "No local model selected … local inference is not claimed until one is installed" |
| Local inference (after approval) | `OLLAMA_IGPU_ENABLE=1` set, Ollama restarted and selecting `Vulkan0`; `qwen3-vl:4b` pulled (3.34 GB); one real `ai.chat` job answered with the model 100% in GPU memory, `hardware_mode gpu-verified`, 7.3 gen tok/s, 70 s wall; the doctor's `-Report` shows the same load |
| Node doctor benchmark (run 1) | 6.98 gen tok/s, 905 prompt tok/s, 100% GPU, but tier D refused: 846 MiB free with the model loaded against the 3.7 GiB floor while the owner's apps are open |
| Node doctor benchmark (run 2, 4.9 GiB free before load) | 7.04 gen tok/s, 831 prompt tok/s, 100% GPU, still refused: 1.4 GiB free with the model loaded. Failed admission, separate from chat succeeding |
| Core compute tests on Prime | 13 test files from `npm run test:compute`, exit 0 with Node 24 |
| Node Ollama adapter on Prime | `ollama-adapter.mjs` on 127.0.0.1:4790, `/health` ok, `/ready?implementation=qwen3-vl.4b.local` 200 with digest `a1b29c24…` |
| App to worker path (local) | Desktop `ai.chat` job through `POST /execute` on that adapter: `executor_path node-adapter`, `done_reason stop`, 434 tokens at 7.41 tok/s, 100% GPU, receipt saved (`runs\job-chat-via-adapter.json`) |
| OVH read-only inventory | `evidence\2026-11-22-prime\ovh-state.md`: VPS `rescued`, gateway 530, backup enabled, no snapshot, full read/write tool set available to the connector, only reads used |
| PR #823 staging harness on Prime | PASS 10/10 in 41 s at `dfb785e6` with Node 24, PGlite 0.5.17 (sha512 verified) and OpenSSL 3.2.3: real gateway and real node agent over TLS, signed receipt with verified node attestation, duplicate-result refusals, retry on attempt 2, revocation. Fixture executor, no inference, no real device beyond Prime. `evidence\…\staging-device-jobs\PROOF.md` |
| Shiloh Macs (mini, iMac) | Not enrolled, no receipts: no device access from this session; at the time no reachable Core gateway. Operator runbook: `SHILOH-MACS-ENROLLMENT-RUNBOOK.md` |
| PR #821 release candidate (2026-11-23) | Head `e996acf2` clean against main, CI green; conflicts with #823 in the three documented files; PGlite SQL suites pass on Prime (37 + 101 assertions, single-session); runtime/browser suites not executable on Windows (test-helper path handling), green on Linux CI. Native-PG concurrency checks specified in `RC-821-NATIVE-PG-CONCURRENCY-SPEC.md`. No approved private staging route for the Macs exists; smallest next approval in `RC-821-RELEASE-CANDIDATE.md` |
| OVH Core restored (owner-authorized, 2026-11-23 03:46 UTC) | One change: netboot `rescue` → `local` (task 3821305 `setNetboot`, done). From outside at 03:47:21 UTC: `core.mccluster.org/health` 200 `ok:true` deployment `eb942248`; `compute.mccluster.org/health` 200 `ok:true` protocol `mccluster-compute/1`. No reinstall, kernel, port, firewall, SSH, auth, deploy or enrolment change. Receipt: `evidence\2026-11-22-prime\ovh-restore-receipt.md` |
| Close mid-job, reopen | A 2.2 GB inventory was killed at 10 of 76 files; the file on disk read `running`; the next start recovered it as `interrupted` with input and progress kept |
| 0.2.0 window | Opened, loaded `mccluster.org/` successfully, probe logged beside it |

## Equity Fighter 0.3.0 on Prime (2026-11-23)

Separate scoped worktree `C:\Users\Mattm\Equity Uprise App\mccluster-equity-fighter`, branch `prime/equity-fighter-desktop`, four commits over the 0.2.0 branch head `4800f4e7` (which is untouched): `896bc8e1` installer round-trip tests written before the installer, `cae7f136` 0.3.0 (Proof Mode, parity audit, per-user installer), `ff3c422d` the fixes for 49 confirmed findings of a 63-agent adversarial code review (9 refuted), `8adf47af` the fixes from a 56-agent verification of these reports against the evidence (a context-route timeout is now a failure, not a cancellation; PROOF-MODE.md and README.md say exactly what the code does). Clean tree at `8adf47af`; incremental bundle `evidence\2026-11-22-prime\prime-equity-fighter-desktop-8adf47af.bundle`, local only. Nothing merged, deployed, published, uploaded or installed outside the throwaway test roots; no live infrastructure touched; the Macs were not paired or enrolled (Dot's).

| Check | Result |
| --- | --- |
| Build at `8adf47af` (clean tree, in-box compiler) | 91 desktop checks, then `payload.zip` (six shipped files, ordinal order, fixed timestamps, manifest with SHA-256 and sizes, `source_commit 8adf47af`, `built_from_clean_tree true`), then the setup candidate, then 70 installer checks against it, then `dist\McCluster-Windows-x64-Setup-0.3.0.exe` SHA-256 `2a0a74f9…61ff` and `SHA256SUMS.txt`. Copies, the manifest and the full build transcript in `evidence\…\build-0.3.0-8adf47af\` and `evidence\…\tests\`. The previous clean build at `ff3c422d` (setup `64aac1a6…e9b5`, app `67239d5d…`) produced the Proof Mode runs below; its outputs were not copied into the packet |
| Installer round trip (first time verified on Prime) | Install into a throwaway per-user root: every file hash and size equals the manifest, receipt written and parsed, Start Menu shortcut, HKCU uninstall entry with NoModify/NoRepair; idempotent reinstall; uninstall removes exactly the receipt's files, the shortcut, the key and itself after exit, keeps a foreign file, removes an empty folder; refuses a root outside the user profile (exit 3, nothing written) and a registry key outside the uninstall hive |
| Smart App Control | Enforcing. Some fresh compiles of the test executables or the setup candidate were blocked by hash (CodeIntegrity 3033/3077/3118) and the next compile of identical sources was allowed; the build script fails loudly and writes no setup in that case. Nothing changed; a publisher-signed build is the real answer |
| Proof Mode, signed done receipt | `job_00bdf725…` (`runs\job-proofmode-0.3.0-final.json`): Auto chose the node adapter (reason recorded), `qwen3-vl:4b` 100% in GPU memory, `hardware_mode gpu-verified`, 1 attempt, 70,410 ms, context route `https://mccluster.org/company` (HTTP 200, SHA-256, attempt number, observed_at), three sourced public data points with timestamps, `inference.mode single-device`, `hosted_inference_used false`; signed by this device's key `8f35aa94…` |
| Receipt verification (separate booleans) | `signature_consistent`, `key_trusted` (against the key id from `--device-key`), `output_matches`, `input_matches`, `job_id_matches` all true; a copy with one word changed in the result: consistent and trusted but `output_matches false`, `verified false`, exit 1. The two 0.3.0 receipts from earlier in the day re-verified with trust and hash binding. A re-signed forgery with a second key is refused as untrusted (test) |
| Honest failures kept | One run (while headless Edge reference captures were running on the same machine) spent its 1536-token budget reasoning and produced no answer: a signed `failed` receipt with the reason (`qwen3-vl:4b` ignores `think:false`; the same prompt had answered in 156 s on an earlier compile, a shorter prompt answered in 70 s on the shipped one). A done job from the pre-fix binary carried an unsigned receipt (key-file entropy mismatch); fixed in `ff3c422d`, where an unsignable receipt makes the job failed and a legacy key file migrates once with the same key id |
| Existing first-party app | The 0.1.0 preview (the only prior first-party Windows app) was audited in the first session: setup hash matched its bundled sums, not publisher-signed, installed user-scope, launched and rendered the live site through WebView2 157; 0.3.0 keeps that shell (same navigation policy, no session bridge) and adds the panel, so the parity audit was run on 0.3.0 only. Observed in passing: Ollama moved from 0.40.16 to 0.40.17 between 02:03 and 04:50 UTC on 2026-11-23, presumably its own updater; the agent installed nothing |
| Reproducibility | Same script, explicit shipped list, fixed zip timestamps, manifest with every hash and the source commit. Not bit-identical: the in-box compiler predates `/deterministic`, so `McCluster.exe` (and therefore `payload.zip` and the setup) hash differently per compile; the WebView2 files, licence and README hash identically. Test output of the shipped build saved under `evidence\…\tests\` |
| Parity audit, same revision | Eleven routes at 1280x800 and 390x844 inside the shell, live revision `b51ede03` observed before and after each run, every route overflow-free at its viewport, the site's own redirects recorded (`login.html` → `account.html`; `control.html`, `dashboard.html`, `help.html` → `matthew.mccluster.org`), the 404 and the unreachable legacy host as failure states, the external navigation blocked. Pixel comparison at 1280 wide against Edge headless at the same device scale factor (1.25): static routes 0.5 to 1.1% differing pixels, centred gate pages 6.5 to 6.8% (the shell's classic scrollbar shifts the card by 5 CSS px), the World 26% (animated scene). At 390 wide no plain-browser reference exists: Edge headless enforces a 500 CSS px minimum layout width (probe captures kept), so the shell's own narrow render stands on its audit alone. `evidence\…\parity\PARITY-REPORT.md` |
| EXO rank-receipt adapter | `--exo-rank-probe` against `127.0.0.1:52415`: runtime unreachable, `inference_mode unknown`, `inference_verified false`; a two-member fixture yields `two-rank-exo (untested)`; `shared-inference` is never emitted. Nothing installed. Mixed Radeon/Metal is scoped in `PROOF-MODE.md` as unsupported by any pinned runtime |

Still yours after this brief: a code-signing identity (Smart App Control), whether to raise the reasoning budget for `qwen3-vl:4b` or pick a model that honours `think:false`, and pushing the branch when a credential is available.

## Trusted install, signature gate and the Radeon receipt (2026-11-23, afternoon)

Brief: trusted install on Prime and one real local Radeon job with a visible signed receipt; sign through an existing publicly trusted publisher or finish the package and gate and report the dependency.

| Check | Result |
| --- | --- |
| Signing identity on Prime | None: no code-signing certificate in the user or machine store, no signtool, no Azure Artifact Signing client. Not bought, not self-signed, nothing installed |
| Release gate (`desktop\windows\release-gate.ps1`, commit `fab1d108`) | Checks every first-party binary and the setup for a valid, timestamped Authenticode signature chained to a publicly trusted root and the sums; refuses self-signed and test certificates; `-Sign -Thumbprint` signs with an RFC 3161 timestamp when an identity exists. Ran against the build: sums OK, three WebView2 files valid Microsoft signatures, `McCluster.exe` and the setup unsigned, gate FAILED with the dependency named in `dist\release-status.json` (copy in `evidence\…\install-0.3.0\`). `build-inbox.ps1 -Release` fails on that gate; without `-Release` the build is marked a developer build |
| Exact external dependency | A code-signing certificate from a publicly trusted CA (OV or EV) in the signer's store, or Azure Artifact Signing (formerly Trusted Signing: Azure subscription plus identity validation), per Microsoft's Smart App Control guidance. Then `release-gate.ps1 -Sign -Thumbprint <id>` and a rebuild |
| Smart App Control | Was enforcing (state 1) during the morning's builds and blocked several fresh compiles by hash. The owner turned it off (state 0) during this brief; the agent changed nothing. Consequence: the install below proves the install path and the receipt, not SAC admission |
| Clean install on Prime | The 0.1.0 preview was removed with its own NSIS uninstaller (`/S`, exit 0, folder gone); `McCluster-Windows-x64-Setup-0.3.0.exe` (sha256 `58f6c50e…`, developer build at `8adf47af` plus the uncommitted panel change, later `fab1d108`) installed silently for the user: receipt, Start Menu shortcut, HKCU uninstall entry, 0.3.0 files with manifest hashes. Installed `McCluster.exe` is unsigned |
| Radeon job on the installed binary | `job_c07c7e38…` (`runs\job-installed-0.3.0-radeon.json`): Auto chose the node adapter, `qwen3-vl:4b` 100% in GPU memory, `hardware_mode gpu-verified`, 68,968 ms, one attempt, context route `mccluster.org/company`; receipt signed by device key `8f35aa94…`; `--verify-receipt`: verified, key trusted, output, input and job id bound |
| Visible signed receipt | The Compute panel now computes the verdict with the same verifier as the CLI and shows it above the receipt JSON. Screenshot of the installed app with the job selected: "Signed by this device's key 8f35aa94e6f3… (ECDSA P-256 over canonical JSON). Bound: output hash, input hash, job id. VERIFIED." (`evidence\…\install-0.3.0\panel-zoom-signed-receipt.jpg`, `panel-full-signed-receipt.jpg`) |
| Sync | Owner signed `gh` in; `prime/windows-desktop-compute-client` (4800f4e7) and `prime/equity-fighter-desktop` (fab1d108) pushed; draft PR #824 opened; main checkout fast-forwarded to b51ede03. The WebView2 redistributables the build takes from the preview folder were preserved under `Equity Uprise App\webview2-1.0.4022.49\` before the preview was removed |

Items 2 to 5 of the brief (contribution flow, metering and work units, append-only ledger, staged evidence) are in progress on two branches: `prime/contribution-ledger` (cut from PR #823, contract in `docs/control-plane/COMPUTE-CONTRIBUTION-LEDGER.md`) and `prime/equity-fighter-desktop` (doctor limits, desktop Contribute panel).

## Remote and pooled flows: none verified

- Windows request through OVH to one enrolled Mac: not verified. When this section was first written the OVH VPS `vps-af4e71d9.vps.ovh.us` was in state `rescued` and `compute.mccluster.org` answered HTTP 530; since the owner-authorized restore on 2026-11-23 03:46 UTC both Core health routes answer 200 (the status probe at 05:42 UTC agrees), but no Mac is enrolled, so the flow is still unverified.
- Pooled two-Mac request: not verified and not possible today. It needs PR #821 promoted, its pending SQL applied, and two enrolled, benchmarked M1 Macs.
- Owner sign-in in the window: not exercised, because the agent does not enter the owner's credentials.

## Prime as a worker

Prime already is the production node `owner-windows-pilot` (`node_ef14a2b1…`), enrolled 2026-11-14 by a Codex-built "CorePilot" whose state lives in the Codex Store-app sandbox and whose source is outside this repository. Its Ollama model store is on an unmounted 50 GiB VHDX. The repository's own Windows node doctor has never been installed here. These two setups should be reconciled before Prime takes jobs again (see `unresolved.md`, item 9).

## OpenClaw gateway

Not onboarded. The Companion 2026.11.3 installs its gateway into a WSL distro bound to loopback 18789, and WSL is not installed on Prime. Installing WSL needs administrator rights, a reboot and an Ubuntu download, none of which the agent did. The tray log confirms no gateway is configured. The Companion's own local inference is also off.

## Blockers that need you

1. Done: `qwen3-vl:4b` pulled and `OLLAMA_IGPU_ENABLE=1` set with your approval; local inference is verified. Still yours: whether Prime should be a persistent worker given the headroom refusal (free the memory the browser, ChatGPT and Claude hold, or revisit the 4 GB floor), and whether to keep or remove the pilot's unmounted VHDX store. Note that `qwen3-vl:4b` ignores `think:false` on this Ollama build, so answers cost about 400 to 500 tokens of reasoning first.
2. Sign `gh` in (or push from another machine) so the branch can be pushed and a draft PR opened.
3. Install the .NET SDK 8 (and NSIS 3.11) if a 0.2.0 installer should be built on Prime, or build it in CI.
4. Done 2026-11-23 03:46 UTC with your authorization: netboot back to local, Core health 200. The remote worker flow still needs an enrolled Mac (Dot's staging handoff).
5. Decide whether to install WSL for the OpenClaw gateway.
6. Remove the 0.1.0 preview from Installed apps if it should not stay.

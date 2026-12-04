# HANDOFF 2026-11-24 (read this first)

Every code change from this session is pushed to `mcclusterishere/mccluster`. Nothing is merged
unless marked. Full state per workstream: `node .mccluster/checkpoint.mjs resume --max-chars 60000`.

| Work | Branch | PR | State |
|---|---|---|---|
| McCluster for Windows 0.3.0 (Proof Mode, installer, Core submit) | prime/equity-fighter-desktop | #824 | pushed a885b4e9; blocked on a code-signing identity |
| Compute contribution ledger and metering | prime/contribution-ledger | #831 draft | pushed b9c2ed1d; stacked on #823, needs rebase |
| Durable context / workstream checkpoints | prime/durable-context | #832 | MERGED to main; table applied to production 2026-11-24; needs Core promotion then `workstream-sync --apply` |
| Real-device staging and routed job | prime/staging-device-proof | #834 draft | pushed f3407f8d; Mac proof waits on the owner's Cloudflare Access setup |
| Hitman's Halo | prime/hitmans-halo | #833 | pushed (separate session) |
| Music: one McCluster, credits, Benji Chase albums, Audio Engineer EP, artist view | prime/music-fixes | #835 draft | pushed 538c5f90d (24 commits by workflow wf_9ddc43f0-e89, NOT yet verified by the lead; PR title/body out of date) |
| Creator Studio redesign, slice 1 | prime/creator-studio-redesign | #838 draft | pushed 29756f29c |
| Windows desktop compute client | prime/windows-desktop-compute-client | - | pushed 4800f4e7 |

## Not done, in order
1. Music follow-up on prime/music-fixes: Equity Uprise as a group with six members (McCluster,
   Angel Kastro, Ocho, Los Fidel, Old Jay, Pax Tha Collector); rename PAX to Pax Tha Collector;
   a Producers section separate from Artists; verified badge on profile and bubble for every
   artist or producer on an Equity Uprise release. Then verify the 24 commits, update PR #835.
2. Database: main has 384 migration files, production has 389. A Codex prompt for this and
   for all pending SQL in the PRs was given to the owner in chat on 2026-11-24.
3. Core promotion (owner approved): dispatch only when main matches production's ledger.
4. Creator Studio slice 2 (multitrack), signed-in and real-device checks for slice 1.

## Local only (this laptop, not in Git: the repo is PUBLIC)
`.mccluster/` checkpoints, the plans and handoffs in this folder, `evidence/`, `music-inbox/`
(the supplied Audio Engineer cover; a copy is used on prime/music-fixes), `webview2-1.0.4022.49/`.
They hold internal hostnames and device details, so they were not pushed. Back this folder up.

---

# Resume point (saved 2026-11-23, after the Equity Fighter brief)

Update 2026-11-23 (night): `prime/equity-fighter-desktop` is at `fdac2d06` (desktop 0.4.0 with Contribute, doctor pause/limits/revoke, agent claim gate; PR #824). `prime/contribution-ledger` is at `b9c2ed1d` in worktree `mccluster-contribution` (ledger SQL pending only, Core service behind a flag, metering; draft PR #831 stacked on #823, which has since moved to `7a4e86a0`, so #831 needs a rebase). Confirmed review findings and their fixes: `evidence\2026-11-22-prime\findings-*.json`. Open items are in each PR body. Plans written but not started: `DONATION-NETWORK-PLAN.md` (cross-platform donation network, split mode), the skill-as-app "OS" frame, and durable workstream checkpoints through Core's `core.resume` (today it returns none of this work). Next step agreed in chat: loopback staging on Prime with the real Ollama adapter for the first Core-routed AMD job.

Update 2026-11-23 (afternoon): the owner signed `gh` in; both branches are pushed (`prime/windows-desktop-compute-client` @ 4800f4e7, `prime/equity-fighter-desktop` @ fab1d108) and draft PR mcclusterishere/mccluster#824 is open for the 0.3.0 branch; the main checkout is fast-forwarded to b51ede03. The evidence packet stays local. Earlier text below describes the state before that.

Everything lives on Prime; nothing was pushed to GitHub (no credential was available, owner chose to stay local). No uploads were made.

| Item | Where |
| --- | --- |
| Equity Fighter worktree | `C:\Users\Mattm\Equity Uprise App\mccluster-equity-fighter`, branch `prime/equity-fighter-desktop` @ `8adf47af`, clean tree (four commits over `4800f4e7`: installer tests first, 0.3.0, review fixes, verification fixes) |
| 0.2.0 worktree (untouched) | `C:\Users\Mattm\Equity Uprise App\mccluster-prime`, `prime/windows-desktop-compute-client` @ `4800f4e7` |
| PR worktrees (read-only) | `mccluster-pr821` @ `e996acf2`, `mccluster-pr823` @ `dfb785e6` |
| Base | `origin/main` @ `b51ede03a4faefe000749ec71630b1a584146fed` (also what the live site and API run) |
| Bundles (local only) | `evidence\2026-11-22-prime\prime-equity-fighter-desktop-8adf47af.bundle` (incremental over b51ede03) and `prime-windows-desktop-compute-client-4800f4e7.bundle` |
| Built 0.3.0 | `mccluster-equity-fighter\desktop\windows\dist\` (app, `payload.zip`, `McCluster-Windows-x64-Setup-0.3.0.exe` `2a0a74f9…`, `SHA256SUMS.txt`); copies and build transcript in `evidence\…\build-0.3.0-8adf47af\` and `evidence\…\tests\`. Rebuild: `build-inbox.ps1 -Tests -Installer` from a clean tree (add `-AllowDirty` while editing); if Smart App Control blocks a fresh test binary, run it again. Binaries are not bit-identical across compiles (in-box csc) |
| Device key | `%LOCALAPPDATA%\McClusterDesktop\keys\receipt-signing.p256.dpapi`, key id `8f35aa94e6f38c16674c1a7bec737cf1` (`McCluster.exe --device-key`); receipts signed before 0.3.0's entropy change still verify |
| Node adapter | 127.0.0.1:4790 (`node core\src\compute\ollama-adapter.mjs` with `MCCLUSTER_OLLAMA_MODEL=qwen3-vl:4b`, `MCCLUSTER_OLLAMA_IMPLEMENTATIONS=qwen3-vl.4b.local=qwen3-vl:4b`); Ollama 0.40.16 on 11434 with `OLLAMA_IGPU_ENABLE=1` |
| Evidence packet | `evidence\2026-11-22-prime\` (inputs.json `equity_fighter_result_2026_11_23`, runs, parity with `PARITY-REPORT.md`, build, review findings, unresolved.md) |
| Reports | `PRIME-BUILD-REPORT-2026-11-22.md` (section "Equity Fighter 0.3.0"), `desktop\windows\README.md` and `PROOF-MODE.md` in the worktree |
| Dot | `DOT-HANDOFF-821-STAGING.md` (rev 3) is the Mac staging brief; Dot owns pairing and physical proofs; this session did not touch the Macs |

Tools (none on PATH): git `%LOCALAPPDATA%\github-copilot-git-2.56.0-1\cmd\git.exe` (commit with `-c user.name=... -c user.email=...` from the branch's author; no global identity), node `%LOCALAPPDATA%\OpenAI\Codex\runtimes\cua_node\bbc9141fe9f920ac\bin\node.exe`, in-box csc `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`, Edge headless for reference captures (`--force-device-scale-factor=1.25`, fresh `--user-data-dir` per launch).

Restore a bundle elsewhere: `git clone https://github.com/mcclusterishere/mccluster.git && git -C mccluster fetch <bundle> prime/equity-fighter-desktop:prime/equity-fighter-desktop`.

## Open after this brief

1. Code-signing identity for the setup (Smart App Control blocks some fresh unsigned binaries by hash).
2. `qwen3-vl:4b` ignores `think:false`; decide on a larger reasoning budget or another model.
3. Push both branches and open draft PRs when a GitHub credential exists on Prime or from another machine.
4. Mac rank receipts and any two-rank EXO claim: Dot's physical preflight through the staging handoff; the desktop only reads receipts, never claims.
5. Earlier items unchanged: Prime as persistent worker (headroom refusal), the pilot's VHDX store, WSL for OpenClaw, removing the 0.1.0 preview.

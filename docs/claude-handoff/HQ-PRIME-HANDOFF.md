# Handoff: HQ interior v2, finish on Prime

Paste this into a new Claude Code (or Codex) session opened on Prime, in `C:\Users\Mattm\Equity Uprise App`.

---

You are on **Prime**, the owner's Windows PC with a Radeon GPU. Blender 5.3 is at
`C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`. If `git` is not on PATH, it is at
`%LOCALAPPDATA%\github-copilot-git-2.56.0-1\cmd\git.exe`.

## The job

A cloud Claude session rebuilt the Equity Uprise HQ interior on branch `claude/equity-uprise-hq-rebuild-zoz1v7` (repo
`mcclusterishere/mccluster`):

- It merged about 620 building devices and the vendor monitors with the floating Halo Globe. The merged build passed
  86/86 checks (commit `45787ab60`).
- It replaced placeholder device sizes with manufacturer datasheet sizes (commit `8d0ca4fd2`).

That machine has only 4 CPUs and can't reach Prime. The owner wants the rest finished here: the rebuild, the 86 checks
and the full render set.

## Steps

1. **Get the branch.** Make a new worktree of the repo, separate from the other worktrees here:

       git -C "C:\Users\Mattm\Equity Uprise App\mccluster-prime-offline-staging" fetch origin claude/equity-uprise-hq-rebuild-zoz1v7
       git -C "C:\Users\Mattm\Equity Uprise App\mccluster-prime-offline-staging" worktree add "C:\Users\Mattm\Equity Uprise App\mccluster-hq-prime" -b hq-prime origin/claude/equity-uprise-hq-rebuild-zoz1v7

   Work only inside `mccluster-hq-prime`.

2. **Read before doing anything:**
   - `docs/design/equity-uprise-building/production/hq-interior-v2/HANDOFF.md`, the cloud session's handoff. It
     decides what's next.
   - The `README.md` in that same folder, which has the Windows commands.
   - The repo's `AGENTS.md` and `CLAUDE.md`.
   - `docs/design/equity-uprise-building/AGENTS.md`. Run its context audit, then read `REFERENCE-AUTHORITY.md` and the
     files it orders.

3. **Run what HANDOFF.md says is next,** with the README's Windows commands. That is probably: rebuild with the
   sourced sizes, then the 86 checks, then, only if all 86 pass, the renders. The renders are studio sheets of every
   device, every floor view, the electronics close-ups, before/after, and two high-quality Halo shots.

4. **Long runs:**
   - Programs your session starts are killed when your turn ends. Launch long Blender jobs detached:

         Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<runner.ps1>"' }

   - Make them resumable: write PNG frames, skip frames already on disk, retry on failure, and log to a file.
   - Tee Blender's full output to a file too. Detached jobs on Prime have died twice with no trace in the event logs.

5. **Verify.**
   - Read the check output. All 86 must pass.
   - Open a sample of the renders and look at them.
   - Report anything wrong honestly.

6. **Commit** on the branch. Before any push, `git fetch` and rebase onto `origin/claude/equity-uprise-hq-rebuild-zoz1v7`,
   because the cloud session may still commit there. **Never force-push.** For a large `.blend` or images, follow
   whatever HANDOFF.md / README says about LFS or where outputs belong.

7. **Checkpoint.** Run from `C:\Users\Mattm\Equity Uprise App` with
   `%LOCALAPPDATA%\OpenAI\Codex\runtimes\cua_node\bbc9141fe9f920ac\bin\node.exe .mccluster/checkpoint.mjs`:
   - Record events of kind `done`, `verified` with `--evidence`, and `open`.
   - Set `--next` on the workstream before you stop. Use `resume` to see the existing workstreams.

## Leave these to the owner (list them in your report, don't decide them)

- **Six devices with no sensible mount:**
  - the two Floor 2 conference cameras, blocked on the feature wall
  - the roof Wi-Fi point (it would also need an outdoor-rated model)
  - its two network jacks
  - the routing-display decoder
- **Three sizes published only as drawings:** the Notifier CAB-B4 outside size, the Sentrol door-contact flange, and
  the AR3100 rack rail setback.
- **Other open decisions:**
  - the McCluster office artwork
  - whether to update the Halo spec to the new size
  - the two roof equipment moves
  - approval of the decorative furniture taken from the concept images
  - staff with both a new station and their original desk
  - the Floor 6 prep-desk placement

## Hard rules

- **Logos:** never draw, trace or approximate a logo. Supplied artwork only.
- **Building geometry:** don't add rooms, don't invent mounting structures, don't move shared building geometry.
  Generated images are never geometry authority.
- **Existing local HQ files:** leave everything in `%USERPROFILE%\Documents\Equity Uprise Show\HQ Blender Studio\`
  untouched. That includes `EU_HQ_Interiors_v2.2-prime.blend` (an older Prime copy built from cloud v2.1, `0764917`)
  and `EU_HQ_Interiors_v2.1-cloud-0764917.blend`. Write any outputs there under new filenames.
- **Separate work on Prime:** don't touch the get-it-back microdrama. That means
  `%LOCALAPPDATA%\McCluster\Productions\get-it-back*`, the `mccluster-prime-offline-staging` worktree and branch
  `feat/equitynet-studio`.
- **Secrets:** no credentials or transcripts in git or checkpoints.
- **Old repo:** `mcclusterishere/Here` is dead. Don't write to it.

## Done means

- The model is rebuilt with the sourced sizes and passes 86/86 checks.
- The render set exists and was looked at.
- The work is committed and pushed on the branch with a clean rebase.
- The report gives the output paths, the check results, the commit SHAs, and the owner-decision list above.

## Note

Starting a new session from the existing chat failed five times with "You must be logged in to the desktop app".
Open this session directly in the Claude desktop app on Prime (or Codex) instead.

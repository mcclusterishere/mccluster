# McCluster Studio: local cartoon episodes on the owner's own machines

Status: weeks 1 to 4 of the plan are built (`core/src/studio/`, `core/studio/`). Nothing is installed on any
machine yet; each setup script below is a dry run until you pass its install switch.

Everything is free and runs on your own machines. Nothing calls a cloud service, and nothing signs in anywhere.

## What it makes

An episode is a JSON file (`core/studio/examples/demo-episode.json` is a 45-second two-character demo). For each
shot the studio:

1. voices every line (Kokoro on the CPU, then the system voice, then silence if neither is there),
2. times the shot from the real voice lengths and turns the loudness of each line into mouth movement,
3. builds the set, characters and camera in Blender and renders flat cartoon frames (Eevee on the laptop GPU,
   Cycles on CPU elsewhere) at 1280x720 and 12 frames a second,
4. smooths 12 to 24 frames a second with RIFE and sharpens 720p to 1080p with Real-ESRGAN (both on the GPU through
   Vulkan; plain FFmpeg frame doubling and scaling when they are missing),
5. encodes the shot (the AMD hardware encoder on the laptop when it works, `libx264` otherwise).

Then it joins the shots into `out/<episode>.mp4` with captions (`.srt`, `.vtt`, and soft subtitles in the file),
the script as text, and optional music that ducks under the voices. Finished shots are cached, so a second run
only redoes what changed.

Optional extras, all local:

- `write "<premise>"` drafts an episode with the local chat model on the node adapter (port 4790).
- `check` lets the local vision model look at a few frames of each shot and flag problems.
- A shot can use a still picture (with a depth map for a slow push) or a ComfyUI accent image
  (`core/studio/comfy/README.md`) instead of a Blender set.

## Which machine does what

| Machine | Role | Renders with | Smooth and sharpen | Encoder |
|---|---|---|---|---|
| Windows laptop (Radeon iGPU) | `hp`: main renders, finishing | Blender Eevee | RIFE, Real-ESRGAN | AMD hardware, else `libx264` |
| OVH server (8 cores, no GPU) | `ovh`: scripts, voices, CPU shot subsets, final join | Blender Cycles, 16 samples | FFmpeg only | `libx264` |
| Mac (optional) | `mac`: extra shot subsets | Blender Eevee (Metal) | RIFE, Real-ESRGAN | VideoToolbox |

The laptop has about 512 MB of reserved video memory and shares 16 GB of RAM, so everything defaults to small:
720p renders at 12 frames a second, one shot at a time, frames deleted after each shot.

## Steps on the Windows laptop

From the repository folder, in PowerShell:

1. `powershell -ExecutionPolicy Bypass -File core\windows\mccluster-studio.ps1`
   Reads only. Shows what is installed and what is missing.
2. `powershell -ExecutionPolicy Bypass -File core\windows\mccluster-studio.ps1 -Install -WhatIf`
   Prints each install step without doing it.
3. `powershell -ExecutionPolicy Bypass -File core\windows\mccluster-studio.ps1 -Install`
   Installs, in order (each step is skipped when already there):
   1. FFmpeg (winget `Gyan.FFmpeg`)
   2. Python 3.12 (winget `Python.Python.3.12`)
   3. Blender 5.2.1, portable zip from download.blender.org, checked against Blender's own SHA-256 file
   4. Real-ESRGAN ncnn v0.2.5.0 (pinned SHA-256)
   5. RIFE ncnn 20221029 (pinned SHA-256)
   6. Kokoro voice model v1.0 int8 and voices (pinned SHA-256)
   7. a Python environment with `kokoro-onnx==0.6.1` and `soundfile==0.14.0`
   8. `%ProgramData%\mccluster-node\studio\studio.json`
   9. checks, then deletes the downloads
4. `cd core` then `node src\studio\cli.mjs demo` renders the demo episode.
5. Optional: `... mccluster-studio.ps1 -Enable` lets the McCluster network send this machine studio work
   (`video.generate` / `studio.episode.local` on 127.0.0.1:4793). Run it again after any
   `mccluster-node.ps1 -Install`, because that rewrites `capabilities.json`.
6. Optional: `... mccluster-studio.ps1 -Nightly -At 01:00 -Until 07:00` works through the queue overnight.
7. Optional: `... mccluster-studio.ps1 -Bench` times one shot and writes `measured-studio.json`.

Tools live under `%ProgramData%\mccluster-node\studio\`. Videos go to `Videos\McCluster Studio` unless you pass
`-WorkDir`.

## Steps on the OVH server

1. `sudo scripts/setup-studio-ovh.sh` is a dry run that prints every step.
2. `sudo scripts/setup-studio-ovh.sh --install` installs, in order: `ffmpeg python3-venv espeak-ng xz-utils curl`
   from apt; Blender 5.2.1 into `/opt/mccluster/tools/blender/5.2.1` (reused if the game workstation bootstrap
   already put it there); the Kokoro files; the voice environment in `/opt/mccluster/studio/venv`; and
   `/opt/mccluster/studio/studio.json`.
3. Add `--nightly` to write `/etc/cron.d/mccluster-studio` (queue from 01:00 to 07:00 server time).
4. `cd core && MCCLUSTER_STUDIO_CONFIG=/opt/mccluster/studio/studio.json node src/studio/cli.mjs demo`

## Steps on the Mac (optional)

Homebrew must already be there. `scripts/setup-studio-mac.sh` is a dry run; `--install` adds `ffmpeg`, `espeak-ng`
and the Blender app with Homebrew, the macOS RIFE and Real-ESRGAN builds and the Kokoro files into
`~/.mccluster-studio`, and writes `~/.mccluster-studio/studio.json`.

## Commands

Run from `core/` (`npm run studio -- <command>` works too):

| Command | What it does |
|---|---|
| `doctor` | which tools this machine has, and which finishing steps it will use |
| `plan <episode.json>` | checks the episode and prints each shot's timing and methods |
| `render <episode.json> [--shots sh01,sh02]` | renders all shots, or a subset, then joins them |
| `assemble <episode.json> [--import <folder>]` | copies finished shots from another machine's work folder, then joins |
| `write "<premise>" [--minutes 2] [--cast 2] [--out file]` | drafts an episode with the local model |
| `check <episode.json>` | local vision check of rendered shots |
| `queue add <episode.json>`, `queue list`, `queue run --until 07:00` | the overnight queue |
| `bench [--seconds 3]` | times one short shot |
| `demo` | renders the bundled demo |

Splitting one episode across machines: render `--shots sh01,sh02,sh03` on one machine and the rest on another.
Copy the second machine's `<work dir>/<episode id>` folder into a folder of the same name on the first machine, for
example `incoming/<episode id>`, then run `assemble <episode.json> --import incoming` there. Only finished shots
are copied, and the episode is joined once every shot is present.

## Episode file

`schema` is `mccluster-studio-episode/1`. The top level holds `id`, `title`, `fps` (24), `render_fps` (12),
`style`, `set` (preset `room`, `street`, `stage` or `void`, plus `floor`, `wall`, `sky` and `accent` colours),
`cast` (up to 8: `id`, `name`, `voice`, `color`, `skin`, `height`, `speed`), `music` and `shots`. A shot holds `id`,
`camera` (`wide`, `medium`, `low`, `top`, `close:<who>` or `over:<who>><toward>`), `move` (`static`, `push_in`,
`pull_out`, `pan_left`, `pan_right`, `orbit`), `cast`, `lines` (`who`, `text`), and optionally `scene`, `set`,
`hold_s`, `duration_s`, `action`, `still` (`image`, `depth`) and `accent` (`workflow`, `prompt`, `negative`,
`seed`). Renders are 1280x720 and finished at 1920x1080. `plan` reports every mistake with the field it is in.

## Tests

- `cd core && npm run test:studio` (Node, no tools needed)
- `pwsh -File core/windows/tests/mccluster-studio.tests.ps1` (pure helpers of the Windows script)

## Known limits

- The Windows script, Eevee on the Radeon iGPU, RIFE, Real-ESRGAN and the AMD encoder have not been run on the
  laptop yet. The pipeline was rendered end to end on Linux with Cycles on CPU and the plain FFmpeg finishing,
  and the voice path was run with Kokoro.
- Characters are simple shapes (body, head, eyes, mouth) with lip movement from loudness, not phonemes.
- One shot renders at a time; a 45-second episode took about ten minutes on four CPU cores.

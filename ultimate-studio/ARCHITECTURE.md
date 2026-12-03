# Ultimate Studio: architecture (two tracks, 420p first)

Status: local only. Nothing in this folder has been pushed to GitHub (push freeze, 2026-12-02 3:49 PM ET).

## Pipeline

```
             SHARED INPUTS (both tracks)
  phone/webcam take (web/reader.html, getUserMedia + face box)
  script.txt  ->  capture_server.py /upload  ->  takes/*.webm
                         |
                         v
  us/run.py --preset <poc-420|480p|720p|1080p> --track <commercial|research>
                         |
          cfg.resolve() + cfg.guard()   <-- track switch; refuses research-only
                         |                  or unverified tools on commercial
     +-------------------+--------------------+
     | ffmpeg: 16k + 48k WAV                   |
     | visemes.py: Rhubarb 1.14 (A-H,X)        |   shared analysis
     | face_track.py: MediaPipe Face Landmarker|   (both tracks)
     |   52 ARKit blendshapes + head yaw/pitch/roll
     +-------------------+--------------------+
                         |   job.json
          ===============+================  SPLIT: render / animation stage
          |                              |
   COMMERCIAL track                RESEARCH track
   character: procedural-head      character: procedural-head | prim3-hitman
     (next: MPFB2, FLAME 2023 Open)  | 3DDFA-V3 / SMIRK / MICA heads (face_recon slot)
   face_recon: none | flame-2023-open  face_recon: 3ddfa-v3 (default slot) ...
   stamp "COMMERCIAL"              stamp "RESEARCH - NOT FOR RELEASE"
          |                              |
          +--------------+---------------+
                         v
     blender/render_scene.py (Blender 5.3 -b, Eevee at 420p)
       shape keys (jaw/mouth/blink/brows) + HeadPivot pose
                         v
     ffmpeg libx264 CRF 28 + AAC, metadata comment "ultimate-studio track=..."
                         v
     renders/<stamp>-<preset>-<track>/  mp4 + manifest.json
       (track, release_allowed, tools + licenses, timings, sha256)
```

Every render is tagged with its track in three places: the burned-in stamp, the MP4 `comment` metadata and `manifest.json`. `release_allowed` is true only on the commercial track.

Track guard (`us/cfg.py guard()`): a tool must be in `tools:` in `config/pipeline.yaml`, list the track in `tracks:`, and on the commercial track have `license_verified: true`. Anything else exits with code 3 and `REFUSED:`. That was verified on the HP: `-Track commercial -Character prim3-hitman` is refused.

## Measured HP ("Prime") specs (read-only, 2026-12-02 ~3:50 PM ET)

| Item | Value |
|---|---|
| CPU | AMD Ryzen 7 7730U, 8 cores / 16 threads, 2.0 GHz base |
| RAM | 16 GB (15.3 GB usable); only 2.4 GB free with Claude x2, ChatGPT/Codex and Grok Bot open (3.8 GB after the run) |
| GPU | AMD Radeon integrated (Vega, 0x15E7), 512 MB dedicated plus shared system RAM, driver 31.0.21924.10004 (2026-05-18) |
| Compute paths | No CUDA (no NVIDIA). DirectML.dll present, D3D12 and Vulkan present. amdhip64.dll is the driver runtime only; ROCm/HIP SDK is not supported on this iGPU |
| Disk | C: 80.5 GB free of 475.5 GB; D: 813 GB free of 931.5 GB; E: removable, 58.5 GB free |
| OS | Windows 11 Home 10.0.26300 |
| Top memory users | claude x28 2.27 GB, ChatGPT/Codex x19 1.57 GB, Grok Bot x9 1.31 GB, svchost 1.2 GB, memory compression 0.93 GB, WebView2/Edge 1.07 GB, McAfee 0.4 GB, git x42 0.31 GB |

## Tool table: runs on this HP? license? track?

The time per 420p shot assumes a 4 s shot, which is 96 frames at 24 fps. "Measured" means it was run on this HP; "est." means an estimate.

| Tool | Runs here | RAM / VRAM | Time per 420p shot | License (verified) | Track |
|---|---|---|---|---|---|
| Blender 5.3 Eevee (procedural head) | yes | ~1.0 GB RAM, iGPU | **66.6 s measured** (0.69 s/frame, includes ~10 s startup) | GPL-3.0 app; output is yours | commercial + research |
| Blender Eevee (prim3 scenes, Claude's proof) | yes, slow | ~2 GB | 2.51 s/frame at 854x480 measured by Claude → ~4 min | GPL-3.0 | both |
| Blender Cycles (CPU) | slow | 2-4 GB | est. 10-30 s/frame → 15-45 min | GPL-3.0 | both (upgrade presets) |
| MediaPipe Face Landmarker (float16 task) | yes | ~200 MB | **1.7 s measured** (12 fps track) | Apache-2.0 | both |
| Rhubarb Lip Sync 1.14 (phonetic) | yes | <100 MB | **0.7 s measured** | MIT | both |
| FFmpeg 9.0.2 libx264 CRF 28 | yes | <200 MB | **0.3 s measured** | LGPL/GPL build; x264 GPL (the tool is used, not distributed) | both |
| MPFB2 (Blender add-on) + MakeHuman CC0 assets | yes | ~1.5 GB | est. 1-2 min (heavier mesh) | GPL-3.0 add-on, CC0 assets | both (next commercial character) |
| FLAME 2023 Open + Blender add-on | yes | <1 GB | est. ~70 s (blendshape mesh) | CC-BY-4.0 (model) | both |
| TripoSR (CPU torch) | slow (one-time asset) | ~3.7 GB RAM | ~30-60 s per mesh (asset step, not per shot) | MIT code + MIT weights | both, **only if** the whole chain is verified |
| rembg + ISNet isnet-general-use.onnx | yes | ~1 GB | ~2 s per image | rembg MIT, ISNet code Apache-2.0; **weights not separately licensed** (DIS5K dataset terms) → unverified | research only |
| prim3 hitman (TripoSR + ISNet + Rigify) | yes | ~2 GB | 50.9 s measured for 72 frames | inherits ISNet "unverified" | **research only** |
| 3DDFA-V3 (`--device cpu --extractTex`) | slow (one-time per actor) | ~2-3 GB | est. 5-15 s per photo | MIT code; BFM face model non-commercial | research (default face_recon slot) |
| SMIRK (per-frame expression) | slow | ~2-3 GB | est. 2-4 min | MIT code; FLAME 2020 non-commercial | research |
| MICA (identity) | slow (one-time) | ~3 GB | est. 10-30 s per photo | non-commercial | research |
| FaceFusion / inswapper_128 (ONNX CPU or DirectML) | slow | ~2-3 GB | est. 30-60 s | OpenRAIL-AS code; inswapper weights non-commercial | research |
| Wan2.1 VACE 1.3B | **no** (needs ~8 GB CUDA VRAM; not feasible with 2.4 GB free RAM) | 8+ GB VRAM | n/a | Apache-2.0 | commercial-licensable → upgrade path (GPU) |
| PhotoMaker V1 (SDXL) | **no** | 8-10 GB VRAM | n/a | Apache-2.0 (SDXL base under the OpenRAIL++ license) | upgrade path |
| InstantID | **no** | 10+ GB VRAM | n/a | Apache code; insightface antelopev2 non-commercial | research, upgrade |
| PuLID-FLUX | **no** | 16+ GB VRAM | n/a | FLUX.1-dev non-commercial | research, upgrade |
| Hunyuan3D 2.1 | **no** | 10-24 GB VRAM | n/a | Tencent community license (territory and use limits) | check before use, upgrade |
| TRELLIS.2 | **no** | 16-24 GB VRAM | n/a | MIT (check bundled deps) | upgrade |
| FaceLift | **no** | 24 GB VRAM | n/a | check | upgrade |

**Chosen from what runs now:**
- **COMMERCIAL:** Blender 5.3 Eevee, procedural head (now) → MPFB2 / FLAME 2023 Open (next), MediaPipe, Rhubarb, FFmpeg.
- **RESEARCH:** everything above, plus the prim3 hitman, 3DDFA-V3, SMIRK, MICA and FaceFusion (all slow but they run).
- **UPGRADE PATH (GPU or cloud):** Wan VACE, PhotoMaker, InstantID, PuLID-FLUX, Hunyuan3D, TRELLIS.2, FaceLift.

## License table (verified 2026-12-02)

| Component | Code | Weights / data | Track |
|---|---|---|---|
| Blender | GPL-3.0 | n/a | both |
| FFmpeg | LGPL-2.1+/GPL | n/a | both |
| Rhubarb Lip Sync | MIT | bundled PocketSphinx (BSD) | both |
| MediaPipe + face_landmarker.task | Apache-2.0 | Apache-2.0 | both |
| MPFB2 | GPL-3.0 | MakeHuman assets CC0 | both |
| FLAME 2023 Open | n/a | CC-BY-4.0 | both |
| TripoSR | MIT | MIT (stabilityai/TripoSR) | both |
| rembg | MIT | n/a | both |
| ISNet (isnet-general-use) | Apache-2.0 | no explicit weight license; trained on DIS5K (dataset terms) → **unverified** | research until verified |
| 3DDFA-V3 | MIT | BFM non-commercial | research |
| SMIRK | MIT | FLAME 2020 non-commercial | research |
| MICA | non-commercial | non-commercial | research |
| FaceFusion | OpenRAIL-AS | inswapper non-commercial | research |
| Wan2.1 / VACE | Apache-2.0 | Apache-2.0 | commercial-licensable (needs GPU) |
| PhotoMaker V1 | Apache-2.0 | Apache-2.0 (+ SDXL OpenRAIL++) | commercial-licensable (needs GPU) |

A commercial alternative to ISNet for background removal is MediaPipe Selfie/Image Segmenter (Apache-2.0).

# Upgrade path (each step is a config swap where possible)

The default is `preset: poc-420` (746x420, Eevee, 8 samples, 24 fps, MediaPipe float16 face model, Rhubarb phonetic, x264 CRF 28 veryfast). For reference, 480p is 854x480.

| Step | What changes | How |
|---|---|---|
| 1. Resolution | 480p / 720p / 1080p presets already exist | `-Preset 720p` (Eevee 32 samples, CRF 23, pocketSphinx); `-Preset 1080p` switches to Cycles 128 samples, CRF 20 |
| 2. Better lip sync | Rhubarb pocketSphinx recognizer + dialog text | already in 720p/1080p presets (`lipsync.recognizer`) |
| 3. Character: MPFB2 + Rigify, ARKit 52 | Replace the procedural head with an MPFB2 human; add 52 ARKit shape keys (FaceFit or an MPFB2 face rig) | add a `tools:` entry with `kind: character`, a path to the .blend, and `tracks: [commercial, research]`; render_scene.py already maps ARKit names onto shape keys that match by name |
| 4. Face recon slot (pluggable) | `face_recon:` in each track | research default: `3ddfa-v3` (`python demo.py --device cpu --extractTex`; MIT code, BFM non-commercial). Output OBJ → `--face-recon-obj`. Commercial: `flame-2023-open` (CC-BY) fitted via the FLAME Blender add-on |
| 5. SMIRK / MICA via FLAME | per-frame expression (SMIRK) + identity (MICA) | research only (FLAME 2020 / MICA non-commercial); export FLAME params → shape keys |
| 6. 2D refinement | FaceFusion | research only (inswapper non-commercial) |
| 7. Bigger capture models | MediaPipe full-range model, higher `face_track_fps` | `face_tracker` model path + preset `face_track_fps: 30` |
| 8. Cycles | `engine: cycles` | 1080p preset; with a GPU, Cycles uses CUDA/OptiX/HIP automatically |
| 9. GPU / cloud | FaceLift, Hunyuan3D 2.1, TRELLIS.2 (single-photo 3D heads); PuLID-FLUX, InstantID, PhotoMaker (identity stills); Wan2.1 VACE (video) | needs 12-24 GB VRAM; add `tools:` entries with `needs_gpu: true`. Licenses: Wan/VACE and PhotoMaker Apache-2.0 (commercial OK); PuLID-FLUX and InstantID (insightface) research; Hunyuan3D under the community license (check territory); TRELLIS MIT |

This HP has no CUDA, so the GPU items stay off the HP. The iGPU supports DirectML (ONNX Runtime DirectML EP) for ONNX models such as FaceFusion and ISNet, but not torch CUDA or ROCm.

To move the prim3 hitman to commercial:
1. Confirm a weight license for ISNet, or regenerate the textures and mesh with a clearly licensed segmenter such as MediaPipe Selfie Segmenter.
2. Set `license_verified: true` and add `commercial` to its tracks.
3. Fix the skin weights and the collar seam.
4. Add mouth shape keys (it only gets head-bone pose now).
5. Re-center the camera.

# PRIM3 hitman-era McCluster: final report (2026-12-02T14:47:46-05:00)

## 1. Summary
The character was made, rigged, exported, placed in copies of 3 existing scenes and rendered.
Video: character/proof/mccluster_hitman_proof_480p.mp4 (3 s, 854x480, 24 fps; 181 s to render).
Good at a distance. Not ready for close-ups or raised arms. In the video the camera moves; the character does not.

## 2. COMPLETED
- 0b inventory: character/found_files.txt, scene_inspect.json (10 scenes opened)
- Memory: 1.15 GiB free before closing apps, 3.79 after
- Photos: character/refs (2 copies match the originals by checksum), refs/contact_sheet.png
- TripoSR: 6 meshes in character/out/triposr, 32-46 s each, peak 3.7 GB
- Character: character/mccluster_hitman.blend, about 46,000 faces, 1.86 m, 2048 texture, Rigify rig
- Exports reopened in Blender: FBX (mesh, 56 bones, texture) and OBJ (mesh, texture)
- Scenes in work/: get-it-back-60_hitman, get-it-back_full_v2_hitman, S31-Ink-and-Clay_hitman; previews in character/shots
- Proof: 72 frames 2.51 s each, clay 1.60 s, depth 1.35 s; peak 2.8 GB
- Pose test rendered: character/shots/posetest.png; side by side: shots/compare.png

## 3. SKIPPED
- InstantMesh, TRELLIS: not cloned; need an NVIDIA GPU. SHARP not used. COLMAP: two photos are too few.
- MPFB2: not used. Kdenlive, Flamenco: not used.
- Pipeline files (shots.json, pipeline.yaml and the named scripts): none found on C:, D: or E:.
- Old stand-ins' arm, head and breathing animation was not transferred; whole-body position is kept.
- Scenes outside the three: not changed.

## 4. FAILED
- Automatic skin weights: 0 of 22,894 points weighted; replaced with nearest-bone weights.
- Raised arms: jacket stretches like a cape, because arms touch the body in the photo. Fix: an arms-out photo.
- bust_front mesh: background remover erased the jacket and half the hair. Not used.
- Two rig attempts failed first (disconnected leg bones, add-on not registered); third worked.

## 5. System
Windows 11, Ryzen 7 7730U, 15.34 GiB RAM, AMD integrated graphics, DEVICE=cpu. Sudo not applicable.
Blender 5.3; venv C:/Users/Mattm/prim3/venv (Python 3.13.14, torch 2.15.0+cpu). Folder about 3.2 GB.

## 6. Reuse
Reused: three scenes and cameras, Matthew stand-in positions, Blender, ffmpeg. New: the character, work copies, helper scripts in tmp/.

## 7. Character
TripoSR: code and weights MIT. rembg ISNet model license was not checked.
Face recognizable from mid distance; skin and tie blotchy; seam at the collar; hands are lumps; back is guessed, and the stance is mid-stride.
The collar seam is visible in the full_v2 preview.

## 8. Decisions
See decisions.log. Top five: Windows-native; walking photo; attached head; nearest-bone weights; shot x04.

## 9. Next steps
Full-body front/back photos, arms out, plain background; rented NVIDIA GPU for InstantMesh/TRELLIS; cleaner skin weights;
animate the rig; then Ghost Years and Equity Uprise versions.

## Safety
Originals were only opened. get-it-back-60 checksum unchanged; all three kept their November 28 modified dates.
In S31, helper pieces of the old face and the phone-shot hand: face hidden, hand restored.
Depth covers 1-12 m, white is near; farther is black.

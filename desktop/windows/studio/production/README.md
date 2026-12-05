# Studio production tooling (episodes, capture, Blender)

Owner-side tools for directed episodes built on Prime. They run outside the shipped EquityNet app and write only to a
local production folder; story records, songs, footage and renders never go in git.

| Tool | Runs with | Does |
| --- | --- | --- |
| `scratch_voices.ps1` | Windows PowerShell 5.1 | Scratch dialogue: one WAV per line from installed Windows voices (placeholders) |
| `audio_tools.py sfx/cues/timeline/curves/guide` | Studio Python (`%LOCALAPPDATA%\McCluster\StudioPython`) | Scratch effects, lyric cue sheet with uncertain words, the timeline (single timing authority), scratch face curves, per-actor capture guide + prompter |
| `capture_record.py` | Studio Python + bundled ffmpeg | Consent-gated camera + mic take against the guide (clap on the third beep = common cue) |
| `face_extract.py` | Studio Python (PyAV + MediaPipe Face Landmarker) | Take -> ARKit blendshape curves + head pose on the episode timeline, original mic audio, take manifest |
| `ultimate/room_server.py` | Studio Python | Ultimate Studio: actor room (phones on the LAN), director cues, consent-gated separate camera/mic tracks, review screen, private reaction processing and one-shot rerender. See `ultimate/README.md` |
| `studio_shots.py` | inside Blender | Per-shot segment renders and the re-cut (used by `episode_build.py --render-shots` and `ultimate/reaction_ops.py`) |
| `episode_build.py` | Blender 5.1+ headless | Sets (approved Floor 6 GLB + generated sets), face-rigged provisional actors (editable facial keys on custom properties), one camera per shot, captions, inserts, song/dialogue/effects; saves .blend, renders MP4 or review stills |

Studio Python is a venv made from Blender's Python 3.13 with a `.pth` that adds the lyric-machine runtime packages and
`%LOCALAPPDATA%\McCluster\StudioPackages` (trimesh, scipy, mediapipe). The face model is
`%LOCALAPPDATA%\McCluster\StudioModels\face-landmarker\face_landmarker.task`.

Episodes marked `"builder": "data/1"` (for example `get-it-back-60`) drive inserts, room tone and directed business from
shot fields, keep facial performance on an NLA track named `Performance` so selected reactions layer above it, and
render per shot: `--render-shots all|x17,x18 [--quality final] [--out name.mp4]`. The 120-second `get-it-back`
episode keeps its original inserts and business; its facial keys now also sit on the `Performance` NLA track.

Sound on a whole-episode render: Blender 5.x writes a silent AAC track when sequencer post-processing is off, so
`render()` turns it on (the sequencer holds only sound strips, so the camera picture is unchanged) and refuses if a
picture strip is present. Check renders by level (`ffmpeg -af volumedetect`), not by the presence of an audio stream.

Rigs are `studio-provisional/face-1`: stylized placeholders, marked UNAPPROVED in every .blend. They are not a likeness.
Replace them only with owner-supplied or owner-approved rigs; the facial controls (custom properties with ARKit names)
are the retarget contract.

Floor 6 is staged inside the audited program (Halo view bench, PAST WORK display, Halo at (55,12) ft). Building law:
`docs/design/equity-uprise-building/AGENTS.md`. Do not add rooms or move shared geometry for a shot.

# Face Capture Studio

The owner's face capture for animation, as its own admin page: `face-studio.html` (Control's bottom bar → Control panel → **Create → Face Capture Studio**). It finishes the Prime proof (`Documents\Equity Uprise Show\Face Capture Studio Proof`, loopback only, synthetic input only, tracking not wired) and replaces its PowerShell launcher with the published site.

Owner, 2026-11-29: "i need the studio deployed and fully finished end to end to finish a face capture. is it ready and it's own module in the web app for admin?"

## The flow

1. **Permission.** The performer ticks consent, then turns on the camera. The camera is asked for with `audio: false`: never the microphone. Unticking, "Withdraw and clear", or the camera ending stops everything and deletes the takes on the page and in the browser.
2. **Record**, each with a 3-second countdown and a live "Face tracked" badge and expression meters:
   - **Neutral** (3 to 8 s): the rest face every other take is calibrated against.
   - **Expression range** (4 to 15 s): blink, look around, jaw, smile, frown, cheeks, brows.
   - **Floor 6 phone call** (5 to 10 s, length chosen on a slider): cues on the picture, Ring → Answer → Listen → React → Hold it, timed as fractions of the length; it stops itself at the chosen length.
   Range and call need a neutral first. Retaking the neutral takes two taps and clears the takes it calibrated (the proof's rule: a new neutral invalidates the pair). A take shorter than its minimum is refused. A hidden tab stops a take.
3. **Review**: play any take back; the summary shows peak jaw, smile, blink and brows, calibrated against the neutral.
4. **Save the session**: **Save to a folder** (Chrome and Edge: pick a folder; the studio writes one new `face-capture-YYYYMMDD-HHMMSS` folder into it) or **Download files** (every browser). Files:

| File | What it is | Who reads it |
| --- | --- | --- |
| `neutral.webm`, `range.webm`, `call.webm` | the camera video, unmirrored, no audio | you; `face_curves.py` if you want to re-track on Prime |
| `<take>.curves.json` | 30 fps expression weights (MediaPipe's 51 ARKit-named blendshapes) and head pose, schema `mccluster-face-curves/1`, the same shape `tools/table-read/prime/face_curves.py` writes | `blender_table_read.py` |
| `<take>.calibrated.curves.json` | the same, minus the neutral's median weights (clamped 0..1), head pose relative to the neutral's | `blender_table_read.py` |
| `<take>.arkit.csv` | `Time`, ARKit curves in PascalCase (`EyeBlinkLeft`, `JawOpen`, …), `HeadYaw/Pitch/Roll` in degrees, `Detected` | `tools/face-studio/unreal_import_face_take.py` |
| `session.json` | lengths, frames, tracking coverage, model checksum, "animation only" | you |
| `NEXT-STEPS.txt` | the Unreal and Blender commands | you |

The takes are also kept in this browser (IndexedDB, `mcc-face-studio`) so a reload or a closed tab does not lose them; they come back on the next visit until "Withdraw and clear".

## Tracking

MediaPipe Face Landmarker runs in the browser as WebAssembly (`js/face-studio/tracker.mjs`): `@mediapipe/tasks-vision@1.2.3` from jsDelivr and `face_landmarker.task` float16 v1 from Google's model store, the same model file the Prime tools use. The page checks the model's SHA-256 (`64184e22…bc9ff`) before using it. GPU first, CPU fallback. Each camera frame is tracked live during a take; `js/face-studio/curves.mjs` resamples to 30 fps, interpolating across short gaps (a 15 fps webcam still fills every frame) and marking frames where the face was lost (`detected: 0`, coverage shown per take; under 80 % the card says to retake). If the tracker cannot load, recording still works and the saved videos can be tracked on Prime with `face_curves.py`.

## Privacy and limits

- Footage never leaves the device: no upload, no API call, no AI service, no paid generation (`scripts/test/face-studio.test.mjs` fails on any upload path). The only downloads are the library and the model.
- Only expression weights and head angles are computed and saved. No landmarks, no face mesh, no embedding: nothing here identifies a person.
- Owner only: the page is `js/owner-only.mjs`'s gate; nothing of the studio loads until `GET /v1/status` answers yes for the house owner. Signed-out and other accounts see the gate only (tested).
- Browser video is ordinary RGB, not depth. It does not make a MetaHuman Identity. For a MetaHuman Animator performance, Live Link Face with a TrueDepth iPhone is the separate path.

## Unreal

```
py "C:/…/mccluster/tools/face-studio/unreal_import_face_take.py" "D:/Face/face-capture-…/call.arkit.csv" "/Game/MetaHumans/Common/Face/Face_Archetype_Skeleton" "/Game/FaceCapture" "F06_PhoneCall_Take01"
```

It creates an AnimSequence on the face skeleton with one float curve per ARKit name plus head angles, never overwriting an existing asset. Play it through the face Anim Blueprint's ARKit mapping pose (MetaHuman: `mh_arkit_mapping_pose`), the path Live Link Face uses. **Not yet run on the Equity Uprise rig**: the first run on Prime is its test.

## Blender

`call.calibrated.curves.json` goes straight into `blender_table_read.py --curves MATTHEW=…` (see `GET-IT-BACK-60S-PRIME-HANDOFF.md`).

## Tests

```bash
node --test scripts/test/face-studio.test.mjs
FACE_STUDIO_TASKS_VISION=<node_modules/@mediapipe/tasks-vision> FACE_STUDIO_MODEL=<face_landmarker.task> node scripts/e2e/face-studio.e2e.mjs e2e-out/face-studio
```

Results 2026-11-29 (cloud session, Chromium fake camera): unit 13/13; browser 31/31. The real library and the checksum-verified model loaded and ran on every camera frame; the fake camera is a test pattern, so it correctly reads "No face found". The full flow (three takes, cues, auto-stop, review, reload recovery, folder save, download fallback, two-tap neutral retake, withdraw) ran with a scripted tracker of known weights; the calibrated call came out at the expected 0.73 jaw. 390 px: no sideways scroll. **Not yet tested on a real face**: the owner's first capture is that test.

## Release

Merging to `main` publishes the page (GitHub Pages; the platform serves it at `https://mccluster.org/face-studio.html`, Matthew's host at `/face-studio.html` too). No Worker deploy, no secret, no database change. The platform-hosts crawl needs the page's dated pre-release capture (`scripts/e2e/fixtures/platform-hosts-face-studio-*.json`) before CI is green.

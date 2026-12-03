# Ultimate Studio (consolidated, 420p proof of concept)

Record a take reading a script, then get a lip-synced, face-tracked Blender render as an MP4 with one command.

- Capture: `web/reader.html` is a phone or webcam script reader with a getUserMedia face box. It records and uploads.
- Lip sync: Rhubarb visemes (A-H, X), with an energy fallback.
- Face: MediaPipe Face Landmarker, 52 ARKit blendshapes and head pose.
- Render: Blender 5.3 headless, with shape keys and head pose. Eevee at 746x420.
- Encode: FFmpeg H.264 CRF 28 plus AAC. `manifest.json` is tagged with the track.

See ARCHITECTURE.md for the two-track design, measured HP specs and the tool/license table, and UPGRADE.md for the path beyond 420p.

## Windows (HP)

```powershell
cd C:\Users\Mattm\ultimate-studio
.\setup.ps1                       # Rhubarb into tools\, face model into models\, Python env
.\run.ps1 -Video takes\take.webm -Script takes\script.txt -Preset poc-420 -Track commercial -Seconds 4
python -m us.capture_server --script scripts\demo.txt --http   # reader page at http://localhost:8443/ (listens on 127.0.0.1 only; for phones add --lan, which opens it to your whole network, and drop --http for HTTPS)
python -m unittest discover tests
```

## Linux

`./run.sh --video take.webm --script script.txt --preset poc-420 --track commercial`

Output goes to `renders\<timestamp>-<preset>-<track>\` and contains the `.mp4`, `manifest.json`, `job.json`, `visemes.json` and `face.json`.

## Tracks

- `commercial` (default) uses only tools with a verified commercial license. Anything else is refused with exit code 3.
- `research` allows non-commercial models and is stamped "RESEARCH - NOT FOR RELEASE".

## Credits

`us/tls_selfsigned.py` and the design ideas for capture, face extraction and the room server come from Claude's Studio work on `feat/equitynet-studio` (local commit 0bd2677ab, not pushed).

Not committed: takes, renders, models, tools, .venv, any weights or media.

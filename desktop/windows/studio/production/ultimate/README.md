# Ultimate Studio: table read, director's review, private reaction processing

Production tooling that runs on one PC (Prime) for one production folder. It extends the existing pieces instead of
replacing them: `episode_build.py` builds the episode, `studio_shots.py` renders it shot by shot, the Studio window
(Creator Suite) lists productions and opens their MP4 and `.blend`. Nothing here uploads anything; there is no cloud
model, no account and no second backend.

```
StudioPython\Scripts\python.exe -I room_server.py %LOCALAPPDATA%\McCluster\Productions\<production>
```

| Who | Opens | Listener |
| --- | --- | --- |
| Director (this PC only) | `http://127.0.0.1:8480/director`, `/review` | loopback; director routes refuse any other address |
| Actors (phones on the same Wi-Fi) | `https://<this PC's LAN address>:8443/a/<invite>` | self-signed TLS (phones need HTTPS for camera and mic); a one-time certificate warning |

Windows may ask once to let Python accept connections on the private network; that is the owner's choice.

## Actor room

- The director makes one invite per actor. An actor types a name, reads what is recorded and why, chooses scope
  (camera, microphone, face tracking of selected ranges, use in this episode) and types AGREE. Nothing opens the
  camera before consent; withdrawing stops any capture and blocks processing of later selections.
- Both actors see and hear each other (WebRTC on the local network, no STUN/TURN), see the same script with the
  director's current cue highlighted, and get a small draggable self-preview. The script only moves when the director
  moves the cue: there is no auto-scroll. The director has previous/next/go-to, pause, resume, restart and a shared
  3-2-1 countdown on the room's session clock.
- Capture: the director arms a test take; each actor starts their own capture with a tap and can stop at any time.
  Each phone records two separate tracks (camera only, microphone only) with `MediaRecorder`, stamped with the
  session clock at the recorder's start, and uploads one-second chunks. Every screen shows who is recording.
- A take is complete only when every consenting actor present at arming delivered every consented track with no
  missing chunk. A phone that stops polling for 6 s is recorded as a drop; a track that never finishes uploading, a
  missing chunk or a recorder error makes the take **incomplete**, with the reasons listed. Incomplete takes cannot be
  selected.

## Review (after the table read)

Both actors' tracks on one scrubber at 24 fps with the director's cue changes marked, frame stepping (J/L, ±1, ±10),
in/out marks (I/O), and a preview that plays the selected actor's picture between in and out while only the OTHER
actor's line is heard. A saved selection records actor, take, cue, target shot, take-relative in/out, the source file
and source-time range, the consent id and scope. Approve, then:

- **Process face**: `reaction_worker.py` cuts only the approved range from the source take into a private range clip,
  runs MediaPipe Face Landmarker on it on this PC, and writes curves (frame 0 = in point) with the untracked frames as
  `gaps`, plus a receipt (worker id, device, MediaPipe version, model and input hashes). It refuses ranges whose actor
  did not allow face tracking or later withdrew.
- **Apply / Compare / Remove**: `reaction_ops.py sync` makes the shot's NLA tracks in the episode `.blend` match
  `studio/reactions.json`: the active reaction is an unmuted `RX <shot> <selection>` strip above the actor's
  `Performance` track; compared alternates are kept muted; removed ones are deleted. The previous `.blend` is copied to
  `blend/history/` first. The editor can toggle the same strips in Blender's NLA editor.
- **Rerender shot**: `reaction_ops.py rerender <shot>` renders that shot's segment only and re-cuts the episode MP4
  from cached segments (`renders/shots/<quality>/manifest.json` shows which segments were rendered when).

Source takes are joined from the uploaded chunks byte for byte, made read-only, and never re-encoded; review uses
proxies next to them.

## Files in the production folder (`studio/`)

`room.json` (invites, consents) · `takes/<take>/` (sources, proxies, `manifest.json`) · `selections.json` ·
`reactions/<selection>.json` (+ `.receipt.json`) · `reactions.json` · `jobs/<job>.json` · `work/<selection>/` (range clips)

## Checks

- `test/room_e2e.mjs`: director + two simulated phones (headless Edge with fake camera/mic files at 390 px): consent
  gates, peer media, shared cue, self-preview, no sideways scroll, explicit capture, four separate tracks, a dropped
  phone marked incomplete, frame-stepping review. It is a regression check, not a substitute for two real phones.

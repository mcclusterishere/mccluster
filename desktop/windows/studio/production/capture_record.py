"""Consent-gated local capture: this PC's camera and microphone, recorded while the actor's guide track plays.

    python capture_record.py <production dir> --actor matthew [--take t01] [--camera "HP True Vision HD Camera"]
                             [--mic "Microphone Array (AMD Audio Device)"] [--ffmpeg path\\to\\ffmpeg.exe] [--list]

Nothing records until the actor types their own name and the word AGREE. The consent statement, the device names and
the file hashes are written into the take manifest. The recording stays in <production dir>\\capture\\takes\\ and is
never uploaded. Wear headphones: the guide (the other actor's lines) must not bleed into this mic track.

The guide starts with three beeps; clap on the third (high) beep. That clap is the common cue face_extract.py uses to
put this take on the episode timeline next to the other actor's take.
"""
import hashlib, json, os, subprocess, sys, threading, time, wave
from datetime import datetime, timezone

CONSENT = ("I agree to be recorded on camera and microphone for the GET IT BACK animatic. The recording stays on this "
           "computer, is used to animate a character, and is deleted if I ask.")


def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def list_devices(ffmpeg):
    p = subprocess.run([ffmpeg, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"], capture_output=True, text=True)
    return [l for l in p.stderr.splitlines() if '"' in l and ("video" in l or "audio" in l)]


def play_wav(path):
    import numpy as np, sounddevice as sd
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768.0
    sd.play(x, sr)
    sd.wait()


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    prod = sys.argv[1]
    ffmpeg = arg("--ffmpeg", os.path.join(os.environ.get("LOCALAPPDATA", ""), "Temp", "mccluster-lyrics-runtime-v1", "bin", "ffmpeg.exe"))
    if "--list" in sys.argv:
        print("\n".join(list_devices(ffmpeg)))
        return
    actor = arg("--actor")
    take = arg("--take", "t01")
    camera = arg("--camera", "HP True Vision HD Camera")
    mic = arg("--mic", "Microphone Array (AMD Audio Device)")
    guide_wav = os.path.join(prod, "capture", "guide", "guide_%s.wav" % actor)
    guide_json = os.path.join(prod, "capture", "guide", "guide_%s.json" % actor)
    prompter = os.path.join(prod, "capture", "guide", "prompter_%s.txt" % actor)
    if not (actor and os.path.exists(guide_wav)):
        raise SystemExit("No guide for that actor. Run audio_tools.py guide first.")
    guide = json.load(open(guide_json, encoding="utf-8"))
    out_dir = os.path.join(prod, "capture", "takes")
    os.makedirs(out_dir, exist_ok=True)
    video = os.path.join(out_dir, "%s_%s.mkv" % (actor, take))
    if os.path.exists(video):
        raise SystemExit("That take already exists: %s. Use --take t02." % video)

    print(open(prompter, encoding="utf-8").read())
    print("\nConsent:\n  " + CONSENT)
    name = input("\nActor, type your name: ").strip()
    agree = input('Type AGREE to start recording: ').strip()
    if not name or agree != "AGREE":
        raise SystemExit("Not recorded: consent was not given.")
    consent = {"statement": CONSENT, "name": name, "agreed_at": datetime.now(timezone.utc).isoformat(), "method": "typed name + AGREE at capture_record.py"}

    seconds = guide["count_in"] + (guide["timeline_to"] - guide["timeline_from"]) + 2.0
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "dshow", "-rtbufsize", "256M", "-video_size", "1280x720", "-framerate", "30",
           "-i", "video=%s:audio=%s" % (camera, mic), "-t", "%.1f" % (seconds + 1.0),
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "1", video]
    print("\nRecording %.0f s. Headphones on. Clap on the third beep." % seconds)
    rec = subprocess.Popen(cmd, stdin=subprocess.DEVNULL)
    time.sleep(1.0)  # let the camera open before the count-in
    started = datetime.now(timezone.utc).isoformat()
    play = threading.Thread(target=play_wav, args=(guide_wav,))
    play.start()
    play.join()
    code = rec.wait()
    if code != 0 or not os.path.exists(video):
        raise SystemExit("ffmpeg stopped with %s; nothing usable was written." % code)
    manifest = {"schema": "mccluster-capture/1", "actor": actor, "take": take, "consent": consent, "recorded_at": started,
                "devices": {"camera": camera, "mic": mic, "format": "1280x720 30 fps H.264, 48 kHz mono PCM"},
                "file": os.path.basename(video), "sha256": sha256(video), "guide": os.path.basename(guide_wav), "local_only": True}
    json.dump(manifest, open(os.path.join(out_dir, "%s_%s.capture.json" % (actor, take)), "w", encoding="utf-8"), indent=1)
    print("Saved %s (%d bytes). Next: face_extract.py on it." % (video, os.path.getsize(video)))


if __name__ == "__main__":
    main()

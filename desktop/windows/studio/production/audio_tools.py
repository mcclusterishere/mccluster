"""EquityNet Studio production audio tools (offline, numpy only).

    python audio_tools.py sfx       <out_dir>
    python audio_tools.py cues      <lyrics.json> <asr.json> <episode.json> <out.json>
    python audio_tools.py timeline  <episode.json> <audio_dir> <out.json>
    python audio_tools.py curves    <episode.json> <timeline.json> <audio_dir> <out_dir>
    python audio_tools.py guide     <episode.json> <timeline.json> <audio_dir> <actor> <out_dir> [--from s28]

Everything here is synthesized or derived from local files. Scratch sound effects and audio-driven face curves are
placeholders: each output says so in its own metadata so nothing scratch is mistaken for a performance.
"""
import json, math, os, sys, wave
import numpy as np

SR = 48000
FPS = 24
CURVES_SCHEMA = "mccluster-face-curves/1"
# ARKit blendshape names the rigs read (a subset of MediaPipe's 52).
CONTROLS = ["jawOpen", "mouthClose", "mouthSmileLeft", "mouthSmileRight", "mouthFrownLeft", "mouthFrownRight",
            "mouthPucker", "mouthFunnel", "eyeBlinkLeft", "eyeBlinkRight", "browInnerUp", "browDownLeft",
            "browDownRight", "browOuterUpLeft", "browOuterUpRight", "eyeWideLeft", "eyeWideRight", "cheekSquintLeft", "cheekSquintRight"]
LEAD, TAIL = 0.35, 0.45


def write_wav(path, x, sr=SR):
    x = np.clip(x, -1, 1)
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((x * 32767).astype("<i2").tobytes())


def read_wav(path):
    with wave.open(path, "rb") as w:
        sr, n, ch, sw = w.getframerate(), w.getnframes(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(n)
    if sw != 2:
        raise ValueError("16-bit PCM only: " + path)
    x = np.frombuffer(raw, "<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x, sr


def wav_seconds(path):
    with wave.open(path, "rb") as w:
        return w.getnframes() / float(w.getframerate())


# ------------------------------------------------------------------ scratch sound effects

def env_adsr(n, a, d, s, r, sr=SR):
    t = np.arange(n) / sr
    dur = n / sr
    e = np.ones(n) * s
    e[t < a] = t[t < a] / max(a, 1e-6)
    m = (t >= a) & (t < a + d)
    e[m] = 1 - (1 - s) * (t[m] - a) / max(d, 1e-6)
    m = t > dur - r
    e[m] *= np.clip((dur - t[m]) / max(r, 1e-6), 0, 1)
    return e


def lowpass(x, cutoff, sr=SR):
    a = math.exp(-2 * math.pi * cutoff / sr)
    y = np.empty_like(x); acc = 0.0
    for i, v in enumerate(x):
        acc = (1 - a) * v + a * acc
        y[i] = acc
    return y


def sfx_all(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    rng = np.random.default_rng(7)
    made = {}

    # old phone on a table: three vibration bursts, a rattle with a 170 Hz motor hum
    dur = 3.0; t = np.arange(int(SR * dur)) / SR
    gate = ((t % 0.9) < 0.55).astype(float)
    hum = np.sign(np.sin(2 * math.pi * 170 * t)) * 0.25 + np.sin(2 * math.pi * 340 * t) * 0.1
    rattle = rng.normal(0, 1, t.size) * (np.sin(2 * math.pi * 31 * t) > 0.6) * 0.15
    made["phone_buzz"] = lowpass((hum + rattle) * gate, 2500) * 0.9

    # Halo playback start: a soft rising two-partial chime
    dur = 1.2; t = np.arange(int(SR * dur)) / SR
    f = 520 + 260 * t / dur
    x = np.sin(2 * math.pi * np.cumsum(f) / SR) * 0.35 + np.sin(2 * math.pi * np.cumsum(f * 1.5) / SR) * 0.15
    made["halo_playback"] = x * env_adsr(t.size, 0.05, 0.3, 0.5, 0.7)

    # door slam: low thump plus a short noise crack
    dur = 1.0; t = np.arange(int(SR * dur)) / SR
    thump = np.sin(2 * math.pi * (70 - 30 * t) * t) * np.exp(-t * 9)
    crack = lowpass(rng.normal(0, 1, t.size), 1800) * np.exp(-t * 35) * 2.5
    made["door_slam"] = (thump * 0.9 + crack) * 0.8

    # car pulling away: engine rising in pitch while fading
    dur = 3.0; t = np.arange(int(SR * dur)) / SR
    f = 38 + 30 * (t / dur) ** 0.7
    saw = 2 * ((np.cumsum(f) / SR) % 1.0) - 1
    eng = lowpass(saw + rng.normal(0, 0.3, t.size), 600)
    made["car_away"] = eng * np.clip(1.15 - t / dur, 0, 1) ** 1.6 * 0.9

    # jail phone off the hook: handset click, cord rattle, then near-silent line hiss
    dur = 2.4; t = np.arange(int(SR * dur)) / SR
    click = np.zeros(t.size); click[:int(SR * 0.012)] = rng.normal(0, 1, int(SR * 0.012)) * 0.9
    rattle = lowpass(rng.normal(0, 1, t.size), 1200) * np.exp(-t * 6) * 0.4
    hiss = rng.normal(0, 1, t.size) * 0.01 * (t > 0.4)
    made["jail_hook"] = click + rattle + hiss

    # modern phone ring: two short rings
    dur = 2.2; t = np.arange(int(SR * dur)) / SR
    tone = (np.sin(2 * math.pi * 880 * t) + np.sin(2 * math.pi * 1320 * t) * 0.5) * 0.25
    trill = (np.sin(2 * math.pi * 16 * t) > 0).astype(float)
    gate = (((t % 1.1) < 0.7)).astype(float)
    made["ring"] = tone * trill * gate

    # scanner squelch and two data beeps
    dur = 2.0; t = np.arange(int(SR * dur)) / SR
    squelch = lowpass(rng.normal(0, 1, t.size), 3000) * ((t < 0.18) | ((t > 1.2) & (t < 1.3))) * 0.35
    beeps = np.sin(2 * math.pi * 1250 * t) * (((t > 0.3) & (t < 0.38)) | ((t > 0.45) & (t < 0.53))) * 0.25
    made["scanner"] = squelch + beeps

    # quiet room tone for silences that should not be digital zero
    dur = 6.0; t = np.arange(int(SR * dur)) / SR
    made["room_tone"] = lowpass(rng.normal(0, 1, t.size), 400) * 0.012

    meta = {"schema": "mccluster-sfx/1", "status": "scratch placeholders synthesized by audio_tools.py; replace with recorded or licensed effects", "files": {}}
    for name, x in made.items():
        path = os.path.join(out_dir, name + ".wav")
        write_wav(path, x)
        meta["files"][name] = {"file": name + ".wav", "seconds": round(len(x) / SR, 3)}
    with open(os.path.join(out_dir, "sfx.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=1)
    return meta


# ------------------------------------------------------------------ lyric cue sheet

def cue_sheet(lyrics_path, asr_path, episode_path, out_path):
    lyr = json.load(open(lyrics_path, encoding="utf-8"))
    asr = json.load(open(asr_path, encoding="utf-8"))
    ep = json.load(open(episode_path, encoding="utf-8"))
    probs = []
    for seg in asr.get("segments", []):
        for w in seg.get("words", []):
            probs.append((float(w["start"]), float(w["end"]), w["word"].strip(), float(w.get("probability", 1))))
    lines = []
    for i, l in enumerate(lyr["timed"]["line"], 1):
        words = []
        for w in l.get("words", []):
            p = min((pp for s, e, ww, pp in probs if abs(s - w["begin"]) < 0.05), default=None)
            words.append({"begin": w["begin"], "end": w["end"], "text": w["content"], "probability": p,
                          "uncertain": p is not None and p < 0.6})
        lines.append({"n": i, "begin": l["begin"], "end": l["end"], "text": l["content"], "confidence": l.get("confidence"),
                      "uncertain_line": (l.get("confidence") or 1) < 0.85,
                      "uncertain_words": [w["text"] for w in words if w["uncertain"]], "words": words})
    cues = []
    for c in ep.get("lyric_cues", []):
        line = lines[c["line"] - 1]
        phrase = c["phrase"].lower().replace("'", "'")
        text = line["text"].lower()
        hit = [w for w in line["words"] if w["text"].lower().strip(",.?") in phrase.split()]
        cues.append({"line": c["line"], "phrase": c["phrase"], "use": c["use"], "found_in_line": phrase.split()[0] in text,
                     "begin": hit[0]["begin"] if hit else line["begin"], "end": hit[-1]["end"] if hit else line["end"],
                     "uncertain_words": [w["text"] for w in hit if w["uncertain"]], "reviewed": False})
    out = {"schema": "mccluster-lyric-cues/1", "song": lyr.get("songTitle"), "duration": lyr.get("duration_seconds"),
           "source": "lyrics machine (faster-whisper large-v3-turbo, no separation, no forced alignment)",
           "reviewed": bool(lyr.get("reviewed")), "review_note": "Automatic transcript. Words under 0.6 probability and lines under 0.85 confidence are marked uncertain; nothing here is owner-reviewed.",
           "lines": lines, "cues": cues}
    json.dump(out, open(out_path, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    return out


# ------------------------------------------------------------------ timeline (the single timing authority)

def timeline(episode_path, audio_dir, out_path):
    ep = json.load(open(episode_path, encoding="utf-8"))
    lines = {l["id"]: l for l in ep["lines"]}
    t = 0.0
    shots, line_times = [], {}
    for s in ep["shots"]:
        start = t
        if s.get("line"):
            l = lines[s["line"]]
            path = os.path.join(audio_dir, "line_%s.wav" % l["id"])
            dur = wav_seconds(path) if os.path.exists(path) else 0.4 + len(l["text"].split()) / 2.6
            ls = t + float(s.get("lead", LEAD))
            line_times[l["id"]] = {"start": round(ls, 3), "end": round(ls + dur, 3), "speaker": l["speaker"], "shot": s["id"],
                                   "audio": os.path.basename(path) if os.path.exists(path) else None}
            t = ls + dur + float(s.get("tail", TAIL))
        else:
            t += float(s["dur"])
        shots.append({"id": s["id"], "start": round(start, 3), "end": round(t, 3), "start_frame": int(round(start * FPS)), "end_frame": int(round(t * FPS))})
    for v in line_times.values():
        v["start_frame"], v["end_frame"] = int(round(v["start"] * FPS)), int(round(v["end"] * FPS))
    out = {"schema": "mccluster-timeline/1", "fps": FPS, "duration": round(t, 3), "frames": int(round(t * FPS)), "shots": shots, "lines": line_times,
           "proof": {"from": next((s["start"] for s, e in zip(shots, ep["shots"]) if e.get("proof")), 0.0),
                     "to": shots[-1]["end"]}}
    json.dump(out, open(out_path, "w", encoding="utf-8"), indent=1)
    return out


# ------------------------------------------------------------------ scratch face curves (audio driven)

def envelope(x, sr, fps):
    hop = int(sr / fps)
    n = len(x) // hop
    if n == 0:
        return np.zeros(0)
    e = np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(axis=1))
    return e


def scratch_curves(episode_path, timeline_path, audio_dir, out_dir):
    """One curves file per actor over the whole timeline: lips follow their own scratch lines, blinks and small head
    drift everywhere else (the listening pauses). Same format face_extract.py writes from real footage."""
    ep = json.load(open(episode_path, encoding="utf-8"))
    tl = json.load(open(timeline_path, encoding="utf-8"))
    os.makedirs(out_dir, exist_ok=True)
    frames = tl["frames"] + 1
    written = {}
    for ci, c in enumerate(ep["cast"]):
        rng = np.random.default_rng(100 + ci)
        ch = {k: np.zeros(frames) for k in CONTROLS}
        yaw = np.zeros(frames); pitch = np.zeros(frames); roll = np.zeros(frames)
        # slow head drift (listening)
        tt = np.arange(frames) / FPS
        yaw += np.sin(tt * 0.37 + ci) * 0.05
        pitch += np.sin(tt * 0.23 + ci * 2) * 0.03
        roll += np.sin(tt * 0.17 + ci * 3) * 0.02
        # blinks every 2.5-4.5 s
        f = int(rng.integers(10, 50))
        while f < frames - 3:
            for df, v in ((0, 0.5), (1, 1.0), (2, 1.0), (3, 0.4)):
                ch["eyeBlinkLeft"][f + df] = ch["eyeBlinkRight"][f + df] = v
            f += int(rng.integers(60, 108))
        for lid, lt in tl["lines"].items():
            if lt["speaker"] != c["id"] or not lt.get("audio"):
                continue
            x, sr = read_wav(os.path.join(audio_dir, lt["audio"]))
            e = envelope(x, sr, FPS)
            if e.size == 0:
                continue
            e = np.clip(e / (np.percentile(e, 95) + 1e-6), 0, 1)
            s = lt["start_frame"]
            for i, v in enumerate(e):
                if 0 <= s + i < frames:
                    ch["jawOpen"][s + i] = 0.08 + 0.62 * v
                    ch["mouthFunnel"][s + i] = 0.15 * v * (i % 7 < 3)
            # emphasis nods on loud syllables, brows by emotion
            emo = next(l for l in ep["lines"] if l["id"] == lid).get("emotion", "neutral")
            peaks = [i for i in range(1, len(e) - 1) if e[i] > 0.75 and e[i] >= e[i - 1] and e[i] >= e[i + 1]]
            for i in peaks[::2]:
                for d in range(-3, 4):
                    if 0 <= s + i + d < frames:
                        pitch[s + i + d] += 0.06 * (1 - abs(d) / 4)
            span = slice(max(0, s - 4), min(frames, lt["end_frame"] + 8))
            if emo == "angry":
                ch["browDownLeft"][span] = ch["browDownRight"][span] = 0.7
            elif emo in ("sad", "tender"):
                ch["browInnerUp"][span] = 0.6
                ch["mouthFrownLeft"][span] = ch["mouthFrownRight"][span] = 0.3 if emo == "sad" else 0.0
                if emo == "tender":
                    ch["mouthSmileLeft"][span] = ch["mouthSmileRight"][span] = 0.35
            elif emo == "happy":
                ch["mouthSmileLeft"][span] = ch["mouthSmileRight"][span] = 0.55
                ch["cheekSquintLeft"][span] = ch["cheekSquintRight"][span] = 0.3
        # directed scratch expressions per shot ("expr": {"<actor>": {"smile": 0..1, "frown": 0..1}}), eased in and out
        tshots = {s["id"]: s for s in tl["shots"]}
        for s in ep["shots"]:
            want = (s.get("expr") or {}).get(c["id"])
            if not want or s["id"] not in tshots:
                continue
            a, b = tshots[s["id"]]["start_frame"], tshots[s["id"]]["end_frame"]
            for i in range(max(0, a), min(frames, b + 1)):
                ease = min(1.0, (i - a) / 10.0, (b - i) / 10.0 + 0.25)
                if "smile" in want:
                    v = want["smile"] * max(0.0, ease)
                    ch["mouthSmileLeft"][i] = ch["mouthSmileRight"][i] = max(ch["mouthSmileLeft"][i], v)
                    ch["cheekSquintLeft"][i] = ch["cheekSquintRight"][i] = max(ch["cheekSquintLeft"][i], v * 0.5)
                if "frown" in want:
                    v = want["frown"] * max(0.0, ease)
                    ch["mouthFrownLeft"][i] = ch["mouthFrownRight"][i] = max(ch["mouthFrownLeft"][i], v)
                    ch["browInnerUp"][i] = max(ch["browInnerUp"][i], v * 0.8)
        doc = {"schema": CURVES_SCHEMA, "actor": c["id"], "fps": FPS, "source": "scratch-audio-driven",
               "note": "Placeholder: lips from scratch dialogue loudness, blinks and head drift synthesized. Replace with face_extract.py output from a consented take.",
               "timeline_offset_frames": 0, "controls": CONTROLS,
               "frames": [{"f": i, "bs": {k: round(float(ch[k][i]), 3) for k in CONTROLS if ch[k][i] > 0.001},
                           "head": {"yaw": round(float(yaw[i]), 4), "pitch": round(float(pitch[i]), 4), "roll": round(float(roll[i]), 4)}}
                          for i in range(frames)]}
        path = os.path.join(out_dir, "curves_%s_scratch.json" % c["id"])
        json.dump(doc, open(path, "w", encoding="utf-8"))
        written[c["id"]] = os.path.basename(path)
    return written


# ------------------------------------------------------------------ capture guide track

def beep(freq, dur, sr=SR, amp=0.5):
    t = np.arange(int(sr * dur)) / sr
    return np.sin(2 * math.pi * freq * t) * amp * env_adsr(t.size, 0.005, 0.02, 0.9, 0.02, sr)


def guide(episode_path, timeline_path, audio_dir, actor, out_dir, from_shot=None):
    """Headphone guide for one actor: three count-in beeps (clap on the third), then the OTHER actor's scratch lines at
    their timeline positions, the actor's own lines left silent with a prompter file. Both actors recording against
    their own guide share one timeline, so the listening pauses line up when the takes are cut together."""
    ep = json.load(open(episode_path, encoding="utf-8"))
    tl = json.load(open(timeline_path, encoding="utf-8"))
    t0 = tl["proof"]["from"] if from_shot is None else next(s["start"] for s in tl["shots"] if s["id"] == from_shot)
    t1 = tl["proof"]["to"]
    count_in = 3.0
    total = count_in + (t1 - t0) + 1.0
    mix = np.zeros(int(SR * total))
    for k in range(3):
        b = beep(1000 if k == 2 else 660, 0.12)
        i = int(SR * (k * 1.0))
        mix[i:i + b.size] += b
    prompter = []
    for lid, lt in sorted(tl["lines"].items(), key=lambda kv: kv[1]["start"]):
        if lt["start"] < t0 or lt["start"] > t1:
            continue
        line = next(l for l in ep["lines"] if l["id"] == lid)
        at = count_in + (lt["start"] - t0)
        prompter.append({"at": round(at, 2), "speaker": lt["speaker"], "text": line["text"], "you": lt["speaker"] == actor})
        if lt["speaker"] != actor and lt.get("audio"):
            x, sr = read_wav(os.path.join(audio_dir, lt["audio"]))
            if sr != SR:
                x = np.interp(np.arange(0, len(x), sr / SR), np.arange(len(x)), x)
            i = int(SR * at)
            mix[i:i + x.size] += x[: max(0, mix.size - i)] * 0.9
    os.makedirs(out_dir, exist_ok=True)
    write_wav(os.path.join(out_dir, "guide_%s.wav" % actor), mix * 0.8)
    info = {"schema": "mccluster-capture-guide/1", "actor": actor, "timeline_from": t0, "timeline_to": t1, "count_in": count_in,
            "sync": "clap on the third (high) beep at %.1f s; that clap is the common cue" % (2.0,), "clap_at": 2.0,
            "prompter": prompter}
    json.dump(info, open(os.path.join(out_dir, "guide_%s.json" % actor), "w", encoding="utf-8"), indent=1)
    with open(os.path.join(out_dir, "prompter_%s.txt" % actor), "w", encoding="utf-8") as fh:
        fh.write("Clap on the third (high) beep. Stay in character between lines: the listening is part of the take.\n\n")
        for p in prompter:
            fh.write("%6.1fs  %s%s: %s\n" % (p["at"], "YOU  " if p["you"] else "     ", p["speaker"].upper(), p["text"]))
    return info


if __name__ == "__main__":
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "sfx":
        print(json.dumps(sfx_all(args[0])["files"]))
    elif cmd == "cues":
        o = cue_sheet(*args[:4]); print(json.dumps({"lines": len(o["lines"]), "uncertain_lines": sum(l["uncertain_line"] for l in o["lines"]), "uncertain_words": sum(len(l["uncertain_words"]) for l in o["lines"]), "cues": o["cues"]}, ensure_ascii=False))
    elif cmd == "timeline":
        o = timeline(*args[:3]); print(json.dumps({"duration": o["duration"], "frames": o["frames"], "proof": o["proof"]}))
    elif cmd == "curves":
        print(json.dumps(scratch_curves(*args[:4])))
    elif cmd == "guide":
        frm = args[args.index("--from") + 1] if "--from" in args else None
        print(json.dumps(guide(*args[:5], from_shot=frm)["prompter"], ensure_ascii=False))
    else:
        raise SystemExit("unknown command " + cmd)

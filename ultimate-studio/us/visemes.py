"""Voice sync: mouth cues from the take's audio.

Primary: Rhubarb Lip Sync (MIT, offline) -> mouth shapes A-H and X.
Fallback: "energy" (project code) -> loudness drives jaw opening, used when Rhubarb is not installed.
Both write the same schema, ultimate-studio/visemes/1: per output frame {"open", "wide", "round"} in 0..1.
"""
import json, math, os, shutil, subprocess, wave

# Rhubarb's mouth shapes as (jaw open, lip width/smile, lip rounding/pucker). See Rhubarb's README for the shapes.
SHAPES = {
    "A": (0.0, 0.0, 0.0),    # closed: M, B, P
    "B": (0.25, 0.25, 0.0),  # slightly open, teeth: K, S, T, EE
    "C": (0.45, 0.2, 0.0),   # open: EH, AE
    "D": (0.8, 0.1, 0.0),    # wide open: AA
    "E": (0.45, 0.0, 0.5),   # rounded: AO, ER
    "F": (0.2, 0.0, 0.9),    # puckered: UW, OW, W
    "G": (0.1, 0.1, 0.0),    # F, V (upper teeth on lip)
    "H": (0.35, 0.1, 0.0),   # L
    "X": (0.0, 0.0, 0.0),    # idle
}


def find_rhubarb(configured=""):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cands = [configured] if configured else []
    for name in ("rhubarb.exe", "rhubarb"):
        cands += [os.path.join(here, "tools", "rhubarb", name)]
        cands += [os.path.join(here, "tools", d, name) for d in (os.listdir(os.path.join(here, "tools")) if os.path.isdir(os.path.join(here, "tools")) else [])]
    cands.append(shutil.which("rhubarb") or "")
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None


def read_wav_mono(path):
    with wave.open(path, "rb") as w:
        n, sr, sw, ch = w.getnframes(), w.getframerate(), w.getsampwidth(), w.getnchannels()
        raw = w.readframes(n)
    if sw != 2:
        raise ValueError("expected 16-bit PCM WAV")
    import array
    a = array.array("h")
    a.frombytes(raw)
    if ch > 1:
        a = array.array("h", a[::ch])
    return [x / 32768.0 for x in a], sr


def energy_cues(wav_path, fps):
    samples, sr = read_wav_mono(wav_path)
    hop = max(1, int(sr / fps))
    rms = []
    for i in range(0, len(samples), hop):
        seg = samples[i:i + hop]
        rms.append(math.sqrt(sum(x * x for x in seg) / max(1, len(seg))))
    if not rms:
        return []
    srt = sorted(rms)
    floor, peak = srt[int(0.2 * (len(srt) - 1))], srt[int(0.98 * (len(srt) - 1))] or 1e-6
    out, prev = [], 0.0
    for r in rms:
        v = max(0.0, min(1.0, (r - floor) / max(1e-6, peak - floor)))
        v = 0.6 * v + 0.4 * prev          # light smoothing so the jaw does not chatter
        prev = v
        out.append({"open": round(v, 3), "wide": round(0.2 * v, 3), "round": 0.0, "shape": None})
    return out


def rhubarb_cues(rhubarb, wav_path, fps, recognizer="phonetic", dialog=None, n_frames=None):
    args = [rhubarb, "-f", "json", "-r", recognizer, "--extendedShapes", "GHX"]
    if dialog and os.path.isfile(dialog):
        args += ["--dialogFile", dialog]
    args.append(wav_path)
    res = subprocess.run(args, capture_output=True, text=True, timeout=1800)
    if res.returncode != 0:
        raise RuntimeError("rhubarb failed: %s" % res.stderr[-800:])
    doc = json.loads(res.stdout)
    cues = doc.get("mouthCues", [])
    end = cues[-1]["end"] if cues else 0.0
    n = n_frames or int(math.ceil(end * fps))
    out, j = [], 0
    for f in range(n):
        t = f / float(fps)
        while j < len(cues) - 1 and cues[j]["end"] <= t:
            j += 1
        shape = cues[j]["value"] if cues and cues[j]["start"] <= t < cues[j]["end"] else "X"
        o, w, r = SHAPES.get(shape, SHAPES["X"])
        out.append({"open": o, "wide": w, "round": r, "shape": shape})
    return out


def make(wav_path, fps, out_json, tool="rhubarb", rhubarb_path="", recognizer="phonetic", dialog=None, n_frames=None):
    used = tool
    if tool == "rhubarb":
        rb = find_rhubarb(rhubarb_path)
        if rb:
            frames = rhubarb_cues(rb, wav_path, fps, recognizer, dialog, n_frames)
        else:
            used, frames = "energy", energy_cues(wav_path, fps)
    else:
        frames = energy_cues(wav_path, fps)
    if n_frames is not None:
        frames = (frames + [{"open": 0.0, "wide": 0.0, "round": 0.0, "shape": "X"}] * n_frames)[:n_frames]
    doc = {"schema": "ultimate-studio/visemes/1", "fps": fps, "tool": used, "requested_tool": tool, "frames": frames}
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(doc, fh)
    return doc

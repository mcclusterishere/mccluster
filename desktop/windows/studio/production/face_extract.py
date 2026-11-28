"""Facial curves and head pose from a consented take (offline: PyAV + MediaPipe Face Landmarker).

    python face_extract.py <take video> <face_landmarker.task> <guide json> <timeline.json> <out_dir> --actor dave [--take t01]

Writes, next to nothing else:
  curves_<actor>_<take>.json   schema mccluster-face-curves/1: per timeline frame, ARKit blendshapes + head yaw/pitch/roll
  audio_<actor>_<take>.wav     the take's original mic track (48 kHz mono), trimmed to the timeline
  take_<actor>_<take>.json     sync evidence: where the clap was found, offsets, coverage, file hashes

Sync: the actor claps on the guide's third beep. The first sharp transient in the mic track after 1 s is that clap;
it maps to the guide's clap_at, and the guide's count-in maps to the timeline's proof start. Every curve frame is then
placed on the episode timeline, so takes recorded separately (different rooms, different days) cut together with their
listening pauses intact.
"""
import hashlib, json, math, os, sys
import numpy as np

FPS = 24


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_audio(path, sr=48000):
    import av
    c = av.open(path)
    if not c.streams.audio:
        return None, sr
    res = av.AudioResampler(format="s16", layout="mono", rate=sr)
    chunks = []
    for frame in c.decode(audio=0):
        for f in res.resample(frame):
            chunks.append(f.to_ndarray().reshape(-1))
    for f in res.resample(None):
        chunks.append(f.to_ndarray().reshape(-1))
    c.close()
    return (np.concatenate(chunks).astype(np.float32) / 32768.0) if chunks else np.zeros(0, np.float32), sr


def find_clap(x, sr, after=1.0, before=12.0):
    """First onset whose 5 ms energy jumps well above the preceding noise floor."""
    hop = int(sr * 0.005)
    n = len(x) // hop
    e = np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(axis=1)) + 1e-6
    lo, hi = int(after / 0.005), min(n, int(before / 0.005))
    floor = np.median(e[max(0, lo - 200): lo]) if lo > 10 else np.median(e[:hi])
    for i in range(lo, hi):
        if e[i] > max(floor * 12, 0.08) and e[i] > 3 * e[max(0, i - 4)]:
            return i * 0.005, float(e[i] / floor)
    return None, 0.0


def head_angles(m):
    """yaw/pitch/roll (radians) from MediaPipe's 4x4 facial transformation matrix."""
    r = np.array(m)[:3, :3]
    sy = math.hypot(r[0, 0], r[1, 0])
    pitch = math.atan2(r[2, 1], r[2, 2])
    yaw = math.atan2(-r[2, 0], sy)
    roll = math.atan2(r[1, 0], r[0, 0])
    return yaw, pitch, roll


def main():
    video, model, guide_path, timeline_path, out_dir = sys.argv[1:6]
    actor = sys.argv[sys.argv.index("--actor") + 1]
    take = sys.argv[sys.argv.index("--take") + 1] if "--take" in sys.argv else "t01"
    guide = json.load(open(guide_path, encoding="utf-8"))
    tl = json.load(open(timeline_path, encoding="utf-8"))
    os.makedirs(out_dir, exist_ok=True)

    audio, sr = read_audio(video)
    clap, strength = find_clap(audio, sr) if audio is not None and audio.size else (None, 0.0)
    if clap is None:
        raise SystemExit("No clap found in the first 12 s of the mic track. Re-record with a clap on the third beep.")
    # take time -> timeline time
    take_t0 = clap - guide["clap_at"]                      # take time of guide t=0
    timeline_from = guide["timeline_from"] - guide["count_in"]  # timeline time of guide t=0

    import av
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision
    opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=model), running_mode=vision.RunningMode.VIDEO,
                                        num_faces=1, output_face_blendshapes=True, output_facial_transformation_matrixes=True)
    frames, seen, total = {}, 0, 0
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        c = av.open(video)
        vs = c.streams.video[0]
        for frame in c.decode(video=0):
            t = float(frame.pts * frame.time_base) if frame.pts is not None else total / float(vs.average_rate or 30)
            total += 1
            img = frame.to_ndarray(format="rgb24")
            res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img)), int(t * 1000))
            tt = timeline_from + (t - take_t0)
            f = int(round(tt * FPS))
            if f < 0 or f > tl["frames"] or not res.face_blendshapes:
                continue
            seen += 1
            bs = {b.category_name: round(float(b.score), 3) for b in res.face_blendshapes[0] if b.score > 0.001 and b.category_name != "_neutral"}
            yaw, pitch, roll = head_angles(res.facial_transformation_matrixes[0]) if res.facial_transformation_matrixes else (0, 0, 0)
            frames[f] = {"f": f, "bs": bs, "head": {"yaw": round(yaw, 4), "pitch": round(pitch, 4), "roll": round(roll, 4)}}
        c.close()
    if not frames:
        raise SystemExit("No face was tracked inside the timeline range. Check framing and light.")
    # neutralize head pose against the take's median so the rig's own facing stays the base
    med = {k: float(np.median([v["head"][k] for v in frames.values()])) for k in ("yaw", "pitch", "roll")}
    for v in frames.values():
        for k in med:
            v["head"][k] = round(v["head"][k] - med[k], 4)
    lo, hi = min(frames), max(frames)
    doc = {"schema": "mccluster-face-curves/1", "actor": actor, "take": take, "fps": FPS, "source": "mediapipe-face-landmarker",
           "timeline_offset_frames": 0, "frames": [frames[k] for k in sorted(frames)]}
    curves = os.path.join(out_dir, "curves_%s_%s.json" % (actor, take))
    json.dump(doc, open(curves, "w", encoding="utf-8"))

    # the original mic audio, placed on the timeline (starting at the first timeline frame the guide covers)
    import wave
    start = int(round((take_t0 + (guide["timeline_from"] - timeline_from)) * sr))
    seg = audio[max(0, start): max(0, start) + int((guide["timeline_to"] - guide["timeline_from"]) * sr)]
    wav = os.path.join(out_dir, "audio_%s_%s.wav" % (actor, take))
    with wave.open(wav, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(seg, -1, 1) * 32767).astype("<i2").tobytes())
    manifest = {"schema": "mccluster-take/1", "actor": actor, "take": take, "source_video": os.path.abspath(video), "source_sha256": sha256(video),
                "clap_take_seconds": round(clap, 3), "clap_strength": round(strength, 1), "take_seconds_at_guide_zero": round(take_t0, 3),
                "timeline_seconds_at_guide_zero": round(timeline_from, 3), "audio_timeline_start": guide["timeline_from"],
                "video_frames": total, "tracked_frames": seen, "timeline_frames_covered": [lo, hi],
                "curves": os.path.basename(curves), "audio": os.path.basename(wav), "audio_sha256": sha256(wav),
                "head_pose_neutral_rad": med, "model": os.path.basename(model)}
    json.dump(manifest, open(os.path.join(out_dir, "take_%s_%s.json" % (actor, take)), "w", encoding="utf-8"), indent=1)
    print(json.dumps({k: manifest[k] for k in ("actor", "take", "clap_take_seconds", "tracked_frames", "video_frames", "timeline_frames_covered")}))


if __name__ == "__main__":
    main()

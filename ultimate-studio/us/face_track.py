"""Facial reactions: MediaPipe Face Landmarker blendshapes + head pose from the take's video, fully offline.

Builds on Claude's face_extract.py (same model, same ARKit names, same head-angle math), simplified for a single
take with no clap sync: frame 0 of the output is the first video frame. Tracks at face_track_fps (12 on poc-420)
and interpolates to the render fps. Frames where no face is found are filled from neighbours and listed as gaps.
Schema: ultimate-studio/face/1 (compatible field names with mccluster-face-curves/1).
"""
import json, math, os

import numpy as np


def head_angles(m):
    r = np.array(m)[:3, :3]
    sy = math.hypot(r[0, 0], r[1, 0])
    return math.atan2(-r[2, 0], sy), math.atan2(r[2, 1], r[2, 2]), math.atan2(r[1, 0], r[0, 0])  # yaw, pitch, roll


def find_model(configured=""):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cands = [configured,
             os.path.join(here, "models", "face_landmarker.task"),
             os.path.join(os.environ.get("LOCALAPPDATA", ""), "McCluster", "StudioModels", "face-landmarker", "face_landmarker.task")]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None


def track(video, model, fps, track_fps, out_json, n_frames=None, max_side=480):
    import av
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision
    opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=model), running_mode=vision.RunningMode.VIDEO,
                                        num_faces=1, output_face_blendshapes=True, output_facial_transformation_matrixes=True)
    samples = []  # (t, bs dict, (yaw,pitch,roll))
    duration = 0.0
    step = 1.0 / float(track_fps)
    next_t = 0.0
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        c = av.open(video)
        vs = c.streams.video[0]
        rate = float(vs.average_rate or 30)
        k = 0
        last_ms = -1
        for frame in c.decode(video=0):
            t = float(frame.pts * frame.time_base) if frame.pts is not None else k / rate
            k += 1
            duration = max(duration, t + 1.0 / rate)
            if n_frames and t > n_frames / float(fps) + step:
                break
            if t + 1e-6 < next_t:
                continue
            next_t += step
            w, h = frame.width, frame.height
            s = min(1.0, float(max_side) / max(w, h))
            img = frame.to_ndarray(format="rgb24", width=int(w * s) // 2 * 2, height=int(h * s) // 2 * 2) if s < 1 else frame.to_ndarray(format="rgb24")
            ms = max(last_ms + 1, int(t * 1000))
            last_ms = ms
            res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img)), ms)
            if not res.face_blendshapes:
                samples.append((t, None, None))
                continue
            bs = {b.category_name: float(b.score) for b in res.face_blendshapes[0] if b.category_name != "_neutral"}
            pose = head_angles(res.facial_transformation_matrixes[0]) if res.facial_transformation_matrixes else (0.0, 0.0, 0.0)
            samples.append((t, bs, pose))
        c.close()
    n = n_frames or int(math.ceil(duration * fps))
    good = [s for s in samples if s[1] is not None]
    names = sorted({k for s in good for k in s[1]})
    frames, gaps = [], []
    if good:
        ts = np.array([s[0] for s in good])
        med = np.median(np.array([s[2] for s in good]), axis=0)
        cols = {k: np.array([s[1].get(k, 0.0) for s in good]) for k in names}
        poses = np.array([s[2] for s in good]) - med
        missing_ts = [s[0] for s in samples if s[1] is None]
        for f in range(n):
            t = f / float(fps)
            bs = {k: round(float(np.interp(t, ts, cols[k])), 3) for k in names}
            bs = {k: v for k, v in bs.items() if v > 0.001}
            y, p, r = (float(np.interp(t, ts, poses[:, i])) for i in range(3))
            frames.append({"f": f, "bs": bs, "head": {"yaw": round(y, 4), "pitch": round(p, 4), "roll": round(r, 4)}})
            if any(abs(t - mt) < step / 2 for mt in missing_ts):
                gaps.append(f)
        neutral = [float(x) for x in med]
    else:
        frames = [{"f": f, "bs": {}, "head": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}} for f in range(n)]
        gaps = list(range(n))
        neutral = [0.0, 0.0, 0.0]
    doc = {"schema": "ultimate-studio/face/1", "source": "mediapipe-face-landmarker", "fps": fps, "track_fps": track_fps,
           "model": os.path.basename(model), "samples": len(samples), "tracked_samples": len(good),
           "head_pose_neutral_rad": neutral, "gaps": gaps, "frames": frames}
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(doc, fh)
    return doc

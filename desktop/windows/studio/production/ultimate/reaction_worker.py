"""Local face worker: facial expression curves from ONE approved range of a source take. Offline; nothing is uploaded.

    python -I reaction_worker.py <source take> <in s> <out s> <face_landmarker.task> <out curves.json>
           --work <dir> --selection <id> --actor <id> [--ffmpeg <path>]

Only the approved range is decoded and cut into a private range clip under the production's studio/work/ folder; the
face tracker never sees the rest of the take, and the source file is opened read-only. Output (schema
mccluster-face-curves/1): frame 0 = the in point at 24 fps, ARKit blendshapes + head yaw/pitch/roll (neutralized to
the range's median pose), and "gaps": the frames where no face was tracked, which Blender leaves to interpolation and
the review screen reports.
"""
import hashlib, json, math, os, platform, socket, subprocess, sys, time
import numpy as np

FPS = 24
WORKER = "prime-studio-face-worker/1"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def head_angles(m):
    r = np.array(m)[:3, :3]
    sy = math.hypot(r[0, 0], r[1, 0])
    return math.atan2(-r[2, 0], sy), math.atan2(r[2, 1], r[2, 2]), math.atan2(r[1, 0], r[0, 0])


def main():
    a = sys.argv[1:]
    src, t_in, t_out, model, out = a[0], float(a[1]), float(a[2]), a[3], a[4]
    opt = lambda n, d=None: a[a.index(n) + 1] if n in a else d
    work, sel, actor = opt("--work"), opt("--selection", "sel"), opt("--actor", "actor")
    ffmpeg = opt("--ffmpeg") or "ffmpeg"
    if not (t_out > t_in >= 0):
        raise SystemExit("bad range")
    os.makedirs(work, exist_ok=True)
    started = time.time()
    clip = os.path.join(work, "range_%s.mp4" % sel)
    subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", "%.3f" % t_in, "-i", src, "-t", "%.3f" % (t_out - t_in),
                    "-an", "-vf", "fps=%d" % FPS, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", clip],
                   check=True, timeout=900)

    import av
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision
    opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=model), running_mode=vision.RunningMode.VIDEO,
                                        num_faces=1, output_face_blendshapes=True, output_facial_transformation_matrixes=True)
    frames, total = {}, 0
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        c = av.open(clip)
        for i, frame in enumerate(c.decode(video=0)):
            total += 1
            img = np.ascontiguousarray(frame.to_ndarray(format="rgb24"))
            res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=img), int(i * 1000 / FPS))
            if not res.face_blendshapes:
                continue
            bs = {b.category_name: round(float(b.score), 3) for b in res.face_blendshapes[0] if b.score > 0.001 and b.category_name != "_neutral"}
            yaw, pitch, roll = head_angles(res.facial_transformation_matrixes[0]) if res.facial_transformation_matrixes else (0, 0, 0)
            frames[i] = {"f": i, "bs": bs, "head": {"yaw": yaw, "pitch": pitch, "roll": roll}}
        c.close()
    n = max(total, int(round((t_out - t_in) * FPS)))
    gaps = [i for i in range(n) if i not in frames]
    med = {k: float(np.median([v["head"][k] for v in frames.values()])) if frames else 0.0 for k in ("yaw", "pitch", "roll")}
    for v in frames.values():
        for k in med:
            v["head"][k] = round(v["head"][k] - med[k], 4)

    def peak(*names):
        vals = [max((fr["bs"].get(x, 0.0) for x in names), default=0.0) for fr in frames.values()]
        return round(max(vals), 3) if vals else 0.0

    doc = {"schema": "mccluster-face-curves/1", "actor": actor, "selection": sel, "fps": FPS, "source": "mediapipe-face-landmarker",
           "range": {"source_in": t_in, "source_out": t_out}, "length_frames": n, "timeline_offset_frames": 0,
           "tracked_frames": len(frames), "gaps": gaps, "frames": [frames[k] for k in sorted(frames)],
           "peaks": {"eyeBlink": peak("eyeBlinkLeft", "eyeBlinkRight"), "mouthSmile": peak("mouthSmileLeft", "mouthSmileRight"), "jawOpen": peak("jawOpen")},
           "head_pose_neutral_rad": med}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh)
    try:
        import importlib.metadata as md
        mp_version = md.version("mediapipe")
    except Exception:
        mp_version = getattr(mp, "__version__", "?")
    receipt = {"worker": WORKER, "device": socket.gethostname(), "cpu": platform.processor(), "python": platform.python_version(),
               "mediapipe": mp_version, "model": os.path.basename(model), "model_sha256": sha256(model),
               "source_sha256": sha256(src), "range_clip": clip, "range_clip_sha256": sha256(clip), "range_seconds": round(t_out - t_in, 3),
               "frames": n, "tracked_frames": len(frames), "gap_frames": len(gaps), "peaks": doc["peaks"], "curves": out,
               "seconds": round(time.time() - started, 1), "uploaded": False}
    with open(os.path.splitext(out)[0] + ".receipt.json", "w", encoding="utf-8") as fh:
        json.dump(receipt, fh, indent=1)
    print(json.dumps(receipt))


if __name__ == "__main__":
    main()

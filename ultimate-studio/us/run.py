"""One-command pipeline: take (video+audio) + script -> visemes + blendshapes -> Blender render -> MP4.

    python -m us.run --video takes/take.webm --script scripts/demo.txt [--preset poc-420] [--track commercial]

Writes renders/<run id>/ with: audio.wav, visemes.json, face.json, job.json, frames/, <run id>.mp4, manifest.json.
Every render is tagged with its track: manifest.json, the MP4 "comment" metadata, the file name and a burned-in note.
"""
import argparse, glob, hashlib, json, math, os, shutil, subprocess, sys, time, wave

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from us import cfg as C, visemes as V, face_track as F  # noqa: E402


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def find_blender(configured=""):
    cands = [configured, os.environ.get("BLENDER", ""), shutil.which("blender") or "",
             os.path.join(HERE, "tools", "blender", "blender"), "/workspace/pri-71/blender/blender"]
    cands += sorted(glob.glob(r"C:\Program Files\Blender Foundation\Blender *\blender.exe"), reverse=True)
    return next((c for c in cands if c and os.path.isfile(c)), None)


def find_ffmpeg(configured=""):
    cands = [configured, os.environ.get("FFMPEG", ""), shutil.which("ffmpeg") or "", os.path.join(HERE, "tools", "ffmpeg", "ffmpeg.exe")]
    la = os.environ.get("LOCALAPPDATA", "")
    if la:
        cands += sorted(glob.glob(os.path.join(la, "McCluster", "tools", "**", "ffmpeg.exe"), recursive=True))
    return next((c for c in cands if c and os.path.isfile(c)), None)


def resolve_path(p):
    return p if not p or os.path.isabs(p) else os.path.join(HERE, p)


def wav_seconds(p):
    with wave.open(p, "rb") as w:
        return w.getnframes() / float(w.getframerate())


def sh(cmd, log):
    t = time.time()
    res = subprocess.run(cmd, capture_output=True, text=True, errors="replace")
    with open(log, "a", encoding="utf-8") as fh:
        fh.write("$ %s\n%s\n%s\n" % (" ".join('"%s"' % c if " " in c else c for c in cmd), res.stdout[-4000:], res.stderr[-4000:]))
    if res.returncode != 0:
        raise SystemExit("step failed (%s): %s" % (os.path.basename(cmd[0]), res.stderr[-1500:]))
    return time.time() - t, res


def main(argv=None):
    ap = argparse.ArgumentParser(description="Ultimate Studio pipeline")
    ap.add_argument("--video", required=True, help="take recorded by the reader page (webm/mp4) with mic audio")
    ap.add_argument("--audio", help="separate audio file (default: the take's own audio track)")
    ap.add_argument("--script", help="script text (one line per cue); also Rhubarb's dialog hint")
    ap.add_argument("--config", default=C.DEFAULT_CONFIG)
    ap.add_argument("--preset")
    ap.add_argument("--track", choices=C.TRACKS)
    ap.add_argument("--character", help="override the track's character slot (e.g. prim3-hitman, research only)")
    ap.add_argument("--face-recon-obj", help="OBJ from the face_recon slot (e.g. 3DDFA-V3 --extractTex output)")
    ap.add_argument("--engine", help="force engine: eevee | workbench | cycles")
    ap.add_argument("--seconds", type=float, help="limit the take to this many seconds")
    ap.add_argument("--out", help="output folder (default renders/<run id>)")
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--save-blend", action="store_true")
    a = ap.parse_args(argv)

    conf = C.load(a.config)
    over = {}
    if a.character:
        over["character"] = a.character
    if a.face_recon_obj:
        over.setdefault("face_recon", "3ddfa-v3")
    job_cfg = C.resolve(conf, a.preset, a.track, over)   # raises TrackRefused before any work is done
    s, paths = job_cfg["settings"], job_cfg["paths"]
    fps = int(s["fps"])

    ffmpeg = find_ffmpeg(resolve_path(paths.get("ffmpeg", "")))
    blender = find_blender(resolve_path(paths.get("blender", "")))
    if not ffmpeg or not blender:
        raise SystemExit("missing tools: ffmpeg=%s blender=%s (set paths in config/pipeline.yaml)" % (ffmpeg, blender))
    model = F.find_model(resolve_path(paths.get("face_model", "")))
    if not model:
        raise SystemExit("face_landmarker.task not found (put it in models/ or set paths.face_model)")

    run_id = time.strftime("%Y%m%d-%H%M%S") + "-%s-%s" % (job_cfg["preset"], job_cfg["track"])
    out = os.path.abspath(a.out or os.path.join(resolve_path(paths.get("renders", "renders")), run_id))
    os.makedirs(os.path.join(out, "frames"), exist_ok=True)
    log = os.path.join(out, "pipeline.log")
    timings = {}
    limit = min(float(s.get("max_seconds", 60)), a.seconds or 1e9)

    src_audio = a.audio or a.video
    wav16, wav48 = os.path.join(out, "audio16k.wav"), os.path.join(out, "audio.wav")
    timings["audio"], _ = sh([ffmpeg, "-y", "-v", "error", "-i", src_audio, "-t", str(limit), "-vn", "-ac", "1", "-ar", "16000", wav16], log)
    sh([ffmpeg, "-y", "-v", "error", "-i", src_audio, "-t", str(limit), "-vn", "-ac", "1", "-ar", "48000", wav48], log)
    seconds = wav_seconds(wav16)
    n = max(1, int(math.ceil(seconds * fps)))

    t = time.time()
    vis = V.make(wav16, fps, os.path.join(out, "visemes.json"), job_cfg["components"]["lipsync"],
                 resolve_path(paths.get("rhubarb", "")), s.get("lipsync_recognizer", "phonetic"), a.script, n)
    timings["visemes"] = time.time() - t
    t = time.time()
    face = F.track(a.video, model, fps, int(s.get("face_track_fps", 12)), os.path.join(out, "face.json"), n)
    timings["face_track"] = time.time() - t

    char = job_cfg["components"]["character"]
    job = {"width": job_cfg["width"], "height": job_cfg["height"], "fps": fps, "frames": n, "preset": job_cfg["preset"],
           "engine": a.engine or s["engine"], "engine_fallback": s.get("engine_fallback"), "force_engine": a.engine,
           "eevee_samples": s.get("eevee_samples", 8), "cycles_samples": s.get("cycles_samples", 16),
           "visemes": os.path.join(out, "visemes.json"), "face": os.path.join(out, "face.json"), "out_dir": out,
           "track": job_cfg["track"], "stamp": job_cfg["components"].get("stamp", job_cfg["track"].upper()),
           "character": char, "character_path": job_cfg["tools"]["character"].get("path"),
           "face_recon_obj": a.face_recon_obj, "mix": job_cfg["mix"], "threads": a.threads, "save_blend": a.save_blend}
    with open(os.path.join(out, "job.json"), "w", encoding="utf-8") as fh:
        json.dump(job, fh, indent=1)
    timings["blender"], res = sh([blender, "-b", "--factory-startup", "--python", os.path.join(HERE, "blender", "render_scene.py"), "--", os.path.join(out, "job.json")], log)
    if "US_RENDER_DONE" not in res.stdout:
        raise SystemExit("Blender did not finish the render; see %s" % log)
    with open(os.path.join(out, "blender_result.json"), encoding="utf-8") as fh:
        br = json.load(fh)

    mp4 = os.path.join(out, "%s.mp4" % run_id)
    tag = "ultimate-studio track=%s preset=%s %dx%d" % (job_cfg["track"], job_cfg["preset"], job_cfg["width"], job_cfg["height"])
    timings["encode"], _ = sh([ffmpeg, "-y", "-v", "error", "-framerate", str(fps), "-i", os.path.join(out, "frames", "f_%04d.png"), "-i", wav48,
                               "-c:v", "libx264", "-preset", str(s.get("x264_preset", "veryfast")), "-crf", str(s.get("crf", 28)),
                               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart",
                               "-metadata", "comment=" + tag, "-metadata", "title=Ultimate Studio %s" % job_cfg["track"], mp4], log)
    manifest = {"schema": "ultimate-studio/render/1", "run_id": run_id, "track": job_cfg["track"], "preset": job_cfg["preset"],
                "release_allowed": job_cfg["track"] == "commercial", "size": [job_cfg["width"], job_cfg["height"]], "fps": fps,
                "frames": n, "seconds": round(seconds, 3), "engine": br["engine"], "blender": br["blender"],
                "tools": job_cfg["tools"], "lipsync_used": vis["tool"], "face_tracked_samples": face["tracked_samples"],
                "face_samples": face["samples"], "face_gaps": len(face["gaps"]),
                "inputs": {"video": os.path.abspath(a.video), "video_sha256": sha256(a.video), "script": a.script and os.path.abspath(a.script)},
                "output": mp4, "output_sha256": sha256(mp4), "timings_s": {k: round(v, 2) for k, v in timings.items()},
                "settings": s}
    if vis["tool"] != job_cfg["components"]["lipsync"]:
        manifest["warnings"] = ["lipsync fell back to %s (Rhubarb not found)" % vis["tool"]]
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=1)
    print(json.dumps({"output": mp4, "track": job_cfg["track"], "preset": job_cfg["preset"], "size": manifest["size"],
                      "frames": n, "engine": br["engine"], "lipsync": vis["tool"],
                      "face_tracked": "%d/%d" % (face["tracked_samples"], face["samples"]), "timings_s": manifest["timings_s"]}))
    return manifest


if __name__ == "__main__":
    try:
        main()
    except C.TrackRefused as e:
        sys.stderr.write("REFUSED: %s\n" % e)
        sys.exit(3)

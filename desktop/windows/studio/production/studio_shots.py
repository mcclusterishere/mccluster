# Per-shot rendering for Studio episodes (runs inside Blender). Production tooling, not part of the shipped app.
#
# An episode render is a set of shot segments (renders/shots/<shot>.mp4, picture only), one sound mixdown of the whole
# timeline, and a cut that concatenates the segments and muxes the mixdown. Rerendering one shot replaces one segment
# and re-cuts in seconds; nothing else is rendered again. renders/shots/manifest.json records when each segment was
# rendered and from which .blend, which is the evidence that only the changed shot ran.
import bpy, os, json, time, hashlib, subprocess, socket


def say(*a):
    print(*a, flush=True)


def ffmpeg_path():
    p = os.environ.get("STUDIO_FFMPEG") or os.path.join(os.environ.get("LOCALAPPDATA", ""), "Temp", "mccluster-lyrics-runtime-v1", "bin", "ffmpeg.exe")
    if not os.path.exists(p):
        raise RuntimeError("ffmpeg not found at %s (set STUDIO_FFMPEG)" % p)
    return p


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def shot_ranges(sc):
    """Shot id -> (first frame, last frame, camera) from the timeline markers the builder writes."""
    ms = sorted([m for m in sc.timeline_markers if m.camera is not None], key=lambda m: m.frame)
    out = {}
    for i, m in enumerate(ms):
        end = (ms[i + 1].frame - 1) if i + 1 < len(ms) else sc.frame_end
        out[m.name] = (m.frame, end, m.camera)
    return out


def video_settings(sc, quality):
    r = sc.render
    try:
        r.image_settings.media_type = "VIDEO"
    except Exception:
        pass
    r.image_settings.file_format = "FFMPEG"
    r.ffmpeg.format = "MPEG4"
    r.ffmpeg.codec = "H264"
    try:
        r.ffmpeg.constant_rate_factor = "HIGH"
    except Exception:
        pass
    for attr in ("gopsize", "gop_size"):
        if hasattr(r.ffmpeg, attr):
            setattr(r.ffmpeg, attr, 12)
            break
    r.ffmpeg.audio_codec = "NONE"
    w, h = (720, 1280) if quality == "final" else (360, 640)
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    try:
        sc.eevee.taa_render_samples = 8 if quality == "final" else 4
    except Exception:
        pass
    r.use_file_extension = False


def render_shots(prod, ids, quality="final"):
    sc = bpy.context.scene
    ranges = shot_ranges(sc)
    want = list(ranges) if ids in (None, "all", ["all"]) else [i for i in ids if i in ranges]
    missing = [] if ids in (None, "all", ["all"]) else [i for i in ids if i not in ranges]
    if missing:
        raise RuntimeError("no such shot(s) in this .blend: %s" % ", ".join(missing))
    out_dir = os.path.join(prod, "renders", "shots", quality)
    os.makedirs(out_dir, exist_ok=True)
    man_path = os.path.join(out_dir, "manifest.json")
    man = json.load(open(man_path, encoding="utf-8")) if os.path.exists(man_path) else {"schema": "mccluster-shot-renders/1", "shots": {}}
    video_settings(sc, quality)
    blend = bpy.data.filepath
    blend_hash = sha256(blend) if blend and os.path.exists(blend) else None
    keep = (sc.frame_start, sc.frame_end, sc.camera)
    reactions = json.loads(sc.get("reactions", "[]")) if sc.get("reactions") else []
    for sid in want:
        a, b, cam = ranges[sid]
        sc.frame_start, sc.frame_end = a, b
        sc.camera = cam
        out = os.path.join(out_dir, "%s.mp4" % sid)
        tmp = out + ".part.mp4"
        sc.render.filepath = tmp
        t0 = time.time()
        say("STUDIO_SHOT_BEGIN", sid, a, b)
        bpy.ops.render.render(animation=True)
        os.replace(tmp, out)
        man["shots"][sid] = {"frames": [a, b], "file": os.path.relpath(out, prod), "rendered_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                             "render_seconds": round(time.time() - t0, 1), "blend": os.path.basename(blend), "blend_sha256": blend_hash,
                             "device": socket.gethostname(), "engine": sc.render.engine,
                             "reactions": [r for r in reactions if r.get("shot") == sid and r.get("active")]}
        json.dump(man, open(man_path, "w", encoding="utf-8"), indent=1)
        say("STUDIO_SHOT_DONE", sid, man["shots"][sid]["render_seconds"])
    sc.frame_start, sc.frame_end, sc.camera = keep
    return want, man


def mixdown(prod, quality="final"):
    sc = bpy.context.scene
    out = os.path.join(prod, "renders", "shots", quality, "mix.wav")
    bpy.ops.sound.mixdown(filepath=out, check_existing=False, container="WAV", codec="PCM", format="S16", mixrate=48000, accuracy=1024)
    return out


def assemble(prod, out_name, quality="final"):
    """Concatenate every shot segment in timeline order and mux the mixdown. Refuses if any segment is missing."""
    sc = bpy.context.scene
    ranges = shot_ranges(sc)
    seg_dir = os.path.join(prod, "renders", "shots", quality)
    order = sorted(ranges, key=lambda k: ranges[k][0])
    missing = [s for s in order if not os.path.exists(os.path.join(seg_dir, "%s.mp4" % s))]
    if missing:
        raise RuntimeError("cannot cut: shot segments not rendered yet: %s" % ", ".join(missing))
    wav = mixdown(prod, quality)
    lst = os.path.join(seg_dir, "concat.txt")
    with open(lst, "w", encoding="utf-8") as fh:
        for s in order:
            fh.write("file '%s'\n" % os.path.join(seg_dir, "%s.mp4" % s).replace("\\", "/").replace("'", "'\\''"))
    out = os.path.join(prod, "renders", out_name)
    tmp = out + ".part.mp4"
    cmd = [ffmpeg_path(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-i", wav,
           "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", tmp]
    subprocess.run(cmd, check=True)
    os.replace(tmp, out)
    say("STUDIO_CUT", out)
    return out

"""McCluster production adapter: render named cameras of a committed .blend as stills.

    blender -b --factory-startup --disable-autoexec <file.blend> --python-exit-code 3 \
        --python gpu_guard.py --python render_cameras.py -- <cameras_job.json>

<cameras_job.json> (written by core/src/production/executor.mjs):
    {"job_id", "cameras": [names], "samples", "resolution": {"width", "height"} | null, "outdir", "result"}

Every camera is checked before the first render (it must be a camera object in the scene). Each renders to
<outdir>/<camera>.png with the scene's own engine and settings, the job's samples and, when given, its
resolution. Timeline markers are unbound so the named camera is the one that renders. The .blend is never
saved: every change is made in this session's memory and discarded when Blender exits.
"""
import json
import os
import sys
import time

import bpy

job = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))


def write(doc):
    doc["schema"] = "mccluster-blend-cameras-result/1"
    doc["job_id"] = job["job_id"]
    tmp = job["result"] + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=1)
    os.replace(tmp, job["result"])


try:
    started = time.time()
    sc = bpy.context.scene
    cams = []
    for name in job["cameras"]:
        obj = sc.objects.get(name)
        if obj is None or obj.type != "CAMERA":
            raise RuntimeError("camera %s is not a camera in scene %s" % (name, sc.name))
        cams.append(obj)
    for marker in list(sc.timeline_markers):
        marker.camera = None
    if sc.render.engine == "CYCLES":
        sc.cycles.samples = int(job["samples"])
    elif hasattr(sc, "eevee"):
        sc.eevee.taa_render_samples = int(job["samples"])
    r = sc.render
    if job.get("resolution"):
        r.resolution_x, r.resolution_y = job["resolution"]["width"], job["resolution"]["height"]
        r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    r.use_file_extension = True
    rendered = []
    for cam in cams:
        sc.camera = cam
        r.filepath = os.path.join(job["outdir"], cam.name + ".png")
        bpy.ops.render.render(write_still=True)
        rendered.append(cam.name)
    write({"ok": True, "error": None, "rendered": rendered, "engine": r.engine, "samples": int(job["samples"]),
           "resolution": [r.resolution_x, r.resolution_y, r.resolution_percentage], "elapsed_s": round(time.time() - started, 1)})
except Exception as e:  # noqa: BLE001
    write({"ok": False, "error": "%s: %s" % (type(e).__name__, e), "rendered": []})
    sys.exit(3)

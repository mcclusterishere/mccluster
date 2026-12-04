"""McCluster production adapter: put every Cycles render of this Blender session on the GPU, or fail.

    blender -b --factory-startup --disable-autoexec <file.blend> --python-exit-code 3 \
        --python gpu_guard.py --python <render script> -- ...

Runs before the render script (core/src/production/executor.mjs, committed .blend renders). Reads its job from
the file named by MCC_BLENDER_GPU_GUARD:
    {"job_id", "report", "require_gpu", "compute_device_type" (HIP|CUDA|OPTIX|ONEAPI|METAL), "require_device"}

1. Enables Cycles devices of the configured compute device type (and only those; the CPU device is turned off).
2. With require_gpu, refuses to continue (exit 3) when no enabled device of that type matches require_device.
3. Sets every Cycles scene to the GPU now, and again in render_init/render_pre for whatever scene is about to
   render, so a render script that sets "CPU" (the HQ scripts do, for the cloud) is overridden at render time.
4. Records each render (scene, engine, device, camera, frame) in the receipt the executor checks: a job that
   requires the GPU fails unless every render was Cycles on the GPU.

It never saves the .blend or the preferences.
"""
import atexit
import json
import os

import bpy
from bpy.app.handlers import persistent

job = json.load(open(os.environ["MCC_BLENDER_GPU_GUARD"], encoding="utf-8"))
REQUIRE_GPU = bool(job.get("require_gpu", True))
DEVICE_TYPE = job.get("compute_device_type")
REQUIRE_DEVICE = job.get("require_device")
report = {
    "schema": "mccluster-blender-gpu-guard/1",
    "job_id": job.get("job_id"),
    "blender_version": bpy.app.version_string,
    "compute_device_type": DEVICE_TYPE,
    "require_gpu": REQUIRE_GPU,
    "devices": [],
    "gpu_ready": False,
    "renders": [],
    "error": None,
}


def write():
    tmp = job["report"] + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=1)
    os.replace(tmp, job["report"])


atexit.register(write)


def enable_devices():
    prefs = bpy.context.preferences.addons["cycles"].preferences
    if not DEVICE_TYPE:
        raise RuntimeError("no compute_device_type configured")
    prefs.compute_device_type = DEVICE_TYPE  # TypeError when this build has no such backend
    if hasattr(prefs, "refresh_devices"):
        prefs.refresh_devices()
    else:
        prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == DEVICE_TYPE
    report["devices"] = [{"name": d.name, "type": d.type, "use": bool(d.use)} for d in prefs.devices]
    ready = [d for d in prefs.devices if d.use and d.type == DEVICE_TYPE and (not REQUIRE_DEVICE or REQUIRE_DEVICE in d.name)]
    report["gpu_ready"] = bool(ready)
    if not ready:
        seen = ", ".join("%s (%s)" % (d.name, d.type) for d in prefs.devices) or "none"
        raise RuntimeError("no %s device%s is available (devices: %s)" % (DEVICE_TYPE, " matching " + REQUIRE_DEVICE if REQUIRE_DEVICE else "", seen))


def force(scene):
    if REQUIRE_GPU and scene.render.engine == "CYCLES" and report["gpu_ready"]:
        scene.cycles.device = "GPU"


@persistent
def on_render_init(scene, *_):
    force(scene)


@persistent
def on_render_pre(scene, *_):
    force(scene)
    if len(report["renders"]) < 500:
        report["renders"].append({
            "scene": scene.name,
            "engine": scene.render.engine,
            "device": scene.cycles.device if scene.render.engine == "CYCLES" else None,
            "camera": scene.camera.name if scene.camera else None,
            "frame": scene.frame_current,
        })
    write()


try:
    enable_devices()
except Exception as e:  # noqa: BLE001 - every failure is reported, then fatal when the GPU is required
    report["error"] = "%s: %s" % (type(e).__name__, e)
    write()
    if REQUIRE_GPU:
        raise

for sc in bpy.data.scenes:
    force(sc)
bpy.app.handlers.render_init.append(on_render_init)
bpy.app.handlers.render_pre.append(on_render_pre)
write()
print("McCluster GPU guard: %s devices %s, require_gpu=%s" % (DEVICE_TYPE, [d["name"] for d in report["devices"] if d["use"]], REQUIRE_GPU))

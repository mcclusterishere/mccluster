"""FACE CAPTURE STUDIO -> Unreal: turn one take's ARKit curve CSV into an AnimSequence of facial curves.

Run inside the Unreal Editor (Python Editor Script Plugin enabled): Tools > Execute Python Script, or from the
Output Log's Python console:

    py "C:/path/to/mccluster/tools/face-studio/unreal_import_face_take.py" "D:/Face/face-capture-20261129-210000/call.arkit.csv" "/Game/MetaHumans/Common/Face/Face_Archetype_Skeleton" "/Game/FaceCapture" "F06_PhoneCall_Take01"

Arguments (or edit the defaults below): the CSV the studio saved (call.arkit.csv is the Floor 6 phone call, already
calibrated against the neutral take), the face rig's Skeleton asset, the Content folder for the new asset, and its
name. An existing asset of that name is never overwritten; the script stops instead.

What it makes: an AnimSequence on that skeleton at the CSV's frame rate, with one float curve per ARKit name
(EyeBlinkLeft, JawOpen, MouthSmileLeft, ...), plus HeadYaw, HeadPitch and HeadRoll in degrees. Those are the same
curve names Live Link Face sends, so the face Anim Blueprint plays them through its ARKit mapping pose (for a
MetaHuman: mh_arkit_mapping_pose) exactly as it would a live ARKit stream. The script does not edit the rig, the
Anim Blueprint or any existing asset.

Status (2026-11-29): written against the documented Unreal 5 Python API (AnimSequenceFactory,
AnimationLibrary.add_curve / add_float_curve_keys, the AnimDataController). Not yet run on the Equity Uprise rig;
the first run on Prime is its test. Read the Output Log: it prints every step and the curve count.
"""
import csv
import sys

import unreal

CSV_PATH = r""
FACE_SKELETON = "/Game/MetaHumans/Common/Face/Face_Archetype_Skeleton"
DEST_FOLDER = "/Game/FaceCapture"
ASSET_NAME = "F06_PhoneCall_Take01"


def log(msg):
    unreal.log("[face-studio] " + msg)


def read_csv(path):
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.reader(f))
    if len(rows) < 3 or rows[0][0] != "Time":
        raise ValueError("Not a Face Capture Studio ARKit CSV (first column must be Time).")
    header = rows[0]
    data = [[float(v) for v in r] for r in rows[1:] if r]
    times = [r[0] for r in data]
    fps = round(1.0 / (times[1] - times[0]))
    curves = {}
    for col, name in enumerate(header):
        if col == 0 or name == "Detected":
            continue
        curves[name] = [r[col] for r in data]
    return fps, times, curves


def set_length(anim, fps, frames):
    """Frame rate and length, across Unreal 5 versions (the controller API moved between 5.0 and 5.3)."""
    controller = getattr(anim, "controller", None)
    if controller is None:
        controller = anim.get_editor_property("controller")
    try:
        controller.set_frame_rate(unreal.FrameRate(fps, 1))
    except Exception as e:
        log("set_frame_rate skipped: %s" % e)
    try:
        controller.set_number_of_frames(unreal.FrameNumber(frames - 1))  # 5.1 and later
    except Exception:
        controller.set_play_length(max(frames - 1, 1) / float(fps))      # 5.0


def main(argv):
    csv_path = argv[0] if len(argv) > 0 else CSV_PATH
    skeleton_path = argv[1] if len(argv) > 1 else FACE_SKELETON
    folder = argv[2] if len(argv) > 2 else DEST_FOLDER
    name = argv[3] if len(argv) > 3 else ASSET_NAME
    if not csv_path:
        raise ValueError("Give the path to the studio's .arkit.csv (first argument or CSV_PATH).")
    fps, times, curves = read_csv(csv_path)
    log("read %d frames at %d fps, %d curves from %s" % (len(times), fps, len(curves), csv_path))

    skeleton = unreal.EditorAssetLibrary.load_asset(skeleton_path)
    if not isinstance(skeleton, unreal.Skeleton):
        raise ValueError("Not a Skeleton asset: %s" % skeleton_path)
    target = folder.rstrip("/") + "/" + name
    if unreal.EditorAssetLibrary.does_asset_exist(target):
        raise ValueError("%s already exists; pick a new name (nothing was overwritten)." % target)

    factory = unreal.AnimSequenceFactory()
    factory.set_editor_property("target_skeleton", skeleton)
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    anim = tools.create_asset(name, folder, unreal.AnimSequence, factory)
    if anim is None:
        raise RuntimeError("Unreal did not create the AnimSequence.")
    set_length(anim, fps, len(times))

    lib = unreal.AnimationLibrary
    for curve, values in curves.items():
        if lib.does_curve_exist(anim, curve, unreal.RawCurveTrackTypes.RCT_FLOAT):
            lib.remove_curve(anim, curve)
        lib.add_curve(anim, curve, unreal.RawCurveTrackTypes.RCT_FLOAT, False)
        lib.add_float_curve_keys(anim, curve, times, values)
    unreal.EditorAssetLibrary.save_loaded_asset(anim)
    log("made %s: %d curves, %.2f s. Play it through the face Anim Blueprint's ARKit mapping pose." % (target, len(curves), times[-1]))
    return target


if __name__ == "__main__":
    main(sys.argv[1:])

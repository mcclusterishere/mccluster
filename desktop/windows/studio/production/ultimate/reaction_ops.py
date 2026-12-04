# Ultimate Studio operations on an existing episode .blend (runs inside Blender; no rebuild of the episode).
#
#   blender -b <episode>.blend --factory-startup --python reaction_ops.py -- <production dir> sync <shot>
#   blender -b <episode>.blend --factory-startup --python reaction_ops.py -- <production dir> rerender <shot> [final|draft]
#   blender -b <episode>.blend --factory-startup --python reaction_ops.py -- <production dir> rigcheck <shot>
#
# sync     makes the shot's reaction NLA tracks match studio/reactions.json: the active selection unmuted, alternates kept
#          muted for comparison, removed selections deleted. The actor's "Performance" track and every source take are
#          left alone. The previous .blend is copied to blend/history/ before saving.
# rerender renders only that shot's segment and re-cuts the episode MP4 from the cached segments.
# rigcheck reports what the rig's eyes and mouth actually do over the shot with the reaction on versus muted.
import bpy, sys, os, json, time, shutil, socket

argv = sys.argv[sys.argv.index("--") + 1:]
PROD, CMD, SHOT = argv[0], argv[1], argv[2]
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # studio_shots.py
import studio_shots  # noqa: E402

EP = json.load(open(os.path.join(PROD, "episode.json"), encoding="utf-8"))
SHOTS = {s["id"]: s for s in EP["shots"]}
FACE_CONTROLS = ["jawOpen", "mouthSmile", "mouthFrown", "mouthPucker", "eyeBlinkL", "eyeBlinkR", "browInnerUp", "browDown",
                 "browOuterUp", "eyeWide", "cheekSquint", "headYaw", "headPitch", "headRoll"]


def say(*a):
    print(*a, flush=True)


def result(doc):
    say("STUDIO_RESULT " + json.dumps(doc))


def avg(bs, a, b):
    return (bs.get(a, 0) + bs.get(b, 0)) / 2


def to_controls(fr):
    bs, hd = fr.get("bs", {}), fr.get("head", {})
    return {"jawOpen": bs.get("jawOpen", 0), "mouthSmile": avg(bs, "mouthSmileLeft", "mouthSmileRight"), "mouthFrown": avg(bs, "mouthFrownLeft", "mouthFrownRight"),
            "mouthPucker": max(bs.get("mouthPucker", 0), bs.get("mouthFunnel", 0)), "eyeBlinkL": bs.get("eyeBlinkLeft", 0), "eyeBlinkR": bs.get("eyeBlinkRight", 0),
            "browInnerUp": bs.get("browInnerUp", 0), "browDown": avg(bs, "browDownLeft", "browDownRight"), "browOuterUp": avg(bs, "browOuterUpLeft", "browOuterUpRight"),
            "eyeWide": avg(bs, "eyeWideLeft", "eyeWideRight"), "cheekSquint": avg(bs, "cheekSquintLeft", "cheekSquintRight"),
            "headYaw": hd.get("yaw", 0), "headPitch": hd.get("pitch", 0), "headRoll": hd.get("roll", 0)}


def shot_range(shot):
    r = studio_shots.shot_ranges(bpy.context.scene)
    if shot not in r:
        raise SystemExit("shot %s is not in this .blend" % shot)
    return r[shot]


def actor_root(actor, shot):
    setn = SHOTS[shot]["set"].replace("lot_empty", "lot")
    o = bpy.data.objects.get("Actor_%s_%s" % (actor, setn))
    if o is None:
        raise SystemExit("no %s on set %s in this .blend" % (actor, setn))
    return o


def rx_action(root, sel_id, curves_path, place, length):
    doc = json.load(open(curves_path, encoding="utf-8"))
    by_f = {fr["f"]: fr for fr in doc["frames"]}
    n = min(length, int(doc.get("length_frames", length)))
    old = bpy.data.actions.get("RX_%s" % sel_id)
    if old is not None:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new("RX_%s" % sel_id)
    slot = act.slots.new(id_type="OBJECT", name=root.name)
    cb = act.layers.new("Face").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)
    cols = {c: [] for c in FACE_CONTROLS}
    gaps = 0
    for i in range(n):
        fr = by_f.get(i)
        if fr is None:
            gaps += 1
            continue
        c = to_controls(fr)
        for k in FACE_CONTROLS:
            cols[k] += [place + i, float(c[k])]
    for k, co in cols.items():
        if not co:
            continue
        fc = cb.fcurves.new('["%s"]' % k)
        fc.keyframe_points.add(len(co) // 2)
        fc.keyframe_points.foreach_set("co", co)
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
        fc.update()
    act.use_fake_user = True
    return act, n, gaps


def backup():
    src = bpy.data.filepath
    hist = os.path.join(os.path.dirname(src), "history")
    os.makedirs(hist, exist_ok=True)
    dst = os.path.join(hist, "%s_%s.blend" % (os.path.splitext(os.path.basename(src))[0], time.strftime("%Y%m%d-%H%M%S")))
    shutil.copy2(src, dst)
    return dst


def sync(shot):
    rx = json.load(open(os.path.join(PROD, "studio", "reactions.json"), encoding="utf-8")) if os.path.exists(os.path.join(PROD, "studio", "reactions.json")) else {"shots": {}}
    entry = rx["shots"].get(shot, {"active": None, "items": {}})
    a, b, _cam = shot_range(shot)
    hist = backup()
    report = []
    roots = {actor_root(item["actor"], shot) for item in entry["items"].values()} | ({actor_root(SHOTS[shot]["reaction"]["actor"], shot)} if SHOTS[shot].get("reaction") else set())
    for root in roots:
        ad = root.animation_data or root.animation_data_create()
        for tr in [t for t in ad.nla_tracks if t.name.startswith("RX %s " % shot)]:
            ad.nla_tracks.remove(tr)
    for sel_id, item in entry["items"].items():
        root = actor_root(item["actor"], shot)
        ad = root.animation_data
        place = a + int(round(float(item.get("place_offset", 0.0)) * 24))
        act, n, gaps = rx_action(root, sel_id, os.path.join(PROD, item["curves"]), place, b - place + 1)
        perf = next((t for t in ad.nla_tracks if t.name == "Performance"), None)
        top = [t for t in ad.nla_tracks if t.name.startswith("RX ")]
        tr = ad.nla_tracks.new(prev=(top[-1] if top else perf))
        tr.name = "RX %s %s" % (shot, sel_id)
        st = tr.strips.new(tr.name, place, act)
        st.blend_type = "REPLACE"
        st.extrapolation = "NOTHING"
        st.blend_in = st.blend_out = 3
        st.mute = sel_id != entry.get("active")
        act["selection"] = sel_id
        act["take"] = item.get("take", "")
        act["source_range"] = json.dumps(item.get("source_range", {}))
        act["consent_scope"] = json.dumps(item.get("consent_scope", {}))
        report.append({"shot": shot, "selection": sel_id, "actor": item["actor"], "active": not st.mute, "frames": [place, place + n - 1], "gap_frames": gaps})
    sc = bpy.context.scene
    keep = [r for r in json.loads(sc.get("reactions", "[]")) if r.get("shot") != shot] if sc.get("reactions") else []
    sc["reactions"] = json.dumps(keep + report)
    bpy.ops.wm.save_mainfile(compress=True)
    out = {"op": "sync", "shot": shot, "blend": bpy.data.filepath, "previous_version": hist, "tracks": report, "device": socket.gethostname()}
    out["rig"] = rigcheck(shot, quiet=True)
    result(out)


def driven(root):
    """The rig parts driven by this actor's face controls: {control: [(object, path, index)]}."""
    found = {}
    for o in bpy.data.objects:
        ad = o.animation_data
        if not ad:
            continue
        for fc in ad.drivers:
            for v in fc.driver.variables:
                t = v.targets[0]
                if t.id == root:
                    found.setdefault(t.data_path.strip('[]"'), []).append((o, fc.data_path, fc.array_index))
    return found


def rigcheck(shot, quiet=False):
    """Evaluate the actual rig over the shot: eyelid closure (eye scale), smile (mouth width), jaw (mouth height)."""
    sc = bpy.context.scene
    a, b, _ = shot_range(shot)
    out = {}
    for root in ({actor_root(SHOTS[shot]["reaction"]["actor"], shot)} if SHOTS[shot].get("reaction") else set()):
        parts = driven(root)
        ad = root.animation_data
        rx = [t for t in ad.nla_tracks if t.name.startswith("RX %s " % shot)]
        active = [t for t in rx if not t.strips[0].mute]

        def sample():
            vals = {"eyeBlink": [], "mouthSmile": [], "jawOpen": [], "eye_scale_z": [], "mouth_width": [], "mouth_height": []}
            dg = bpy.context.evaluated_depsgraph_get()
            eye = next((p for p in parts.get("eyeBlinkL", []) if p[1] == "scale"), None)
            mw = next((p for p in parts.get("mouthSmile", []) if p[1] == "scale" and p[2] == 1), None)
            mh = next((p for p in parts.get("jawOpen", []) if p[1] == "scale" and p[2] == 2), None)
            for f in range(a, b + 1):
                sc.frame_set(f)
                vals["eyeBlink"].append(float(root.get("eyeBlinkL", 0)))
                vals["mouthSmile"].append(float(root.get("mouthSmile", 0)))
                vals["jawOpen"].append(float(root.get("jawOpen", 0)))
                if eye: vals["eye_scale_z"].append(eye[0].scale[2])
                if mw: vals["mouth_width"].append(mw[0].scale[1])
                if mh: vals["mouth_height"].append(mh[0].scale[2])
            return {k: ([round(min(v), 4), round(max(v), 4)] if v else None) for k, v in vals.items()}

        with_rx = sample()
        for t in active:
            t.strips[0].mute = True
        without = sample()
        for t in active:
            t.strips[0].mute = False
        out[root.name] = {"frames": [a, b], "active_reaction": [t.name for t in active], "with_reaction": with_rx, "performance_only": without,
                          "drivers_found": sorted(parts)}
    if not quiet:
        result({"op": "rigcheck", "shot": shot, "rig": out})
    return out


def rerender(shot, quality):
    t0 = time.time()
    before = json.load(open(os.path.join(PROD, "renders", "shots", quality, "manifest.json"), encoding="utf-8")) if os.path.exists(os.path.join(PROD, "renders", "shots", quality, "manifest.json")) else {"shots": {}}
    done, man = studio_shots.render_shots(PROD, [shot], quality)
    out_name = "%s_%s.mp4" % (EP["id"], "720p" if quality == "final" else "draft")
    cut = studio_shots.assemble(PROD, out_name, quality)
    unchanged = sorted(k for k, v in man["shots"].items() if k != shot and before["shots"].get(k, {}).get("rendered_at") == v.get("rendered_at"))
    result({"op": "rerender", "shot": shot, "rendered": done, "segment": man["shots"][shot], "episode_mp4": cut, "blend": bpy.data.filepath,
            "unchanged_segments": unchanged, "device": socket.gethostname(), "worker": "prime-blender-local (Blender %s, %s)" % (bpy.app.version_string, bpy.context.scene.render.engine),
            "seconds": round(time.time() - t0, 1)})


if CMD == "sync":
    sync(SHOT)
elif CMD == "rigcheck":
    rigcheck(SHOT)
elif CMD == "rerender":
    rerender(SHOT, argv[3] if len(argv) > 3 else "final")
elif CMD == "renderall":
    # every segment from this .blend as it stands (editor's changes kept), then the cut; SHOT is the quality here
    q = SHOT
    done, man = studio_shots.render_shots(PROD, "all", q)
    cut = studio_shots.assemble(PROD, "%s_%s.mp4" % (EP["id"], "720p" if q == "final" else "draft"), q)
    result({"op": "renderall", "rendered": done, "episode_mp4": cut, "blend": bpy.data.filepath, "device": socket.gethostname()})
else:
    raise SystemExit("unknown command " + CMD)

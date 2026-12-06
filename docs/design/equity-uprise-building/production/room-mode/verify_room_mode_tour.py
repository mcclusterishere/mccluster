"""Verify the six-floor Room Mode tour (equity-uprise-room-mode-tour-v1.json) and its copy in the working-stack viewer.

Checks: the file equals a fresh build; Floor 1 is the preserved Room Mode v2 room; Floors 1-6 each have a room-center
anchor inside the 72 ft plate and six targets that exist in that floor's canonical object inventory; when a floor GLB
has been generated locally, every target is a node in it; the viewer's ROOM_TOURS block carries the same floors, ids
and labels; and the walkthrough HUD carries no owner or admin control.
Run: python docs/design/equity-uprise-building/production/room-mode/verify_room_mode_tour.py
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROD = HERE.parent
REPO = PROD.parents[3]
sys.path.insert(0, str(HERE))
from build_room_mode_tour import build, FLOOR_1  # noqa: E402

VIEWER = REPO / "_unfinished/equity-uprise/equity-uprise-building-core-v2-3d.html"
failures, notes = [], []


def check(ok, message):
    if not ok:
        failures.append(message)


tour = json.loads((HERE / "equity-uprise-room-mode-tour-v1.json").read_text())
check(tour == build(), "tour JSON is stale: rerun build_room_mode_tour.py")
floors = {f["level"]: f for f in tour["floors"]}
check(sorted(floors) == [1, 2, 3, 4, 5, 6], "tour must cover Floors 1-6")
check(floors.get(1) == FLOOR_1, "Floor 1 must stay the preserved Room Mode v2 room")

for level, floor in floors.items():
    inventory = {o["id"] for o in json.loads((PROD / f"floor-0{level}" / f"floor-0{level}-object-inventory.json").read_text())["objects"]}
    check(len(floor["targets"]) == 6 and len(set(floor["targets"])) == 6, f"F{level}: six distinct targets")
    for target in floor["targets"]:
        check(target in inventory, f"F{level}: {target} is not in the canonical object inventory")
        check(target.startswith(f"F{level}-"), f"F{level}: {target} belongs to another floor")
    for name in ("camera_ft", "look_ft"):
        x, y, z = floor[name]
        check(0 < x < 72 and 0 < y < 72 and 4 <= z <= 6, f"F{level}: {name} {floor[name]} outside the plate or eye height")
    check(floor["camera_ft"][:2] != floor["look_ft"][:2], f"F{level}: camera and look coincide")
    glb = PROD / "generated" / f"equity-uprise-floor-0{level}-core-v2.glb"
    if glb.exists():
        data = glb.read_bytes()
        length = int.from_bytes(data[12:16], "little")
        nodes = {n.get("name", "").split("::")[0] for n in json.loads(data[20:20 + length])["nodes"]}
        for target in floor["targets"]:
            check(target in nodes, f"F{level}: {target} is not a node in the generated floor model")
    else:
        notes.append(f"F{level}: floor model not generated locally; node check skipped")

html = VIEWER.read_text()
block = re.search(r"const ROOM_TOURS=\{(.*?)\n\};", html, re.S)
check(block is not None, "viewer has no ROOM_TOURS block")
if block:
    for level, floor in floors.items():
        check(f'{level}:{{id:{json.dumps(floor["id"])}' in block.group(1), f"viewer ROOM_TOURS is missing Floor {level}")
        for target in floor["targets"]:
            check(f'[{json.dumps(target)},{json.dumps(floor["target_labels"][target])}]' in block.group(1), f"viewer ROOM_TOURS differs for {target}")
hud = re.search(r'<div class="roomhud" id="roomHud".*?<div class="roomreticle"', html, re.S)
check(hud is not None, "viewer has no Room Mode HUD")
if hud:
    check(not re.search(r"owner|admin|approve|publish|delete|control room", hud.group(0), re.I), "the walkthrough HUD must not carry owner controls")

print(json.dumps({"ok": not failures, "floors": sorted(floors), "failures": failures, "notes": notes}, indent=2))
sys.exit(1 if failures else 0)

"""Room Mode six-floor tour (Floors 1-6): one room-center anchor and six canonical interaction targets per floor.

Inputs are canonical only: each floor's floor-0N-camera.json (canonical_360 eye-height camera), floor-0N-hotspots.json
(primary zone hotspot as the initial look direction) and floor-0N-object-inventory.json (target ids and labels).
Floor 1 keeps the existing Room Mode v2 definition exactly (camera, look and its six targets); it is not regenerated.
Anchors are viewer viewpoints only: they never change geometry or object placement authority.
Output: equity-uprise-room-mode-tour-v1.json (verify with verify_room_mode_tour.py).
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROD = HERE.parent

# Floor 1 is preserved verbatim from Room Mode v2 (equity-uprise-building-core-v2-3d.html, ROOM_F1).
FLOOR_1 = {
    "level": 1, "id": "F1-ROOM-ARRIVAL-CENTER", "label": "Floor 1 · Arrival / Orientation",
    "camera_ft": [36, 34, 5.4], "look_ft": [36, 52, 4.8], "source": "preserved Room Mode v2 definition",
    "targets": ["F1-RECEPTION-DESK-01", "F1-DIRECTORY-01", "F1-JOURNEY-WALL-01", "F1-PASSPORT-KIOSK-01", "F1-PASS-ELEV-CALL-01", "F1-INTAKE-DISPLAY-01"],
    "target_labels": {"F1-RECEPTION-DESK-01": "Reception Desk", "F1-DIRECTORY-01": "Building Directory", "F1-JOURNEY-WALL-01": "Journey Wall",
                      "F1-PASSPORT-KIOSK-01": "Development Passport Kiosk", "F1-PASS-ELEV-CALL-01": "Elevator Call Station", "F1-INTAKE-DISPLAY-01": "Intake Display"},
}

# Curated public-facing targets per floor: feature wall, primary surface, the central table or seating, a public
# terminal, and the passenger elevator call station. Private rooms, secure storage and systems racks are left out
# of the walkthrough on purpose.
CURATED = {
    2: ("Floor 2 · Public Forum", ["F2-FEATURE-WALL-01", "F2-DISPLAY-CURRENT-ISSUES", "F2-FORUM-TABLE-01", "F2-TALK-INTERFACE-01", "F2-MEMBER-CHECKIN-01", "F2-PASS-ELEV-CALL-01"]),
    3: ("Floor 3 · Fellowship + Network", ["F3-IDENTITY-WALL-01", "F3-DISPLAY-MATCH", "F3-OPPORTUNITY-TABLE-01", "F3-PEOPLE-DISPLAY-01", "F3-MEMBER-CHECKIN-01", "F3-PASS-ELEV-CALL-01"]),
    4: ("Floor 4 · Media + Culture", ["F4-MEDIA-WALL-01", "F4-DISPLAY-LISTEN", "F4-LISTENING-SECTIONAL-01", "F4-GALLERY-WALL-01", "F4-FLOOR-CONTROL-01", "F4-PASS-ELEV-CALL-01"]),
    5: ("Floor 5 · Policy + Proof", ["F5-POLICY-WALL-01", "F5-DISPLAY-RESEARCH", "F5-POLICY-TABLE-01", "F5-ARCHIVE-SEARCH-01", "F5-NAVIGATOR-01", "F5-PASS-ELEV-CALL-01"]),
    6: ("Floor 6 · Penthouse Command", ["F6-COMMAND-WALL-01", "F6-DISPLAY-NOW", "F6-COMMAND-TABLE-01", "F6-SALON-INFO-01", "F6-ROOF-TRANSITION-01", "F6-PASS-ELEV-CALL-01"]),
}


def load(level, name):
    return json.loads((PROD / f"floor-0{level}" / f"floor-0{level}-{name}.json").read_text())


def floor_entry(level):
    label, targets = CURATED[level]
    cams = {c["id"]: c for c in load(level, "camera")["cameras"]}
    cam = cams["canonical_360"]["position_ft_local"]
    hotspots = load(level, "hotspots")
    hotspots = hotspots.get("hotspots", hotspots) if isinstance(hotspots, dict) else hotspots
    look = next(h for h in hotspots if h["id"] == "hs_zone_01")["position_ft_local"]
    inventory = {o["id"]: o for o in load(level, "object-inventory")["objects"]}
    return {
        "level": level, "id": f"F{level}-ROOM-CENTER", "label": label,
        "camera_ft": [cam["x"], cam["y"], round(max(5.333, float(cam["z"])), 3)],
        "look_ft": [look["x"], look["y"], 4.8],
        "source": f"floor-0{level}-camera.json canonical_360 + floor-0{level}-hotspots.json hs_zone_01",
        "targets": targets,
        "target_labels": {t: inventory[t]["label"] for t in targets},
    }


def build():
    floors = [FLOOR_1] + [floor_entry(level) for level in range(2, 7)]
    return {
        "schema": "equity-uprise-room-mode-tour/1",
        "status": "viewer viewpoints only; not geometry or placement authority; NOT FOR CONSTRUCTION",
        "floors": floors,
    }


if __name__ == "__main__":
    out = HERE / "equity-uprise-room-mode-tour-v1.json"
    out.write_text(json.dumps(build(), indent=2) + "\n")
    print(out.relative_to(PROD.parent.parent.parent.parent))

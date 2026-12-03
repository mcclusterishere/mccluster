"""Verify the HQ module map: canonical references, and that only the stations with a real app route are wired."""
import json
from pathlib import Path
import unittest

HQ = Path(__file__).resolve().parents[1]
ROOT = HQ.parents[2]

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

DATA = read(HQ / "production/hq-module-training-map-v1.json")
SCREENS = {
    item["screen_id"]: item for item in read(
        HQ / "production/screens/equity-uprise-screen-registry-v1.json"
    )["screens"]
}
ACCESS = {"owner-preview", "project-member", "cohort", "staff", "facilitator", "owner", "public"}

class HQMappingTests(unittest.TestCase):
    def test_complete_directory_and_module_homes(self):
        ids = [floor["id"] for floor in DATA["floors"]]
        self.assertEqual(ids, ["B1", "F1", "F2", "F3", "F4", "F5", "F6", "L7"])
        self.assertEqual(set(ids), {item["floor"] for item in DATA["stations"]})
        for floor in DATA["floors"]:
            self.assertEqual(floor["id"], DATA["module_home"][floor["lead"]])

    def test_station_ids_and_scope(self):
        stations = DATA["stations"]
        self.assertEqual(len(stations), len({station["id"] for station in stations}))
        bound = [item["screen"] for item in stations if item["screen"]]
        self.assertEqual(len(bound), len(set(bound)))
        for station in stations:
            with self.subTest(station=station["id"]):
                self.assertTrue(station["id"].startswith(station["floor"].lower() + "-"))
                self.assertEqual(station["floor"], DATA["module_home"][station["module"]])
                self.assertIn(station["access"], ACCESS)
                self.assertIs(station["live_control"], False)
                self.assertTrue(station["track"] is None or station["track"] in DATA["cohort_tracks"])
                if station["product_candidate"]:
                    path = station["product_candidate"]
                    self.assertRegex(path, r"^/[a-z0-9-]+\.html$")
                    self.assertTrue((ROOT / path[1:]).is_file())

    def test_bound_screens_reuse_canonical_room_and_app(self):
        for station in DATA["stations"]:
            with self.subTest(station=station["id"]):
                if station["screen"] is None:
                    self.assertEqual(station["state"], "proposed-unbound")
                    for field in ("room", "sandbox_route", "product_candidate", "scenario"):
                        self.assertIsNone(station[field])
                    continue
                screen = SCREENS[station["screen"]]
                self.assertEqual(station["state"], "existing-screen-proposed-binding")
                self.assertEqual(screen["floor"], station["floor"])
                self.assertEqual(screen["room"]["zone_id"], station["room"])
                self.assertEqual(station["sandbox_route"], "/screens/" + screen["app"]["id"] + ".html")
                self.assertTrue((ROOT / station["sandbox_route"][1:]).is_file())
                self.assertEqual(screen["access"]["control_target"], "SANDBOX")
                self.assertIs(screen["access"]["live_control_allowed"], False)

    def test_f4_media_launch_stays_unbound_until_verified(self):
        station = next(s for s in DATA["stations"] if s["id"] == "f4-recording-room")
        self.assertEqual(station["screen"], "SCR-F4-RECORDING-MONITOR-01")
        self.assertEqual(station["sandbox_route"], "/screens/studio.html")
        self.assertIsNone(station["product_candidate"])

    def test_scenario_references_are_sandbox_only(self):
        for station in DATA["stations"]:
            reference = station["scenario"]
            if reference is None:
                continue
            with self.subTest(station=station["id"]):
                self.assertRegex(reference["file"], r"^production/lab-runtime/[a-z0-9-]+\.json$")
                pack = read(HQ / reference["file"])
                self.assertEqual(pack["mode"], "SIMULATION")
                self.assertEqual(pack["execution_target"], "SANDBOX")
                self.assertIs(pack["live_control_allowed"], False)
                self.assertEqual(sum(x["scenario_id"] == reference["id"] for x in pack["scenarios"]), 1)

    def test_distinct_command_surfaces_and_roof_role(self):
        by_id = {item["id"]: item for item in DATA["stations"]}
        self.assertEqual(DATA["status"], "first-slice-wired")
        self.assertEqual(DATA["module_home"]["globe"], "L7")
        self.assertEqual(DATA["module_home"]["travel"], "L7")
        for key in ("f6-halo-desk", "f6-prim2-desk"):
            self.assertIsNone(by_id[key]["screen"])
        self.assertNotEqual(by_id["f6-halo-desk"]["module"], by_id["f6-prim2-desk"]["module"])
        self.assertEqual(by_id["b1-systems-lab"]["access"], "staff")

    def test_wiring_is_explicit_and_honest(self):
        wired = {"f4-recording-room": ("creator_studio_project", None),
                 "f4-listening-wall": ("creator_studio_project", "listen"),
                 "f4-edit-desk": ("creator_studio_project", "arrange"),
                 "f4-archive": ("creator_studio_project", "archive"),
                 "f4-brand-desk": ("creator_studio_project", "brand"),
                 "f4-gear-locker": ("creator_studio_project", "setup"),
                 "f4-release-wall": ("music_catalog", None),
                 "f4-release-control": ("release_control", None),
                 "f1-orientation": ("hseep_exercise", "checkin"),
                 "f5-source-review": ("hseep_exercise", "evidence"),
                 "f6-tabletop-briefing": ("hseep_exercise", "debrief")}
        for station in DATA["stations"]:
            with self.subTest(station=station["id"]):
                wiring = station["wiring"]
                self.assertIn(wiring["state"], {"wired", "not-wired"})
                self.assertGreater(len(wiring["note"]), 10)
                if station["id"] in wired:
                    self.assertEqual(wiring["state"], "wired")
                    self.assertEqual((wiring["kind"], wiring["step"]), wired[station["id"]])
                    self.assertEqual(wiring["route"], "/hq/station.html?id=" + station["id"])
                    if station["id"] not in ("f4-brand-desk", "f4-gear-locker"):  # no 3D screen at these anchors; scroll view and Creator Studio only
                        self.assertIsNotNone(station["screen"])
                else:
                    self.assertEqual(wiring["state"], "not-wired")
                    self.assertIsNone(wiring["route"])
                    self.assertIsNone(wiring["kind"])
        self.assertTrue((ROOT / "hq/station.html").is_file())
        self.assertTrue((ROOT / "hq/index.html").is_file())
        self.assertEqual(DATA["wiring_contract"]["register"], "docs/design/equity-uprise-building/HQ-STATION-WIRING.md")

    def test_stations_stand_at_hq_interior_v2_anchors(self):
        import csv, hashlib
        src = DATA["interior_source"]
        with (ROOT / src["asset_map"]).open(encoding="utf-8", newline="") as fh:
            anchors = {row["tag"]: row for row in csv.DictReader(fh)}
        manifest = read(ROOT / src["images"])["images"]
        floor_no = {"F1": "1", "F2": "2", "F3": "3", "F4": "4", "F5": "5", "F6": "6", "L7": "7"}
        for name, image in manifest.items():
            with self.subTest(image=name):
                self.assertEqual(hashlib.sha256((ROOT / image["file"]).read_bytes()).hexdigest(), image["sha256"])
                self.assertEqual(hashlib.sha256((ROOT / image["source"]).read_bytes()).hexdigest(), image["source_sha256"])
        for floor in DATA["floors"]:
            with self.subTest(floor=floor["id"]):
                if floor["id"] == "B1":
                    self.assertIsNone(floor["interior"], "B1 is not in the v2 interior set")
                else:
                    self.assertIn(floor["interior"]["image"], manifest)
                    self.assertGreater(len(floor["interior"]["alt"]), 20)
        for station in DATA["stations"]:
            with self.subTest(station=station["id"]):
                interior = station["interior"]
                if station["id"] in {"b1-systems-lab", "l7-world-portal"}:
                    self.assertIsNone(interior)
                    continue
                row = anchors[interior["anchor"]]
                self.assertEqual(row["floor"], floor_no[station["floor"]])
                self.assertEqual(row["asset_id"], interior["asset_id"])
                if interior["image"]:
                    self.assertIn(interior["image"], manifest)
                    self.assertTrue(interior["alt"])
        by_id = {item["id"]: item for item in DATA["stations"]}
        self.assertEqual(by_id["f6-halo-desk"]["interior"]["asset_id"], "HALO_GLOBE")
        self.assertEqual(by_id["f6-prim2-desk"]["interior"]["asset_id"], "COMMAND_DISPLAY")


if __name__ == "__main__":
    unittest.main()

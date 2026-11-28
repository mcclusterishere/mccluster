#!/usr/bin/env python3
"""Equity Uprise Step 4D: whole-building physical wiring and device-variant verifier.

Fails if any device in the building lacks a complete, realistic physical path:
- every network drop: work-area jack -> horizontal permanent link -> patch-panel port -> patch cord -> switch port,
  each port used once, switches within 48 ports and their PoE budget, both core uplinks present,
  permanent links within the 90 m horizontal limit;
- every door in the hardware schedule carries its full hardware set, wired to its controller or alarm zone,
  and no access controller exceeds its door capacity;
- the intrusion alarm: every sensor on a supervised zone, zones within each expander's rating and unique,
  every expander and keypad reachable on the panel's bus, every siren on a bell output;
- every analog station on its own FXS port within the gateway's capacity;
- every phone, tablet and laptop associated to an access point on its own level and charged from a powered source;
- every physical device traces power back to a panelboard (mains, rack power, PoE, class-2, lock, bus or USB-C);
- every device archetype has a variant entry (flagship candidates and an open counterpart with an openness class),
  and the eight-level lab partner map only references real archetypes.

Writes generated/equity-uprise-device-wiring-v1.json (deterministic). NOT FOR CONSTRUCTION.
"""
import json
import math
import sys
from collections import defaultdict, deque
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROD = HERE.parent
REG = PROD / "asset-registry/generated/equity-uprise-asset-registry-v1.json"
CONN = HERE / "generated/equity-uprise-electronics-connections-v1.json"
CENSUS = HERE / "device-census-v2.json"
DOORS = HERE / "door-hardware-schedule-v1.json"
ARCH = HERE / "device-archetypes-v1.json"
VARIANTS = HERE / "device-variant-registry-v1.json"
PARTNERS = HERE / "lab-partner-map-v1.json"
POLICY = HERE / "electronics-population-policy-v1.json"
OUT = HERE / "generated/equity-uprise-device-wiring-v1.json"

def load(p): return json.loads(Path(p).read_text())

reg = load(REG); cg = load(CONN); census = load(CENSUS); doors = load(DOORS); arch = load(ARCH)
variants = load(VARIANTS); partners = load(PARTNERS); policy = load(POLICY)
assets = {a["asset_id"]: a for a in reg["assets"]}
conns = cg["connections"]; wl = cg.get("wireless_links", [])
T = lambda aid: assets.get(aid, {}).get("classification", {}).get("asset_type")
LV = lambda aid: assets.get(aid, {}).get("location", {}).get("level_id")
checks = []

def check(name, ok, detail=None):
    checks.append({"check": name, "passed": bool(ok), "detail": detail})

out_by = defaultdict(list); in_by = defaultdict(list)
for c in conns:
    out_by[c["from_asset_id"]].append(c); in_by[c["to_asset_id"]].append(c)

def route_ft(c):
    r = c.get("route") or []
    return sum(math.dist(r[i], r[i + 1]) for i in range(len(r) - 1))

# ------------------------------------------------------------------ network drops
CAP = policy["design_basis"]["access_switch_port_capacity"]
LIMIT_FT = census["horizontal_copper_limit_m"] / 0.3048
sw_ports = defaultdict(list); pp_in = defaultdict(list); pp_out = defaultdict(list)
for c in conns:
    if c["cable_type"] == "CAT6A-PATCH" and T(c["from_asset_id"]) == "access_switch" and T(c["to_asset_id"]) == "patch_panel":
        sw_ports[c["from_asset_id"]].append(c["from_port"]); pp_in[(c["to_asset_id"], c["to_port"])].append(c)
    if c["cable_type"] in ("CAT6A-HORIZONTAL", "CAT6A-WAP-SPARE") and T(c["from_asset_id"]) == "patch_panel":
        pp_out[(c["from_asset_id"], c["from_port"])].append(c)
dup_sw = {s: sorted(p for p in set(ps) if ps.count(p) > 1) for s, ps in sw_ports.items() if len(ps) != len(set(ps))}
check("every switch port carries one patch cord", not dup_sw, dup_sw)
over = {s: len(ps) for s, ps in sw_ports.items() if len(ps) > CAP}
check(f"no access switch exceeds {CAP} ports", not over, over)
dup_pp = sorted(f"{k[0]} {k[1]}" for k, v in pp_out.items() if len(v) > 1) + sorted(f"{k[0]} {k[1]}" for k, v in pp_in.items() if len(v) > 1)
check("every patch-panel port terminates one permanent link and at most one patch cord", not dup_pp, dup_pp[:10])
unpatched = []; nojack = []; too_long = []; drops = 0
for (pp, port), hs in sorted(pp_out.items()):
    for h in hs:
        if h["cable_type"] == "CAT6A-WAP-SPARE":
            continue
        drops += 1
        if not pp_in.get((pp, port)):
            unpatched.append(f"{pp} {port}")
        tgt = h["to_asset_id"]
        if T(tgt) == "data_jack" and not any(x["cable_type"] == "CAT6A-PATCH" for x in out_by[tgt]):
            nojack.append(tgt)
        L = route_ft(h)
        if L > LIMIT_FT:
            too_long.append((h["connection_id"], round(L / 3.28084, 1)))
check("every live permanent link is patched to a switch port", not unpatched, unpatched[:10])
check("every work-area jack is patched to its device", not nojack, nojack[:10])
check(f"every permanent link within the {census['horizontal_copper_limit_m']} m horizontal limit", not too_long, too_long[:10])
cores = {a for a in assets if T(a) == "collapsed_core_switch"}
uplinks = {s: sorted({c["to_asset_id"] for c in out_by[s] if c["to_asset_id"] in cores}) for s in assets if T(s) == "access_switch"}
check("every access switch is dual-homed to both core switches", all(len(v) == len(cores) for v in uplinks.values()),
      {s: v for s, v in uplinks.items() if len(v) != len(cores)})
PO = census["poe"]["class_watts_at_pse"]; BUDGET = census["poe"]["access_switch_poe_budget_w"]
poe_load = {}
for s in sw_ports:
    w = 0.0
    for c in out_by[s]:
        if c["cable_type"] != "CAT6A-PATCH" or c.get("power_transport") != "PoE":
            continue
        pp, port = c["to_asset_id"], c["to_port"]
        for h in pp_out.get((pp, port), []):
            tgt = h["to_asset_id"]
            dev = next((x["to_asset_id"] for x in out_by[tgt] if x["cable_type"] == "CAT6A-PATCH"), tgt) if T(tgt) == "data_jack" else tgt
            w += PO.get(T(dev), 15.4)
    poe_load[s] = round(w, 1)
check(f"every access switch's PoE allocation within {BUDGET:.0f} W", all(v <= BUDGET for v in poe_load.values()),
      {s: v for s, v in poe_load.items() if v > BUDGET})

# ------------------------------------------------------------------ doors
HW = doors["hardware_sets"]
door_dev = defaultdict(dict)
for a in assets.values():
    d = a.get("source_snapshot", {}).get("door_id") or a.get("source_snapshot", {}).get("step4d_door_binding")
    if d:
        door_dev[d][a["classification"]["asset_type"]] = a["asset_id"]
missing = {}; unwired = []
ctrl_doors = defaultdict(set)
for d in doors["doors"]:
    need = HW[d["hardware_set"]]["devices"]
    have = door_dev.get(d["door_id"], {})
    miss = [x for x in need if x not in have]
    if miss:
        missing[d["door_id"]] = miss
    for kind, aid in have.items():
        if not in_by[aid]:
            unwired.append(aid)
        for c in in_by[aid]:
            if T(c["from_asset_id"]) == "access_controller":
                ctrl_doors[c["from_asset_id"]].add(d["door_id"])
    if "electrified_lock" in need and have.get("electrified_lock"):
        if not any(c["cable_type"] == "LOCK-POWER-18-2" for c in in_by[have["electrified_lock"]]):
            unwired.append(have["electrified_lock"] + " (no lock power)")
check("every scheduled door carries its full hardware set", not missing, missing)
check("every door device is wired (reader bus, lock power, contact or zone loop)", not unwired, unwired[:10])
DOOR_CAP = 4
check(f"no access controller serves more than {DOOR_CAP} doors", all(len(v) <= DOOR_CAP for v in ctrl_doors.values()),
      {k: sorted(v) for k, v in ctrl_doors.items() if len(v) > DOOR_CAP})

# ------------------------------------------------------------------ intrusion
zex = [a for a in assets if T(a) == "alarm_zone_expander"]
rated = census["intrusion"]["per_floor"]["zone_expander_zones"]
zones = {z: [c for c in out_by[z] if (c.get("from_port") or "").startswith("ZONE-")] for z in zex}
over_z = {z: len(v) for z, v in zones.items() if len(v) > rated}
dup_z = {z: sorted({c["from_port"] for c in v if [x["from_port"] for x in v].count(c["from_port"]) > 1}) for z, v in zones.items()}
dup_z = {k: v for k, v in dup_z.items() if v}
check(f"zones within each expander's {rated}-zone rating", not over_z, over_z)
check("zone numbers are unique per expander", not dup_z, dup_z)
sensors = [a for a in assets if T(a) in ("motion_detector", "glass_break_detector")]
check("every motion and glass-break detector is on a supervised zone",
      all(any(T(c["from_asset_id"]) == "alarm_zone_expander" and (c.get("from_port") or "").startswith("ZONE-") for c in in_by[s]) for s in sensors),
      [s for s in sensors if not in_by[s]])
panel = next((a for a in assets if T(a) == "intrusion_panel"), None)
seen = set(); q = deque([panel] if panel else [])
while q:
    x = q.popleft()
    if x in seen: continue
    seen.add(x)
    for c in out_by[x]:
        if c["cable_type"] == "ALARM-BUS-22-4": q.append(c["to_asset_id"])
bus_members = [a for a in assets if T(a) in ("alarm_zone_expander", "alarm_keypad", "alarm_communicator")]
check("every expander, keypad and communicator is reachable on the panel's bus", panel and all(a in seen for a in bus_members),
      sorted(a for a in bus_members if a not in seen))
sirens = [a for a in assets if T(a) == "alarm_siren"]
check("every siren is on a bell output", all(any(c["cable_type"] == "ALARM-SIREN-18-2" for c in in_by[s]) for s in sirens),
      [s for s in sirens if not any(c["cable_type"] == "ALARM-SIREN-18-2" for c in in_by[s])])

# ------------------------------------------------------------------ voice
gw = census["voice"]["fxs_gateway"]
fxs = [c for c in out_by.get(gw["asset_id"], []) if c["cable_type"] == "VOICE-CAT3-2PR"]
fp = [c["from_port"] for c in fxs]
check(f"every analog station has its own FXS port within the gateway's {gw['fxs_ports']}",
      len(fp) == len(set(fp)) and len(fp) <= gw["fxs_ports"] and all(any(c["cable_type"] == "VOICE-CAT3-2PR" for c in in_by[a]) for a in assets if T(a) == "analog_phone"),
      {"lines": len(fp)})

# ------------------------------------------------------------------ power tracing
POWER_CABLES = {"120VAC-BRANCH", "208Y120V-FEEDER", "IEC-POWER", "NEMA5-15-POWER-CORD", "24VDC-CLASS2", "LOCK-POWER-18-2", "USB-C-CHARGE",
                "ALARM-BUS-22-4", "ALARM-ZONE-22-4", "ALARM-SIREN-18-2", "FIRE-ALARM-SLC", "FIRE-ALARM-NAC", "SPEAKER-PAIR", "OSDP-RS485-STP",
                "RESCUE-ASSIST-LISTED", "BACNET-MSTP-STP", "VOICE-CAT3-2PR", "DOOR-CONTACT-22-2"}
powered = set(a for a in assets if T(a) == "electrical_panel") | {"ELEC-NORMAL", "ELEC-EMERGENCY"}
changed = True
while changed:
    changed = False
    for c in conns:
        s, d = c["from_asset_id"], c["to_asset_id"]
        if s in powered and d not in powered and (c["cable_type"] in POWER_CABLES or c.get("power_transport") == "PoE"):
            powered.add(d); changed = True
        # a work-area jack passes PoE through to its device
        if s in powered and d not in powered and T(s) == "data_jack" and c.get("power_transport") == "PoE":
            powered.add(d); changed = True
NEEDS_POWER = {t for t, a in arch["archetypes"].items()} - {"patch_panel", "fiber_panel", "data_jack", "wap_spare_jack", "carrier_handoff", "carrier_handoff_reserved",
                                                          "interactive_terminal_surface", "staff_console_surface", "display_surface", "door_position_switch", "speaker"}
unpowered = sorted(a for a in assets if T(a) in NEEDS_POWER and assets[a].get("source_snapshot", {}).get("source") in ("electronics_step4a_policy", "electronics_step4d_census") and a not in powered)
check("every powered device traces its power back to a panelboard", not unpowered, {"count": len(unpowered), "sample": unpowered[:15]})

# ------------------------------------------------------------------ mobile
ap_level = {a: LV(a) for a in assets if T(a) == "wireless_ap"}
assoc = {x.get("client_asset_id"): x for x in wl if x.get("client_asset_id")}
mob = [a for a in assets if T(a) in ("smartphone", "tablet", "laptop")]
bad_assoc = [m for m in mob if m not in assoc or ap_level.get(assoc[m]["access_point_id"]) != LV(m)]
check("every phone, tablet and laptop associates to an access point on its own level", not bad_assoc, bad_assoc[:10])
uncharged = [m for m in mob if not any(c["cable_type"] == "USB-C-CHARGE" and c["from_asset_id"] in powered for c in in_by[m])]
check("every phone, tablet and laptop charges from a powered source", not uncharged, uncharged[:10])

# ------------------------------------------------------------------ Step 4D devices are all connected
orphans = sorted(a for a, x in assets.items() if x.get("source_snapshot", {}).get("source") == "electronics_step4d_census" and not in_by[a] and not out_by[a] and a not in assoc)
check("every Step 4D device has at least one physical connection", not orphans, orphans[:10])

# ------------------------------------------------------------------ variants and partner map
allowed = set(variants["openness_classes"])
V = variants["variants"]
missing_v = sorted(set(arch["archetypes"]) - set(V))
bad_v = sorted(k for k, x in V.items() if x["openness"] not in allowed or not x["flagship_candidates"] or not x["open_counterpart"]["name"])
check("every device archetype has a variant entry (flagship candidates, open counterpart, openness class)", not missing_v and not bad_v,
      {"missing": missing_v, "incomplete": bad_v})
check("no partner is presented as confirmed", "CANDIDATE" in variants["partner_status"] and all(l["status"] == "candidates only" for l in partners["levels"]))
levels = [l["level"] for l in partners["levels"]]
bad_slots = [(l["level"], s["archetype"]) for l in partners["levels"] for s in l["sector_partner_slots"] if s["archetype"] not in V]
check("the lab partner map covers B1 to L7 and references real archetypes", levels == ["B1", "F1", "F2", "F3", "F4", "F5", "F6", "L7"] and not bad_slots, bad_slots)

summary = {"passed": sum(c["passed"] for c in checks), "total": len(checks)}
report = {"schema_version": "1.0.0", "status": "step4d-device-wiring-verification", "not_for_construction": True,
          "summary": summary, "live_permanent_links": drops, "poe_allocation_w": dict(sorted(poe_load.items())),
          "access_controller_doors": {k: sorted(v) for k, v in sorted(ctrl_doors.items())},
          "alarm_zones": {z: len(v) for z, v in sorted(zones.items())}, "analog_lines": len(fp), "checks": checks}
OUT.write_text(json.dumps(report, indent=2) + "\n")
for c in checks:
    print(("PASS " if c["passed"] else "FAIL ") + c["check"] + ("" if c["passed"] else f"  {c['detail']}"))
print("DEVICE WIRING", summary)
sys.exit(0 if summary["passed"] == summary["total"] else 1)

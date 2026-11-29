#!/usr/bin/env python3
"""Build the PRIM3 "Cyber Security Specialist" music-video scene plan.

One source (this file) writes both outputs, so the readable plan and the machine data never disagree:
  prim3-music-video-scenes.v1.json   read by the Blender set builder (cameras, prop placement) and by tools
  MUSIC-VIDEO-SCENE-PLAN.md          the per-track plan for the owner and the crew

Timecodes are not typed in by hand: each beat names its cue lyric and the script finds that line in the track's
timed lyric file (data/lyrics/<slug>.json), so a re-aligned lyric file moves the beats with it. A cue that cannot be
found fails the build.

Usage: python3 docs/music/prim3/build_scene_plan.py [--check]
"""
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
OUT_JSON = HERE / "prim3-music-video-scenes.v1.json"
OUT_MD = HERE / "MUSIC-VIDEO-SCENE-PLAN.md"

FFE = {"B1": -13.5, 1: 0.0, 2: 13.5, 3: 27.0, 4: 40.5, 5: 54.0, 6: 67.5, 7: 81.0}

# ---------------------------------------------------------------- locations
# HQ locations are in the Core V2 plan frame (feet from the south-west corner, X east, Y north) with the floor's
# finished-floor elevation. City locations are ids in core/data/fictional-city/places.v1.json (metres, Y-up) or the
# Bridgeport neighbourhood tenants in docs/fictional-city/BRIDGEPORT-GEOGRAPHY.md. Real government buildings
# (the two Bridgeport courthouses) are never used as story locations.
LOC = {
    # HQ
    "B1-LAB": ("HQ", "B1", "B1 sandbox lab (crew hub): lab table, liaison console, dashboard wall", (35, 45)),
    "B1-TELECOM": ("HQ", "B1", "B1 telecom room / MDF: four open racks, cable tray", (41, 26)),
    "B1-WORKSHOP": ("HQ", "B1", "B1 workshop: firmware bench, tool chest, parts racks", (8, 38)),
    "B1-MECH": ("HQ", "B1", "B1 mechanical room: pumps, AHU, pipe rack, BAS panel", (16, 18)),
    "B1-OPS": ("HQ", "B1", "B1 operations desk and gate (guard desk, status board)", (34, 58)),
    "B1-LOCK": ("HQ", "B1", "B1 secure airlock (outer/inner doors, lock panel)", (60, 30)),
    "F1-LOBBY": ("HQ", 1, "Floor 1 arrival: reception counter, passport kiosks, Journey Wall, east entrance reader and intercom", (36, 40)),
    "F1-IDF": ("HQ", 1, "Floor 1 IDF rack (APC AR3100, Cisco C9300X, Panduit/Corning patching)", (45, 64)),
    "F2-FORUM": ("HQ", 2, "Floor 2 public forum: oval forum table, forum display, east staff desks, restroom wet wall", (36, 39)),
    "F3-BENCH": ("HQ", 3, "Floor 3 Aya's tech bench and field-ops room", (45, 47)),
    "F3-INTERVIEW": ("HQ", 3, "Floor 3 Interview Rooms A and B", (8, 10)),
    "F4-BOOTH": ("HQ", 4, "Floor 4 recording booth (vocal rig) and edit suite", (12, 10)),
    "F4-RELEASE": ("HQ", 4, "Floor 4 screening seating and Release Wall", (36, 42)),
    "F5-EVIDENCE": ("HQ", 5, "Floor 5 evidence locker and archive bays", (38, 64)),
    "F5-POLICY": ("HQ", 5, "Floor 5 policy lab table", (36, 41)),
    "F6-COMMAND": ("HQ", 6, "Floor 6 command table and PRIM2 screen", (36, 41)),
    "F6-HALO": ("HQ", 6, "Floor 6 suspended Halo Globe", (55, 12)),
    "L7-ROOF": ("HQ", 7, "Level 7 open roof: routing beacon, overlook, plant screen", (36, 30)),
    "RISER": ("HQ", "B1", "MEP riser X50-60 / Y66-72, all floors (services layer)", (55, 69)),
    "STAIR-B": ("HQ", "B1", "Stair B, B1 to Floor 1 (the street-level way in)", (13, 63)),
    # city
    "C-ISLAND": ("CITY", "hq-island", "Equity Uprise Island: the HQ seen from outside, footbridge doorway", (0, 74)),
    "C-BRIDGE": ("CITY", "hq-bridge", "HQ footbridge and harbor promenade", (0, 46)),
    "C-OVERLOOK": ("CITY", "hq-overlook", "HQ Overlook across the water", (35, 88)),
    "C-WAREHOUSE": ("CITY", "workshop-waterfront/warehouse-01", "Workshop Wharf warehouse: the WARM site", (-60, 90)),
    "C-WORKSHOP": ("CITY", "workshop-waterfront/shop-03", "Workshop Wharf unit: the COLD site (bare room, power and fibre only)", (-40, 90)),
    "C-PIER": ("CITY", "workshop-pier", "Wharf pier", (-33, 116)),
    "C-KIOSK": ("CITY", "hq-waterfront/shop-02", "HQ Waterfront shop front: the phone-repair kiosk", (40, 60)),
    "C-APPAREL": ("CITY", "hq-waterfront/thugged-out-apparel", "HQ Waterfront clothing shop (merch, tech packs)", (25, 60)),
    "C-NORTHSIDE": ("CITY", "northside-residential", "Northside houses 101-110: smart meters, doorbells, smart bulbs", (-200, -60)),
    "C-CIVIC": ("CITY", "civic-plaza", "Civic Plaza (authored police station, hospital, night school)", (-116, -22)),
    "C-NIGHTSHIFT": ("CITY", "Night Shift Club", "Bridgeport block: Night Shift Club (authored tenant)", (0, -260)),
    "C-LAUNDRY": ("CITY", "Second Spin Laundry", "Bridgeport block: Second Spin Laundry, free public Wi-Fi", (0, -240)),
    "C-SIGNAL": ("CITY", "Corner Signal Electronics", "Bridgeport block: Corner Signal Electronics (exterior)", (0, -230)),
    "C-GARAGE": ("CITY", "garage", "Harbor Boulevard garage", (0, -44)),
    "C-HARBOR": ("CITY", "original-block", "Harbor Boulevard storefronts", (0, -10)),
}

# ---------------------------------------------------------------- assets referenced by the plan
# dev:<key>  vendor master already in EU_HQ_Interiors_v2.blend (device-vendor-register-v1.json)
# obj:<id>   existing object in the set
# kit:<KEY>  existing kit master
# svc:<SYS>  building services layer (equity-uprise-building-services-core-v2.glb), brought into the set by this work
# prop:<key> NEW music-video prop built by this work (prim3-mv/eu_prim3_props.py)
# city:<x>   city-runtime asset (web), not part of the Blender set; listed so the city side can build it

# ---------------------------------------------------------------- tracks
# beat: (cue lyric, location, action, assets, camera)
# camera: (x, y, height AFF ft, target x, target y, target AFF ft, lens mm) on the location's floor; None for city
TRACKS = [
    dict(
        n=1, slug="got-wifi", title="Got WiFi?",
        concept=("The blue-team anthem. PRIM3 defends the HQ's own wireless network from the B1 sandbox lab while a "
                 "'black hat' tries every attack the lyric names. Each attack lands on the real HQ hardware it "
                 "targets and is caught on the device that catches it. The building wins."),
        beats=[
            ("If you got Wi-Fi", "C-ISLAND", "Night exterior; HQ windows flicker floor by floor as the ceiling APs come "
             "up. Push in to the footbridge doorway.", ["city:hq-exterior-night-glazing"], None),
            ("Blue team defense is my perspective", "B1-LAB", "PRIM3 at the lab table, the dashboard wall lit with the "
             "sandbox clone of the HQ network.", ["obj:B1-LAB-TABLE-01", "obj:B1-LAB-DASHBOARD-01", "prop:prop-wifi-audit-appliance"],
             (30, 41, 4.2, 36, 47, 3.0, 35)),
            ("Evil twin rogue access", "F1-LOBBY", "A visitor's phone shows two identical network names. Cut to the "
             "lobby's ceiling AP: its scanning radio catches the clone.", ["dev:cisco-cw9178i", "prop:prop-smartphone"],
             (38, 26, 5.0, 36, 20, 10.65, 24)),
            ("Wireless intrusion prevention system detects it", "F1-IDF", "Status LEDs on the floor switch; the rogue "
             "port goes amber, then dark.", ["dev:cisco-c9300x-48hx", "dev:panduit-cp48bly"], (47.5, 60.6, 5.0, 45, 63, 5.5, 50)),
            ("Hack RF sniffs", "B1-LAB", "Macro on the software-defined radio and its whip antenna on the lab table.",
             ["prop:prop-sdr-halfduplex-6ghz", "prop:prop-sma-whip-antenna"], (33.2, 42.4, 3.2, 34.0, 44.2, 2.45, 50)),
            ("And if they jam spectrums", "B1-LAB", "The radio goes into the RF shield box; the lid closes, the screen "
             "trace flattens.", ["prop:prop-rf-shield-enclosure"], (38, 42, 3.4, 39, 44, 2.5, 50)),
            ("Can't blue snarf, blue jack this", "F2-FORUM", "Phones on the forum table; a smartwatch face blanks as "
             "discoverable mode switches off.", ["prop:prop-smartphone", "prop:prop-smartwatch", "kit:FORUM_TABLE"],
             (32, 36, 3.6, 36, 39, 2.5, 50)),
            ("I'm WPA3 protected", "F6-COMMAND", "PRIM2 screen shows the handshake completing (graphics pass).",
             ["obj:F06_PRIM2_SCREEN"], (36, 44, 5.0, 36, 51.5, 5.4, 35)),
            ("OSI layers I control", "RISER", "Vertical move up the riser through all seven floors: layer 1 (cable "
             "tray), layer 2 (IDF switch) and up, one floor per layer.", ["svc:SVC-DATA-STRUCTURED", "dev:apc-netshelter-sx-ar3100"],
             (51.5, 66.8, 1.0, 55, 69.5, 12.0, 14)),
        ],
        accuracy=[
            "WPA3-Personal uses SAE, which resists offline dictionary attacks on a captured handshake; the 'disassociation "
            "attack, missed' line is correct for networks with Protected Management Frames (mandatory under WPA3).",
            "'Initialization vectors' is a WEP-era weakness; AES-CCMP/GCMP under WPA2/WPA3 does not reuse IVs that way. "
            "On screen, show the WEP crack failing against a WPA3 network rather than AES 'being cracked'.",
            "The HQ APs (Cisco CW9178I) carry a dedicated scanning radio, which is what a WIPS uses to catch a rogue AP.",
        ],
    ),
    dict(
        n=2, slug="high-alert", title="High Alert",
        concept=("Twenty-four hours on call. The building's alarm, camera and access systems are the rhythm section: "
                 "every 'High Alert' hook is a different life-safety or security device going off in the sandbox "
                 "drill. Verses are PRIM3 doing the work in person, from the merch studio to the server racks."),
        beats=[
            ("Sleep on me, then rest you may", "B1-OPS", "Guard desk at 3 a.m., camera wall on the dual monitors.",
             ["obj:B1-OPS-GUARD-DMITRI-VOLKOV", "dev:axis-p3268-lv"], (23, 55.0, 4.5, 19.4, 59.6, 3.4, 35)),
            ("I’m on High Alert.", "F3-INTERVIEW", "Fire-alarm strobe fires in the corridor; smoke detector LED blinks. "
             "Drill only.", ["dev:system-sensor-l-series-sps-wall", "dev:notifier-fsp-951-b300-6"], (12, 20, 5.2, 9, 16, 7.5, 24)),
            ("I don’t even need a 9", "F1-LOBBY", "No weapon: the access reader and intercom at the entrance do the "
             "work. Badge tap, green LED.", ["dev:hid-signo-40", "dev:axis-a8207-ve-mk2"], (66, 24.5, 4.5, 71.1, 27.0, 3.8, 50)),
            ("I move tech packs design merch", "C-APPAREL", "Waterfront clothing shop: tech pack spread on the counter.",
             ["city:tech-pack-flatlay"], None),
            ("FBI Lurkin’; got me wire nervous", "F1-IDF", "Close on the patch panel: every cable accounted for, no "
             "unknown device. 'Wire nervous' = audited wiring.", ["dev:panduit-cp48bly", "dev:corning-edge8-01u"],
             (47.5, 61.0, 5.6, 45, 63, 5.8, 85)),
            ("I conduct myself so shockingly I fry circuits", "B1-MECH", "Panelboard door opens (safety glasses, "
             "dead-front only); breaker handles line up.", ["dev:square-d-nq-mh62", "svc:SVC-ELEC-NORMAL"], (12, 16, 5.0, 10, 20, 5.0, 35)),
            ("My team paid in full and y’all the trail version", "F6-COMMAND", "Full crew at the command table.",
             ["kit:COMMAND_TABLE"], (36, 33, 5.5, 36, 41, 3.0, 24)),
        ],
        accuracy=[
            "NFPA 72 18.5.5: a wall strobe's whole lens sits 80-96 in above the floor. This work corrects the v2 set's "
            "strobes from 8.5 ft centres to 7.5 ft (see the code-height pass) so the drill shot is code-true.",
            "ADA 2010 308: operable parts (badge reader face, intercom button) at or below 48 in. Readers move to a 42 in "
            "centreline in this work.",
            "Never show a live panelboard open with the dead-front removed; NFPA 70E work requires PPE and an energised "
            "work permit. The dead-front stays on.",
        ],
    ),
    dict(
        n=3, slug="osint", title="OSINT",
        concept=("Open-source intelligence as a library heist that turns into a lesson. Floor 5's archive and policy "
                 "lab are the library; the city is the public record."),
        beats=[
            ("From getting these Os sent", "F5-POLICY", "Papers and public records spread across the policy table; "
             "PRIM3 pins connections.", ["kit:POLICY_TABLE", "kit:DOC_STACK"], (30, 37, 5.5, 36, 41, 2.5, 24)),
            ("OSINT uses public sources", "C-HARBOR", "Street level: shop signs, parked cars, posted flyers, every one "
             "a public source.", ["city:storefront-signage"], None),
            ("Gaining access to a library’s data cache", "F5-EVIDENCE", "Evidence locker drawer slides open on "
             "archive boxes.", ["kit:EVIDENCE_LOCKER", "obj:F05_evidence_storage_drawer_3"], (40.5, 61.5, 5.0, 38, 67, 4.0, 24)),
            ("vulnerability databases", "F5-POLICY", "Analyst desk screens (graphics pass: a public vulnerability "
             "database listing).", ["dev:hp-z27k-g3"], (44, 44, 4.2, 46, 46, 3.4, 50)),
            ("Check the traffic on your log tonight", "B1-LAB", "Dashboard wall graphs spike.", ["obj:B1-LAB-DASHBOARD-01"],
             (35, 44, 4.0, 35, 52.4, 7.5, 24)),
            ("The onion router surfing", "L7-ROOF", "Night roof, city lights; layered relay hops drawn across the "
             "skyline (graphics pass).", ["kit:ROUTING_BEACON"], (30, 20, 5.5, 36, 0, 3.0, 18)),
        ],
        accuracy=[
            "ISACs (Information Sharing and Analysis Centers) are membership organisations; the lyric's 'subscription "
            "payments' is right for most. Do not show a real ISAC's name or a real person's data on screen.",
            "All on-screen 'records' are authored; no real person's social media is shown.",
        ],
    ),
    dict(
        n=4, slug="anti-social-engineering", title="Anti-Social Engineering (Draft)",
        concept=("Social engineering is the attack that walks in the front door. The video plays it as a tailgating "
                 "and phishing drill against Floor 1, with a drone 'shoulder surfing' through the glass."),
        beats=[
            ("He’s antisocial cause he fears unless he’s Social Engineering", "F1-LOBBY", "A visitor talks their way to "
             "the reception counter; the passport kiosk camera watches.", ["kit:RECEPTION_COUNTER", "dev:axis-p3268-lv"],
             (30, 32, 5.0, 36, 45, 3.5, 24)),
            ("Surfed your shoulder from the air", "C-ISLAND", "A small camera drone hovers outside the Floor 3 glass.",
             ["prop:prop-sub250-quadcopter"], None),
            ("Women are phishing with smshing attacks", "F2-FORUM", "Phone screen: a text with a link (graphics pass), "
             "thumb hovers, does not tap.", ["prop:prop-smartphone"], (35, 38, 3.4, 36, 39, 2.6, 85)),
            ("Spoof you on the router it was nothing to", "F1-IDF", "Router/switch console; spoofed address flagged.",
             ["dev:cisco-c9300x-48hx"], (47.5, 61.0, 5.4, 45, 63, 5.7, 50)),
            ("Found him at deff con", "F2-FORUM", "Conference crowd energy in the forum, lanyards.", ["kit:FORUM_TABLE"],
             (20, 30, 6.0, 36, 39, 3.0, 24)),
            ("This drone something serious", "F3-BENCH", "The drone on Aya's antistatic mat, props off, for analysis.",
             ["prop:prop-sub250-quadcopter", "kit:TECH_BENCH"], (42, 45, 4.0, 45, 47, 3.0, 50)),
        ],
        accuracy=[
            "Smishing = SMS phishing; spear phishing = targeted phishing. Both shown as received and not acted on.",
            "Drone flight near the building: FAA Part 107 / recreational rules apply in real filming; in the set it is a "
            "prop.",
            "This draft's verses include weapons and violence; the video stages only the security-awareness thread.",
        ],
    ),
    dict(
        n=5, slug="red-blue-purple-white-team", title="Red, Blue, Purple, White Team",
        concept=("A colour-wheel lesson. Each team gets a floor and a light colour; the camera rides the passenger "
                 "elevator up as each team is named."),
        beats=[
            ("Red Blue Purple White team", "F6-HALO", "Halo Globe cycles red, blue, purple, white (lighting cue).",
             ["obj:F06_HALO_GLOBE"], (46, 6, 5.5, 55, 12, 8.0, 24)),
            ("Red team’s on offense", "B1-LAB", "Red key light, attack plan on the lab table.", ["obj:B1-LAB-TABLE-01"],
             (28, 40, 5.0, 35, 44, 3.0, 24)),
            ("Blue team block all attempts", "F1-IDF", "Blue key light on the IDF rack.", ["dev:apc-netshelter-sx-ar3100"],
             (48.5, 60.5, 4.5, 45, 63.5, 4.0, 24)),
            ("Purple team is a solid mix", "F3-BENCH", "Both colours mix on Aya's bench.", ["kit:TECH_BENCH"],
             (41, 44, 5.0, 45, 47, 3.0, 35)),
            ("White team writes the Pen-Test", "F5-POLICY", "White light; rules of engagement document on the policy "
             "table.", ["kit:POLICY_TABLE"], (36, 35, 6.0, 36, 41, 2.5, 24)),
            ("Yellow team is coders", "F4-BOOTH", "Yellow light in the edit suite, code on the dual displays.",
             ["kit:EDIT_DESK", "dev:apple-studio-display-xdr-2026"], (22, 13, 4.2, 24, 10, 3.4, 35)),
            ("Green writes code for defense", "F2-FORUM", "Green light on the forum display.", ["kit:FORUM_TABLE"],
             (36, 30, 5.0, 36, 51.5, 5.0, 24)),
        ],
        accuracy=[
            "Team colours follow the common security colour wheel: red attack, blue defend, purple red+blue, white "
            "referee/rules, yellow build, orange red+yellow, green blue+yellow.",
        ],
    ),
    dict(
        n=6, slug="data-breach", title="Data Breach",
        concept=("'This is how you know.' Each hook is a symptom of a breach, shown on the HQ device where it would "
                 "really appear. The bridge sections are prevention, shown as the fix on the same device."),
        beats=[
            ("You clicked an ad, the computer crashed", "F5-POLICY", "Analyst workstation screen freezes (graphics).",
             ["dev:hp-z8-fury-g6i-standard-panel", "dev:hp-z27k-g3"], (44, 43, 4.0, 46, 46, 3.4, 50)),
            ("The files are inaccessible", "F4-RELEASE", "Release Wall goes to a ransom screen (graphics, fictional).",
             ["kit:RELEASE_WALL"], (36, 36, 5.2, 36, 51.5, 5.5, 24)),
            ("Unusual network traffic", "F1-IDF", "Switch port LEDs racing.", ["dev:cisco-c9300x-48hx"], (47.0, 61.5, 5.7, 45, 63, 5.7, 100)),
            ("Physical attacks, script from a USB", "C-GARAGE", "A USB stick lying in the garage; a hand picks it up "
             "and hands it to security unplugged.", ["prop:prop-usb-keystroke-injector"], None),
            ("Skim a couple tags quick: RFID", "F1-LOBBY", "Badge reader close-up; the RFID research tool shows the "
             "badge refusing to clone (encrypted credential).", ["dev:hid-signo-40", "prop:prop-rfid-research-tool"],
             (68.5, 25.5, 3.6, 71.1, 26.8, 3.5, 85)),
            ("Enable multi-factor security", "F6-COMMAND", "Phone second-factor prompt approved.", ["prop:prop-smartphone"],
             (34, 40, 3.5, 36, 41, 2.6, 85)),
            ("Supply chain attacks; a priority", "B1-OPS", "Receiving: a vendor box inspected at the ops gate.",
             ["obj:B1-OPS-GATE-01", "kit:ROAD_CASE"], (35, 56, 5.0, 35, 63.5, 3.0, 24)),
            ("To prevent these things, go review the access logs", "B1-LAB", "Access log on the liaison console.",
             ["obj:B1-LAB-LIAISON-CONSOLE-JONAS-WEBER"], (24, 47, 4.4, 23.6, 50.4, 3.2, 35)),
            ("Collision with the hash? Salts for the seasoned Gs.", "F5-EVIDENCE", "Evidence locker; hashing of "
             "evidence files shown on screen.", ["kit:EVIDENCE_LOCKER"], (40.8, 62, 5.2, 38.5, 66.5, 4.0, 35)),
        ],
        accuracy=[
            "HID Signo readers support Seos/iCLASS SE encrypted credentials with mutual authentication, which is why the "
            "clone attempt fails on screen. Legacy 125 kHz prox cards can be copied; that contrast is the lesson.",
            "Salting defeats precomputed (rainbow table) attacks; it does not prevent collisions. Keep the on-screen "
            "caption to 'salted hashes defeat rainbow tables'.",
            "Do not depict a real company or AI product leaking real documents; the 'secret briefs' screen is fiction.",
        ],
    ),
    dict(
        n=7, slug="app-attacks", title="App Attacks",
        concept=("Web application attacks and their fixes, staged in the Floor 4 edit suite (the dev room) and on the "
                 "Floor 6 PRIM2 screen. Each attack is answered by its control on the next bar."),
        beats=[
            ("Privilege escalation worked", "F4-BOOTH", "Edit suite at night; terminal on the dual displays (graphics).",
             ["kit:EDIT_DESK", "dev:apple-mac-studio-m5-ultra"], (20, 13, 4.2, 24, 10, 3.4, 35)),
            ("Stop cross site scripting", "F6-COMMAND", "PRIM2 screen: input validation rejecting a script tag.",
             ["obj:F06_PRIM2_SCREEN"], (36, 45, 5.2, 36, 51.5, 5.4, 35)),
            ("A Content Security Policy", "F6-COMMAND", "Header shown on screen.", ["obj:F06_PRIM2_SCREEN"], (33, 47, 5.0, 36, 51.5, 5.4, 50)),
            ("SQL Map was breaching pretty well", "B1-LAB", "Sandbox clone database under test on the lab table laptop.",
             ["kit:LAPTOP", "obj:B1-LAB-TABLE-01"], (30, 43, 3.8, 33, 44, 2.6, 50)),
            ("Pray to free my people from the cells", "C-CIVIC", "Civic Plaza at dawn (authored police station "
             "exterior).", ["city:civic-plaza-dawn"], None),
            ("Pull up GDB pretend to help", "F3-BENCH", "Debugger on the tech bench monitor.", ["kit:TECH_BENCH"],
             (42, 45, 4.2, 45, 47, 3.2, 50)),
        ],
        accuracy=[
            "Mimikatz is a Windows credential tool; RBAC = role-based access control; CSP mitigates XSS; parameterised "
            "queries prevent SQL injection. On screen, show the fix (parameterised query, CSP header), never a working "
            "exploit string against a real target.",
        ],
    ),
    dict(
        n=8, slug="dive-in", title="Dive In",
        concept=("No vocal take yet (the album marks it 'awaiting vocal take'), so this plan is instrumental and will be "
                 "re-cut to the lyric when it lands. It is the plumbing video: a dive down through the building's "
                 "water, from the roof drains to the B1 pumps, following the services layer pipe by pipe."),
        beats=[
            ("@0", "L7-ROOF", "Rain on the roof; a roof drain takes it.", ["svc:SVC-STORM-DRAINAGE"], (40, 40, 4.0, 45, 45, 0.0, 24)),
            ("@20", "RISER", "Follow the storm leader down the riser past each floor band.", ["svc:SVC-STORM-DRAINAGE", "svc:SVC-SANITARY-VENT"],
             (51.5, 66.8, 6.0, 55, 69.5, -1.0, 14)),
            ("@45", "F2-FORUM", "Restroom wet wall: copper domestic water branches and the cast-iron sanitary stack "
             "(ceiling-off cutaway).", ["svc:SVC-WATER-DOMESTIC", "svc:SVC-SANITARY-VENT"], (33, 62, 8.5, 29, 66.5, 9.5, 24)),
            ("@75", "F4-BOOTH", "Red sprinkler branch above the ceiling, a pendent head in the booth.", ["svc:SVC-FIRE-PROTECTION"],
             (14, 8, 7.5, 12, 10, 10.5, 35)),
            ("@105", "B1-MECH", "Pump room: three pumps, pipe rack, BAS controller; sump at the bottom.",
             ["obj:B1-MECH-PUMP-01", "obj:B1-MECH-PIPE-RACK-01", "obj:B1-MECH-BAS-01", "svc:SVC-WATER-DOMESTIC"],
             (20, 14, 5.0, 12, 22, 3.0, 18)),
            ("@140", "C-PIER", "Out to the harbour at the pier (the dive).", ["city:pier-water"], None),
        ],
        accuracy=[
            "Pipe finishes follow common US commercial practice and are set in the services layer by this work: type L "
            "copper domestic water, red-painted steel sprinkler pipe, black-coated cast-iron no-hub sanitary and storm, "
            "galvanised duct, EMT conduit, aluminium ladder tray.",
            "Storm and sanitary stay separate systems all the way down (no combined sewer inside the building).",
        ],
        lyrics_pending=True,
    ),
    dict(
        n=9, slug="iot", title="IOT (Draft)",
        concept=("Everything is a computer now. Northside's houses and the HQ's own building systems (thermostats, "
                 "lights, cameras, meters) are the cast; default passwords are the villain."),
        beats=[
            ("Internet of things big and wide", "C-NORTHSIDE", "Dusk on Northside: smart bulbs blink on house by "
             "house; a smart meter on a side wall.", ["prop:prop-smart-meter-form2s", "prop:prop-a19-smart-bulb"], None),
            ("From your smart meter to your lights", "B1-WORKSHOP", "The smart meter and a smart bulb on the firmware "
             "bench, opened for analysis.", ["prop:prop-smart-meter-form2s", "prop:prop-a19-smart-bulb", "obj:B1-WORKSHOP-BENCH-01"],
             (7, 35.5, 4.8, 5.5, 31.9, 3.4, 35)),
            ("down to that lil thing you wear for time", "B1-WORKSHOP", "Smartwatch on the bench.", ["prop:prop-smartwatch"],
             (10, 33.5, 4.0, 10, 31.6, 3.0, 85)),
            ("I know the defaults to the pi", "F3-INTERVIEW", "The room's thermostat (Siemens room unit) and ceiling "
             "speaker: building IoT. Screen shows 'change default password' prompt.", ["dev:siemens-qmx3-p74", "dev:qsys-ad-c6t"],
             (10, 6, 4.5, 8, 15.8, 3.8, 35)),
            ("Hide", "F1-IDF", "IoT devices moved onto their own VLAN on the switch (graphics).", ["dev:cisco-c9300x-48hx"],
             (47.5, 61.0, 5.4, 45, 63, 5.7, 50)),
        ],
        accuracy=[
            "Smart meters are utility property and use utility-run mesh or cellular networks; tampering is illegal. The "
            "bench meter is a retired prop, not connected.",
            "The HQ's building devices are sandbox records in the set (eu_simulation = sandbox only), already on "
            "separate VLANs in their connection records (for example VLAN-CCTV 70).",
        ],
    ),
    dict(
        n=10, slug="per-diem", title="Per Diem (Draft)",
        concept=("Full-time versus per diem. PRIM3 'does missions on my hardware': the verse is a hardware lesson told "
                 "through the flagship workstation cutaways, part by part as the lyric names it."),
        beats=[
            ("I do missions on my hardware", "F6-COMMAND", "ASUS ET900N G3 workstation cutaway at the east-wall "
             "stations.", ["dev:asus-expertcenter-pro-et900n-g3"], (65.5, 38.8, 2.6, 68.8, 36.3, 1.0, 35)),
            ("Will have us spinning like the disk in an optical drive", "B1-TELECOM", "Open hard drive on the rack shelf, "
             "platter spinning.", ["prop:prop-hdd-35-open"], (38.7, 28.4, 3.3, 38.7, 26.4, 2.5, 85)),
            ("I’m the brain of the operation a CPU", "F4-BOOTH", "Mac Studio cutaway, SoC package.", ["dev:apple-mac-studio-m5-ultra"],
             (25, 12.5, 3.4, 24, 10, 2.6, 85)),
            ("My haters got no motion like a solid state drive", "F5-POLICY", "HP Z8 cutaway: NVMe drives.",
             ["dev:hp-z8-fury-g6i-standard-panel"], (42.2, 8.0, 2.6, 42.2, 3.7, 0.9, 50)),
            ("pull their cards from the hand they were dealt NFC", "F1-LOBBY", "Phone tap at the reader (NFC "
             "credential).", ["dev:hid-signo-40", "prop:prop-smartphone"], (68.5, 25.5, 3.6, 71.1, 26.8, 3.5, 85)),
            ("Make connections happen fast PCIe", "F2-FORUM", "Framework Desktop cutaway, PCIe slot.",
             ["dev:framework-desktop-ryzen-ai-max-plus-pro-495-192gb"], (64.5, 9.8, 3.6, 68.6, 9.8, 2.7, 50)),
        ],
        accuracy=[
            "SSDs have no moving parts (the joke is right); magnetic hard drives spin platters (5400-7200 rpm desktop). "
            "The lyric says 'optical drive' for the spinning disk; the shot uses an opened 3.5 in hard drive, which reads "
            "the same and is what the racks hold.",
        ],
    ),
    dict(
        n=11, slug="raid-hot-site", title="RAID (Hot Site)",
        concept=("Disaster recovery as a getaway: when the main site is hit, the crew moves to the hot site (the HQ's "
                 "own B1 MDF, fully equipped), then the warm site (a Workshop Wharf warehouse), never the cold site "
                 "(an empty unit). The RAID verse is taught on a 5-bay NAS, drive by drive."),
        beats=[
            ("If raided by opps I got backups", "B1-TELECOM", "Racks humming; the NAS on the rack shelf, all drive "
             "LEDs green.", ["prop:prop-nas-5bay-desktop", "obj:B1-TELECOM-RACKS-01"], (41, 31.5, 5.2, 39, 26.5, 4.2, 24)),
            ("Lay low at the hot site", "B1-TELECOM", "Crew arrives through the airlock to the hot site.",
             ["obj:B1-LOCK-OUTER-DOOR-01"], (46, 32.5, 5.5, 39, 25, 4.5, 18)),
            ("we dip off to the warm site", "C-WAREHOUSE", "Warehouse with a few racks powered, some empty.",
             ["city:warm-site-racks"], None),
            ("It’s better than the cold site", "C-WORKSHOP", "Bare unit: power, fibre stub, nothing else.",
             ["city:cold-site-empty-unit"], None),
            ("Raid 0 stripes all drives", "B1-TELECOM", "NAS drive sleds light in stripe order.", ["prop:prop-nas-5bay-desktop"],
             (38.4, 29.4, 4.6, 39.0, 27.0, 4.5, 85)),
            ("RAID 1, got mirroring", "B1-TELECOM", "Two sleds light in pairs.", ["prop:prop-nas-5bay-desktop"],
             (39.6, 29.4, 4.6, 39.0, 27.0, 4.5, 85)),
            ("Raid 6 has double parity", "B1-WORKSHOP", "Two drives pulled and laid on the bench; array stays up.",
             ["prop:prop-hdd-35-open", "obj:B1-WORKSHOP-BENCH-01"], (8, 35, 4.4, 8, 31.6, 3.0, 50)),
            ("Hot site full of honey files", "B1-LAB", "Honeypot dashboard on the lab wall.", ["obj:B1-LAB-DASHBOARD-01"],
             (35, 45, 4.5, 35, 52.4, 7.5, 24)),
        ],
        accuracy=[
            "RAID 0 stripes with no redundancy; RAID 1 mirrors; RAID 5 single distributed parity (survives one drive); "
            "RAID 6 double parity (survives two); RAID 10 = mirrored stripes. The lyric's 'if you lose a drive the other "
            "two revive' fits a minimum three-drive RAID 5.",
            "RAID is not a backup. The plan's B1 shot of two pulled drives is RAID 6 tolerance, not recovery from "
            "deletion; the hot/warm/cold site sequence is the backup story.",
            "Hot site = fully equipped standby; warm = partially equipped; cold = space, power and connectivity only.",
        ],
    ),
    dict(
        n=12, slug="evil-twin-middle-man", title="Evil Twin (Middle Man)",
        concept=("Wireless and phone attacks around the waterfront: a cloned Wi-Fi network at the laundromat, a SIM "
                 "swap at a phone-repair kiosk, a man-in-the-middle on the HQ's guest network that the building "
                 "catches."),
        beats=[
            ("She cloning Double SSIDs with it", "C-LAUNDRY", "Laundromat free Wi-Fi: two identical network names on "
             "a phone.", ["prop:prop-smartphone", "city:laundromat-wifi-sign"], None),
            ("Put lil bro at a kiosk", "C-KIOSK", "The phone-repair kiosk on the HQ Waterfront: a phone opened on the "
             "service mat, SIM tray out.", ["prop:prop-phone-repair-kiosk", "prop:prop-smartphone"], None),
            ("Now they performing a sim swap", "C-KIOSK", "Close on the SIM tray.", ["prop:prop-smartphone"], None),
            ("Intercept and pass the hash", "B1-LAB", "Sandbox: the Wi-Fi audit appliance on the lab table shows a "
             "replay attempt failing.", ["prop:prop-wifi-audit-appliance", "obj:B1-LAB-TABLE-01"], (38, 41, 3.8, 39, 44, 2.6, 50)),
            ("Shawty playing man in the browser", "F4-RELEASE", "Browser on the Release Wall (graphics).", ["kit:RELEASE_WALL"],
             (36, 38, 5.0, 36, 51.5, 5.5, 35)),
            ("Scan a card I’m skimming", "F1-LOBBY", "Reader refuses the cloned card (encrypted credential).",
             ["dev:hid-signo-40"], (68.5, 25.5, 3.6, 71.1, 26.8, 3.5, 85)),
            ("Newest technology my shit is patented", "F6-HALO", "PRIM3 under the Halo Globe.", ["obj:F06_HALO_GLOBE"],
             (48, 4, 5.5, 55, 12, 8.5, 24)),
            ("My people count on me just like an abacus", "C-OVERLOOK", "Wide: the HQ lit across the water.",
             ["city:hq-exterior-night-glazing"], None),
        ],
        accuracy=[
            "An evil twin is a rogue AP broadcasting a legitimate SSID; WPA3-Enterprise with server-certificate "
            "validation defeats it. A SIM swap is carrier social engineering; the defence is a carrier account PIN and "
            "app-based (not SMS) MFA.",
            "Pass-the-hash and replay attacks are Windows/NTLM and protocol attacks; SMB signing and Kerberos mitigate.",
            "The verses include violence and sexual content; the video stages only the technology thread.",
        ],
    ),
    dict(
        n=13, slug="ghost-in-the-wires", title="Ghost in the Wires",
        concept=("The infrastructure lesson. PRIM3 is the ghost moving through the building's cabling: the B1 telecom "
                 "room, the cable tray up the riser, every IDF. The verse is taught on the new cable teaching board, "
                 "sample by sample, with the PC 99 colour code."),
        beats=[
            ("I’m the ghost in the wires", "RISER", "Camera travels up the cable tray in the riser, B1 to roof.",
             ["svc:SVC-DATA-STRUCTURED"], (51.5, 66.8, 1.0, 55, 69.5, 12.0, 14)),
            ("What does infrastructure mean?", "B1-TELECOM", "The cable teaching board on the telecom room wall.",
             ["prop:prop-cable-teaching-board"], (44.5, 28.0, 5.0, 44.5, 33.6, 4.5, 35)),
            ("Bound is wires like cables, unbound is radio and light waves", "F1-LOBBY", "Ceiling AP (unbound) above "
             "a floor box (bound).", ["dev:cisco-cw9178i", "dev:panduit-minicom-cat6a-2port"], (38, 24, 3.0, 36, 20, 10.6, 18)),
            ("need RG-6 for satellite waves", "B1-TELECOM", "RG-6 sample, stripped end.", ["prop:prop-cable-teaching-board"],
             (45.0, 31.8, 5.37, 45.45, 33.6, 5.37, 100)),
            ("Cat 8.2 at best 40 GBPs, 2000MHz yep", "B1-TELECOM", "Cat 8.2 sample.", ["prop:prop-cable-teaching-board"],
             (45.0, 31.8, 4.89, 45.45, 33.6, 4.89, 100)),
            ("I’m fiber optics made different", "F1-IDF", "Corning fibre enclosure, aqua and yellow jumpers.",
             ["dev:corning-edge8-01u"], (47.5, 61.2, 6.1, 45, 63, 6.1, 85)),
            ("Pull up with the RJ-45", "F1-IDF", "Patch cord into the Panduit panel.", ["dev:panduit-cp48bly"],
             (47.5, 61.2, 5.8, 45, 63, 5.85, 85)),
            ("PS2.. Not to play with", "B1-TELECOM", "PS/2 samples: purple keyboard, green mouse.", ["prop:prop-cable-teaching-board"],
             (45.0, 31.8, 4.01, 45.45, 33.6, 4.01, 100)),
            ("Analogue zone jacks go by this color code", "B1-TELECOM", "The PC 99 jack row.", ["prop:prop-cable-teaching-board"],
             (44.5, 31.2, 3.8, 44.5, 33.6, 3.65, 85)),
            ("Need a visual to go along? HDMI", "F3-INTERVIEW", "Interview room display and its decoder.",
             ["dev:qsys-nv-32-h"], (8, 12, 4.5, 6, 15.9, 4.4, 35)),
        ],
        accuracy=[
            "Cable figures in the lyric are right: Cat 5 is 100 MHz (100BASE-TX, 100 Mb/s); Cat 8 is 2000 MHz and "
            "40GBASE-T to 30 m; RG-6 is the satellite/CATV coax and RG-59 the analogue CCTV coax.",
            "PS/2 colours are right (PC 99: purple keyboard, green mouse).",
            "Analogue jack colours: PC 99 is lime green = line out / front speakers, light blue = line in, pink = "
            "microphone, black = rear surround, orange = centre/subwoofer, grey = side surround. The lyric's 'black: "
            "speakers', 'brown: woofer' and 'green: in line for the aux' differ from PC 99; the board shows the standard, "
            "so the on-screen captions should too (or flag the lyric as a play on words).",
            "S/PDIF runs over 75 ohm coax (RCA) or TOSLINK optical: both samples are on the board.",
        ],
    ),
]


def norm(s):
    s = s.lower().replace("’", "'").replace("‘", "'")
    return re.sub(r"[^a-z0-9' ]+", " ", s).split()


def find_cue(lines, cue, after):
    want = norm(cue)
    for ln in lines:
        if ln["end"] + 1e-6 < after:
            continue
        # word-level timing when the aligner gave it, so two beats inside one long line get their own times
        toks = [(t, w["begin"]) for w in ln.get("words") or [] for t in norm(w["content"])]
        for i in range(len(toks) - len(want) + 1):
            if [t for t, _ in toks[i:i + len(want)]] == want and toks[i][1] + 1e-6 >= after:
                return round(toks[i][1], 2), ln["content"]
        if ln["begin"] + 1e-6 < after:
            continue
        words = norm(ln["content"])
        for i in range(len(words) - len(want) + 1):
            if words[i:i + len(want)] == want:
                return round(ln["begin"], 2), ln["content"]
    return None, None


def album():
    a = json.loads((REPO / "data/albums.json").read_text())
    for x in (a if isinstance(a, list) else a.get("albums", a)):
        if x.get("slug") == "prim3":
            return x
    raise SystemExit("prim3 album not found in data/albums.json")


def build():
    alb = album()
    by_title = {t["title"]: t for t in alb["tracks"]}
    out_tracks, errors = [], []
    prop_use, dev_use, loc_use = {}, {}, {}
    for T in TRACKS:
        meta = by_title.get(T["title"])
        if meta is None:
            errors.append(f"{T['title']}: not on the album")
            continue
        lyr = meta.get("lyrics")
        lines = json.loads((REPO / lyr).read_text())["timed"]["line"] if lyr else []
        beats, t_prev = [], 0.0
        for i, (cue, loc, action, assets, cam) in enumerate(T["beats"], 1):
            if cue.startswith("@"):
                t, line = float(cue[1:]), None
            else:
                t, line = find_cue(lines, cue, t_prev)
                if t is None:
                    errors.append(f"{T['slug']} beat {i}: cue not found: {cue!r}")
                    continue
            t_prev = t
            L = LOC[loc]
            sc = {"id": f"MV{T['n']:02d}-S{i:02d}", "t": t, "cue": cue if line is None else line, "location": loc,
                  "where": L[2], "kind": L[0], "action": action, "assets": assets}
            if L[0] == "HQ":
                sc["floor"] = L[1]
                if cam:
                    x, y, h, tx, ty, th, lens = cam
                    sc["camera"] = {"pos_ft": [x, y, round(FFE[L[1]] + h, 3)], "target_ft": [tx, ty, round(FFE[L[1]] + th, 3)],
                                    "lens_mm": lens, "height_aff_ft": h}
            else:
                sc["city_ref"] = L[1]
                sc["city_xy_m"] = list(L[3])
            beats.append(sc)
            loc_use.setdefault(loc, set()).add(T["slug"])
            for a in assets:
                kind, key = a.split(":", 1)
                (prop_use if kind == "prop" else dev_use).setdefault(a, set()).add(T["slug"])
        for k in range(len(beats)):
            beats[k]["t_end"] = beats[k + 1]["t"] if k + 1 < len(beats) else round(meta.get("seconds", beats[k]["t"] + 10), 2)
        out_tracks.append({
            "n": T["n"], "slug": T["slug"], "title": T["title"], "seconds": meta.get("seconds"),
            "audio": meta.get("src"), "lyrics": lyr, "lyrics_pending": bool(T.get("lyrics_pending")),
            "concept": T["concept"], "scenes": beats, "accuracy_notes": T["accuracy"],
        })
    return {
        "schema": "prim3-music-video-scenes/1",
        "album": {"slug": "prim3", "name": alb["name"], "artist": alb["artist"], "tracks": len(alb["tracks"])},
        "frames": {
            "hq": "Core V2 plan frame: feet from the south-west corner, X east, Y north, Z = absolute elevation (F1 FFE 0). "
                  "Camera pos_ft/target_ft are absolute; height_aff_ft is above that floor.",
            "city": "core/data/fictional-city/places.v1.json metres (x, z); the HQ plate sits rotated 180 deg at city (0, 88).",
        },
        "boundaries": [
            "Every attack shown is a sandbox exercise against the HQ's own systems or a fictional target; no real "
            "person's data, real company, real ISAC or working exploit string appears on screen.",
            "Real government buildings (the two Bridgeport courthouses) are never story locations.",
            "Personal footage and media stay on Prime; no AI-service uploads or paid generation for this plan.",
            "Logos: none drawn. Brand slots stay empty unless the owner supplies artwork.",
        ],
        "tracks": out_tracks,
        "asset_usage": {k: sorted(v) for k, v in sorted({**dev_use, **prop_use}.items())},
        "location_usage": {k: sorted(v) for k, v in sorted(loc_use.items())},
    }, errors


def md(plan):
    o = []
    o.append("# PRIM3 · Cyber Security Specialist: music-video scene plan\n")
    o.append("> Generated by `build_scene_plan.py` from the album record (`data/albums.json`) and the timed lyric files "
             "(`data/lyrics/*.json`). Edit the script, not this file. Machine data: `prim3-music-video-scenes.v1.json`.\n")
    o.append("Every video is staged in the Equity Uprise HQ (Core V2, the v2.2 interior set) and the McCluster City / "
             "Bridgeport map around it. The building and its hardware are the cast: cameras, Wi-Fi access points, "
             "readers, alarms, racks, cabling, and the plumbing and electrical services layer. Attacks are staged as "
             "sandbox drills the building catches.\n")
    o.append("## Boundaries\n")
    for b in plan["boundaries"]:
        o.append(f"- {b}")
    o.append("")
    o.append("## Tracks\n")
    o.append("| # | Track | Length | Scenes | HQ / city | Lyrics |")
    o.append("| --- | --- | --- | --- | --- | --- |")
    for t in plan["tracks"]:
        hq = sum(1 for s in t["scenes"] if s["kind"] == "HQ")
        o.append(f"| {t['n']} | [{t['title']}](#{t['n']}-{re.sub(r'[^a-z0-9]+', '-', t['title'].lower()).strip('-')}) | "
                 f"{int(t['seconds'] // 60)}:{int(t['seconds'] % 60):02d} | {len(t['scenes'])} | {hq} / {len(t['scenes']) - hq} | "
                 f"{'pending vocal take' if t['lyrics_pending'] else 'timed'} |")
    o.append("")
    for t in plan["tracks"]:
        o.append(f"## {t['n']}. {t['title']}\n")
        o.append(t["concept"] + "\n")
        o.append("| Scene | Time | Lyric cue | Where | Action | Hero assets | Camera |")
        o.append("| --- | --- | --- | --- | --- | --- | --- |")
        for s in t["scenes"]:
            tm = f"{int(s['t'] // 60)}:{s['t'] % 60:05.2f}"
            cam = ""
            if "camera" in s:
                c = s["camera"]
                cam = f"{c['lens_mm']} mm at {c['height_aff_ft']} ft AFF"
            elif s["kind"] == "CITY":
                cam = "city runtime"
            cue = s["cue"].replace("|", "/")
            o.append(f"| {s['id']} | {tm} | {cue} | {s['where']} | {s['action']} | "
                     f"{', '.join('`' + a + '`' for a in s['assets'])} | {cam} |")
        o.append("\n**Technical accuracy**\n")
        for a in t["accuracy_notes"]:
            o.append(f"- {a}")
        o.append("")
    o.append("## What each asset is used for\n")
    o.append("`dev:` vendor master already in the set · `obj:` existing object · `kit:` existing kit master · `svc:` "
             "services layer (added to the set by this work) · `prop:` new prop built by this work · `city:` city-runtime "
             "asset still to build on the web side.\n")
    o.append("| Asset | Tracks |")
    o.append("| --- | --- |")
    for a, ts in plan["asset_usage"].items():
        o.append(f"| `{a}` | {', '.join(ts)} |")
    o.append("")
    return "\n".join(o) + "\n"


def main():
    plan, errors = build()
    if errors:
        print("\n".join(errors), file=sys.stderr)
        raise SystemExit(1)
    js = json.dumps(plan, indent=2, ensure_ascii=False) + "\n"
    mdt = md(plan)
    if "--check" in sys.argv:
        ok = OUT_JSON.read_text() == js and OUT_MD.read_text() == mdt
        print("scene plan up to date" if ok else "scene plan is stale: run build_scene_plan.py")
        raise SystemExit(0 if ok else 1)
    OUT_JSON.write_text(js)
    OUT_MD.write_text(mdt)
    n = sum(len(t["scenes"]) for t in plan["tracks"])
    print(f"{len(plan['tracks'])} tracks, {n} scenes -> {OUT_JSON.name}, {OUT_MD.name}")


if __name__ == "__main__":
    main()

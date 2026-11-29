"""PRIM3 "Cyber Security Specialist" music-video props for the Equity Uprise HQ set (Blender 4.2+).

Owner, 2026-11-29: "make sure it has elements it can put in each music video ... anything that would be missing we
need to make sure we create".

Each recipe builds one single-mesh master in the same frame as the HQ device kit (eu_hq_devices.B): millimetres in the
recipe, centred on XY, front toward -Y, support datum Z=0 (wall/board items: origin = back face centre, body toward
-Y). Every recipe returns its envelope and the build asserts it, like the vendor masters.

The envelopes come from prim3-mv-prop-register-v1.json. Each entry says whether its envelope is a published figure, a
standard (ANSI, IEC, TIA, PC 99) or inferred from the product class, and what to check before a close-up.

Rules kept from the HQ kit: original procedural geometry only; no logo, wordmark, product lettering, vendor mesh or
product-image texture. Screens are dark glass: on-screen content is a separate, sandboxed graphics pass. These are
set props. Nothing here works as a real tool. NOT FOR CONSTRUCTION.
"""
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import eu_hq_devices as DV  # noqa: E402
from eu_hq_devices import B, dmat, rj45, usb_a, usb_c  # noqa: E402


def _keep_tags(fn):
    """The kit's box/prism merge tags faces by vertex index after bm.from_mesh, which can re-tag faces made earlier
    (a meter cover cap came out as LCD). Wrap it: earlier faces keep their material, and only the new faces take
    this part's material. The kit itself is left as it is (the v2 set depends on it)."""
    def run(b, *args, **kw):
        key = args[6] if len(args) > 6 else kw["key"]
        b.bm.faces.ensure_lookup_table()
        before = {f: f.material_index for f in b.bm.faces}
        fn(b, *args, **kw)
        mi = b._mi(key)
        for f in b.bm.faces:
            f.material_index = before.get(f, mi)
    return run


rbox = _keep_tags(DV.rbox)
plain = _keep_tags(DV.plain)


def rrect_prism(b, W, D, z0, z1, r_plan, key, edge=2.0, seg=12):
    before = {f: f.material_index for f in b.bm.faces}
    DV.rrect_prism(b, W, D, z0, z1, r_plan, key, edge=edge, seg=seg)
    mi = b._mi(key)
    for f in b.bm.faces:
        f.material_index = before.get(f, mi)


def pmats():
    import eu_hq_electronics as EL     # the building-electronics palette (white/grey plastics, steel, LEDs)
    m = EL.emats()
    if "pcb_purple" in m:
        return m
    m.update({
        # names follow the DEV_ convention so the PBR refinement pass picks them up by family
        "pcb_purple": dmat("DEV_PCBPurple", "#2B1640", 0.5),
        "case_black_abs": dmat("DEV_ABSBlackTextured", "#121315", 0.62),
        "case_white_abs": dmat("DEV_ABSWhite", "#E6E6E2", 0.48),
        "case_clear": dmat("DEV_ClearPolycarbonate", "#DDE3E8", 0.05, 0.0, coat=1.0),
        "antenna": dmat("DEV_AntennaRubber", "#0D0D0E", 0.75),
        "sma_gold": dmat("DEV_SMAGoldPlated", "#C9A24A", 0.28, 1.0),
        "carbon": dmat("DEV_CarbonFibreWeave", "#1B1C1E", 0.35, 0.2, coat=0.6),
        "prop_grey": dmat("DEV_PropellerGrey", "#2F3135", 0.45),
        "camera_glass": dmat("DEV_CameraLensGlass", "#050608", 0.04, 0.0, coat=1.0),
        "meter_glass": dmat("DEV_MeterCoverPolycarbonate", "#E4E9EC", 0.06, 0.0, coat=1.0),
        "meter_base": dmat("DEV_MeterBaseGrey", "#7E8388", 0.5, 0.0),
        "lcd_green": dmat("DEV_MeterLCD", "#0E1A12", 0.2, 0.0, emit="#3AD06A", emit_strength=0.4),
        "bulb_glass": dmat("DEV_BulbDiffuserFrosted", "#F2F1EC", 0.35, 0.0, emit="#FFE7C2", emit_strength=0.0),
        "bulb_base": dmat("DEV_E26BrassBase", "#B89A5A", 0.3, 1.0),
        "plywood": dmat("DEV_BirchPlywood", "#C8AE85", 0.6),
        "jacket_white": dmat("DEV_CableJacketWhite", "#E9E8E3", 0.55),
        "jacket_blue": dmat("DEV_CableJacketBlue", "#2F5DA8", 0.5),
        "jacket_black": dmat("DEV_CableJacketBlack", "#141416", 0.55),
        "jacket_aqua": dmat("DEV_FibreJacketAquaOM3", "#2EC4C9", 0.45),
        "jacket_yellow": dmat("DEV_FibreJacketYellowOS2", "#E8C21C", 0.45),
        "jacket_grey": dmat("DEV_CableJacketGrey", "#8A8D91", 0.55),
        "jacket_orange": dmat("DEV_CableJacketOrange", "#E2741D", 0.5),
        "jack_lime": dmat("DEV_PC99LimeGreen", "#8CC63F", 0.45),
        "jack_pink": dmat("DEV_PC99Pink", "#E8A0B4", 0.45),
        "jack_lightblue": dmat("DEV_PC99LightBlue", "#7FB2E5", 0.45),
        "jack_orange": dmat("DEV_PC99Orange", "#F28C28", 0.45),
        "jack_grey": dmat("DEV_PC99Grey", "#8E9196", 0.45),
        "jack_black": dmat("DEV_PC99Black", "#111113", 0.45),
        "ps2_green": dmat("DEV_PC99MouseGreen", "#4E9A3A", 0.45),
        "ps2_purple": dmat("DEV_PC99KeyboardPurple", "#7A4FA0", 0.45),
        "vga_blue": dmat("DEV_PC99VGABlue", "#2F4FA0", 0.45),
        "copper_bare": dmat("DEV_CopperConductor", "#C27A4A", 0.25, 1.0),
        "foam": dmat("DEV_AbsorberFoamGrey", "#3A3C40", 0.9),
        "kiosk_laminate": dmat("DEV_KioskLaminateWhite", "#F1F0EC", 0.35, 0.0, coat=0.4),
        "kiosk_steel": dmat("DEV_KioskBrushedSteel", "#B5B8BB", 0.3, 1.0, aniso=0.5),
        "phone_glass": dmat("DEV_PhoneCoverGlass", "#08090B", 0.04, 0.0, coat=1.0),
        "phone_frame": dmat("DEV_PhoneFrameAluminium", "#9A9DA2", 0.28, 1.0, aniso=0.3),
        "sled_black": dmat("DEV_DriveSledBlack", "#1A1B1E", 0.5),
        "led_amber": dmat("DEV_StatusLEDAmber", "#7A4A10", 0.3, 0.0, emit="#FFA526", emit_strength=2.0),
        "led_blue": dmat("DEV_StatusLEDBlue", "#10284A", 0.3, 0.0, emit="#3D8BFF", emit_strength=2.0),
        "led_red": dmat("DEV_StatusLEDRed", "#4A0E10", 0.3, 0.0, emit="#FF3030", emit_strength=2.0),
        "rf_gasket": dmat("DEV_RFGasketTinPlated", "#A7AAAD", 0.35, 1.0),
    })
    # clear plastics and covers: these are solid volumes in the mesh, and a solid refracting block acts as a lens
    # (it magnified the meter's LCD across the whole cover), so they read as thin clear parts: low alpha + gloss coat
    for k in ("case_clear", "meter_glass"):
        m[k].node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = 0.22
        m[k].blend_method = "BLEND"
    p = m["bulb_glass"].node_tree.nodes["Principled BSDF"]
    p.inputs["Transmission Weight"].default_value = 0.6
    p.inputs["Subsurface Weight"].default_value = 0.3
    return m


def cyl(b, cx, cy, cz, length, r, key, axis="Z", seg=32, r2=None):
    b.cyl(cx, cy, cz, length, r, key, axis=axis, seg=seg, r2=r2)


# ------------------------------------------------------------------ RF lab (Got WiFi?, Evil Twin, Ghost in the Wires)
def sdr_halfduplex_board():
    """Half-duplex 1 MHz-6 GHz software-defined radio in its injection-moulded case, SMA antenna port on the
    front edge, USB on the back (class: HackRF One). Case 120 x 75 board; envelope with case and port."""
    b = B()
    rrect_prism(b, 124, 79, 0, 20, 6, "case_black_abs", edge=1.5)
    plain(b, -58, -38.5, 20, 58, 38.5, 20.6, "case_clear")              # clear top window over the board
    plain(b, -52, -32, 17.5, 52, 32, 19.0, "pcb_purple")
    for i, x in enumerate((-30, -12, 6, 24)):
        plain(b, x, -8, 19.0, x + 9, 1, 20.0, "chip")
    cyl(b, 0, -39.5 - 6, 10, 12, 4.2, "sma_gold", axis="Y", seg=24)     # ANTENNA SMA, front
    cyl(b, -36, -39.5 - 4, 10, 8, 4.2, "sma_gold", axis="Y", seg=24)   # CLKIN
    cyl(b, 36, -39.5 - 4, 10, 8, 4.2, "sma_gold", axis="Y", seg=24)    # CLKOUT
    usb_a(b, 0, 39.5, 10, plane="Y+", blue=False)
    for i in range(6):
        cyl(b, -40 + i * 16, -39.4, 16, 0.8, 1.6, "led_off", axis="Y", seg=10)
    return b, (124, 79 + 12 + 1.9 + 3.5 - 0.1, 20.6)


def rubber_whip_antenna():
    """Telescoping/whip SMA antenna, upright on its SMA (ANT500 class). 6.35 dia body; 200 mm collapsed."""
    b = B()
    cyl(b, 0, 0, 6, 12, 4.2, "sma_gold", seg=24)
    cyl(b, 0, 0, 12 + 14, 28, 5.5, "antenna", seg=24)
    cyl(b, 0, 0, 40 + 80, 160, 3.2, "port_metal", seg=16, r2=2.0)
    return b, (11, 11, 200)


def wifi_audit_router():
    """Three-antenna Wi-Fi auditing appliance used on the blue team's own lab network (class: WiFi Pineapple
    Mark VII). Body inferred from the class; three 2.4 GHz whips."""
    b = B()
    rrect_prism(b, 140, 98, 0, 28, 10, "case_white_abs", edge=2.0)
    for x in (-50, 0, 50):
        cyl(b, x, 42, 28 + 4, 8, 4.2, "sma_gold", seg=20)
        cyl(b, x, 42, 36 + 85, 170, 5.0, "antenna", seg=20, r2=4.0)
    usb_c(b, 0, -49, 12, plane="Y-")
    usb_a(b, -40, -49, 12, plane="Y-", blue=False)
    for i in range(3):
        cyl(b, 30 + i * 10, -48.9, 20, 0.8, 1.5, "led_blue", axis="Y", seg=10)
    return b, (140, 98 + 1.9, 206)


def rfid_research_tool():
    """Credit-card-footprint RFID/NFC research board in its case (class: Proxmark3 RDV4): 125 kHz and 13.56 MHz
    antennas, USB-C. 54 x 86 mm footprint (ISO/IEC 7810 ID-1 size)."""
    b = B()
    rrect_prism(b, 54, 86, 0, 14, 4, "case_black_abs", edge=1.0)
    plain(b, -22, -36, 14, 22, 30, 15.2, "pcb_blue")
    for r in (18, 14):
        cyl(b, 0, -2, 15.6, 0.8, r, "copper", seg=48)
        cyl(b, 0, -2, 15.7, 1.0, r - 1.2, "pcb_blue", seg=48)
    usb_c(b, 0, 43, 7, plane="Y+")
    return b, (54, 86 + 1.5, 16.1)


def keystroke_injector():
    """USB-A keystroke-injection stick in a flash-drive shell (class: USB Rubber Ducky). Shown in the
    'Physical attacks, script from a USB' beat as the thing a blue team confiscates."""
    b = B()
    rrect_prism(b, 18, 46, 0, 9, 4, "case_black_abs", edge=1.2)
    plain(b, -6.0, -46 / 2 - 12, 2.5, 6.0, -46 / 2, 7.0, "port_metal")   # USB-A plug, 12 x 4.5
    plain(b, -5.0, -46 / 2 - 11.5, 4.6, 5.0, -46 / 2 - 0.5, 6.4, "port_blue")
    return b, (18, 58, 9)


def rf_shield_box():
    """Benchtop RF test enclosure (class: Ramsey STE3000): welded steel box, gasketed lid, absorber lining, SMA and
    USB feedthroughs. Used for 'I use shields to filter all of my spectrums'. Inferred envelope 420 x 300 x 200."""
    b = B()
    rbox(b, -210, -150, 0, 210, 150, 160, "steel_grey", 3)
    rbox(b, -212, -152, 160, 212, 152, 168, "rf_gasket", 2)
    rbox(b, -214, -154, 168, 214, 154, 200, "steel_grey", 3)            # lid, closed
    for x in (-180, 180):
        plain(b, x - 10, -154 - 18, 176, x + 10, -154, 186, "steel_grey")  # latches
    plain(b, -200, -150 + 6, 160, 200, 150 - 6, 161, "foam")
    for x in (-60, -20, 20):
        cyl(b, x, 150 + 5, 80, 10, 5, "sma_gold", axis="Y", seg=20)
    usb_a(b, 60, 150, 80, plane="Y+", blue=False)
    return b, (428, 308 + 10 + 18 - 8, 200)


# ------------------------------------------------------------------ storage (RAID (Hot Site))
def nas_5bay_desktop():
    """Five-bay desktop NAS, front drive sleds visible (class: 5-bay desktop NAS such as Synology DS1522+):
    166 H x 199 W x 223 D mm. Drive sleds numbered by position only (no lettering)."""
    W, D, H = 199, 223, 166
    b = B()
    rbox(b, -W / 2, -D / 2, 0, W / 2, D / 2, H, "black_satin", 4)
    bay_w = (W - 30) / 5
    for i in range(5):
        x0 = -W / 2 + 15 + i * bay_w
        rbox(b, x0 + 1, -D / 2 - 2.5, 18, x0 + bay_w - 1, -D / 2 + 0.5, H - 14, "sled_black", 1)
        plain(b, x0 + bay_w / 2 - 6, -D / 2 - 3.0, H - 32, x0 + bay_w / 2 + 6, -D / 2 - 2.5, H - 24, "port")  # latch
        cyl(b, x0 + bay_w / 2, -D / 2 - 2.8, H - 40, 0.8, 1.6, "led_green" if i != 2 else "led_amber", axis="Y", seg=10)
    for i in range(2):
        cyl(b, -40 + i * 80, D / 2 + 1.5, 95, 3, 46, "fan_frame", axis="Y", seg=40)
        cyl(b, -40 + i * 80, D / 2 + 3.2, 95, 0.6, 42, "hole", axis="Y", seg=40)
    for i in range(2):
        rj45(b, -70 + i * 22, D / 2, 30, plane="Y+")
    usb_a(b, 50, D / 2, 30, plane="Y+", blue=True)
    return b, (W, D + 3.2 + 1.5, H)


def raid_disk_exploded():
    """3.5-inch hard drive, SFF-8301 form factor (101.6 W x 147 L x 26.1 H mm), lid off for the 'RAID 0 stripes'
    teaching shot: platter, actuator arm, PCB underneath."""
    b = B()
    W, L, H = 101.6, 147.0, 26.1
    plain(b, -W / 2 + 2, -L / 2 + 2, 0, W / 2 - 2, L / 2 - 2, 1.2, "pcb")             # controller board underneath
    rbox(b, -W / 2, -L / 2, 1.2, W / 2, L / 2, 6.0, "alu_fin", 1.0)                     # cast base floor
    for x0, x1, y0, y1 in ((-W / 2, W / 2, -L / 2, -L / 2 + 3), (-W / 2, W / 2, L / 2 - 3, L / 2),
                           (-W / 2, -W / 2 + 3, -L / 2, L / 2), (W / 2 - 3, W / 2, -L / 2, L / 2)):
        plain(b, x0, y0, 6.0, x1, y1, H - 1.2, "alu_fin")                                # open tub walls
    cyl(b, 0, 14, H - 6, 2.0, 47.5, "silver", seg=96)                    # 95 mm platter
    cyl(b, 0, 14, H - 4.5, 3.0, 12.5, "ihs", seg=48)                     # spindle clamp
    rbox(b, 26, -52, H - 6, 34, 30, H - 4.6, "steel_grey", 1)            # actuator arm
    cyl(b, 30, -52, H - 8, 7, 9, "graphite", seg=32)                     # pivot / voice coil
    return b, (W, L, H)


# ------------------------------------------------------------------ IoT (IOT, Per Diem)
def smart_meter_2s():
    """Residential solid-state smart electricity meter, ANSI C12.10 socket form 2S: 175 mm dia polycarbonate
    cover on a grey base with an LCD register. On its ringless socket box (wall mount)."""
    b = B()
    rbox(b, -120, -40, -170, 120, 0, 170, "steel_grey", 6)               # meter socket box, 240 x 340 x 40
    plain(b, -40, -112, 20, 40, -108, 48, "lcd_green")
    plain(b, -60, -110, -40, 60, -106, -8, "white_plastic")             # nameplate (blank)
    cyl(b, 0, -40 - 15, 0, 30, 92, "meter_base", axis="Y", seg=72)
    cyl(b, 0, -70 - 55, 0, 110, 87.5, "meter_glass", axis="Y", seg=72, r2=82)
    cyl(b, 0, -70 - 17.5, 0, 35, 78, "meter_base", axis="Y", seg=72)     # register chassis inside the cover
    cyl(b, 0, -40, 0, 2, 100, "steel_grey", axis="Y", seg=48)            # sealing ring seat
    return b, (240, 180.0 + 0.0, 340)


def a19_smart_bulb():
    """A19 Wi-Fi LED bulb, ANSI C78.20: 60 mm dia, 112 mm overall, E26 base."""
    b = B()
    cyl(b, 0, 0, 12, 24, 13.2, "bulb_base", seg=32)                       # E26 shell (26 mm)
    cyl(b, 0, 0, 30, 12, 14.5, "white_plastic", seg=32, r2=24)
    cyl(b, 0, 0, 48, 24, 24, "white_plastic", seg=40, r2=30)
    cyl(b, 0, 0, 80, 40, 30, "bulb_glass", seg=48, r2=22)
    cyl(b, 0, 0, 106, 12, 22, "bulb_glass", seg=48, r2=8)
    return b, (60, 60, 112)


def smartwatch():
    """Smartwatch on a flat band, 46 x 39 x 10.7 mm case (class), band laid flat to 230 mm."""
    b = B()
    plain(b, -11, -115, 0, 11, 115, 3, "rubber")
    rrect_prism(b, 39, 46, 3, 13.7, 9, "phone_frame", edge=2.0)
    rrect_prism(b, 35, 42, 13.7, 14.2, 8, "phone_glass", edge=0.2)
    return b, (39, 230, 14.2)


def smartphone():
    """Flagship smartphone, 147 x 71.5 x 8.25 mm (class), face up, camera bump down."""
    b = B()
    rrect_prism(b, 71.5, 147, 0.0, 8.25, 9.5, "phone_frame", edge=1.4)
    rrect_prism(b, 69.5, 145, 8.25, 8.45, 8.5, "phone_glass", edge=0.1)
    return b, (71.5, 147, 8.45)


def sub250_quad_drone():
    """Folding sub-250 g camera quadcopter, unfolded with props (class: DJI Mini 4 Pro, published unfolded with
    propellers 298 L x 373 W x 101 H mm). Used for 'surfed your shoulder from the air'."""
    b = B()
    rrect_prism(b, 70, 160, 30, 78, 20, "prop_grey", edge=5)            # fuselage
    rbox(b, -24, -96, 34, 24, -78, 66, "graphite", 6)                    # gimbal yoke
    plain(b, -14, -97.5, 42, 14, -96, 60, "camera_glass")                # gimbal camera glass
    for sx, sy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
        ax, ay = sx * 110, sy * 73
        steps = 8
        for k in range(steps):
            t0, t1 = k / steps, (k + 1) / steps
            x0, y0 = sx * 30 + (ax - sx * 30) * t0, sy * 50 + (ay - sy * 50) * t0
            x1, y1 = sx * 30 + (ax - sx * 30) * t1, sy * 50 + (ay - sy * 50) * t1
            plain(b, min(x0, x1) - 7, min(y0, y1) - 7, 50, max(x0, x1) + 7, max(y0, y1) + 7, 60, "prop_grey")
        cyl(b, ax, ay, 72, 26, 12, "graphite", seg=28)                   # motor bell
        cyl(b, ax, ay, 24, 48, 3.5, "prop_grey", seg=12)                 # landing leg
        for ang in (0.35, 0.35 + math.pi):                               # two-blade 6 in prop, tip radius 76
            for k in range(8):
                rr = 9 + k * 8.6
                px, py = ax + rr * math.cos(ang), ay + rr * math.sin(ang)
                w = 7 - abs(k - 3) * 0.6
                plain(b, px - w, py - 4, 95, px + w, py + 4, 96.5, "prop_grey")
        cyl(b, ax, ay, 90, 12, 5, "graphite", seg=16)                    # prop hub
    return b, (373, 298, 101)


# ------------------------------------------------------------------ Ghost in the Wires teaching board
CABLES = [
    # (label used in the inventory, jacket key, outer dia mm, standard / note)
    ("RG-6 coax (satellite/CATV)", "jacket_black", 6.9, "SCTE / 75 ohm, 18 AWG centre"),
    ("RG-59 coax (CCTV/analogue video)", "jacket_black", 6.1, "75 ohm, 20-22 AWG centre"),
    ("Cat 5e U/UTP", "jacket_blue", 5.2, "TIA-568: 100 MHz; 1000BASE-T"),
    ("Cat 6A F/UTP", "jacket_white", 7.4, "TIA-568: 500 MHz; 10GBASE-T to 100 m"),
    ("Cat 8.2 S/FTP", "jacket_grey", 8.0, "ISO/IEC 11801 Class II: 2000 MHz; 40GBASE-T to 30 m"),
    ("OM3 duplex LC (multimode)", "jacket_aqua", 2.0, "TIA-598 colour: aqua"),
    ("OS2 duplex LC (single-mode)", "jacket_yellow", 2.0, "TIA-598 colour: yellow"),
    ("TOSLINK optical (S/PDIF)", "jacket_black", 4.0, "IEC 60958 optical"),
    ("S/PDIF coaxial (RCA)", "jacket_orange", 5.0, "IEC 60958 coax, 75 ohm"),
    ("HDMI", "jacket_black", 7.3, "HDMI Type A"),
    ("VGA DE-15", "jacket_grey", 8.0, "PC 99 colour: blue connector"),
    ("PS/2 mini-DIN 6 keyboard", "jacket_grey", 4.5, "PC 99 colour: purple"),
    ("PS/2 mini-DIN 6 mouse", "jacket_grey", 4.5, "PC 99 colour: green"),
]
# PC 99 analogue audio jack colours (Microsoft/Intel PC 99 System Design Guide)
PC99_JACKS = [
    ("line in", "jack_lightblue"), ("line out / front speakers", "jack_lime"), ("microphone", "jack_pink"),
    ("rear surround", "jack_black"), ("centre / subwoofer", "jack_orange"), ("side surround", "jack_grey"),
]


def cable_teaching_board():
    """Wall-hung 1220 x 610 x 18 mm birch-ply board: thirteen labelled-by-position cable samples, each with a stripped
    end showing its construction, plus the PC 99 audio jack row. The PRIM3 'Ghost in the Wires' hero prop.
    Origin = back face centre, body toward -Y."""
    b = B()
    W, H, T = 1220, 610, 18
    plain(b, -W / 2, -T, -H / 2, W / 2, 0, H / 2, "plywood")
    n = len(CABLES)
    pitch = (H - 140) / n
    for i, (_, key, od, _) in enumerate(CABLES):
        z = H / 2 - 40 - i * pitch
        r = od / 2
        cyl(b, -120, -T - r - 2, z, 820, r, key, axis="X", seg=20)          # jacket run
        for xc in (-480, -120, 240):                                          # clips
            plain(b, xc - 6, -T - od - 4, z - r - 3, xc + 6, -T, z + r + 3, "steel_grey")
        # stripped end: conductor(s) protruding
        if "fibre" in key or "OM3" in CABLES[i][0] or "OS2" in CABLES[i][0]:
            cyl(b, 300, -T - r - 2, z, 20, 1.25, "ihs", axis="X", seg=12)      # LC ferrule
            plain(b, 310, -T - 8, z - 5, 326, -T, z + 5, "case_white_abs" if "aqua" in key else "port_blue")
        elif "coax" in CABLES[i][0] or "S/PDIF coaxial" in CABLES[i][0]:
            cyl(b, 300, -T - r - 2, z, 20, r * 0.75, "port_metal", axis="X", seg=16)   # braid
            cyl(b, 316, -T - r - 2, z, 14, r * 0.35, "case_white_abs", axis="X", seg=12)  # dielectric
            cyl(b, 326, -T - r - 2, z, 8, 0.5, "copper_bare", axis="X", seg=8)           # centre conductor
        elif "Cat" in CABLES[i][0]:
            for k in range(4):                                                # four twisted pairs
                cyl(b, 300 + 6, -T - r - 2, z - 3 + k * 2, 14, 0.6, "copper_bare", axis="X", seg=8)
            plain(b, 318, -T - 10, z - 6.8, 340, -T - 2, z + 6.8, "case_clear")           # RJ45 plug
        else:
            plain(b, 292, -T - 12, z - 7, 330, -T - 1, z + 7, "black_plastic")           # moulded connector
            if "VGA" in CABLES[i][0]:
                plain(b, 330, -T - 10, z - 5, 340, -T - 3, z + 5, "vga_blue")
            elif "keyboard" in CABLES[i][0]:
                cyl(b, 335, -T - 7, z, 10, 4.75, "ps2_purple", axis="X", seg=16)
            elif "mouse" in CABLES[i][0]:
                cyl(b, 335, -T - 7, z, 10, 4.75, "ps2_green", axis="X", seg=16)
    # PC 99 jack row along the bottom: six 3.5 mm jacks on a strip
    plain(b, -300, -T - 6, -H / 2 + 20, 300, -T, -H / 2 + 70, "black_plastic")
    for i, (_, key) in enumerate(PC99_JACKS):
        x = -250 + i * 100
        cyl(b, x, -T - 8, -H / 2 + 45, 4, 9, key, axis="Y", seg=24)
        cyl(b, x, -T - 10.2, -H / 2 + 45, 0.6, 1.8, "hole", axis="Y", seg=12)
    return b, (W, None, H)


# ------------------------------------------------------------------ city / kiosk (Evil Twin)
def phone_repair_kiosk():
    """Retail phone-repair cart/kiosk: 1830 x 915 mm counter at 1067 mm (42 in) bar height with a lockable glass
    display, overhead canopy rail and service mat. Blank brand fascia (no artwork drawn)."""
    b = B()
    W, D, Hc = 1830, 915, 1067
    rbox(b, -W / 2, -D / 2, 80, W / 2, D / 2, Hc - 30, "kiosk_laminate", 12)
    rbox(b, -W / 2 - 10, -D / 2 - 10, Hc - 30, W / 2 + 10, D / 2 + 10, Hc, "kiosk_steel", 4)
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl(b, sx * (W / 2 - 80), sy * (D / 2 - 80), 40, 80, 35, "black_plastic", seg=20)  # casters
    plain(b, -W / 2 + 60, -D / 2 - 2, 400, W / 2 - 60, -D / 2 + 2, Hc - 80, "case_clear")      # display glass front
    for sx in (-1, 1):
        rbox(b, sx * (W / 2 - 30) - 20, -20, Hc, sx * (W / 2 - 30) + 20, 20, 2286, "kiosk_steel", 6)  # posts to 90 in
    rbox(b, -W / 2, -150, 2286, W / 2, 150, 2390, "kiosk_laminate", 8)                         # canopy fascia (blank)
    plain(b, -400, -D / 2 + 40, Hc, 400, D / 2 - 40, Hc + 4, "rubber")                          # ESD service mat
    return b, (W + 20, D + 20, 2390)


# ------------------------------------------------------------------ B1 MDF open racks (RAID (Hot Site), Per Diem)
def open_rack_frame_b1():
    """Open four-post rack frame at the B1 telecom room's existing rack footprint (670 W x 914 D x 2286 H mm, the
    canonical B1 model's rack blocks), so its shelves and what stands on them can be seen. Steel angle uprights with
    EIA-310 square-hole rails (5/8-5/8-1/2 in hole pattern, drawn as the hole rows), top and base frames, side bracing.
    The B1 model's own shelves stay in place inside it."""
    b = B()
    W, D, H = 670.0, 914.0, 2286.0
    post = 45.0
    for sx in (-1, 1):
        for sy in (-1, 1):
            x0, y0 = sx * W / 2 - (post if sx > 0 else 0), sy * D / 2 - (post if sy > 0 else 0)
            plain(b, x0, y0, 0, x0 + post, y0 + 3.0 if sy < 0 else y0 + post, H, "black_satin")      # flange
            plain(b, x0 + (post - 3.0 if sx > 0 else 0), y0, 0, x0 + (post if sx > 0 else 3.0), y0 + post, H, "black_satin")
            # EIA-310 square holes on the front/rear flange, 1U = 44.45 mm (three holes per U)
            yy = y0 - 0.4 if sy < 0 else y0 + post + 0.4
            u = 0
            while u * 44.45 + 44.45 < H - 60:
                for hz in (6.35, 22.225, 38.1):
                    z = 40 + u * 44.45 + hz
                    plain(b, x0 + post / 2 - 4.7, min(yy, yy + 0.6 * sy), z - 4.7, x0 + post / 2 + 4.7,
                          max(yy, yy + 0.6 * sy), z + 4.7, "hole")
                u += 1
    for z0, z1 in ((0, 60), (H - 60, H)):                                    # base and top frames
        plain(b, -W / 2, -D / 2, z0, W / 2, -D / 2 + 40, z1, "black_satin")
        plain(b, -W / 2, D / 2 - 40, z0, W / 2, D / 2, z1, "black_satin")
        plain(b, -W / 2, -D / 2, z0, -W / 2 + 40, D / 2, z1, "black_satin")
        plain(b, W / 2 - 40, -D / 2, z0, W / 2, D / 2, z1, "black_satin")
    for sx in (-1, 1):                                                       # side bracing at mid-height
        x0 = sx * W / 2 - (25 if sx > 0 else 0)
        plain(b, x0, -D / 2 + post, H / 2 - 20, x0 + 25, D / 2 - post, H / 2 + 20, "black_satin")
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl(b, sx * (W / 2 - 22), sy * (D / 2 - 22), 4, 8, 20, "rubber", seg=16)          # levelling feet
    return b, (W, D, H)


RECIPES = {
    # key: (fn, mount, tolerance_mm)
    "prop-sdr-halfduplex-6ghz": (sdr_halfduplex_board, "desk", 1.0),
    "prop-sma-whip-antenna": (rubber_whip_antenna, "desk", 1.0),
    "prop-wifi-audit-appliance": (wifi_audit_router, "desk", 1.0),
    "prop-rfid-research-tool": (rfid_research_tool, "desk", 1.0),
    "prop-usb-keystroke-injector": (keystroke_injector, "desk", 1.0),
    "prop-rf-shield-enclosure": (rf_shield_box, "desk", 1.0),
    "prop-nas-5bay-desktop": (nas_5bay_desktop, "desk", 1.0),
    "prop-hdd-35-open": (raid_disk_exploded, "desk", 1.0),
    "prop-smart-meter-form2s": (smart_meter_2s, "wall", 1.0),
    "prop-a19-smart-bulb": (a19_smart_bulb, "desk", 1.0),
    "prop-smartwatch": (smartwatch, "desk", 1.0),
    "prop-smartphone": (smartphone, "desk", 1.0),
    "prop-sub250-quadcopter": (sub250_quad_drone, "desk", 6.0),
    "prop-cable-teaching-board": (cable_teaching_board, "wall", 1.0),
    "prop-phone-repair-kiosk": (phone_repair_kiosk, "floor", 1.0),
    "prop-open-rack-frame-b1": (open_rack_frame_b1, "floor", 1.0),
}

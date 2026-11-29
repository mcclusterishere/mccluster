"""Equity Uprise HQ Interior v2 — vendor-specific monitors and building electronics (Blender 4.2+).

Owner, 2026-11-28: "If a computer's company makes no monitors ... try to get monitors from a specific monitor company.
We should also be making other electronics vendor specific like the cameras in the buildings, the sensors on the doors
and more. make sure these are TO SPEC and actually are 1:1 to real life in both being wired up and functional use and
also physically internally and externally perfect 1:1."

What this module does (sources for every number are in device-vendor-register-v1.json):
- builds one closed, single-mesh master per vendor model (monitors, cameras, access points, readers, door contacts,
  AV, voice, network, power, BAS and fire devices), asserting each against the published envelope before it is posed;
- places the 54 F1-F6 monitors at their authored bindings (B1 stays unchanged) and the non-computer devices of
  production/electronics/generated/equity-uprise-device-components-v1.json on F1-L7, each mounted on the surface its
  type uses (ceiling, wall, desk, floor or the existing IDF rack) and checked against the surrounding geometry;
- writes each device's connection record (switch and port through the patch panel, PoE, VLAN, power circuit, wireless
  link, field bus) from equity-uprise-electronics-connections-v1.json as custom properties: a sandbox simulation,
  never a live connection;
- adds the proposed (unregistered) Sentrol 1078 recessed door contacts at each access-reader door.

Honest limits, also written onto every master: exterior envelopes, port inventories and mounting follow the cited
datasheets; corner radii, grille patterns and port positions are representative; internals are not modelled for
these devices (closed housings), so nothing internal is claimed. Where a datasheet value could not be retrieved the
master says so in `eu_unsourced` and uses a stated standard (EIA-310 rack width, NEMA WD 6 wall plate) or a marked
representative value. No logo, wordmark, product lettering, vendor CAD/mesh or product image. NOT FOR CONSTRUCTION.
"""
import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

import eu_hq_devices as DV
from eu_hq_devices import B, MM
from eu_hq_devices import dmat, mats, perforation, plain, rbox, rj45, rrect_prism, usb_a, usb_c

FT = 0.3048
HERE = Path(__file__).resolve().parent


def emats():
    m = mats()
    if "glass_display" not in m:
        m.update({
            "glass_display": dmat("DEV_DisplayGlassOff", "#07080A", 0.06, 0.0, coat=1.0),
            "matte_display": dmat("DEV_DisplayMatteOff", "#0D0F12", 0.35, 0.0),
            "white_plastic": dmat("DEV_WhitePlastic", "#EDEDEA", 0.45),
            "grey_plastic": dmat("DEV_GreyPlastic", "#8E9196", 0.5),
            "smoke_dome": dmat("DEV_SmokedDome", "#1A1C20", 0.08, 0.0, coat=1.0),
            "steel_grey": dmat("DEV_PaintedSteelGrey", "#9EA2A6", 0.55, 0.3),
            "steel_beige": dmat("DEV_PaintedSteelBeige", "#C9C4B8", 0.6, 0.2),
            "red_paint": dmat("DEV_FireRedPaint", "#A3161A", 0.45),
            "grille_white": dmat("DEV_WhiteGrille", "#F2F2EF", 0.5, 0.1),
            "lens_clear": dmat("DEV_StrobeLens", "#F4F6F8", 0.05, 0.0, coat=1.0),
            "led_green": dmat("DEV_StatusLEDGreen", "#1E7A3A", 0.3, 0.0, emit="#2BD15A", emit_strength=2.0),
            "orange_jack": dmat("DEV_ReceptacleFaceIvory", "#E9E2CF", 0.4),
            "black_plastic": dmat("DEV_BlackPlastic", "#16171A", 0.5),
            "aluminium": dmat("DEV_AluminiumStand", "#B8BABD", 0.3, 1.0, aniso=0.3),
        })
    return m


def box(b, x0, y0, z0, x1, y1, z1, key, r=0.0):
    rbox(b, x0, y0, z0, x1, y1, z1, key, r)


def cyl(b, cx, cy, cz, length, r, key, axis="Z", seg=32, r2=None):
    b.cyl(cx, cy, cz, length, r, key, axis=axis, seg=seg, r2=r2)


# ================================================================== monitors (desk: origin bottom centre, front -Y)
# W, D, H are the published with-stand envelope at the modelled stand position; panel = the published without-stand
# panel (H, depth). Sources: device-vendor-register-v1.json -> selections.monitor.
MONITORS = {
    "dell-ultrasharp-52-u5226kw": dict(name="Dell UltraSharp 52 Thunderbolt Hub Monitor U5226KW", W=1223.3, D=255.0, H=576.8,
                                       panel_h=528.3, panel_t=111.8, foot_w=380, curve=False, colour="black_satin",
                                       stand="aluminium", note="stand at its lowest position (22.71 in); range 22.71-26.25 in"),
    "dell-ultrasharp-27-u2725qe": dict(name="Dell UltraSharp 27 4K Thunderbolt Hub Monitor U2725QE", W=612.44, D=189.0, H=385.68,
                                       panel_h=353.51, panel_t=55.6, foot_w=250, colour="black_satin", stand="aluminium",
                                       note="stand compressed (385.68 mm); extended 535.68 mm"),
    "eizo-coloredge-cg3100x": dict(name="EIZO ColorEdge CG3100X", W=721.0, D=290.0, H=428.1, panel_h=413.9, panel_t=87.2,
                                   foot_w=300, colour="black_satin", stand="graphite",
                                   note="landscape, stand at its lowest (428.1 mm); range 428.1-583.1 mm; hood not fitted"),
    "apple-studio-display-xdr-2026": dict(name="Apple Studio Display XDR (2026), tilt- and height-adjustable stand", W=623.0, D=214.0,
                                          H=478.0, panel_h=362.0, panel_t=33.0, foot_w=240, colour="silver", stand="silver",
                                          note="stand at its lowest (47.8 cm); range 47.8-58.3 cm"),
    "hp-z27k-g3": dict(name="HP Z27k G3 4K USB-C Display", W=612.3, D=205.0, H=530.4, panel_h=356.1, panel_t=63.5, foot_w=250,
                       colour="black_satin", stand="graphite",
                       note="with-stand height as published (530.4 mm; stand position not stated); 150 mm adjustment"),
    "asus-proart-pa27ucx-k": dict(name="ASUS ProArt Display PA27UCX-K", W=625.2, D=228.8, H=544.5, panel_h=367.2, panel_t=91.3,
                                  foot_w=270, colour="graphite", stand="graphite",
                                  note="with-stand height as published (544.5 mm; stand position not stated); 0-120 mm adjustment"),
}

# Owner rule: the floor's computer maker supplies the display; Framework and System76 make none, so F2/F3 take EIZO.
MONITOR_BY_LEVEL = {1: "dell-ultrasharp-52-u5226kw", 2: "eizo-coloredge-cg3100x", 3: "eizo-coloredge-cg3100x",
                    4: "apple-studio-display-xdr-2026", 5: "hp-z27k-g3", 6: "asus-proart-pa27ucx-k"}
# Fit rule: the F1 intake credenza (48 in) also carries the Dell T6 tower 503 mm from the monitor centre; the 1223 mm
# UltraSharp 52 cannot fit beside it, so that station takes the line's 27-inch flagship.
MONITOR_STATION_OVERRIDE = {"F1-INTAKE-CREDENZA-01": "dell-ultrasharp-27-u2725qe"}


def monitor_recipe(spec):
    W, D, H = spec["W"], spec["D"], spec["H"]
    ph, pt = spec["panel_h"], min(spec["panel_t"], D * 0.6)
    b = B()
    body, stand = spec["colour"], spec["stand"]
    fw = min(spec["foot_w"], W)
    # foot: full stand depth; column rises behind the panel
    rrect_prism(b, fw, D, 0, 9, 12, stand, edge=1.5)
    y_panel_front = -D / 2 + max(D - pt - 46, 10) * 0.55
    y_panel_back = y_panel_front + pt
    col_y0 = y_panel_back
    col_y1 = min(col_y0 + 40, D / 2)
    box(b, -fw * 0.18, col_y0, 9, fw * 0.18, col_y1, H - ph * 0.35, stand, 4)
    # panel (published without-stand H and depth), bezel shell, glass, rear housing taper
    z0 = H - ph
    box(b, -W / 2, y_panel_front, z0, W / 2, y_panel_front + min(pt, 14), H, body, 3)
    box(b, -W / 2 + 7, y_panel_front - 0.6, z0 + 7 + (8 if spec.get("chin") else 0), W / 2 - 7, y_panel_front, H - 7,
        "glass_display")
    if pt > 14:
        box(b, -W / 2 + 40, y_panel_front + 14, z0 + 30, W / 2 - 40, y_panel_back, H - 30, body, 10)
    # rear I/O band (representative positions; counts per datasheet are recorded on the master)
    for i in range(6):
        plain(b, -90 + i * 30, y_panel_back - 0.5, z0 + 40, -76 + i * 30, y_panel_back + 0.3, z0 + 50, "port")
    cyl(b, W / 2 - 30, y_panel_front - 0.5, z0 + 12, 1.0, 1.4, "led_off", axis="Y", seg=12)
    return b, (W, D, H)


# ================================================================== building devices
# mount: desk/floor (origin bottom centre, front -Y) | wall (origin = back face centre, body toward -Y)
#        ceiling (origin = ceiling plane centre, body toward -Z) | rack (origin = front-left-bottom of rack space,
#        depth toward +Y, width +X) | flushwall (plate proud of the wall, origin back centre)
def _wall_box(W, H, D, key, r=4):
    b = B()
    box(b, -W / 2, -D, -H / 2, W / 2, 0, H / 2, key, r)
    return b


def cam_axis_p3268lv():
    b = B()                                             # H 107 x dia 149 (ceiling, recessed/surface dome)
    cyl(b, 0, 0, -20, 40, 74.5, "white_plastic", seg=64)
    cyl(b, 0, 0, -40 - 33, 66, 60, "smoke_dome", seg=64, r2=34)
    cyl(b, 0, 0, -106.5, 1.0, 30, "smoke_dome", seg=48)
    cyl(b, 52, -40, -40.6, 1.2, 2.0, "led_off", seg=12)
    return b, (149, 149, 107)


def ap_cisco_cw9178i():
    b = B()                                             # 251 x 251 x 51
    box(b, -125.5, -125.5, -51, 125.5, 125.5, -8, "white_plastic", 18)
    box(b, -110, -110, -8, 110, 110, 0, "grey_plastic", 4)          # mounting bracket band
    cyl(b, 0, -95, -50.6, 0.8, 3.0, "led_green", seg=16)
    return b, (251, 251, 51)


def mic_shure_mxa920():
    b = B()                                             # 603.8 edge to edge x 54.69 (square)
    box(b, -301.9, -301.9, -54.69, 301.9, 301.9, 0, "white_plastic", 6)
    for i in range(24):
        y = -276 + i * 24
        plain(b, -276, y - 3, -55.3, 276, y + 3, -54.69, "grey_plastic")
    cyl(b, 285, -285, -55.3, 0.8, 3.0, "led_green", seg=12)
    return b, (603.8, 603.8, 55.3)


def spk_qsys_adc6t():
    b = B()                                             # dia 280 x 237 (grille below ceiling plane, can above)
    cyl(b, 0, 0, -4, 8, 140, "grille_white", seg=64)
    cyl(b, 0, 0, 0 + 229 / 2, 229, 122.5, "steel_grey", seg=48)
    for i in range(12):
        plain(b, -120, -110 + i * 20, -8.6, 120, -104 + i * 20, -8.0, "grey_plastic")
    return b, (280, 280, 237)


def ptz_qsys_12x72():
    b = B()                                             # 142 W x 164 D x 169 H, on its included wall bracket
    box(b, -71, -82, 0, 71, 82, 40, "black_plastic", 6)              # base
    cyl(b, 0, 0, 40 + 50, 100, 62, "black_plastic", seg=48)           # pan yoke
    cyl(b, 0, -10, 125, 120, 44, "black_plastic", axis="Y", seg=48)  # tilt head
    cyl(b, 0, -71, 125, 2, 26, "smoke_dome", axis="Y", seg=48)       # lens glass
    return b, (142, 164, 169)


def decoder_qsys_nv32h():
    b = _wall_box(286.6, 220.0, 43.6, "black_satin")    # 220 x 286.6 x 43.6 mm, wall mount behind the display
    for i in range(4):
        rj45(b, -100 + i * 22, -42.1, -60, plane="Y-")
    return b, (286.6, 43.6, 220.0)


def phone_cisco_9871():
    b = B()                                             # 214 W x 226 H x 49.4 D, on its footstand (posed after assert)
    box(b, -107, -24.2, 0, 107, 25.2, 226, "black_plastic", 8)
    box(b, -50, -24.7, 70, 95, -24.2, 210, "glass_display")          # touch display (representative extent)
    box(b, -107, -24.7, 140, -60, 24.7, 226, "black_plastic", 10)     # handset (within envelope)
    return b, (214, 49.4, 226)


def intercom_axis_a8207():
    b = _wall_box(106, 248, 51, "graphite", 6)          # 248 H x 106 W x 51 D
    cyl(b, 0, -51, 80, 1.5, 18, "smoke_dome", axis="Y", seg=48)      # camera window
    cyl(b, 0, -51, -30, 1.5, 22, "port_metal", axis="Y", seg=48)     # call button
    box(b, -40, -51.6, -100, 40, -51, -60, "matte_display")          # reader zone
    return b, (106, 51, 248)


def reader_hid_signo40():
    b = _wall_box(80.0, 121.4, 19.6, "black_gloss", 8)  # 121.4 x 80.0 x 19.6
    cyl(b, 0, -19.9, 46, 0.6, 3.0, "led_green", axis="Y", seg=16)
    return b, (80.0, 19.6, 121.4)


def contact_sentrol_1078():
    b = B()                                             # recessed: contact dia 25 x 29 (in the head jamb); magnet 25 x 40 (in the door top)
    cyl(b, 0, 0, -14.5, 29, 12.5, "white_plastic", seg=24)
    cyl(b, 0, 0, -0.4, 0.8, 14.0, "white_plastic", seg=24)           # flange lip
    return b, (28.0, 28.0, 29.0)


def magnet_sentrol_1078():
    b = B()
    cyl(b, 0, 0, 20, 40, 12.5, "white_plastic", seg=24)
    return b, (25.0, 25.0, 40.0)


def wallplate(kind):
    # NEMA WD 6 standard single-gang plate 2.75 x 4.50 in (69.85 x 114.3 mm); device proud of the plate
    b = B()
    W, H = 69.85, 114.3
    box(b, -W / 2, -6.0, -H / 2, W / 2, 0, H / 2, "white_plastic", 2)
    if kind == "receptacle":                            # Hubbell HBL5362 duplex NEMA 5-20R (3.28 x 1.65 x 1.19 in body in the box)
        for z in (-19.5, 19.5):
            box(b, -17, -9.0, z - 15, 17, -6.0, z + 15, "orange_jack", 3)
            plain(b, -8, -9.3, z + 2, -6, -9.0, z + 9, "port")
            plain(b, 6, -9.3, z + 2, 8, -9.0, z + 9, "port")
            plain(b, 3, -9.3, z + 4, 10, -9.0, z + 6, "port")
            cyl(b, 0, -9.15, z - 8, 0.3, 3.0, "port", axis="Y", seg=12)
        D = 9.3
    else:                                               # Panduit Mini-Com Cat6A keystone (2-port faceplate)
        for z in (-16, 16):
            box(b, -10, -10.0, z - 9, 10, -6.0, z + 9, "black_plastic", 1)
            plain(b, -6.2, -10.3, z - 5.4, 6.2, -10.0, z + 4.0, "port")
        D = 10.3
    return b, (W, D, H)


def detector_notifier_fsp951():
    b = B()                                             # B300-6 base dia 156 (6.1 in); detector head 51 mm (2.0 in)
    cyl(b, 0, 0, -4, 8, 78, "white_plastic", seg=64)
    cyl(b, 0, 0, -8 - 21.5, 43, 51, "white_plastic", seg=64, r2=47)
    for i in range(16):
        a = 2 * math.pi * i / 16
        plain(b, 47 * math.cos(a) - 3, 47 * math.sin(a) - 3, -36, 47 * math.cos(a) + 3, 47 * math.sin(a) + 3, -24, "grey_plastic")
    cyl(b, 30, 0, -51.3, 0.6, 2.4, "led_off", seg=12)
    return b, (156, 156, 51.3)


def strobe_ss_spsw():
    b = _wall_box(127, 165, 58, "red_paint", 6)         # L-series wall speaker strobe 6.5 L x 5.0 W x 2.3 D in
    box(b, -30, -58.6, 25, 30, -58, 70, "lens_clear", 4)
    for i in range(8):
        plain(b, -45, -58.6, -70 + i * 10, 45, -58, -66 + i * 10, "port")
    return b, (127, 58.6, 165)


def sensor_siemens_qmx3():
    b = _wall_box(88.4, 133.4, 18.0, "white_plastic", 6)  # QMX3 family datasheet: about 133 x 88 x 18 mm (L x W x D)
    box(b, -32, -18.6, 5, 32, -18, 50, "matte_display", 2)
    return b, (88.4, 18.6, 133.4)


def enclosure(W, H, D, key, label_key="white_plastic"):
    b = _wall_box(W, H, D, key, 3)
    box(b, -W / 2 + 15, -D - 0.6, H / 2 - 60, -W / 2 + 70, -D, H / 2 - 30, label_key)      # blank directory card
    box(b, W / 2 - 30, -D - 8, -20, W / 2 - 20, -D, 20, "port_metal")                      # latch
    return b, (W, D + 8, H)


def panel_squared_nq():
    return enclosure(508.0, 1574.8, 146.05, "steel_grey")   # MH62 box 20 W x 62 H x 5.75 D in


def facp_notifier_cab4b():
    return enclosure(611.2, 725.5, 140.0, "red_paint")     # CAB-4 B trim opening 24.062 x 28.562 in; depth representative


def access_ctrl_enclosure():
    return enclosure(304.8, 393.7, 114.3, "steel_beige")   # Altronix TM400 (Mercury-compatible): 15.5 H x 12.0 W x 4.5 D in


def bas_enclosure():
    return enclosure(406.4, 406.4, 152.4, "steel_grey")    # representative 16 x 16 x 6 in enclosure for the PXC5.E003


def mfp_hp_5800zf():
    b = B()                                             # 547 W x 460 D x 583 H (minimum envelope)
    box(b, -273.5, -230, 0, 273.5, 230, 470, "white_plastic", 8)
    box(b, -273.5, -230, 470, 273.5, 230, 520, "grey_plastic", 6)    # scanner
    box(b, -250, -200, 520, 240, 210, 583, "white_plastic", 8)       # ADF
    box(b, -120, -232, 520, 120, -200, 560, "matte_display", 3)     # control panel (representative)
    for z in (60, 180):
        plain(b, -260, -230.6, z, 260, -230, z + 4, "port")          # tray seams
    return b, (547, 462, 583)


def rack_unit(W_body, U, D, key, ports=0, fans=0, display=False):
    """19-in rack equipment: ears to 482.6 mm (EIA-310), body W_body; height U x 44.45 less 0.8 mm."""
    H = U * 44.45 - 0.8
    b = B()
    box(b, (482.6 - W_body) / 2, 0, 0.4, (482.6 + W_body) / 2, D, 0.4 + H, key, 1.5)
    box(b, 0, 0, 0.4, 482.6, 3.0, 0.4 + H, key)                     # ears + front panel
    for i in range(ports):
        r, c = divmod(i, 24)
        x = 40 + c * 17.0 + (c // 6) * 8
        z = 0.4 + H / 2 + (r - 0.5 * (ports > 24)) * 16 + (0 if ports > 24 else 0)
        plain(b, x - 6.2, -0.6, z - 5.4, x + 6.2, 0, z + 4.0, "port")
    if display:
        box(b, 200, -0.6, 0.4 + H * 0.3, 280, 0, 0.4 + H * 0.75, "matte_display")
    cyl(b, 470, -0.4, 0.4 + H * 0.5, 0.8, 1.6, "led_green", axis="Y", seg=12)
    return b, (482.6, D, H + 0.4)


def pdu_apc_ap8841():
    b = B()                                             # 56 W x 44 D x 1791 H (vertical, rear channel)
    box(b, -28, -22, 0, 28, 22, 1791, "black_satin", 3)
    for i in range(42):
        plain(b, -12, -22.6, 40 + i * 40, 12, -22, 60 + i * 40, "port")
    return b, (56, 44.6, 1791)


# type -> (master key, recipe, mount, vendor note)
TYPE_MODEL = {
    "camera": ("axis-p3268-lv", cam_axis_p3268lv, "ceiling"),
    "wireless_ap": ("cisco-cw9178i", ap_cisco_cw9178i, "ceiling"),
    "av_microphone": ("shure-mxa920-s", mic_shure_mxa920, "ceiling"),
    "speaker": ("qsys-ad-c6t", spk_qsys_adc6t, "ceiling"),
    "fire_detector": ("notifier-fsp-951-b300-6", detector_notifier_fsp951, "ceiling"),
    "av_camera": ("qsys-ptz-12x72", ptz_qsys_12x72, "wall_shelf"),
    "network_display_decoder": ("qsys-nv-32-h", decoder_qsys_nv32h, "wall"),
    "intercom": ("axis-a8207-ve-mk2", intercom_axis_a8207, "wall"),
    "access_reader": ("hid-signo-40", reader_hid_signo40, "wall"),
    "fire_notification": ("system-sensor-l-series-sps-wall", strobe_ss_spsw, "wall"),
    "environment_sensor": ("siemens-qmx3-p74", sensor_siemens_qmx3, "wall"),
    "access_controller": ("hid-mercury-mp4502-in-enclosure", access_ctrl_enclosure, "wall"),
    "bas_controller": ("siemens-pxc5-e003-in-enclosure", bas_enclosure, "wall"),
    "electrical_panel": ("square-d-nq-mh62", panel_squared_nq, "wall"),
    "fire_alarm_control_panel": ("notifier-nfs2-3030-cab4-b", facp_notifier_cab4b, "wall"),
    "receptacle": ("hubbell-hbl5362-plate", lambda: wallplate("receptacle"), "plate"),
    "data_jack": ("panduit-minicom-cat6a-2port", lambda: wallplate("jack"), "plate"),
    "wap_spare_jack": ("panduit-minicom-cat6a-2port", lambda: wallplate("jack"), "plate"),
    "ip_phone": ("cisco-desk-phone-9871", phone_cisco_9871, "desk"),
    "mfp": ("hp-clj-enterprise-flow-mfp-5800zf", mfp_hp_5800zf, "floor"),
    "access_switch": ("cisco-c9300x-48hx", lambda: rack_unit(445.0, 1, 483.0, "graphite", ports=48), "rack"),   # 1.73 x 17.5 x 19 in chassis
    "patch_panel": ("panduit-cp48bly", lambda: rack_unit(482.6, 2, 17.8, "black_satin", ports=48), "rack"),   # Panduit drawing: 0.70 in deep
    "fiber_panel": ("corning-edge8-01u", lambda: rack_unit(431.8, 1, 561.0, "black_satin"), "rack"),
    "rack_ups": ("apc-srt3000rmxla", lambda: rack_unit(432.0, 2, 635.0, "black_satin", display=True), "rack"),
    "av_controller": ("crestron-cp4n", lambda: rack_unit(439.0, 1, 167.0, "black_satin"), "rack"),
    "av_dsp": ("qsys-core-110f", lambda: rack_unit(440.0, 1, 282.5, "black_satin", display=True), "rack"),
    "pdu": ("apc-ap8841", pdu_apc_ap8841, "rack_vertical"),
}
MONITOR_TYPES = {"monitor"}
SKIP_TYPES = {"workstation", "monitor"}

# IDF rack elevation, identical on F1-F6 (top-down, 42U frame inside the existing rack cabinet's left bay)
RACK_U = {"fiber_panel": [41], "patch_panel": [39, 36], "access_switch": [38, 35], "av_controller": [30], "av_dsp": [29],
          "rack_ups": [1]}


def _assert_env(name, me, want, tol=1.0):
    lo = [min(v.co[i] for v in me.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
    ext = [(hi[i] - lo[i]) / MM for i in range(3)]
    assert all(abs(ext[i] - want[i]) <= tol for i in range(3)), (name, [round(e, 1) for e in ext], want)
    return ext


def build_masters(parent_coll, register):
    """One single-mesh master collection per model. Returns {key: collection}, {key: info}."""
    emats()
    out, info = {}, {}
    sel = register["selections"]
    for key, spec in MONITORS.items():
        b, env = monitor_recipe(spec)
        me = b.finish("DEV_" + key)
        ext = _assert_env(key, me, env, tol=1.0)
        out[key], info[key] = _master(parent_coll, key, me, spec["name"], env, "desk",
                                       sel["monitor_models"].get(key, {}))
    seen = set()
    for t, (key, fn, mount) in TYPE_MODEL.items():
        if key in seen:
            continue
        seen.add(key)
        b, env = fn()
        if key == "cisco-desk-phone-9871":     # assert the published body, then pose it on its footstand (50 deg)
            me0 = b.finish("_phone")
            _assert_env(key, me0, env, tol=1.0)
            bm = bmesh.new()
            bm.from_mesh(me0)
            bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-40), 3, "X"), verts=bm.verts)
            zmin = min(v.co.z for v in bm.verts)
            bmesh.ops.translate(bm, vec=(0, 0, -zmin), verts=bm.verts)
            me = bpy.data.meshes.new("DEV_" + key)
            bm.to_mesh(me)
            bm.free()
            for m in me0.materials:
                me.materials.append(m)
            bpy.data.meshes.remove(me0)
        else:
            me = b.finish("DEV_" + key)
            _assert_env(key, me, env, tol=1.0)
        out[key], info[key] = _master(parent_coll, key, me, sel["devices"][key]["model"], env, mount, sel["devices"][key])
    b, env = magnet_sentrol_1078()
    me = b.finish("DEV_sentrol-1078-magnet")
    _assert_env("magnet", me, env)
    out["sentrol-1078-magnet"], info["sentrol-1078-magnet"] = _master(parent_coll, "sentrol-1078-magnet", me,
                                                                      "Interlogix/Sentrol 1078 magnet", env, "door_top",
                                                                      sel["devices"]["sentrol-1078"])
    b, env = contact_sentrol_1078()
    me = b.finish("DEV_sentrol-1078")
    _assert_env("contact", me, env)
    out["sentrol-1078"], info["sentrol-1078"] = _master(parent_coll, "sentrol-1078", me, "Interlogix/Sentrol 1078 recessed contact",
                                                        env, "head_jamb", sel["devices"]["sentrol-1078"])
    return out, info


def _master(parent_coll, key, me, display, env, mount, src):
    ob = bpy.data.objects.new("DEV_" + key, me)
    c = bpy.data.collections.new("DEV_" + key)
    parent_coll.children.link(c)
    c.objects.link(ob)
    ob["eu_vendor_model"] = display
    ob["eu_envelope_mm_wdh"] = [round(v, 2) for v in env]
    ob["eu_mount"] = mount
    ob["eu_sources"] = json.dumps(src.get("sources", []))
    ob["eu_unsourced"] = src.get("unsourced", "")
    ob["eu_fidelity"] = ("Published exterior envelope (asserted at build), mounting and port inventory per the cited "
                         "datasheet; radii, grilles and port positions representative; closed housing, internals not "
                         "modelled; no logos or lettering. NOT FOR CONSTRUCTION.")
    c["eu_device_master"] = key
    return c, {"key": key, "display": display, "env_mm": env, "mount": mount, "src": src}


# ================================================================== connection records (sandbox simulation)
class Conn:
    def __init__(self, conns_path, manifest_path):
        d = json.loads(Path(conns_path).read_text())
        self.conns = d["connections"]
        self.wl = {w["access_point_id"]: w for w in d["wireless_links"]}
        man = json.loads(Path(manifest_path).read_text())
        self.vlan = {v["id"]: v["vlan_id"] for v in man["vlans"]}
        self.by = {}
        for c in self.conns:
            self.by.setdefault(c["from_asset_id"], []).append(c)
            self.by.setdefault(c["to_asset_id"], []).append(c)
        # patch panel port -> switch port
        self.patch = {}
        for c in self.conns:
            if c["metadata"].get("patching"):
                self.patch[(c["to_asset_id"], c["to_port"])] = (c["from_asset_id"], c["from_port"])

    def _vl(self, m):
        v = (m or {}).get("vlan")
        if not v:
            return None
        k = v.replace("LOGIC-", "")
        return f"{k} ({self.vlan.get(k, '?')})"

    def record(self, aid):
        """All connections of a device, including those of its own data jack and power outlet."""
        cs = list(self.by.get(aid, []))
        for suf in ("::DATA-JACK", "::PWR-OUTLET"):
            cs += [c for c in self.by.get(aid + suf, []) if c not in cs]
        rec = {"connection_ids": sorted(c["connection_id"] for c in cs)}
        data = []
        for c in cs:
            if c["cable_type"] == "CAT6A-HORIZONTAL" and c["to_asset_id"] in (aid + "::DATA-JACK", aid):
                sw = self.patch.get((c["from_asset_id"], c["from_port"]))
                data.append({"switch": sw[0] if sw else None, "switch_port": sw[1] if sw else None,
                             "patch_panel": c["from_asset_id"], "patch_port": c["from_port"], "jack": c["to_asset_id"],
                             "medium": "Cat6A permanent link + patch cords", "poe": c.get("power_transport"),
                             "vlan": self._vl(c["metadata"])})
        if data:
            rec["data"] = data
        pw = [c for c in cs if c["layer"] == "power" or c["cable_type"] in ("120VAC-BRANCH", "NEMA5-15-POWER-CORD", "IEC-POWER")]
        if pw:
            rec["power"] = [{"from": c["from_asset_id"], "from_port": c["from_port"], "to": c["to_asset_id"],
                             "to_port": c["to_port"], "cable": c["cable_type"],
                             "panel": c["metadata"].get("served_by_panel")} for c in pw]
        other = [c for c in cs if c not in pw and not (c["cable_type"] == "CAT6A-HORIZONTAL")
                 and c["cable_type"] not in ("CAT6A-PATCH",)]
        if other:
            rec["field"] = [{"from": c["from_asset_id"], "from_port": c["from_port"], "to": c["to_asset_id"],
                             "to_port": c["to_port"], "cable": c["cable_type"], "power": c.get("power_transport"),
                             "vlan": self._vl(c["metadata"])} for c in other]
        patches = [c for c in cs if c["cable_type"] == "CAT6A-PATCH"]
        if patches:
            rec["patch_cords"] = [{"from": c["from_asset_id"], "from_port": c["from_port"], "to": c["to_asset_id"],
                                   "to_port": c["to_port"], "poe": c.get("power_transport"), "vlan": self._vl(c["metadata"])}
                                  for c in patches]
        if aid in self.wl:
            w = self.wl[aid]
            rec["wireless"] = {"link": w["wireless_link_id"], "medium": w["medium"], "ssids": w["ssids"],
                               "est_clients": w["estimated_concurrent_clients"], "status": w["status"]}
        return rec, len(cs)


# ================================================================== placement
class Env:
    """Per-floor geometry for mounting: ray casts against the floor's shell (walls, ceilings, slab) and the support
    furniture, and AABB obstacles for collision checks."""

    def __init__(self, f, ffe_ft, C, obstacles_extra=()):
        self.f, self.ffe = f, ffe_ft
        self.walls, self.ceil, self.support, self.obst = [], [], [], []
        for o in _all_objs(C["shell"]):
            if o.type != "MESH":
                continue
            low = o.name.lower()
            if "door" in low or "swing" in low or "handle" in low:
                continue
            (self.ceil if "slab" in low and False else self.walls).append(o)
        for o in _all_objs(C["ceiling"]):
            if o.type == "MESH":
                self.ceil.append(o)
        for key in ("furniture", "equipment", "finish"):
            for o in _all_objs(C[key]):
                if o.type == "MESH" or (o.type == "EMPTY" and o.instance_collection):
                    if o.get("eu_device_id") or o.name.startswith(f"F{f:02d}_EL_"):
                        continue
                    if C["ceiling"] in o.users_collection:
                        continue
                    self.support.append(o)
        self.feature = [o for o in _all_objs(C["finish"]) if o.type == "MESH" and C["ceiling"] not in o.users_collection
                        and any(k in o.name for k in ("FeatureWall_slat", "FeatureWall_backer", "_Wall", "wall_panel"))]
        self._bvh = {}
        self.obst_boxes = [_wbox(o) for o in self.walls + self.support]

    def _tree(self, o):
        if o.name not in self._bvh:
            from mathutils.bvhtree import BVHTree
            dg = bpy.context.evaluated_depsgraph_get()
            if o.type == "EMPTY":
                trees = []
                for so in o.instance_collection.all_objects:
                    if so.type == "MESH":
                        trees.append((o.matrix_world @ so.matrix_world, so))
                bms = bmesh.new()
                for M, so in trees:
                    me = so.data
                    tmp = bmesh.new()
                    tmp.from_mesh(me)
                    tmp.transform(M)
                    m2 = bpy.data.meshes.new("_t")
                    tmp.to_mesh(m2)
                    tmp.free()
                    bms.from_mesh(m2)
                    bpy.data.meshes.remove(m2)
                self._bvh[o.name] = BVHTree.FromBMesh(bms) if bms.verts else None
                bms.free()
            else:
                bm = bmesh.new()
                bm.from_mesh(o.data)
                bm.transform(o.matrix_world)
                self._bvh[o.name] = BVHTree.FromBMesh(bm) if bm.verts else None
                bm.free()
        return self._bvh[o.name]

    def cast(self, objs, origin, direction, maxd):
        best = None
        for o in objs:
            bb = _wbox(o)
            if not _ray_box(origin, direction, bb, maxd):
                continue
            t = self._tree(o)
            if t is None:
                continue
            hit = t.ray_cast(origin + direction * 0.002, direction, maxd)
            if hit[0] is not None and direction.length and hit[1].dot(direction) > 0.2:
                continue      # back face (the start point lies inside this element)
            if hit[0] is not None and (best is None or hit[3] < best[3]):
                best = (hit[0], hit[1], o, hit[3])
        return best

    def collides(self, box_, ignore=()):
        for o, bb in zip(self.walls + self.support, self.obst_boxes):
            if o in ignore:
                continue
            if _overlap(box_, bb, 0.004):
                return o
        return None


def _all_objs(c):
    return list(c.all_objects)


def _wbox(o):
    if o.type == "EMPTY" and o.instance_collection:
        pts = []
        for so in o.instance_collection.all_objects:
            if so.type == "MESH":
                pts += [o.matrix_world @ so.matrix_world @ Vector(v) for v in so.bound_box]
        if not pts:
            p = o.matrix_world.translation
            return (p.copy(), p.copy())
    else:
        pts = [o.matrix_world @ Vector(v) for v in o.bound_box]
    return (Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
            Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))


def _overlap(a, b, eps):
    return all(a[0][i] < b[1][i] - eps and b[0][i] < a[1][i] - eps for i in range(3))


def _ray_box(o, d, bb, maxd):
    tmin, tmax = 0.0, maxd
    for i in range(3):
        if abs(d[i]) < 1e-12:
            if o[i] < bb[0][i] or o[i] > bb[1][i]:
                return False
        else:
            t1, t2 = (bb[0][i] - o[i]) / d[i], (bb[1][i] - o[i]) / d[i]
            tmin, tmax = max(tmin, min(t1, t2)), min(tmax, max(t1, t2))
            if tmin > tmax:
                return False
    return True


def master_box(coll, M):
    pts = []
    for so in coll.all_objects:
        if so.type == "MESH":
            pts += [M @ so.matrix_world @ Vector(v) for v in so.bound_box]
    return (Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
            Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))


DIRS = [Vector((1, 0, 0)), Vector((-1, 0, 0)), Vector((0, 1, 0)), Vector((0, -1, 0))]


def slide_free(M, coll, taken, env=None, log=None, step=0.1, rings=20, plane="XY"):
    """Coincident registry anchors: move the device in growing rings on its surface until it touches no other device
    (and, for floor-standing devices, no furniture). The offset is recorded."""
    for r in range(0, rings + 1):
        offs = [(0, 0)] if r == 0 else [(dx, dy) for dx in range(-r, r + 1) for dy in range(-r, r + 1) if max(abs(dx), abs(dy)) == r]
        for dx, dy in offs:
            d = Vector((dx * step, dy * step, 0)) if plane == "XY" else Vector((dx * step, 0, dy * step))
            M2 = Matrix.Translation(d) @ M
            bb = master_box(coll, M2)
            if any(_overlap(bb, t, 0.002) for t in taken):
                continue
            if env is not None and env.collides(bb) is not None:
                continue
            if log is not None and r:
                log["coincident_anchor_offset_mm"] = [round(d.x * 1000), round(d.y * 1000), round(d.z * 1000)]
            return M2
    return None


def yaw_facing(nrm):
    """Rotation about Z that turns the master's front (-Y) to face along nrm (horizontal)."""
    return math.atan2(nrm.x, -nrm.y)


def mount_device(env, dev, key, mount, coll, taken):
    """Return (matrix, log) for a device, or (None, reason)."""
    x, y, z = dev["position_ft"]
    p = Vector((x * FT, y * FT, z * FT))
    aff = z - env.ffe
    log = {"registry_position_ft": [x, y, z]}
    if mount in ("ceiling",) or (mount == "plate" and aff >= 9.0):
        hit = env.cast(env.ceil, Vector((p.x, p.y, (env.ffe + 6.0) * FT)), Vector((0, 0, 1)), 8.0 * FT)
        if hit is None and env.f < 7:      # no suspended ceiling here (Halo zone): mount to the structure above
            hit = env.cast(env.walls, Vector((p.x, p.y, (env.ffe + 6.0) * FT)), Vector((0, 0, 1)), 10.0 * FT)
            log["mount_surface"] = "structure above (no ceiling modelled here)" if hit else "none"
        else:
            log["mount_surface"] = "ceiling"
        if hit is None and env.f < 7:
            zc = (env.ffe + 13.0) * FT     # roof/floor deck underside (13.0 ft AFF), as the Halo canopy uses
            log["mount_surface"] = "deck underside at 13.0 ft AFF (no ceiling modelled here)"
        elif hit is None:
            mount = "wall"
            log["mount_surface_fallback"] = "open roof: no ceiling or structure above; mounted on the nearest wall"
            zc = None
        else:
            zc = hit[0].z
    if mount in ("ceiling",) or (mount == "plate" and aff >= 9.0):
        if mount == "plate":     # ceiling jack/outlet faces down
            M = Matrix.Translation((p.x, p.y, zc)) @ Matrix.Rotation(math.radians(-90), 4, "X")
        else:
            M = Matrix.Translation((p.x, p.y, zc))
        M = slide_free(M, coll, taken, log=log)
        if M is None:
            return None, "no free ceiling position within 2 m of the registry point"
        log["mounted_aff_ft"] = round(zc / FT - env.ffe, 3)
        return M, log
    if mount in ("desk", "floor"):
        hit = env.cast(env.support + env.walls, p + Vector((0, 0, 0.6)), Vector((0, 0, -1)), (aff + 1.0) * FT)
        zt = hit[0].z if hit else env.ffe * FT
        if mount == "floor":
            hit2 = env.cast(env.walls, p + Vector((0, 0, 0.3)), Vector((0, 0, -1)), (aff + 1.0) * FT)
            zt = hit2[0].z if hit2 else env.ffe * FT
        yaw = 0.0
        # face away from the nearest wall
        best = None
        for d in DIRS:
            h = env.cast(env.walls, Vector((p.x, p.y, zt + 0.5)), d, 4.0 * FT)
            if h and (best is None or h[3] < best[1]):
                best = (d, h[3])
        if best:
            yaw = yaw_facing(-best[0])
        M = Matrix.Translation((p.x, p.y, zt)) @ Matrix.Rotation(yaw, 4, "Z")
        M = slide_free(M, coll, taken, env=env if mount == "floor" else None, log=log,
                       step=0.1 if mount == "floor" else 0.05, rings=30 if mount == "floor" else 20)
        if M is None:
            return None, "no free position within 3 m of the registry point (floor) / 1 m (desk)"
        log["mount_surface"] = (hit[2].name if (hit and mount == "desk") else "floor slab")
        log["mounted_aff_ft"] = round(zt / FT - env.ffe, 3)
        return M, log
    # wall-type: nearest wall in plan at the registry height; try each wall in order of distance
    lim = 3.0 if (mount == "plate" and aff < 4.0) else 6.0
    cands = []
    for d in DIRS:
        h = env.cast(env.walls + env.feature, p, d, lim * FT)
        if h:
            cands.append((h[3], d, h))
    if not cands and mount != "plate" or (not cands and aff >= 4.0):
        # nothing within reach: the nearest wall up to 24 ft away (the move is recorded on the device)
        for d in DIRS:
            h = env.cast(env.walls + env.feature, p, d, 24.0 * FT)
            if h:
                cands.append((h[3], d, h))
        if cands:
            log["relocated_to_nearest_wall"] = True
    if not cands and mount != "plate":       # e.g. a decoder behind a freestanding media-wall unit
        for d in DIRS:
            h = env.cast([o for o in env.support if "LifeSafety" not in o.users_collection[0].name], p, d, 2.0 * FT)
            if h and abs(h[1].z) < 0.2:
                cands.append((h[3], d, h))
    cands.sort(key=lambda c: c[0])
    if not cands and mount == "plate" and aff < 4.0:
        # work-area power/data with no wall nearby: flush floor box at the registry point (power_model: floor box)
        hit = env.cast(env.walls, Vector((p.x, p.y, (env.ffe + 0.5) * FT)), Vector((0, 0, -1)), 1.5 * FT)
        zt = hit[0].z if hit else env.ffe * FT
        M = Matrix.Translation((p.x, p.y, zt + 0.0001)) @ Matrix.Rotation(math.radians(90), 4, "X")
        M = slide_free(M, coll, taken, log=log, step=0.08)
        if M is None:
            return None, "no free floor-box position within 1.6 m"
        log["mount_surface"] = "flush floor box in the slab (no wall within 3 ft)"
        log["mounted_aff_ft"] = 0.0
        return M, log
    if not cands:
        return None, f"no wall within {lim:.0f} ft of the registry point"
    for dist, d, h in cands:
        nrm = -d
        base = h[0] + nrm * 0.0008
        along = Vector((-nrm.y, nrm.x, 0))
        if h[2] in env.feature:       # slatted feature wall: stand on the slat faces, not in the gaps
            ax = 0 if abs(nrm.x) > abs(nrm.y) else 1
            fr = [_wbox(o) for o in env.feature if abs(_wbox(o)[0].z - 0) >= 0 and
                  (_wbox(o)[0][1 - ax] - 0.3 < base[1 - ax] < _wbox(o)[1][1 - ax] + 0.3)]
            if fr:
                face = max(b_[1][ax] for b_ in fr) if nrm[ax] > 0 else min(b_[0][ax] for b_ in fr)
                base[ax] = face + nrm[ax] * 0.0008
        for k in [0] + [s_ * i for i in range(1, 21) for s_ in (1, -1)] + [100 + j for j in range(6)]:
            if k >= 100:      # then lower the device below a cove or shelf, in 150 mm steps
                q = base + Vector((0, 0, -0.15 * (k - 99)))
                k = 0
            else:
                q = base + along * (k * 0.06)
            M = Matrix.Translation(q) @ Matrix.Rotation(yaw_facing(nrm), 4, "Z")
            if mount == "plate":
                pass
            bb = master_box(coll, M)
            if wall_blocked(env, bb, nrm, h[2], mount):
                continue
            if any(_overlap(bb, t, 0.002) for t in taken):
                continue
            log["mount_surface"] = h[2].name
            log["wall_distance_ft"] = round(dist / FT, 3)
            log["slide_along_wall_mm"] = k * 60
            log["mounted_aff_ft"] = round(q.z / FT - env.ffe, 3)
            return M, log
    if not log.get("relocated_to_nearest_wall") and mount != "plate":
        tried = {c[2][2].name for c in cands}
        far = []
        for d in DIRS:
            for zoff in (0.0, -0.5 * FT, 0.5 * FT):
                h = env.cast(env.walls + env.feature, p + Vector((0, 0, zoff)), d, 24.0 * FT)
                if h and h[2].name not in tried:
                    far.append((h[3], d, h))
        far.sort(key=lambda c: c[0])
        for dist, d, h in far:
            nrm = -d
            base = h[0] + nrm * 0.0008
            along = Vector((-nrm.y, nrm.x, 0))
            for k in [0] + [s_ * i for i in range(1, 21) for s_ in (1, -1)]:
                q = base + along * (k * 0.06)
                M = Matrix.Translation(q) @ Matrix.Rotation(yaw_facing(nrm), 4, "Z")
                bb = master_box(coll, M)
                if wall_blocked(env, bb, nrm, h[2], mount) or any(_overlap(bb, t, 0.002) for t in taken):
                    continue
                log.update({"mount_surface": h[2].name, "wall_distance_ft": round(dist / FT, 3),
                            "slide_along_wall_mm": k * 60, "mounted_aff_ft": round(q.z / FT - env.ffe, 3),
                            "relocated_to_nearest_wall": True})
                return M, log
    return None, "every wall candidate collides with existing geometry or another device"


def rack_netshelter_sx_ar3100():
    """APC NetShelter SX AR3100: 1991 H x 600 W x 1070 D mm, 42U. Front door shown removed so the gear reads;
    origin = front face centre at the floor, depth toward +Y."""
    W, D, H = 600.0, 1070.0, 1991.0
    b = B()
    box(b, -W / 2, 0, 0, W / 2, D, 60, "black_satin")                       # base frame
    box(b, -W / 2, 0, H - 40, W / 2, D, H, "black_satin")                   # roof
    for x0, x1 in ((-W / 2, -W / 2 + 18), (W / 2 - 18, W / 2)):             # side panels
        box(b, x0, 20, 60, x1, D - 20, H - 40, "black_satin")
    for x in (-W / 2 + 18, W / 2 - 36):                                     # corner posts
        for y in (0, D - 18):
            box(b, x, y, 60, x + 18, y + 18, H - 40, "graphite")
    box(b, -W / 2 + 18, D - 6, 60, W / 2 - 18, D, H - 40, "black_satin")    # rear door (closed, perforation band)
    perforation(b, D, -W / 2 + 40, W / 2 - 40, 200, H - 200, 9.0, 4.0, "Y+", depth=0.4)
    for x in (-241.3 - 16, 241.3):                                          # 19-in mounting rails, set back 50 mm
        box(b, x, 50, 90, x + 16, 52, H - 50, "silver_dark")
        box(b, x, D - 120, 90, x + 16, D - 118, H - 50, "silver_dark")
    return b, (W, D, H)


RACK_RAIL_Z0_MM = 94.1          # U1 bottom (1991 - 40 roof - 42 x 44.45 - 10 rail clearance, representative)
RACK_FRONT_Y_FT = {1: 64.0}     # the builders' IT rack front faces (F1 64.0, F2-F6 63.0)


def build_rack_master(parent_coll, register):
    b, env = rack_netshelter_sx_ar3100()
    me = b.finish("DEV_apc-netshelter-sx-ar3100")
    _assert_env("rack", me, env, tol=1.0)
    return _master(parent_coll, "apc-netshelter-sx-ar3100", me, "APC NetShelter SX 42U AR3100", env, "floor",
                   register["selections"]["devices"]["apc-netshelter-sx-ar3100"])


def _level_devices(comps, f):
    pre = ("L7-", "F7-") if f == 7 else (f"F{f}-",)
    return [d for d in comps if d["asset_id"].startswith(pre)]


def place_floor(f, ffe, C, masters, info, comps, conn, hidden_coll, rack_master):
    """Place every non-computer device of level f. Returns the floor log."""
    env = Env(f, ffe, C)
    log = {"placed": 0, "by_type": {}, "unplaced": {}, "devices": {}, "superseded_proxies": [], "connections_bound": 0}
    taken = []
    devs = [d for d in _level_devices(comps, f) if d["asset_type"] not in SKIP_TYPES]

    def inst(name, key, M, dev, extra):
        e = bpy.data.objects.new(name, None)
        e.instance_type = "COLLECTION"
        e.instance_collection = masters[key]
        e.empty_display_size = 0.05
        e.matrix_world = M
        e["eu_device_id"] = dev["asset_id"] if dev else extra.pop("eu_device_id")
        e["eu_asset_type"] = dev["asset_type"] if dev else extra.pop("eu_asset_type")
        e["eu_vendor_model"] = info[key]["display"]
        e["eu_vendor_key"] = key
        e["eu_simulation"] = "sandbox only: no live building or network system is connected"
        for k, v in extra.items():
            e[k] = v if isinstance(v, (int, float, str)) else json.dumps(v)
        C["equipment"].objects.link(e)
        taken.append(master_box(masters[key], M))
        return e

    # ---- IDF rack (F1-F6): one AR3100 at the builders' rack position; vendor gear in its 19-in rails
    rack_types = {"access_switch", "patch_panel", "fiber_panel", "rack_ups", "av_controller", "av_dsp", "pdu"}
    if f <= 6 and any(d["asset_type"] in rack_types for d in devs):
        fy = RACK_FRONT_Y_FT.get(f, 63.0)
        cx = 45.0
        Mr = Matrix.Translation((cx * FT, fy * FT, ffe * FT))
        e = bpy.data.objects.new(f"F{f:02d}_EL_IDF_RACK", None)
        e.instance_type = "COLLECTION"
        e.instance_collection = rack_master
        e.matrix_world = Mr
        e["eu_device_id"] = f"F{f}-ICT-RACK-AR3100"
        e["eu_asset_type"] = "rack_enclosure"
        e["eu_registry"] = "proposed_not_registered (realises the builders' IT rack F{0}; front face Y{1})".format(f, fy)
        C["equipment"].objects.link(e)
        rbb = master_box(rack_master, Mr)
        log["rack"] = {"model": "APC NetShelter SX AR3100", "front_y_ft": fy, "centre_x_ft": cx,
                       "registry_data_rack_ft": [45.0, 62.8]}
        # the floor's old rack-face proxies (F4-F6 "*_device_N" slabs) are superseded by the vendor gear
        for o in list(C["equipment"].objects):
            if o.type == "MESH" and "_device_" in o.name and not o.get("eu_device_id"):
                bb = _wbox(o)
                if 42.25 * FT < bb[0].x and bb[1].x < 49.75 * FT and bb[0].y > 60.25 * FT and bb[1].y < 72 * FT:
                    C["equipment"].objects.unlink(o)
                    hidden_coll.objects.link(o)
                    log["superseded_proxies"].append(o.name)
        env.support = [o for o in env.support if o.name not in log["superseded_proxies"]]
        env.obst_boxes = [_wbox(o) for o in env.walls + env.support]
        used = {k: list(v) for k, v in RACK_U.items()}
        pdu_x = [cx * FT - 0.255, cx * FT + 0.255 - 0.056]
        for d in [d for d in devs if d["asset_type"] in rack_types]:
            t = d["asset_type"]
            key, _, mount = TYPE_MODEL[t]
            rec, n = conn.record(d["asset_id"])
            if t == "pdu":
                x0 = pdu_x.pop(0)
                M = Matrix.Translation((x0 + 0.028, fy * FT + 1.070 - 0.09, ffe * FT + 0.10))
                pos = "rear vertical channel"
            else:
                u = used[t].pop(0)
                M = Matrix.Translation((cx * FT - 0.2413, fy * FT + 0.050, ffe * FT + (RACK_RAIL_Z0_MM + (u - 1) * 44.45) * MM))
                pos = f"U{u}"
            inst(f"F{f:02d}_EL_{d['asset_id']}", key, M, d, {"eu_rack_position": pos, "eu_connections": rec,
                                                             "eu_registry_position_ft": d["position_ft"]})
            log["placed"] += 1
            log["connections_bound"] += 1 if n else 0
            log["by_type"][t] = log["by_type"].get(t, 0) + 1
            log["devices"][d["asset_id"]] = {"model": key, "mount": "rack " + pos, "connections": n}
        taken.append(rbb)
        env.support.append(e)
        env.obst_boxes.append(rbb)
    # ---- everything else, mounted on its surface
    order = {"electrical_panel": 0, "fire_alarm_control_panel": 0, "access_controller": 1, "bas_controller": 1}
    placedM = {}
    for d in sorted([d for d in devs if d["asset_type"] not in rack_types],
                    key=lambda d: (1 if "::" in d["asset_id"] else 0, order.get(d["asset_type"], 5), d["asset_id"])):
        t = d["asset_type"]
        if t not in TYPE_MODEL:
            log["unplaced"][d["asset_id"]] = f"no vendor model registered for type {t}"
            continue
        key, _, mount = TYPE_MODEL[t]
        if mount == "wall_shelf":
            mount = "wall"
        parent = d["asset_id"].rsplit("::", 1)[0] if "::" in d["asset_id"] else None
        M = None
        if parent in placedM and mount == "plate":
            M, l2 = mount_beside(env, placedM[parent], masters[key], taken, d)
        if M is None:
            M, l2 = mount_device(env, d, key, mount, masters[key], taken)
        if M is not None and "::" not in d["asset_id"]:
            placedM[d["asset_id"]] = (M, TYPE_MODEL[t][2], l2)
        if M is None:
            log["unplaced"][d["asset_id"]] = l2
            continue
        if l2.get("mount_surface_fallback") and TYPE_MODEL[t][2] == "ceiling":
            # open roof: the ceiling device hangs from a wall bracket (bracket representative), clear of the wall
            r_ = max(info[key]["env_mm"][0], info[key]["env_mm"][1]) / 2000.0
            M = M @ Matrix.Translation((0, -(r_ + 0.05), 0))
            l2["bracket"] = "wall bracket, representative (open roof deck has no ceiling)"
        if TYPE_MODEL[t][2] == "wall_shelf":       # camera on its included wall bracket: sits on a 50 mm shelf off the wall
            M = M @ Matrix.Translation((0, -0.082 - 0.05, -0.0845))
        rec, n = conn.record(d["asset_id"])
        extra = {"eu_mount_log": l2, "eu_connections": rec, "eu_registry_position_ft": d["position_ft"]}
        if t == "camera" and d.get("aim_vector"):
            extra["eu_aim_vector"] = d["aim_vector"]
            extra["eu_optics"] = d.get("optics", {})
        inst(f"F{f:02d}_EL_{d['asset_id'].replace('::', '__')}", key, M, d, extra)
        log["placed"] += 1
        log["connections_bound"] += 1 if n else 0
        log["by_type"][t] = log["by_type"].get(t, 0) + 1
        log["devices"][d["asset_id"]] = {"model": key, "mount": l2.get("mount_surface"), "connections": n,
                                         "slide_mm": l2.get("slide_along_wall_mm", 0)}
    # ---- Sentrol 1078 at each access-reader door (proposed_not_registered)
    log["door_contacts"] = place_door_contacts(f, ffe, C, masters, devs, inst)
    return log


def place_door_contacts(f, ffe, C, masters, devs, inst):
    out = []
    doors = [o for o in C["shell"].all_objects if o.type == "MESH" and "door" in o.name.lower()
             and "handle" not in o.name.lower()]
    for d in [d for d in devs if d["asset_type"] == "access_reader"]:
        p = Vector(d["position_ft"][:2]) * FT
        best = None
        for o in doors:
            bb = _wbox(o)
            c = Vector(((bb[0].x + bb[1].x) / 2, (bb[0].y + bb[1].y) / 2))
            ext = bb[1] - bb[0]
            if max(ext.x, ext.y) < 2.4 * FT or (bb[1].z - bb[0].z) < 6.0 * FT:
                continue
            dist = (c - p).length
            if dist < 6.0 * FT and (best is None or dist < best[0]):
                best = (dist, o, bb)
        if best is None:
            out.append({"reader": d["asset_id"], "status": "no door leaf within 6 ft"})
            continue
        _, o, bb = best
        ext = bb[1] - bb[0]
        along_x = ext.x >= ext.y
        top = bb[1].z
        qm = None
        lint = [x for x in C["shell"].all_objects if x.type == "MESH" and x.name.startswith(o.name.split("::")[0])
                and "lintel" in x.name]
        if "open" in o.name and lint:
            # door modelled swung open: the contact goes in the lintel (head) at the latch jamb; the magnet in the
            # leaf's top edge at its free (latch) end
            lb = _wbox(lint[0])
            lx = (lb[1] - lb[0]).x >= (lb[1] - lb[0]).y
            if lx:
                hinge_lo = abs(bb[0].x - lb[0].x) < abs(bb[1].x - lb[1].x)
                latch = lb[1].x - 0.075 if hinge_lo else lb[0].x + 0.075
                q = Vector((latch, (lb[0].y + lb[1].y) / 2, lb[0].z))
                fy = bb[1].y if abs(bb[1].y - lb[1].y) > abs(bb[0].y - lb[0].y) else bb[0].y
                qm = Vector(((bb[0].x + bb[1].x) / 2, fy - math.copysign(0.075, fy - lb[0].y), top))
            else:
                hinge_lo = abs(bb[0].y - lb[0].y) < abs(bb[1].y - lb[1].y)
                latch = lb[1].y - 0.075 if hinge_lo else lb[0].y + 0.075
                q = Vector(((lb[0].x + lb[1].x) / 2, latch, lb[0].z))
                fx = bb[1].x if abs(bb[1].x - lb[1].x) > abs(bb[0].x - lb[0].x) else bb[0].x
                qm = Vector((fx - math.copysign(0.075, fx - lb[0].x), (bb[0].y + bb[1].y) / 2, top))
            top = lb[0].z
        elif along_x:
            latch = bb[0].x if abs(p.x - bb[0].x) < abs(p.x - bb[1].x) else bb[1].x
            s = 1 if latch == bb[0].x else -1
            q = Vector((latch + s * 0.075, (bb[0].y + bb[1].y) / 2, top))
        else:
            latch = bb[0].y if abs(p.y - bb[0].y) < abs(p.y - bb[1].y) else bb[1].y
            s = 1 if latch == bb[0].y else -1
            q = Vector(((bb[0].x + bb[1].x) / 2, latch + s * 0.075, top))
        flip = Matrix.Rotation(math.pi, 4, "X")
        cid = d["asset_id"].replace("SEC-READER", "SEC-DPS")
        extra = {"eu_registry": "proposed_not_registered", "eu_door": o.name, "eu_reader": d["asset_id"],
                 "eu_wiring": ("sandbox: 2-wire to the access controller's door-position input of the reader's OSDP "
                               "channel; closed loop = door closed (13 mm operate gap per datasheet)"),
                 "eu_device_id": cid, "eu_asset_type": "door_position_switch"}
        inst(f"F{f:02d}_EL_{cid}", "sentrol-1078", Matrix.Translation(q + Vector((0, 0, 0.0005))) @ flip, None, dict(extra))
        extra2 = dict(extra, eu_device_id=cid + "-MAGNET", eu_asset_type="door_position_magnet")
        mq = qm if qm is not None else q - Vector((0, 0, 0.0005))
        if qm is not None:
            extra2["eu_note"] = "door is modelled open: the magnet rides in the leaf's top edge and meets the contact when it closes"
        inst(f"F{f:02d}_EL_{cid}_MAGNET", "sentrol-1078-magnet", Matrix.Translation(mq) @ flip, None, extra2)
        out.append({"reader": d["asset_id"], "contact": cid, "door": o.name, "head_jamb_aff_ft": round(top / FT - ffe, 3)})
    return out


def mount_beside(env, parent, coll, taken, dev):
    """A device's own jack/outlet goes on the same surface right beside it (wall: along the wall; ceiling: face down)."""
    PM, pmount, plog = parent
    log = {"registry_position_ft": dev["position_ft"], "beside_parent": True}
    if pmount in ("ceiling",):
        base = PM.translation
        for k in range(1, 30):
            for sgn in (1, -1):
                q = base + Vector((sgn * (0.12 + 0.06 * k), 0, 0))
                M = Matrix.Translation(q) @ Matrix.Rotation(math.radians(-90), 4, "X")
                bb = master_box(coll, M)
                if any(_overlap(bb, t, 0.002) for t in taken):
                    continue
                log["mount_surface"] = "ceiling beside its device"
                log["mounted_aff_ft"] = round(q.z / FT - env.ffe, 3)
                return M, log
        return None, log
    if pmount in ("wall", "wall_shelf", "plate"):
        R = PM.to_3x3()
        along = R @ Vector((1, 0, 0))
        base = PM.translation.copy()
        z_target = (env.ffe + 1.5) * FT if base.z / FT - env.ffe < 3 else base.z
        for k in range(1, 40):
            for sgn in (1, -1):
                q = Vector((base.x, base.y, z_target)) + along * sgn * (0.09 + 0.06 * k)
                M = Matrix.Translation(q) @ Matrix.Rotation(math.atan2(along.y, along.x), 4, "Z")
                bb = master_box(coll, M)
                if any(_overlap(bb, t, 0.002) for t in taken):
                    continue
                hit = env.collides(bb)
                if hit is not None and hit not in env.support:
                    # touching its own wall is expected; reject only a different wall it would cut into
                    if not _overlap(bb, _wbox(hit), 0.012):
                        pass
                    else:
                        continue
                log["mount_surface"] = plog.get("mount_surface", "wall") + " (beside its device)"
                log["mounted_aff_ft"] = round(q.z / FT - env.ffe, 3)
                return M, log
    return None, log


def wall_blocked(env, bb, nrm, own, mount):
    """True if a wall-mounted device would cut into geometry. Elements coplanar with the mounting face (glazing,
    trims, a second wall skin) are allowed when the device only touches them (<= 12 mm along the wall normal);
    plates may sit behind furniture."""
    ax = 0 if abs(nrm.x) > abs(nrm.y) else 1
    for o, ob in zip(env.walls + env.support, env.obst_boxes):
        if o is own or not _overlap(bb, ob, 0.004):
            continue
        if mount == "plate" and o in env.support:
            continue
        depth = min(bb[1][ax], ob[1][ax]) - max(bb[0][ax], ob[0][ax])
        if depth <= 0.012:
            continue
        return True
    return False

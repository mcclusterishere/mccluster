"""python -m unittest discover -s tests -v   (E2E test runs only when US_E2E_VIDEO points at a take)."""
import json, math, os, socket, subprocess, sys, tempfile, threading, time, unittest, urllib.request, wave, struct

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from us import cfg as C, visemes as V  # noqa: E402


def tone_wav(path, seconds=1.0, sr=16000):
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        frames = b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * 220 * i / sr) * (0.5 + 0.5 * math.sin(2 * math.pi * 3 * i / sr))))
                          for i in range(int(seconds * sr)))
        w.writeframes(frames)


class Config(unittest.TestCase):
    def setUp(self):
        self.c = C.load()

    def test_default_is_poc420_commercial(self):
        j = C.resolve(self.c)
        self.assertEqual((j["preset"], j["track"], j["width"], j["height"]), ("poc-420", "commercial", 746, 420))
        s = j["settings"]
        self.assertEqual((s["fps"], s["crf"], s["engine"]), (24, 28, "eevee"))

    def test_preset_sizes_even(self):
        sizes = {p: (C.resolve(self.c, p)["width"], C.resolve(self.c, p)["height"]) for p in self.c["presets"]}
        self.assertEqual(sizes, {"poc-420": (746, 420), "480p": (854, 480), "720p": (1280, 720), "1080p": (1920, 1080)})

    def test_mini_yaml_matches_pyyaml(self):
        try:
            import yaml
        except ImportError:
            self.skipTest("PyYAML not installed")
        text = open(C.DEFAULT_CONFIG, encoding="utf-8").read()
        self.assertEqual(C.mini_yaml(text), yaml.safe_load(text))

    def test_commercial_refuses_research_tools(self):
        for slot, tool in (("character", "prim3-hitman"), ("face_recon", "3ddfa-v3"), ("face_recon", "smirk"),
                           ("face_recon", "mica"), ("video_model", "facefusion")):
            with self.assertRaises(C.TrackRefused, msg=tool):
                C.resolve(self.c, track="commercial", overrides={slot: tool})
            C.resolve(self.c, track="research", overrides={slot: tool})

    def test_unverified_license_is_research_only(self):
        self.c["tools"]["mpfb2"]["license_verified"] = False
        with self.assertRaises(C.TrackRefused):
            C.resolve(self.c, track="commercial", overrides={"character": "mpfb2"})

    def test_unknown_tool_refused(self):
        with self.assertRaises(C.TrackRefused):
            C.resolve(self.c, overrides={"face_recon": "mystery-model"})


class Visemes(unittest.TestCase):
    def test_energy_fallback_schema(self):
        with tempfile.TemporaryDirectory() as d:
            w = os.path.join(d, "a.wav"); tone_wav(w, 1.0)
            doc = V.make(w, 24, os.path.join(d, "v.json"), tool="energy", n_frames=24)
            self.assertEqual(len(doc["frames"]), 24)
            self.assertTrue(all(0 <= f["open"] <= 1 for f in doc["frames"]))
            self.assertGreater(max(f["open"] for f in doc["frames"]), 0.3)

    def test_rhubarb_shapes_cover_all(self):
        self.assertEqual(set(V.SHAPES), set("ABCDEFGHX"))

    def test_rhubarb_if_installed(self):
        rb = V.find_rhubarb()
        if not rb:
            self.skipTest("Rhubarb not installed")
        with tempfile.TemporaryDirectory() as d:
            w = os.path.join(d, "a.wav"); tone_wav(w, 1.0)
            doc = V.make(w, 24, os.path.join(d, "v.json"), tool="rhubarb", n_frames=24)
            self.assertEqual(doc["tool"], "rhubarb")
            self.assertEqual(len(doc["frames"]), 24)


class Capture(unittest.TestCase):
    def test_upload_roundtrip(self):
        with tempfile.TemporaryDirectory() as d:
            script = os.path.join(d, "s.txt")
            open(script, "w").write("line one\nline two\n")
            s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
            env = dict(os.environ)
            p = subprocess.Popen([sys.executable, "-m", "us.capture_server", "--script", script, "--http", "--bind", "127.0.0.1", "--port", str(port)],
                                 cwd=HERE, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                base = "http://127.0.0.1:%d" % port
                for _ in range(50):
                    try:
                        lines = json.load(urllib.request.urlopen(base + "/script.json"))["lines"]; break
                    except OSError:
                        time.sleep(0.1)
                self.assertEqual(lines, ["line one", "line two"])
                self.assertIn(b"getUserMedia", urllib.request.urlopen(base + "/").read())
                req = urllib.request.Request(base + "/upload", data=b"\x1aE\xdf\xa3fake-webm", headers={"Content-Type": "video/webm"}, method="POST")
                take = json.load(urllib.request.urlopen(req))["take"]
                saved = os.path.join(HERE, "takes", take)
                self.assertEqual(open(saved, "rb").read(), b"\x1aE\xdf\xa3fake-webm")
                os.remove(saved)
            finally:
                p.terminate(); p.wait(5)


@unittest.skipUnless(os.environ.get("US_E2E_VIDEO"), "set US_E2E_VIDEO to a take to run the end-to-end render")
class EndToEnd(unittest.TestCase):
    def test_render_both_tracks(self):
        from us import run
        for track in ("commercial", "research"):
            with tempfile.TemporaryDirectory() as d:
                m = run.main(["--video", os.environ["US_E2E_VIDEO"], "--seconds", "1", "--engine", "workbench", "--track", track, "--out", d])
                self.assertEqual(m["track"], track)
                self.assertEqual(m["release_allowed"], track == "commercial")
                self.assertTrue(os.path.getsize(m["output"]) > 1000)
                self.assertEqual(m["size"], [746, 420])


if __name__ == "__main__":
    unittest.main()

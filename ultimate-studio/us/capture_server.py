"""Script reader + face-box capture server (stdlib only, offline, LAN).

    python -m us.capture_server --script scripts/demo.txt [--port 8443] [--http] [--lan]

Phones need HTTPS for camera and microphone, so it serves HTTPS with a self-signed certificate made by Claude's
tls_selfsigned.py (one-time browser warning). --http serves plain HTTP for this PC's own browser (localhost is a
secure origin). It listens on 127.0.0.1 only; pass --lan (or --bind 0.0.0.0) to let phones on the
LAN reach it. Takes are saved to takes/<timestamp>.<webm|mp4> byte for byte; "Render" runs us.run on the take.
"""
import argparse, json, os, socket, ssl, subprocess, sys, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(HERE, "web")
MAX_UPLOAD = 400 * 1024 * 1024
JOBS = {}


def lan_addresses():
    addrs = {"127.0.0.1", "localhost"}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        addrs.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(addrs)


class H(BaseHTTPRequestHandler):
    script_lines = []
    takes = os.path.join(HERE, "takes")
    script_path = None
    preset = None
    track = None

    def _send(self, code, body, ctype="application/json"):
        b = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, fmt, *a):
        sys.stderr.write("[capture] " + fmt % a + "\n")

    def do_GET(self):
        p = self.path.split("?")[0]
        if p in ("/", "/reader"):
            return self._send(200, open(os.path.join(WEB, "reader.html"), "rb").read(), "text/html; charset=utf-8")
        if p == "/script.json":
            return self._send(200, json.dumps({"lines": self.script_lines}))
        if p.startswith("/job/"):
            return self._send(200, json.dumps(JOBS.get(p[5:], {"state": "unknown"})))
        return self._send(404, '{"error":"not found"}')

    def do_POST(self):
        p = self.path.split("?")[0]
        n = int(self.headers.get("Content-Length") or 0)
        if p == "/upload":
            if n <= 0 or n > MAX_UPLOAD:
                return self._send(413, '{"error":"empty or too large"}')
            ctype = self.headers.get("Content-Type", "")
            ext = ".mp4" if "mp4" in ctype else ".webm"
            os.makedirs(self.takes, exist_ok=True)
            name = time.strftime("take-%Y%m%d-%H%M%S") + ext
            path = os.path.join(self.takes, name)
            left = n
            with open(path, "wb") as fh:
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    fh.write(chunk)
                    left -= len(chunk)
            return self._send(200, json.dumps({"take": name, "bytes": n - left}))
        if p == "/render":
            body = json.loads(self.rfile.read(n) or b"{}")
            name = os.path.basename(body.get("take", ""))
            path = os.path.join(self.takes, name)
            if not name or not os.path.isfile(path):
                return self._send(404, '{"error":"no such take"}')
            jid = name.rsplit(".", 1)[0]
            JOBS[jid] = {"state": "running"}
            cmd = [sys.executable, "-m", "us.run", "--video", path]
            if self.script_path:
                cmd += ["--script", self.script_path]
            if self.preset:
                cmd += ["--preset", self.preset]
            if self.track:
                cmd += ["--track", self.track]

            def work():
                r = subprocess.run(cmd, cwd=HERE, capture_output=True, text=True, errors="replace")
                last = (r.stdout.strip().splitlines() or [""])[-1]
                JOBS[jid] = {"state": "done" if r.returncode == 0 else "failed", "result": last, "error": r.stderr[-600:] if r.returncode else ""}
            threading.Thread(target=work, daemon=True).start()
            return self._send(202, json.dumps({"job": jid}))
        return self._send(404, '{"error":"not found"}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--script", required=True)
    ap.add_argument("--port", type=int, default=8443)
    ap.add_argument("--http", action="store_true", help="plain HTTP (only for this PC's own browser on localhost)")
    ap.add_argument("--lan", action="store_true", help="explicit opt-in: listen on all interfaces (0.0.0.0) so phones can reach it; default is 127.0.0.1 only")
    ap.add_argument("--bind", default=None, help="address to listen on (default 127.0.0.1, or 0.0.0.0 with --lan)")
    ap.add_argument("--preset")
    ap.add_argument("--track")
    a = ap.parse_args()
    if a.bind is None:
        a.bind = "0.0.0.0" if a.lan else "127.0.0.1"
    H.script_lines = [l.strip() for l in open(a.script, encoding="utf-8") if l.strip()]
    H.script_path, H.preset, H.track = os.path.abspath(a.script), a.preset, a.track
    srv = ThreadingHTTPServer((a.bind, a.port), H)
    scheme = "http"
    if not a.http:
        sys.path.insert(0, HERE)
        from us import tls_selfsigned
        tls_dir = os.path.join(HERE, ".tls")
        cert, key = tls_selfsigned.ensure(tls_dir, lan_addresses())
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        scheme = "https"
    for ad in (lan_addresses() if a.bind in ("0.0.0.0", "::") else ["localhost"]):
        print("reader: %s://%s:%d/" % (scheme, ad, a.port))
    srv.serve_forever()


if __name__ == "__main__":
    main()

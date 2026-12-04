"""Ultimate Studio: actor room, director's review and private reaction processing for one production, on this PC.

    python -I room_server.py <production dir> [--actor-port 8443] [--director-port 8480]

Two listeners, no cloud:
  * actors   https://<this PC's LAN address>:8443/a/<invite>   phones on the same network (self-signed certificate)
  * director http://127.0.0.1:8480/director  and  /review         this PC only (the listener binds loopback)
Director routes are also refused on the actor listener unless the request comes from this PC.

Everything the room records or decides is saved in the production folder under studio/ (never a temp cache):
  studio/room.json                 invites and consent records
  studio/takes/<take>/             source tracks exactly as uploaded (read-only), review proxies, manifest.json
  studio/selections.json           reaction selections: actor, take, cue, target shot, source range, consent scope
  studio/reactions/<selection>.json  face curves from the local worker, with tracking gaps
  studio/reactions.json            which selection each shot uses (active) and which are kept to compare
  studio/jobs/<job>.json           what ran, on which device and worker, and where the result landed
"""
import base64, hashlib, http.server, json, mimetypes, os, queue, re, secrets, shutil, socket, ssl, stat, subprocess, sys
import threading, time, traceback, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
PROD_TOOLS = os.path.dirname(HERE)
WEB = os.path.join(HERE, "web")
sys.path.insert(0, HERE)
import tls_selfsigned  # noqa: E402

LOCAL = os.environ.get("LOCALAPPDATA", os.path.expanduser("~"))
FFMPEG = os.environ.get("STUDIO_FFMPEG") or os.path.join(LOCAL, "Temp", "mccluster-lyrics-runtime-v1", "bin", "ffmpeg.exe")
BLENDER = os.environ.get("STUDIO_BLENDER") or r"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"
STUDIO_PY = os.environ.get("STUDIO_PYTHON") or os.path.join(LOCAL, "McCluster", "StudioPython", "Scripts", "python.exe")
FACE_MODEL = os.environ.get("STUDIO_FACE_MODEL") or os.path.join(LOCAL, "McCluster", "StudioModels", "face-landmarker", "face_landmarker.task")
FPS = 24
MAX_CHUNK = 8 << 20
DROP_SECONDS = 6.0
WORKER_ID = "prime-studio-face-worker/1"


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def jload(path, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        return default


def jsave(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=1, ensure_ascii=False)
    os.replace(tmp, path)


def lan_addresses():
    found = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))   # no packet is sent; this only picks the outbound interface
        found.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(info[4][0])
    except OSError:
        pass
    return sorted(a for a in found if not a.startswith("127.") and not a.startswith("169.254."))


class Room:
    """All room state behind one lock; long polls wait on the condition."""

    def __init__(self, prod):
        self.prod = os.path.abspath(prod)
        self.studio = os.path.join(self.prod, "studio")
        os.makedirs(os.path.join(self.studio, "takes"), exist_ok=True)
        self.episode = jload(os.path.join(self.prod, "episode.json"), {})
        self.timeline = jload(os.path.join(self.prod, "timeline.json"), {"shots": [], "lines": {}})
        self.lock = threading.RLock()
        self.cv = threading.Condition(self.lock)
        self.t0 = time.monotonic()
        self.seq = 0
        self.room_path = os.path.join(self.studio, "room.json")
        self.doc = jload(self.room_path, {"schema": "mccluster-studio-room/1", "invites": {}, "consents": []})
        self.participants = {}       # pid -> {...}
        self.signals = {}            # pid -> [(seq, from, data)]
        self.script = self.build_script()
        self.state = {"cue": 0, "paused": True, "countdown_at": None, "take": None}
        self.takes = {}              # take id -> live take record (also saved as manifest)
        self.jobs = queue.Queue()
        self.job_docs = {}
        threading.Thread(target=self.job_loop, daemon=True).start()
        threading.Thread(target=self.watchdog, daemon=True).start()
        for tid in sorted(os.listdir(os.path.join(self.studio, "takes"))):
            m = jload(os.path.join(self.studio, "takes", tid, "manifest.json"), None)
            if m:
                self.takes[tid] = m

    # ------------------------------------------------------------ clock, script, state

    def clock(self):
        return int((time.monotonic() - self.t0) * 1000)

    def build_script(self):
        """The shared script: every shot as a cue, dialogue lines with their speaker. Director-controlled, no timing."""
        ep, tl = self.episode, self.timeline
        lines = {l["id"]: l for l in ep.get("lines", [])}
        cast = {c["id"]: c.get("name", c["id"]) for c in ep.get("cast", [])}
        out = []
        for s in ep.get("shots", []):
            if s.get("line"):
                l = lines[s["line"]]
                out.append({"i": len(out), "shot": s["id"], "kind": "line", "speaker": l["speaker"], "name": cast.get(l["speaker"], l["speaker"]),
                            "text": l["text"], "cue": l.get("cue"), "line": l["id"]})
            else:
                out.append({"i": len(out), "shot": s["id"], "kind": "action", "text": s.get("note", ""), "cue": (s.get("reaction") or {}).get("cue")})
        return out

    def bump(self):
        self.seq += 1
        self.cv.notify_all()

    def public_state(self):
        ps = []
        for pid, p in self.participants.items():
            ps.append({"pid": pid, "role": p["role"], "actor": p.get("actor"), "name": p.get("name"), "online": time.time() - p["seen"] < DROP_SECONDS,
                       "consent": p.get("consent"), "recording": sorted(p.get("recording", []))})
        take = self.state["take"]
        t = self.takes.get(take) if take else None
        return {"seq": self.seq, "clock": self.clock(), "cue": self.state["cue"], "paused": self.state["paused"],
                "countdown_at": self.state["countdown_at"], "take": ({"id": take, "state": t["state"]} if t else None),
                "participants": ps, "script_len": len(self.script)}

    def save_room(self):
        jsave(self.room_path, self.doc)

    # ------------------------------------------------------------ invites, join, consent

    def invite(self, actor):
        if actor not in {c["id"] for c in self.episode.get("cast", [])}:
            raise ValueError("unknown actor")
        token = base64.urlsafe_b64encode(secrets.token_bytes(12)).decode().rstrip("=")
        with self.lock:
            self.doc["invites"][token] = {"actor": actor, "created": now_iso()}
            self.save_room()
        return token

    def join(self, token, name, role="actor"):
        with self.lock:
            if role == "actor":
                inv = self.doc["invites"].get(token)
                if not inv:
                    raise PermissionError("This invite is not valid. Ask the director for a new link.")
                actor = inv["actor"]
                # one live seat per invite: a rejoin (reload, dropped Wi-Fi) takes the seat back
                for pid, p in list(self.participants.items()):
                    if p.get("token") == token:
                        del self.participants[pid]
            else:
                actor = None
            pid = secrets.token_hex(8)
            self.participants[pid] = {"role": role, "actor": actor, "token": token, "name": name, "seen": time.time(), "recording": set(),
                                      "consent": self.current_consent(actor) if actor else None}
            self.signals[pid] = []
            self.bump()
            return pid, actor

    def current_consent(self, actor):
        recs = [c for c in self.doc["consents"] if c["actor"] == actor]
        if not recs or recs[-1].get("withdrawn"):
            return None
        c = recs[-1]
        return {"id": c["id"], "name": c["name"], "scope": c["scope"], "at": c["at"]}

    def consent(self, pid, name, agree, scope):
        with self.lock:
            p = self.participants.get(pid)
            if not p or p["role"] != "actor":
                raise PermissionError("not an actor in this room")
            if (agree or "").strip().upper() != "AGREE" or not (name or "").strip():
                raise ValueError("Type your name and AGREE to consent.")
            scope = {k: bool(scope.get(k)) for k in ("camera", "mic", "face_tracking", "episode_use")}
            if not (scope["camera"] or scope["mic"]):
                raise ValueError("Choose at least camera or microphone.")
            rec = {"id": "c_" + secrets.token_hex(6), "actor": p["actor"], "name": name.strip(), "scope": scope, "at": now_iso(),
                   "statement": "Recorded on this PC only, for this production. Review by the director; face tracking only of ranges the director selects and only if face_tracking is true; nothing is uploaded to a cloud service. You can stop any capture and withdraw at any time."}
            self.doc["consents"].append(rec)
            self.save_room()
            p["consent"] = self.current_consent(p["actor"])
            p["name"] = name.strip()
            self.bump()
            return p["consent"]

    def withdraw(self, pid):
        with self.lock:
            p = self.participants.get(pid)
            if not p or p["role"] != "actor":
                raise PermissionError("not an actor in this room")
            self.doc["consents"].append({"id": "c_" + secrets.token_hex(6), "actor": p["actor"], "name": p.get("name"), "withdrawn": True, "at": now_iso()})
            self.save_room()
            p["consent"] = None
            self.signals.setdefault(pid, []).append((self.seq + 1, "room", {"type": "stop", "reason": "consent withdrawn"}))
            self.bump()

    def consent_withdrawn_after(self, actor, consent_id):
        seen = False
        for c in self.doc["consents"]:
            if c.get("id") == consent_id:
                seen = True
            elif seen and c["actor"] == actor and c.get("withdrawn"):
                return True
        return False

    # ------------------------------------------------------------ polling and signaling

    def poll(self, pid, since, wait=4.0):
        # the poll is the heartbeat: a phone that stops polling for DROP_SECONDS is a drop, so a poll never waits
        # longer than that and "seen" is only refreshed when the phone actually asks
        end = time.time() + wait
        with self.cv:
            p = self.participants.get(pid)
            if p:
                p["seen"] = time.time()
            while True:
                p = self.participants.get(pid)
                if not p:
                    raise PermissionError("left the room")
                sig = [s for s in self.signals.get(pid, []) if s[0] > since]
                if self.seq > since or sig:
                    self.signals[pid] = [s for s in self.signals.get(pid, []) if s[0] > since]
                    return {"state": self.public_state(), "signals": [{"from": f, "data": d} for _, f, d in sig]}
                left = end - time.time()
                if left <= 0:
                    return {"state": self.public_state(), "signals": []}
                self.cv.wait(min(left, 2.0))

    def signal(self, pid, to, data):
        with self.lock:
            if pid not in self.participants or to not in self.participants:
                raise PermissionError("unknown peer")
            self.seq += 1
            self.signals.setdefault(to, []).append((self.seq, pid, data))
            self.cv.notify_all()

    # ------------------------------------------------------------ director controls

    def cue(self, action, index=None):
        with self.lock:
            st = self.state
            if action == "goto" and index is not None:
                st["cue"] = max(0, min(len(self.script) - 1, int(index)))
            elif action == "next":
                st["cue"] = min(len(self.script) - 1, st["cue"] + 1)
            elif action == "prev":
                st["cue"] = max(0, st["cue"] - 1)
            elif action == "pause":
                st["paused"] = True
                st["countdown_at"] = None
            elif action == "resume":
                st["paused"] = False
            elif action == "restart":
                st["cue"] = 0
                st["paused"] = True
                st["countdown_at"] = None
            elif action == "countdown":
                st["countdown_at"] = self.clock() + 3000
                st["paused"] = False
            else:
                raise ValueError("unknown cue action")
            self.log_event({"type": "cue", "action": action, "cue": st["cue"], "paused": st["paused"], "countdown_at": st["countdown_at"]})
            self.bump()

    def log_event(self, ev):
        take = self.state["take"]
        if take and self.takes.get(take, {}).get("state") in ("armed", "rolling"):
            ev = dict(ev, t=self.clock())
            self.takes[take].setdefault("events", []).append(ev)

    def arm(self):
        with self.lock:
            cur = self.state["take"]
            if cur and self.takes[cur]["state"] in ("armed", "rolling"):
                raise ValueError("A take is already armed.")
            n = len(self.takes) + 1
            tid = "t%03d_%s" % (n, time.strftime("%H%M%S"))
            expected = {p["actor"]: p["consent"] for p in self.participants.values()
                        if p["role"] == "actor" and p.get("consent") and time.time() - p["seen"] < DROP_SECONDS}
            if not expected:
                raise ValueError("No actor has joined and consented yet.")
            take = {"schema": "mccluster-studio-take/1", "id": tid, "episode": self.episode.get("id"), "state": "armed", "armed_at": now_iso(),
                    "armed_clock": self.clock(), "expected": expected, "tracks": {}, "events": [], "drops": [], "device": socket.gethostname()}
            self.takes[tid] = take
            self.state["take"] = tid
            os.makedirs(self.take_dir(tid), exist_ok=True)
            self.save_take(tid)
            self.bump()
            return tid

    def cut(self):
        with self.lock:
            tid = self.state["take"]
            if not tid or self.takes[tid]["state"] not in ("armed", "rolling"):
                raise ValueError("No take is rolling.")
            t = self.takes[tid]
            t["state"] = "stopping"
            t["cut_clock"] = self.clock()
            self.log_event({"type": "cut"})
            for pid, p in self.participants.items():
                if p["role"] == "actor":
                    self.seq += 1
                    self.signals.setdefault(pid, []).append((self.seq, "room", {"type": "stop", "take": tid, "reason": "director cut"}))
            self.bump()
        threading.Timer(12.0, self.settle, args=(tid,)).start()
        return tid

    # ------------------------------------------------------------ recording

    def take_dir(self, tid):
        if not re.fullmatch(r"t\d{3}_\d{6}", tid or ""):
            raise ValueError("bad take id")
        return os.path.join(self.studio, "takes", tid)

    def save_take(self, tid):
        t = dict(self.takes[tid])
        jsave(os.path.join(self.take_dir(tid), "manifest.json"), t)

    def rec_start(self, pid, tid, track, mime, t_start):
        with self.lock:
            p = self.participants.get(pid)
            t = self.takes.get(tid)
            if not p or p["role"] != "actor":
                raise PermissionError("not an actor")
            if not t or t["state"] not in ("armed", "rolling"):
                raise ValueError("The director has not armed a take.")
            c = p.get("consent")
            if not c:
                raise PermissionError("Consent is required before capture.")
            if track not in ("video", "audio") or not c["scope"]["camera" if track == "video" else "mic"]:
                raise PermissionError("This track is outside your consent.")
            key = "%s_%s" % (p["actor"], track)
            t["tracks"][key] = {"actor": p["actor"], "track": track, "mime": mime, "t_start": int(t_start), "chunks": {}, "bytes": 0,
                                "final": None, "consent": c, "started_at": now_iso(), "status": "recording"}
            t["state"] = "rolling"
            p["recording"].add(track)
            self.log_event({"type": "rec_start", "actor": p["actor"], "track": track})
            os.makedirs(os.path.join(self.take_dir(tid), "parts", key), exist_ok=True)
            self.save_take(tid)
            self.bump()

    def chunk(self, pid, tid, track, seq, data):
        with self.lock:
            p = self.participants.get(pid)
            t = self.takes.get(tid)
            if not p or not t:
                raise PermissionError("unknown take or participant")
            key = "%s_%s" % (p["actor"], track)
            tr = t["tracks"].get(key)
            if not tr or tr["final"] is not None:
                raise ValueError("track is not recording")
            path = os.path.join(self.take_dir(tid), "parts", key, "%06d.bin" % int(seq))
        with open(path, "wb") as fh:
            fh.write(data)
        with self.lock:
            tr["chunks"][str(int(seq))] = len(data)
            tr["bytes"] += len(data)

    def rec_final(self, pid, tid, track, chunks, t_end, reason):
        with self.lock:
            p = self.participants.get(pid)
            t = self.takes.get(tid)
            if not p or not t:
                raise PermissionError("unknown take or participant")
            key = "%s_%s" % (p["actor"], track)
            tr = t["tracks"].get(key)
            if not tr:
                raise ValueError("track never started")
            tr["final"] = {"chunks": int(chunks), "t_end": int(t_end), "reason": reason or "", "at": now_iso()}
            p["recording"].discard(track)
            self.log_event({"type": "rec_stop", "actor": p["actor"], "track": track, "reason": reason})
            self.save_take(tid)
            self.bump()
        threading.Thread(target=self.finish_track, args=(tid, key), daemon=True).start()

    def finish_track(self, tid, key):
        """Join the uploaded chunks into the source track (kept read-only, never re-encoded) and make review proxies."""
        with self.lock:
            t = self.takes[tid]
            tr = t["tracks"][key]
            have = sorted(int(k) for k in tr["chunks"])
            want = tr["final"]["chunks"]
            problems = []
            if want == 0 or not have:
                problems.append("no media arrived")
            missing = sorted(set(range(want)) - set(have))
            if missing:
                problems.append("%d of %d chunks missing" % (len(missing), want))
            if tr["final"]["reason"] in ("error", "dropped"):
                problems.append("recorder ended with %s" % tr["final"]["reason"])
        d = self.take_dir(tid)
        ext = ".mp4" if "mp4" in (tr["mime"] or "") else (".m4a" if tr["track"] == "audio" and "mp4" in (tr["mime"] or "") else ".webm")
        src = os.path.join(d, "source_%s%s" % (key, ext))
        if have and not missing:
            with open(src, "wb") as out:
                for i in range(want):
                    with open(os.path.join(d, "parts", key, "%06d.bin" % i), "rb") as fh:
                        shutil.copyfileobj(fh, out)
            os.chmod(src, stat.S_IREAD)
            shutil.rmtree(os.path.join(d, "parts", key), ignore_errors=True)
        proxy, dur = None, None
        if os.path.exists(src):
            try:
                if tr["track"] == "video":
                    proxy = os.path.join(d, "proxy_%s.mp4" % tr["actor"])
                    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-fflags", "+genpts", "-i", src, "-an",
                                    "-vf", "fps=%d,scale=480:-2" % FPS, "-c:v", "libx264", "-preset", "veryfast", "-g", "1",
                                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", proxy], check=True, timeout=600)
                else:
                    proxy = os.path.join(d, "audio_%s.wav" % tr["actor"])
                    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "48000", proxy],
                                   check=True, timeout=600)
                dur = probe_seconds(proxy)
            except Exception as ex:
                problems.append("could not decode the track: %s" % ex)
        else:
            problems.append("source track not assembled")
        with self.lock:
            tr["source"] = os.path.basename(src) if os.path.exists(src) else None
            tr["source_sha256"] = sha256(src) if os.path.exists(src) else None
            tr["proxy"] = os.path.basename(proxy) if proxy and os.path.exists(proxy) else None
            tr["seconds"] = dur
            tr["problems"] = problems
            tr["status"] = "complete" if not problems else "incomplete"
            self.evaluate(tid)
            self.save_take(tid)
            self.bump()

    def settle(self, tid):
        """After a cut: anything still open or never started is incomplete, and the take gets its verdict."""
        with self.lock:
            t = self.takes[tid]
            for key, tr in t["tracks"].items():
                if tr["final"] is None:
                    tr["status"] = "incomplete"
                    tr.setdefault("problems", []).append("the phone never finished uploading this track")
            self.evaluate(tid, final=True)
            self.save_take(tid)
            self.bump()

    def evaluate(self, tid, final=False):
        t = self.takes[tid]
        reasons = []
        for actor, c in t["expected"].items():
            for track, needed in (("video", c["scope"]["camera"]), ("audio", c["scope"]["mic"])):
                if not needed:
                    continue
                tr = t["tracks"].get("%s_%s" % (actor, track))
                if not tr:
                    reasons.append("%s: no %s track was recorded" % (actor, track))
                elif tr["status"] != "complete":
                    reasons.append("%s %s: %s" % (actor, track, "; ".join(tr.get("problems") or ["still uploading"])))
        for d in t.get("drops", []):
            reasons.append("%s dropped from the room at %.1f s" % (d["actor"], (d["t"] - t["armed_clock"]) / 1000))
        pending = any(tr["status"] == "recording" for tr in t["tracks"].values())
        if t["state"] in ("stopping", "complete", "incomplete") and (final or not pending):
            t["state"] = "complete" if not reasons else "incomplete"
        t["incomplete_reasons"] = reasons

    def watchdog(self):
        while True:
            time.sleep(1.0)
            with self.lock:
                tid = self.state["take"]
                t = self.takes.get(tid) if tid else None
                if t and t["state"] in ("armed", "rolling"):
                    for p in self.participants.values():
                        if p["role"] == "actor" and p["actor"] in t["expected"] and time.time() - p["seen"] > DROP_SECONDS:
                            if not any(d["actor"] == p["actor"] for d in t["drops"]):
                                t["drops"].append({"actor": p["actor"], "t": self.clock()})
                                self.log_event({"type": "drop", "actor": p["actor"]})
                                self.save_take(tid)
                                self.bump()

    # ------------------------------------------------------------ review: takes and selections

    def take_summary(self, tid):
        t = self.takes[tid]
        starts = [tr["t_start"] for tr in t["tracks"].values()]
        t0 = min(starts) if starts else t.get("armed_clock", 0)
        tracks = {}
        for key, tr in t["tracks"].items():
            tracks[key] = {"actor": tr["actor"], "track": tr["track"], "status": tr["status"], "problems": tr.get("problems", []),
                           "proxy": tr.get("proxy"), "seconds": tr.get("seconds"), "offset": (tr["t_start"] - t0) / 1000.0,
                           "source": tr.get("source"), "consent": tr["consent"]}
        events = [dict(e, at=(e["t"] - t0) / 1000.0) for e in t.get("events", [])]
        return {"id": tid, "state": t["state"], "incomplete_reasons": t.get("incomplete_reasons", []), "tracks": tracks, "events": events,
                "armed_at": t.get("armed_at"), "device": t.get("device"), "t0": t0}

    def selections(self):
        return jload(os.path.join(self.studio, "selections.json"), {"schema": "mccluster-reaction-selections/1", "items": []})

    def save_selection(self, body):
        tid = body["take"]
        if tid not in self.takes:
            raise ValueError("unknown take")
        summ = self.take_summary(tid)
        actor = body["actor"]
        vt = summ["tracks"].get("%s_video" % actor)
        if not vt or vt["status"] != "complete":
            raise ValueError("%s has no complete camera track in this take; an incomplete take cannot be selected." % actor)
        a, b = float(body["in"]), float(body["out"])
        if not (b - a >= 0.25):
            raise ValueError("Mark an out point after the in point.")
        shot = body.get("shot")
        if shot not in {s["id"] for s in self.episode.get("shots", [])}:
            raise ValueError("choose a target shot")
        doc = self.selections()
        sel = {"id": "sel_" + secrets.token_hex(4), "take": tid, "actor": actor, "cue": body.get("cue"), "shot": shot,
               "in": round(a, 3), "out": round(b, 3), "frames": int(round((b - a) * FPS)),
               "source_range": {"file": vt["source"], "in": round(a - vt["offset"], 3), "out": round(b - vt["offset"], 3)},
               "source_take_id": tid, "consent_id": vt["consent"]["id"], "consent_scope": vt["consent"]["scope"],
               "status": "draft", "created": now_iso(), "note": body.get("note", "")}
        doc["items"].append(sel)
        jsave(os.path.join(self.studio, "selections.json"), doc)
        return sel

    def update_selection(self, sid, status):
        doc = self.selections()
        for s in doc["items"]:
            if s["id"] == sid:
                if status not in ("approved", "draft", "rejected"):
                    raise ValueError("bad status")
                s["status"] = status
                s[status + "_at"] = now_iso()
                jsave(os.path.join(self.studio, "selections.json"), doc)
                return s
        raise KeyError("no such selection")

    def selection(self, sid):
        for s in self.selections()["items"]:
            if s["id"] == sid:
                return s
        raise KeyError("no such selection")

    # ------------------------------------------------------------ jobs (one at a time: the GPU and CPU are shared)

    def submit(self, kind, args):
        jid = "job_%s_%s" % (time.strftime("%H%M%S"), secrets.token_hex(3))
        doc = {"schema": "mccluster-studio-job/1", "id": jid, "kind": kind, "args": args, "status": "queued", "queued_at": now_iso(),
               "device": socket.gethostname(), "worker": WORKER_ID if kind == "face" else "prime-blender-local", "log": []}
        self.job_docs[jid] = doc
        jsave(os.path.join(self.studio, "jobs", jid + ".json"), doc)
        self.jobs.put(jid)
        return doc

    def job_loop(self):
        while True:
            jid = self.jobs.get()
            doc = self.job_docs[jid]
            doc["status"] = "running"
            doc["started_at"] = now_iso()
            t0 = time.time()
            try:
                fn = {"face": self.run_face, "reaction": self.run_reaction, "rerender": self.run_rerender}[doc["kind"]]
                doc["result"] = fn(doc)
                doc["status"] = "done"
            except Exception as ex:
                doc["status"] = "failed"
                doc["error"] = str(ex)
                doc["log"].append(traceback.format_exc()[-2000:])
            doc["finished_at"] = now_iso()
            doc["seconds"] = round(time.time() - t0, 1)
            jsave(os.path.join(self.studio, "jobs", jid + ".json"), doc)

    def run_face(self, doc):
        sel = self.selection(doc["args"]["selection"])
        if sel["status"] != "approved":
            raise PermissionError("Approve the selection before processing it.")
        if not sel["consent_scope"].get("face_tracking"):
            raise PermissionError("%s did not consent to face tracking; this range cannot be processed." % sel["actor"])
        if self.consent_withdrawn_after(sel["actor"], sel["consent_id"]):
            raise PermissionError("%s withdrew consent after this take; it cannot be processed." % sel["actor"])
        src = os.path.join(self.take_dir(sel["take"]), sel["source_range"]["file"])
        out = os.path.join(self.studio, "reactions", sel["id"] + ".json")
        work = os.path.join(self.studio, "work", sel["id"])
        cmd = [STUDIO_PY, "-I", os.path.join(HERE, "reaction_worker.py"), src, str(sel["source_range"]["in"]), str(sel["source_range"]["out"]),
               FACE_MODEL, out, "--work", work, "--selection", sel["id"], "--actor", sel["actor"], "--ffmpeg", FFMPEG]
        doc["log"].append(" ".join(cmd))
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
        doc["log"].append((p.stdout or "")[-1500:] + (p.stderr or "")[-1500:])
        if p.returncode != 0:
            raise RuntimeError("face worker failed: " + (p.stderr or p.stdout)[-400:])
        res = json.loads(p.stdout.strip().splitlines()[-1])
        res["curves"] = os.path.relpath(out, self.prod)
        return res

    def run_reaction(self, doc):
        """apply | compare | remove a processed selection on its target shot, then sync the .blend's NLA tracks."""
        op, sid = doc["args"]["op"], doc["args"]["selection"]
        sel = self.selection(sid)
        curves = os.path.join(self.studio, "reactions", sid + ".json")
        if op != "remove" and not os.path.exists(curves):
            raise ValueError("Process the selection first.")
        rpath = os.path.join(self.studio, "reactions.json")
        rx = jload(rpath, {"schema": "mccluster-reactions/1", "shots": {}})
        entry = rx["shots"].setdefault(sel["shot"], {"active": None, "items": {}})
        if op in ("apply", "compare"):
            meta = jload(curves, {})
            entry["items"][sid] = {"actor": sel["actor"], "take": sel["take"], "cue": sel.get("cue"), "curves": os.path.relpath(curves, self.prod).replace("\\", "/"),
                                   "source_range": sel["source_range"], "consent_scope": sel["consent_scope"], "gaps": meta.get("gaps", []),
                                   "place_offset": 0.0}
            if op == "apply" or not entry["active"]:
                entry["active"] = sid
        elif op == "remove":
            entry["items"].pop(sid, None)
            if entry["active"] == sid:
                entry["active"] = next(iter(entry["items"]), None)
        else:
            raise ValueError("op must be apply, compare or remove")
        jsave(rpath, rx)
        return self.blender(doc, ["sync", sel["shot"]])

    def run_rerender(self, doc):
        return self.blender(doc, ["rerender", doc["args"]["shot"], doc["args"].get("quality", "final")])

    def blender(self, doc, args):
        blend = os.path.join(self.prod, "blend", "%s.blend" % self.episode.get("id"))
        if not os.path.exists(blend):
            raise FileNotFoundError("no editable .blend yet: %s" % blend)
        cmd = [BLENDER, "-b", blend, "--factory-startup", "--python-exit-code", "3", "--python", os.path.join(HERE, "reaction_ops.py"), "--", self.prod] + args
        doc["log"].append(" ".join(cmd))
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=7200)
        lines = [l for l in (p.stdout or "").splitlines() if l.startswith("STUDIO_")]
        doc["log"].append("\n".join(lines[-40:]) + (p.stderr or "")[-1000:])
        if p.returncode != 0:
            raise RuntimeError("Blender step failed: " + "\n".join(lines[-5:]) + (p.stderr or "")[-300:])
        res = [json.loads(l[len("STUDIO_RESULT "):]) for l in lines if l.startswith("STUDIO_RESULT ")]
        return res[-1] if res else {"lines": lines[-10:]}


def probe_seconds(path):
    p = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True)
    m = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", p.stderr)
    return round(int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)), 3) if m else None


# ---------------------------------------------------------------- HTTP

PAGES = {"/director": "director.html", "/review": "review.html"}
STATIC = {"room.css", "common.js", "actor.js", "director.js", "review.js"}
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
       "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


def make_handler(room, actor_listener):
    class H(http.server.BaseHTTPRequestHandler):
        server_version = "McClusterStudioRoom/1"
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *a):
            if "/api/poll" not in (self.path or "") and "/api/chunk" not in (self.path or ""):
                sys.stderr.write("[room] %s %s\n" % (self.address_string(), fmt % a))

        def local(self):
            return self.client_address[0] in ("127.0.0.1", "::1")

        def send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
            if isinstance(body, (dict, list)):
                body = json.dumps(body).encode()
            elif isinstance(body, str):
                body = body.encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Permissions-Policy", "camera=(self), microphone=(self)")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def err(self, code, msg):
            self.send(code, {"error": msg})

        def body(self, limit=1 << 20):
            n = int(self.headers.get("Content-Length") or 0)
            if n > limit:
                raise ValueError("request too large")
            return self.rfile.read(n) if n else b""

        def jbody(self):
            raw = self.body()
            return json.loads(raw or b"{}")

        def file(self, path, ctype=None):
            ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
            size = os.path.getsize(path)
            rng = self.headers.get("Range")
            if rng and rng.startswith("bytes="):
                a, _, b = rng[6:].partition("-")
                a = int(a or 0)
                b = int(b) if b else size - 1
                b = min(b, size - 1)
                if a > b:
                    self.send_response(416); self.send_header("Content-Range", "bytes */%d" % size); self.end_headers(); return
                self.send_response(206)
                self.send_header("Content-Range", "bytes %d-%d/%d" % (a, b, size))
                length = b - a + 1
            else:
                a, length = 0, size
                self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            with open(path, "rb") as fh:
                fh.seek(a)
                left = length
                while left > 0:
                    buf = fh.read(min(1 << 16, left))
                    if not buf:
                        break
                    self.wfile.write(buf)
                    left -= len(buf)

        def director_only(self):
            if not self.local():
                self.err(403, "The director's pages open only on this PC.")
                return False
            return True

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            try:
                u = urllib.parse.urlsplit(self.path)
                q = dict(urllib.parse.parse_qsl(u.query))
                path = u.path
                if path == "/" and not actor_listener:
                    return self.send(302, b"", extra={"Location": "/director"})
                if path.startswith("/a/"):
                    return self.file(os.path.join(WEB, "actor.html"), "text/html; charset=utf-8")
                if path in PAGES:
                    if not self.director_only():
                        return
                    return self.file(os.path.join(WEB, PAGES[path]), "text/html; charset=utf-8")
                if path.startswith("/s/") and path[3:] in STATIC:
                    return self.file(os.path.join(WEB, path[3:]))
                if path == "/api/clock":
                    return self.send(200, {"t": room.clock()})
                if path == "/api/poll":
                    return self.send(200, room.poll(q["pid"], int(q.get("since", 0))))
                if path == "/api/script":
                    return self.send(200, {"script": room.script, "episode": room.episode.get("id"), "title": room.episode.get("title")})
                # ---- director only below
                if not self.director_only():
                    return
                if path == "/api/info":
                    return self.send(200, {"lan": lan_addresses(), "actor_port": ARGS["actor_port"], "fingerprint": ARGS["fingerprint"],
                                           "device": socket.gethostname(), "production": room.prod, "episode": room.episode.get("id"),
                                           "cast": [{"id": c["id"], "name": c["name"]} for c in room.episode.get("cast", [])],
                                           "shots": [{"id": s["id"], "camera": s["camera"], "note": s.get("note", ""), "reaction": s.get("reaction")} for s in room.episode.get("shots", [])],
                                           "cues": room.episode.get("cues", []),
                                           "invites": [{"token": k, "actor": v["actor"], "created": v["created"]} for k, v in room.doc["invites"].items()]})
                if path == "/api/takes":
                    with room.lock:
                        return self.send(200, {"takes": [room.take_summary(t) for t in sorted(room.takes)]})
                if path == "/api/selections":
                    return self.send(200, {"selections": room.selections()["items"],
                                           "reactions": jload(os.path.join(room.studio, "reactions.json"), {"shots": {}})})
                if path.startswith("/api/job/"):
                    jid = path.rsplit("/", 1)[1]
                    doc = room.job_docs.get(jid) or jload(os.path.join(room.studio, "jobs", re.sub(r"[^\w]", "", jid) + ".json"), None)
                    return self.send(200 if doc else 404, doc or {"error": "no such job"})
                if path == "/api/jobs":
                    return self.send(200, {"jobs": sorted(room.job_docs.values(), key=lambda d: d["queued_at"])[-20:]})
                m = re.fullmatch(r"/media/(t\d{3}_\d{6})/((?:proxy|audio)_[a-z]+\.(?:mp4|wav))", path)
                if m:
                    f = os.path.join(room.take_dir(m.group(1)), m.group(2))
                    return self.file(f) if os.path.exists(f) else self.err(404, "not found")
                m = re.fullmatch(r"/episode/(renders/[\w.-]+\.mp4|renders/shots/final/[\w.-]+\.mp4)", path)
                if m:
                    f = os.path.join(room.prod, *m.group(1).split("/"))
                    return self.file(f) if os.path.exists(f) else self.err(404, "not found")
                return self.err(404, "not found")
            except PermissionError as ex:
                return self.err(403, str(ex))
            except (KeyError, ValueError) as ex:
                return self.err(400, str(ex))
            except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
                return
            except Exception as ex:
                traceback.print_exc()
                return self.err(500, str(ex))

        def do_POST(self):
            try:
                u = urllib.parse.urlsplit(self.path)
                q = dict(urllib.parse.parse_qsl(u.query))
                path = u.path
                if path == "/api/chunk":
                    data = self.body(MAX_CHUNK)
                    room.chunk(q["pid"], q["take"], q["track"], int(q["seq"]), data)
                    return self.send(200, {"ok": True})
                b = self.jbody()
                if path == "/api/join":
                    if b.get("role") == "director":
                        if not self.director_only():
                            return
                        pid, actor = room.join(None, "Director", role="director")
                    else:
                        pid, actor = room.join(b.get("token"), b.get("name") or "")
                    return self.send(200, {"pid": pid, "actor": actor, "consent": room.current_consent(actor) if actor else None,
                                           "script": room.script, "clock": room.clock(), "title": room.episode.get("title")})
                if path == "/api/consent":
                    return self.send(200, {"consent": room.consent(b["pid"], b.get("name"), b.get("agree"), b.get("scope") or {})})
                if path == "/api/consent/withdraw":
                    room.withdraw(b["pid"])
                    return self.send(200, {"ok": True})
                if path == "/api/signal":
                    room.signal(b["pid"], b["to"], b["data"])
                    return self.send(200, {"ok": True})
                if path == "/api/rec/start":
                    room.rec_start(b["pid"], b["take"], b["track"], b.get("mime", ""), b["t_start"])
                    return self.send(200, {"ok": True})
                if path == "/api/rec/final":
                    room.rec_final(b["pid"], b["take"], b["track"], b["chunks"], b.get("t_end", room.clock()), b.get("reason"))
                    return self.send(200, {"ok": True})
                # ---- director only below
                if not self.director_only():
                    return
                if path == "/api/invite":
                    tok = room.invite(b["actor"])
                    return self.send(200, {"token": tok, "urls": ["https://%s:%d/a/%s" % (ip, ARGS["actor_port"], tok) for ip in lan_addresses()]})
                if path == "/api/cue":
                    room.cue(b["action"], b.get("index"))
                    return self.send(200, {"ok": True})
                if path == "/api/take/arm":
                    return self.send(200, {"take": room.arm()})
                if path == "/api/take/cut":
                    return self.send(200, {"take": room.cut()})
                if path == "/api/selection":
                    return self.send(200, {"selection": room.save_selection(b)})
                if path == "/api/selection/status":
                    return self.send(200, {"selection": room.update_selection(b["id"], b["status"])})
                if path == "/api/process":
                    return self.send(200, room.submit("face", {"selection": b["selection"]}))
                if path == "/api/reaction":
                    return self.send(200, room.submit("reaction", {"selection": b["selection"], "op": b["op"]}))
                if path == "/api/rerender":
                    if b.get("shot") not in {s["id"] for s in room.episode.get("shots", [])}:
                        raise ValueError("unknown shot")
                    return self.send(200, room.submit("rerender", {"shot": b["shot"], "quality": b.get("quality", "final")}))
                return self.err(404, "not found")
            except PermissionError as ex:
                return self.err(403, str(ex))
            except (KeyError, ValueError, json.JSONDecodeError) as ex:
                return self.err(400, str(ex))
            except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
                return
            except Exception as ex:
                traceback.print_exc()
                return self.err(500, str(ex))

    return H


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


ARGS = {}


def main():
    argv = sys.argv[1:]
    prod = argv[0]
    opt = lambda n, d: argv[argv.index(n) + 1] if n in argv else d
    ARGS["actor_port"] = int(opt("--actor-port", 8443))
    ARGS["director_port"] = int(opt("--director-port", 8480))
    room = Room(prod)
    hosts = lan_addresses() + ["127.0.0.1", "localhost", socket.gethostname()]
    cert, key = tls_selfsigned.ensure(os.path.join(LOCAL, "McCluster", "StudioRoom", "tls"), hosts)
    ARGS["fingerprint"] = tls_selfsigned.fingerprint(cert)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)
    actors = Server(("0.0.0.0", ARGS["actor_port"]), make_handler(room, True))
    # the TLS handshake runs in each connection's own thread, so one slow phone never blocks the others
    actors.socket = ctx.wrap_socket(actors.socket, server_side=True, do_handshake_on_connect=False)
    director = Server(("127.0.0.1", ARGS["director_port"]), make_handler(room, False))
    threading.Thread(target=actors.serve_forever, daemon=True).start()
    print(json.dumps({"room": "ready", "director": "http://127.0.0.1:%d/director" % ARGS["director_port"],
                      "actors": ["https://%s:%d/a/<invite>" % (ip, ARGS["actor_port"]) for ip in lan_addresses()],
                      "production": room.prod, "cert_sha256": ARGS["fingerprint"]}), flush=True)
    try:
        director.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

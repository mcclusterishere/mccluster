/* Live — RTMPS / WHIP Restream Broadcaster & Room Directory.
   Shared by Control (#create:live) and standalone live.html. Zero hardcoded host literals. */
(function (root) {
  "use strict";
  root.CR = root.CR || {};

  var PRESETS = [
    { key: "youtube", label: "YouTube Live", url: "rtmps://a.rtmp.youtube.com/live2" },
    { key: "twitch", label: "Twitch", url: "rtmps://live.twitch.tv/app" },
    { key: "facebook", label: "Facebook Live", url: "rtmps://live-api-s.facebook.com:443/rtmp/" },
    { key: "kick", label: "Kick", url: "rtmps://fa723fc1b171.global-contribute.live-video.net/app/" },
    { key: "custom", label: "Custom RTMPS / RTMP", url: "" }
  ];
  var DRAFTS_KEY = "mcc.live.restream_drafts.v1";

  function loadDrafts() {
    try {
      var list = JSON.parse(root.localStorage.getItem(DRAFTS_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  }
  function saveDrafts(list) {
    try { root.localStorage.setItem(DRAFTS_KEY, JSON.stringify(list || [])); } catch (_) {}
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var S = {
    request: null,
    rerender: null,
    mountEl: null,
    tab: "studio",
    loaded: false,
    loading: false,
    busy: false,
    msg: "",
    msgKind: "",
    eligibility: null,
    categories: [],
    missions: [],
    music: [],
    form: { title: "", roomKind: "home", category: "build", missionId: "", musicId: "" },
    session: null,
    whipUrl: "",
    rtmps: null,
    showKey: false,
    outputs: [],
    drafts: loadDrafts(),
    outForm: { label: "YouTube Live", url: "rtmps://a.rtmp.youtube.com/live2", streamKey: "" },
    directory: [],
    camStream: null,
    camSource: "camera",
    pc: null,
    whipResource: "",
    onAir: false,
    heartbeatId: 0,
    watchPc: null,
    watchSessionId: ""
  };

  function defaultRequest(path, opts) {
    opts = opts || {};
    var apiBase = (root.MCC_SITE && root.MCC_SITE.api) || "";
    var headers = Object.assign({}, opts.headers || {});
    var body = opts.body;
    if (body && typeof body !== "string" && !headers["content-type"]) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(body);
    }
    var run = root.MCC && root.MCC.authFetch
      ? root.MCC.authFetch(apiBase + path, { method: opts.method || "GET", headers: headers, body: body })
      : fetch(apiBase + path, { method: opts.method || "GET", headers: headers, body: body });
    return run.then(function (res) {
      return res.text().then(function (raw) {
        var json;
        try { json = raw ? JSON.parse(raw) : {}; } catch (_) { json = { error: raw || ("HTTP " + res.status) }; }
        if (!res.ok) throw Object.assign(new Error(json.error || ("Request failed (" + res.status + ")")), { status: res.status });
        return json;
      });
    });
  }

  function req(path, opts) {
    return (S.request || defaultRequest)(path, opts);
  }

  function redraw() {
    if (S.mountEl) {
      S.mountEl.innerHTML = render();
      bind(S.mountEl);
      syncVideo();
      return;
    }
    if (S.rerender) S.rerender();
  }

  function say(text, kind) {
    S.msg = text || "";
    S.msgKind = kind || "";
    redraw();
  }

  function ensureLoaded() {
    if (S.loading || S.loaded) return Promise.resolve();
    S.loading = true;
    return refreshAll().then(function () {
      S.loaded = true;
    }).catch(function () {}).then(function () {
      S.loading = false;
      redraw();
    });
  }

  function refreshAll() {
    return Promise.all([
      req("/v1/mnet/live/eligibility").catch(function (err) { return { error: err.message }; }),
      req("/v1/mnet/live/options").catch(function () { return null; }),
      req("/v1/mnet/live/directory").catch(function () { return { sessions: [] }; })
    ]).then(function (res) {
      S.eligibility = res[0];
      if (res[1]) {
        S.categories = res[1].categories || [];
        S.missions = res[1].missions || [];
        S.music = res[1].music || [];
        if (res[1].eligibility) S.eligibility = res[1].eligibility;
      }
      S.directory = (res[2] && res[2].sessions) || [];
      redraw();
    });
  }

  function copyText(text, label) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { say("Copied " + label + ".", "ok"); })
        .catch(function () { say("Select and copy " + label + " manually.", ""); });
    } else {
      say("Select and copy " + label + " manually.", "");
    }
  }

  function stopCamera() {
    if (S.camStream) {
      S.camStream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
      S.camStream = null;
    }
  }

  function startPreview(kind) {
    stopCamera();
    S.camSource = kind || "camera";
    var getStream = S.camSource === "screen" && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia
      ? navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      : navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
    return getStream.then(function (stream) {
      S.camStream = stream;
      say(S.camSource === "screen" ? "Screen capture ready for WHIP publish." : "Camera and mic ready for WHIP publish.", "ok");
    }).catch(function (err) {
      say("Capture unavailable: " + (err && err.message || "Permission denied"), "err");
    });
  }

  function negotiateWhip(pc, url) {
    return pc.createOffer().then(function (offer) {
      return pc.setLocalDescription(offer).then(function () {
        return fetch(url, { method: "POST", headers: { "content-type": "application/sdp" }, body: offer.sdp });
      });
    }).then(function (res) {
      if (!res.ok) throw new Error("WHIP ingest refused (" + res.status + ")");
      var loc = res.headers.get("location");
      return res.text().then(function (sdp) {
        return pc.setRemoteDescription({ type: "answer", sdp: sdp }).then(function () {
          return loc ? new URL(loc, url).toString() : "";
        });
      });
    });
  }

  function stopBroadcastClient() {
    if (S.heartbeatId) { clearInterval(S.heartbeatId); S.heartbeatId = 0; }
    if (S.whipResource) { fetch(S.whipResource, { method: "DELETE" }).catch(function () {}); S.whipResource = ""; }
    if (S.pc) { try { S.pc.close(); } catch (_) {} S.pc = null; }
  }

  function createSession() {
    if (S.busy) return;
    if (!S.form.title.trim()) { say("Enter a broadcast title first.", "err"); return; }
    S.busy = true; say("Creating Cloudflare Stream live input…", "");
    var payload = {
      title: S.form.title.trim(),
      room_kind: S.form.roomKind,
      category_key: S.form.category
    };
    if (S.form.roomKind === "mission" && S.form.missionId) payload.action_mission_id = S.form.missionId;
    if (S.form.musicId) payload.music_object_id = S.form.musicId;
    req("/v1/mnet/live", { method: "POST", body: payload }).then(function (data) {
      S.session = data.session;
      S.whipUrl = data.whip_url || "";
      S.rtmps = data.rtmps || null;
      S.onAir = false;
      S.outputs = [];
      return syncDraftOutputs().then(function () {
        return loadSessionOutputs();
      }).then(function () {
        say("Live input created. Copy RTMPS details into OBS/encoder or publish directly from browser WHIP.", "ok");
      });
    }).catch(function (err) {
      say(err.message || "Could not start live session.", "err");
    }).then(function () { S.busy = false; redraw(); });
  }

  function loadSessionOutputs() {
    if (!S.session) return Promise.resolve();
    return req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/outputs")
      .then(function (data) { S.outputs = (data && data.outputs) || []; })
      .catch(function () {});
  }

  function syncDraftOutputs() {
    if (!S.session || !S.drafts.length) return Promise.resolve();
    var enabledDrafts = S.drafts.filter(function (d) { return d.enabled !== false && d.url && d.streamKey; });
    return enabledDrafts.reduce(function (p, d) {
      return p.then(function () {
        return req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/outputs", {
          method: "POST",
          body: { url: d.url, stream_key: d.streamKey, enabled: true }
        }).catch(function () {});
      });
    }, Promise.resolve());
  }

  function publishFromBrowser() {
    if (!S.session || !S.whipUrl) { say("Create a live session first.", "err"); return; }
    var ensure = S.camStream ? Promise.resolve() : startPreview(S.camSource);
    ensure.then(function () {
      if (!S.camStream) return;
      stopBroadcastClient();
      var pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      S.camStream.getTracks().forEach(function (t) { pc.addTrack(t, S.camStream); });
      S.pc = pc;
      return negotiateWhip(pc, S.whipUrl).then(function (resUrl) {
        S.whipResource = resUrl;
        return goOnAir();
      });
    }).catch(function (err) {
      say(err && err.message || "WHIP publish failed.", "err");
    });
  }

  function goOnAir() {
    if (!S.session) return Promise.resolve();
    return req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/on-air", { method: "POST", body: {} })
      .then(function () {
        S.onAir = true;
        if (S.heartbeatId) clearInterval(S.heartbeatId);
        S.heartbeatId = setInterval(function () {
          if (!S.session || !S.onAir) return;
          req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/heartbeat", { method: "POST", body: {} }).catch(function () {});
        }, 25000);
        say("You are ON AIR across the Live directory and active Restream outputs.", "ok");
        return refreshAll();
      });
  }

  function endBroadcast() {
    if (!S.session) return;
    S.busy = true; redraw();
    stopBroadcastClient();
    req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/end", { method: "POST", body: {} })
      .then(function () {
        S.session = null; S.whipUrl = ""; S.rtmps = null; S.onAir = false; S.outputs = [];
        say("Broadcast ended and live ingest destroyed.", "");
        return refreshAll();
      }).catch(function (err) {
        say(err.message || "Could not end broadcast.", "err");
      }).then(function () { S.busy = false; redraw(); });
  }

  function addRestreamDestination() {
    var url = S.outForm.url.trim();
    var streamKey = S.outForm.streamKey.trim();
    var label = (S.outForm.label || "Custom RTMP").trim();
    if (!/^rtmps?:\/\//i.test(url)) { say("Enter an rtmps:// or rtmp:// ingest URL.", "err"); return; }
    if (!streamKey) { say("Enter the destination stream key.", "err"); return; }
    if (S.session) {
      S.busy = true; redraw();
      req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/outputs", {
        method: "POST",
        body: { url: url, stream_key: streamKey, enabled: true }
      }).then(function () {
        S.outForm.streamKey = "";
        return loadSessionOutputs();
      }).then(function () {
        say("Restream destination connected to live input.", "ok");
      }).catch(function (err) {
        say(err.message || "Could not add Restream output.", "err");
      }).then(function () { S.busy = false; redraw(); });
      return;
    }
    S.drafts.push({ id: "draft_" + Date.now(), label: label, url: url, streamKey: streamKey, enabled: true });
    saveDrafts(S.drafts);
    S.outForm.streamKey = "";
    say("Saved Restream preset locally; it attaches automatically when you start Live.", "ok");
  }

  function toggleOutput(uid, enabled) {
    if (S.session) {
      req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/outputs/" + encodeURIComponent(uid), {
        method: "PUT", body: { enabled: enabled }
      }).then(loadSessionOutputs).then(function () { redraw(); })
        .catch(function (err) { say(err.message || "Could not update destination.", "err"); });
    } else {
      S.drafts = S.drafts.map(function (d) { return d.id === uid ? Object.assign({}, d, { enabled: enabled }) : d; });
      saveDrafts(S.drafts);
      redraw();
    }
  }

  function removeOutput(uid) {
    if (S.session) {
      req("/v1/mnet/live/" + encodeURIComponent(S.session.id) + "/outputs/" + encodeURIComponent(uid), { method: "DELETE" })
        .then(loadSessionOutputs).then(function () { say("Destination removed.", ""); })
        .catch(function (err) { say(err.message || "Could not remove destination.", "err"); });
    } else {
      S.drafts = S.drafts.filter(function (d) { return d.id !== uid; });
      saveDrafts(S.drafts);
      redraw();
    }
  }

  function watchRoom(sessId) {
    var room = S.directory.find(function (r) { return r.id === sessId; });
    if (!room || !room.whep_url) return;
    if (S.watchPc) { try { S.watchPc.close(); } catch (_) {} S.watchPc = null; }
    S.watchSessionId = sessId;
    req("/v1/mnet/live/" + encodeURIComponent(sessId) + "/watch", { method: "POST", body: {} }).catch(function () {});
    var pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.addTransceiver("audio", { direction: "recvonly" });
    pc.ontrack = function (ev) {
      var v = document.getElementById("lsWatchVideo");
      if (v && ev.streams && ev.streams[0]) { v.srcObject = ev.streams[0]; v.play().catch(function () {}); }
    };
    S.watchPc = pc;
    negotiateWhip(pc, room.whep_url).then(function () {
      say("Connected to room: " + (room.title || sessId), "ok");
    }).catch(function (err) {
      say(err.message || "Room stream could not connect.", "err");
    });
  }

  /* Both the Studio and Restream tabs show this, so it lives outside either renderer. */
  function streamOffWarning() {
    var el = S.eligibility || {};
    return el.enabled === false
      ? '<div class="ls-status ls-status--err">Live streaming is currently switched off on the API Worker (CF_ACCOUNT_ID / CF_STREAM_TOKEN secrets are unset). Camera/screen preview and saving Restream presets still work locally.</div>'
      : "";
  }

  function renderStudioTab() {
    var el = S.eligibility || {};
    var streamWarn = streamOffWarning();
    var cats = S.categories.length ? S.categories : [
      { key: "build", label: "Build" }, { key: "music", label: "Music" },
      { key: "learn", label: "Learn" }, { key: "field", label: "Field" }, { key: "forum", label: "Forum" }
    ];
    var allowed = Array.isArray(el.allowed_categories) && el.allowed_categories.length ? new Set(el.allowed_categories) : null;
    var catOptions = cats.filter(function (c) { return !allowed || allowed.has(c.key); });
    if (catOptions.length && !catOptions.some(function (c) { return c.key === S.form.category; })) S.form.category = catOptions[0].key;
    var rtmpsBlock = S.session ? (
      S.rtmps ? (
        '<div class="ls-card">' +
          '<h3>Encoder / OBS RTMPS Ingest</h3>' +
          '<p class="ls-muted">Paste into OBS Studio, Restream, or hardware encoders to push RTMP/RTMPS while fan-out runs server-side.</p>' +
          '<div class="ls-field"><span>RTMPS Server URL</span><div class="ls-secret"><div class="ls-code">' + esc(S.rtmps.url) + '</div><button class="ls-btn" type="button" data-ls-copy="' + esc(S.rtmps.url) + '" data-ls-copy-label="RTMPS URL">Copy</button></div></div>' +
          '<div class="ls-field"><span>Stream Key</span><div class="ls-secret"><div class="ls-code">' + (S.showKey ? esc(S.rtmps.stream_key) : "••••••••••••••••••••") + '</div><div class="ls-actions"><button class="ls-btn" type="button" data-ls-toggle-key>' + (S.showKey ? "Hide" : "Reveal") + '</button><button class="ls-btn" type="button" data-ls-copy="' + esc(S.rtmps.stream_key) + '" data-ls-copy-label="Stream Key">Copy</button></div></div></div>' +
        '</div>'
      ) : '<div class="ls-status">Session created (WHIP active); RTMPS ingest URL not returned by upstream Stream response.</div>'
    ) : "";

    return streamWarn + '<div class="ls-grid ls-grid--two">' +
      '<section class="ls-card">' +
        '<h2>Stage &amp; Camera / Screen Capture</h2>' +
        '<div class="ls-stage"><video id="lsCamVideo" playsinline muted autoplay></video>' +
          (S.camStream ? "" : '<div class="ls-stage__empty">Start camera or screen capture to preview, or use OBS RTMPS keys once you create the session.</div>') +
        '</div>' +
        '<div class="ls-actions">' +
          '<button class="ls-btn" type="button" data-ls-preview="camera">Use Camera + Mic</button>' +
          '<button class="ls-btn" type="button" data-ls-preview="screen">Share Screen + Audio</button>' +
          (S.session ? '<button class="ls-btn ls-btn--primary" type="button" data-ls-whip>Publish Browser WHIP &amp; Go Live</button>' : "") +
          (S.session && !S.onAir ? '<button class="ls-btn ls-btn--ok" type="button" data-ls-onair>Mark Room On Air (External OBS)</button>' : "") +
          (S.session ? '<button class="ls-btn" type="button" data-ls-end>End Broadcast</button>' : "") +
        '</div>' +
      '</section>' +
      '<section class="ls-card">' +
        '<h2>Session Setup</h2>' +
        '<div class="ls-fields">' +
          '<label class="ls-field"><span>Broadcast Title</span><input class="ls-input" data-ls-bind="title" maxlength="120" placeholder="Studio session, live drop, town hall…" value="' + esc(S.form.title) + '"></label>' +
          '<div class="ls-fields ls-fields--two">' +
            '<label class="ls-field"><span>Room Kind</span><select class="ls-select" data-ls-bind="roomKind"><option value="home"' + (S.form.roomKind === "home" ? " selected" : "") + '>Home Room</option><option value="mission"' + (S.form.roomKind === "mission" ? " selected" : "") + '>Mission Room</option></select></label>' +
            '<label class="ls-field"><span>Category</span><select class="ls-select" data-ls-bind="category">' +
              catOptions.map(function (c) { return '<option value="' + esc(c.key) + '"' + (S.form.category === c.key ? " selected" : "") + '>' + esc(c.label) + '</option>'; }).join("") +
            '</select></label>' +
          '</div>' +
          (S.form.roomKind === "mission" ? '<label class="ls-field"><span>Attach Open Mission</span><select class="ls-select" data-ls-bind="missionId"><option value="">Select mission…</option>' + S.missions.map(function (m) { return '<option value="' + esc(m.id) + '"' + (S.form.missionId === m.id ? " selected" : "") + '>' + esc(m.title) + '</option>'; }).join("") + '</select></label>' : "") +
          '<label class="ls-field"><span>Featured Music Track (Optional)</span><select class="ls-select" data-ls-bind="musicId"><option value="">None</option>' + S.music.slice(0, 60).map(function (t) { return '<option value="' + esc(t.id) + '"' + (S.form.musicId === t.id ? " selected" : "") + '>' + esc((t.track_title || t.title || "") + " — " + (t.artist_name || "")) + '</option>'; }).join("") + '</select></label>' +
          (!S.session ? '<div class="ls-actions"><button class="ls-btn ls-btn--primary" type="button" data-ls-create' + (S.busy ? " disabled" : "") + '>Create Live Input (RTMPS + WHIP)</button></div>' : "") +
        '</div>' +
        rtmpsBlock +
      '</section>' +
    '</div>';
  }

  function renderRestreamTab() {
    var list = S.session ? S.outputs : S.drafts;
    return streamOffWarning() + '<div class="ls-grid ls-grid--two">' +
      '<section class="ls-card">' +
        '<h2>Add Simulcast / Restream Output</h2>' +
        '<p class="ls-muted">' + (S.session ? "Attaches straight to your active Cloudflare Stream live input for zero-latency multi-platform fan-out." : "Save platform destinations now; they sync automatically when you create a Live input.") + '</p>' +
        '<div class="ls-presets">' +
          PRESETS.map(function (p) { return '<button class="ls-btn" type="button" data-ls-preset="' + esc(p.key) + '">' + esc(p.label) + '</button>'; }).join("") +
        '</div>' +
        '<div class="ls-fields">' +
          '<label class="ls-field"><span>Destination Label</span><input class="ls-input" data-ls-out="label" maxlength="60" value="' + esc(S.outForm.label) + '"></label>' +
          '<label class="ls-field"><span>RTMP / RTMPS Server URL</span><input class="ls-input" data-ls-out="url" type="url" placeholder="rtmps://a.rtmp.youtube.com/live2" value="' + esc(S.outForm.url) + '"></label>' +
          '<label class="ls-field"><span>Destination Stream Key</span><input class="ls-input" data-ls-out="streamKey" type="password" autocomplete="off" placeholder="Paste destination stream key" value="' + esc(S.outForm.streamKey) + '"></label>' +
          '<div class="ls-actions"><button class="ls-btn ls-btn--primary" type="button" data-ls-add-out' + (S.busy ? " disabled" : "") + '>Add Destination</button></div>' +
        '</div>' +
      '</section>' +
      '<section class="ls-card">' +
        '<h2>' + (S.session ? "Active Stream Fan-Out Outputs" : "Saved Restream Presets") + '</h2>' +
        (list.length
          ? '<div class="ls-dest-list">' + list.map(function (d) {
              var id = d.uid || d.id;
              return '<div class="ls-dest-row">' +
                '<div><strong>' + esc(d.label || d.url) + '</strong><p class="ls-muted">' + esc(d.url) + '</p></div>' +
                '<div class="ls-actions">' +
                  '<button class="ls-btn" type="button" data-ls-toggle-out="' + esc(id) + '" data-ls-next="' + (d.enabled === false ? "1" : "0") + '">' + (d.enabled === false ? "Enable" : "Pause") + '</button>' +
                  '<button class="ls-btn" type="button" data-ls-del-out="' + esc(id) + '">Remove</button>' +
                '</div>' +
              '</div>';
            }).join("") + '</div>'
          : '<p class="ls-muted">No restream destinations added yet. Pick YouTube, Twitch, Kick, Facebook, or Custom RTMPS on the left.</p>') +
      '</section>' +
    '</div>';
  }

  function renderRoomsTab() {
    return '<div class="ls-grid">' +
      '<section class="ls-card">' +
        '<div class="ls-bar"><h2>Live Platform Directory</h2><button class="ls-btn" type="button" data-ls-refresh>Refresh</button></div>' +
        (S.watchSessionId ? '<div class="ls-stage"><video id="lsWatchVideo" playsinline controls autoplay></video></div>' : "") +
        (S.directory.length
          ? '<div class="ls-room-list">' + S.directory.map(function (r) {
              var m = r.metrics || {};
              return '<div class="ls-room-row">' +
                '<div><strong>' + esc(r.title || "Untitled room") + '</strong><p class="ls-muted">' + esc((r.category_key || "live") + " · " + Number(m.unique_viewers || 0) + " viewers") + '</p></div>' +
                '<button class="ls-btn ls-btn--primary" type="button" data-ls-watch="' + esc(r.id) + '">Watch</button>' +
              '</div>';
            }).join("") + '</div>'
          : '<p class="ls-muted">No broadcasts are on air right now.</p>') +
      '</section>' +
    '</div>';
  }

  function render() {
    if (!S.loaded && !S.loading) ensureLoaded();
    var el = S.eligibility || {};
    var badgeText = S.onAir ? "ON AIR · RTMPS + WHIP"
      : el.error ? "Sign in required"
      : el.can_host ? ("Eligible (" + esc(el.basis || "member") + ")" + (el.enabled === false ? " · CF Stream offline" : ""))
      : "Complete your M Account profile to go live";
    var badgeCls = S.onAir ? "ls-badge ls-badge--live" : (el.can_host && el.enabled !== false) ? "ls-badge ls-badge--ok" : "ls-badge";

    var body = S.tab === "restream" ? renderRestreamTab() : S.tab === "rooms" ? renderRoomsTab() : renderStudioTab();
    return '<div class="ls-shell">' +
      '<div class="ls-bar">' +
        '<div class="ls-tabs" role="tablist" aria-label="Live Studio tabs">' +
          '<button class="ls-tab' + (S.tab === "studio" ? " is-on" : "") + '" type="button" role="tab" aria-selected="' + (S.tab === "studio") + '" data-ls-tab="studio">Broadcast Studio</button>' +
          '<button class="ls-tab' + (S.tab === "restream" ? " is-on" : "") + '" type="button" role="tab" aria-selected="' + (S.tab === "restream") + '" data-ls-tab="restream">Restream Outputs</button>' +
          '<button class="ls-tab' + (S.tab === "rooms" ? " is-on" : "") + '" type="button" role="tab" aria-selected="' + (S.tab === "rooms") + '" data-ls-tab="rooms">Live Rooms (' + S.directory.length + ')</button>' +
        '</div>' +
        '<span class="' + badgeCls + '">' + badgeText + '</span>' +
      '</div>' +
      (S.msg ? '<div class="ls-status' + (S.msgKind === "err" ? " ls-status--err" : S.msgKind === "ok" ? " ls-status--ok" : "") + '">' + esc(S.msg) + '</div>' : "") +
      body +
    '</div>';
  }

  function syncVideo() {
    var cam = document.getElementById("lsCamVideo");
    if (cam && S.camStream && cam.srcObject !== S.camStream) cam.srcObject = S.camStream;
  }

  function bind(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll("[data-ls-tab]").forEach(function (b) {
      b.onclick = function () { S.tab = b.getAttribute("data-ls-tab"); redraw(); };
    });
    rootEl.querySelectorAll("[data-ls-bind]").forEach(function (inp) {
      inp.oninput = inp.onchange = function () {
        var key = inp.getAttribute("data-ls-bind");
        S.form[key] = inp.value;
        if (key === "roomKind") redraw();
      };
    });
    rootEl.querySelectorAll("[data-ls-out]").forEach(function (inp) {
      inp.oninput = function () { S.outForm[inp.getAttribute("data-ls-out")] = inp.value; };
    });
    rootEl.querySelectorAll("[data-ls-preset]").forEach(function (b) {
      b.onclick = function () {
        var p = PRESETS.find(function (x) { return x.key === b.getAttribute("data-ls-preset"); });
        if (!p) return;
        S.outForm.label = p.label;
        if (p.url) S.outForm.url = p.url;
        redraw();
      };
    });
    var cr = rootEl.querySelector("[data-ls-create]");
    if (cr) cr.onclick = createSession;
    rootEl.querySelectorAll("[data-ls-preview]").forEach(function (b) {
      b.onclick = function () { startPreview(b.getAttribute("data-ls-preview")); };
    });
    var wh = rootEl.querySelector("[data-ls-whip]");
    if (wh) wh.onclick = publishFromBrowser;
    var oa = rootEl.querySelector("[data-ls-onair]");
    if (oa) oa.onclick = function () { goOnAir().catch(function (err) { say(err.message, "err"); }); };
    var end = rootEl.querySelector("[data-ls-end]");
    if (end) end.onclick = endBroadcast;
    var tk = rootEl.querySelector("[data-ls-toggle-key]");
    if (tk) tk.onclick = function () { S.showKey = !S.showKey; redraw(); };
    rootEl.querySelectorAll("[data-ls-copy]").forEach(function (b) {
      b.onclick = function () { copyText(b.getAttribute("data-ls-copy"), b.getAttribute("data-ls-copy-label") || "value"); };
    });
    var ao = rootEl.querySelector("[data-ls-add-out]");
    if (ao) ao.onclick = addRestreamDestination;
    rootEl.querySelectorAll("[data-ls-toggle-out]").forEach(function (b) {
      b.onclick = function () { toggleOutput(b.getAttribute("data-ls-toggle-out"), b.getAttribute("data-ls-next") === "1"); };
    });
    rootEl.querySelectorAll("[data-ls-del-out]").forEach(function (b) {
      b.onclick = function () { removeOutput(b.getAttribute("data-ls-del-out")); };
    });
    rootEl.querySelectorAll("[data-ls-watch]").forEach(function (b) {
      b.onclick = function () { watchRoom(b.getAttribute("data-ls-watch")); };
    });
    var rf = rootEl.querySelector("[data-ls-refresh]");
    if (rf) rf.onclick = function () { refreshAll(); };
    syncVideo();
  }

  root.CR.liveStudio = {
    init: function (opts) { S.request = opts.request; S.rerender = opts.render; },
    ensureLoaded: ensureLoaded,
    render: render,
    bind: bind,
    mountPage: function (el) {
      S.mountEl = el;
      ensureLoaded();
      redraw();
    }
  };
})(window);

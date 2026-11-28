// EquityNet Studio page. Runs inside EquityNet's offline Studio window; every action goes to the app through
// window.chrome.webview messages (ops: env, list, get, create, update, run, cancel, trash, reveal, openBlend,
// openVideo). The page never touches the network: the window blocks every request outside its own origin.
(function () {
  "use strict";

  var STAGES = [
    { key: "script", name: "Script", hint: "McCluster writes it" },
    { key: "voices", name: "Voices", hint: "Lines recorded" },
    { key: "scene", name: "Scene", hint: "Blender builds it" },
    { key: "render", name: "Render", hint: "Video and sound" }
  ];
  var GENRES = ["drama", "comedy", "thriller", "romance", "mystery"];
  var EMOTIONS = ["neutral", "happy", "sad", "angry", "scared", "surprised", "tender"];
  var SKIN = ["deep", "brown", "tan", "light"];
  var HAIR = ["black", "brown", "blonde", "red", "gray"];
  var SPARKS = [
    "At her wedding toast, the maid of honor reveals the groom's secret",
    "Two rivals get stuck in an elevator an hour before the big pitch",
    "A son finds his missing father working at the corner store",
    "She returns the ring, and he says it was never hers",
    "A landlord comes to evict the tenant who saved his life",
    "Late-night shift: the new nurse recognizes the patient"
  ];

  // ------------------------------------------------------------------ bridge

  var bridge = (function () {
    if (window.__studioBridge) return window.__studioBridge;
    var wv = window.chrome && window.chrome.webview;
    if (!wv) return null;
    return {
      post: function (m) { wv.postMessage(m); },
      listen: function (fn) { wv.addEventListener("message", function (e) { fn(e.data); }); }
    };
  })();

  var seq = 0, pending = {};
  function rpc(op, args) {
    return new Promise(function (resolve, reject) {
      if (!bridge) { reject(new Error("Open Studio from the EquityNet app.")); return; }
      var id = "m" + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      bridge.post({ id: id, op: op, args: args || {} });
    });
  }

  // ------------------------------------------------------------------ state

  var S = {
    env: null, projects: [], project: null, running: null, progress: null,
    view: "home", tab: "shots", shot: null, draftLines: null, draftCast: null, busy: false
  };

  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.indexOf("on") === 0) n.addEventListener(k.slice(2), v);
      else if (k === "style") for (var s in v) n.style.setProperty(s, v[s]);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function add(n, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(n, x); }); return; }
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  function option(value, label, selected) { return el("option", { value: value, selected: selected ? true : null }, label || value); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
  function media(p, name) { return name ? "/media/" + p.id + "/" + name + "?v=" + encodeURIComponent(p.updated_at || "") : null; }
  function stateOf(p, key) { var s = p && p.stages && p.stages[key]; return s ? s.state : "pending"; }
  function nextStage(p) { for (var i = 0; i < STAGES.length; i++) if (stateOf(p, STAGES[i].key) !== "done") return STAGES[i].key; return null; }
  function isRunning(p) { return S.running && p && S.running.id === p.id; }
  function seconds(n) { n = Math.max(0, Math.round(n)); return n < 90 ? n + " s" : Math.round(n / 6) / 10 + " min"; }
  function castColor(p, id) { var c = (p.cast || []).filter(function (x) { return x.id === id; })[0]; return c ? c.color : null; }
  function castName(p, id) { var c = (p.cast || []).filter(function (x) { return x.id === id; })[0]; return c ? c.name : id; }
  function shotLabel(kind) { return { wide: "Wide", medium: "Over shoulder", close: "Close-up", reaction: "Reaction", outro: "Closing wide" }[kind] || cap(kind); }

  var toastTimer;
  function toast(text, error) {
    var t = document.querySelector(".toast") || document.body.appendChild(el("div", { class: "toast", role: "status" }));
    t.textContent = text;
    t.className = "toast show" + (error ? " error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "toast" + (error ? " error" : ""); }, error ? 6500 : 3000);
  }
  function fail(e) { toast(e && e.message ? e.message : String(e), true); }

  // ------------------------------------------------------------------ messages from the app

  function onMessage(m) {
    if (!m || typeof m !== "object") return;
    if (m.type === "reply") {
      var p = pending[m.id];
      if (!p) return;
      delete pending[m.id];
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || "Something went wrong."));
      return;
    }
    if (m.type === "project" && m.project) {
      upsert(m.project);
      if (S.project && S.project.id === m.project.id) {
        S.project = m.project;
        if (S.view === "project") renderProject(true);
      } else if (S.view === "home") renderHome();
      return;
    }
    if (m.type === "running") {
      S.running = m.running || null;
      if (!S.running) S.progress = null;
      if (S.view === "project") renderProject(true); else renderHome();
      return;
    }
    if (m.type === "progress") {
      S.progress = m;
      paintProgress();
      return;
    }
    if (m.type === "env") { S.env = m.env; renderBar(); }
  }

  function upsert(p) {
    var row = { id: p.id, title: p.title, logline: p.logline, genre: p.genre, aspect: p.aspect, updated_at: p.updated_at, render: stateOf(p, "render"), poster: (p.outputs && p.outputs.stills && p.outputs.stills[0]) || null };
    var i = S.projects.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) S.projects[i] = row; else S.projects.unshift(row);
  }

  // ------------------------------------------------------------------ shell

  var root = document.getElementById("app");
  var barNode = el("header", { class: "bar" });
  var mainNode = el("main", { class: "page" });
  root.appendChild(barNode);
  root.appendChild(mainNode);

  function renderBar() {
    barNode.textContent = "";
    var env = S.env || {};
    var chips = el("div", { class: "chips", "aria-label": "This PC" });
    var b = env.blender;
    chips.appendChild(el("span", { class: "chip " + (b && b.found ? "ok" : "bad") }, el("i"), b && b.found ? "Blender " + b.version : "Blender missing"));
    var o = env.ollama || {};
    chips.appendChild(el("span", { class: "chip " + (o.reachable && o.models && o.models.length ? "ok" : "bad") }, el("i"), o.reachable ? (o.models.length + (o.models.length === 1 ? " model" : " models")) : "Ollama off"));
    var v = env.voices || [];
    chips.appendChild(el("span", { class: "chip " + (v.length ? "ok" : "bad") }, el("i"), v.length + (v.length === 1 ? " voice" : " voices")));
    chips.appendChild(el("span", { class: "chip ok" }, el("i"), "Runs offline"));
    barNode.appendChild(el("button", { class: "brand", onclick: function () { go("home"); }, "aria-label": "Studio home" }, el("b", null, "Studio"), el("span", null, "EquityNet")));
    barNode.appendChild(chips);
    if (S.view !== "home") barNode.appendChild(el("button", { class: "btn small primary", onclick: function () { go("home"); } }, "New drama"));
  }

  function go(view, id) {
    if (view === "project") {
      location.hash = "#/p/" + id;
    } else {
      location.hash = "#/";
    }
  }

  function route() {
    var m = /^#\/p\/(sp_[0-9a-f]{12})$/.exec(location.hash);
    if (m) {
      if (!S.project || S.project.id !== m[1]) {
        S.project = null; S.draftLines = null; S.draftCast = null; S.shot = null;
        rpc("get", { id: m[1] }).then(function (p) { S.project = p; S.view = "project"; renderBar(); renderProject(); }).catch(function (e) { fail(e); go("home"); });
      } else { S.view = "project"; renderBar(); renderProject(); }
    } else {
      S.view = "home"; S.project = null; renderBar(); renderHome();
      rpc("list").then(function (rows) { S.projects = rows || []; if (S.view === "home") renderHome(); }).catch(fail);
    }
  }

  // ------------------------------------------------------------------ home

  function renderHome() {
    mainNode.textContent = "";
    mainNode.className = "page home";
    mainNode.appendChild(composer());
    var list = el("section", { class: "card", "aria-labelledby": "dramas-h" }, el("h2", { id: "dramas-h" }, "Your dramas", el("small", null, S.projects.length ? String(S.projects.length) : "")));
    var grid = el("div", { class: "grid" });
    if (!S.projects.length) grid.appendChild(el("p", { class: "empty" }, "Nothing yet. Describe a moment and Studio makes the first cut on this PC."));
    S.projects.forEach(function (r) {
      var running = S.running && S.running.id === r.id;
      var badge = running ? el("span", { class: "badge running" }, "Working…") : r.render === "done" ? el("span", { class: "badge done" }, "Video ready") : el("span", { class: "badge" }, "Draft");
      grid.appendChild(el("button", { class: "tile", onclick: function () { go("project", r.id); } },
        el("span", { class: "poster" }, r.poster ? el("img", { src: "/media/" + r.id + "/" + r.poster + "?v=" + encodeURIComponent(r.updated_at || ""), alt: "" }) : "✦"),
        el("span", null, el("b", null, r.title || "Untitled drama"), el("p", null, r.logline || cap(r.genre)), badge)));
    });
    list.appendChild(grid);
    mainNode.appendChild(list);
    mainNode.appendChild(productionsCard());
  }

  // Ultimate Studio productions: directed episodes from the production tooling, opened from here
  function productionsCard() {
    var card = el("section", { class: "card", "aria-labelledby": "prod-h" }, el("h2", { id: "prod-h" }, "Ultimate Studio productions"));
    var body = el("div", null, el("p", { class: "empty" }, "Looking for productions on this PC…"));
    card.appendChild(body);
    card.appendChild(el("div", { class: "row" }, el("button", { class: "btn small", onclick: function () {
      rpc("openRoom").then(function () { toast("Opening the director room in your browser."); }).catch(fail);
    } }, "Open director room")));
    rpc("productions").then(function (rows) {
      body.textContent = "";
      if (!rows || !rows.length) { body.appendChild(el("p", { class: "empty" }, "No productions yet.")); return; }
      rows.forEach(function (r) {
        var files = [];
        (r.videos || []).forEach(function (f) {
          files.push(el("button", { class: "btn small", onclick: function () { rpc("openProduction", { production: r.id, name: f.name }).catch(fail); } }, "Play " + f.name));
        });
        (r.blends || []).forEach(function (f) {
          files.push(el("button", { class: "btn small", onclick: function () {
            rpc("openProduction", { production: r.id, name: f.name }).then(function () { toast("Opening " + f.name + " in Blender."); }).catch(fail);
          } }, "Edit " + f.name));
        });
        body.appendChild(el("div", { class: "prod" }, el("b", null, r.title), el("p", null, r.status + (r.takes ? " · " + r.takes + " takes" : "")),
          el("div", { class: "row wrap" }, files.length ? files : el("span", { class: "empty" }, "Nothing rendered yet."))));
      });
    }).catch(function (e) { body.textContent = ""; body.appendChild(el("p", { class: "empty" }, e.message)); });
    return card;
  }

  function composer() {
    var env = S.env || {};
    var models = (env.ollama && env.ollama.models) || [];
    var preferred = models.filter(function (m) { return /^qwen3:/i.test(m); })[0] || models[0] || "";
    var idea = el("textarea", { class: "idea", id: "idea", maxlength: "600", placeholder: "What happens? One sentence is enough: who, where, and what goes wrong.", "aria-label": "Your idea" });
    function seg(name, values, checked, labels) {
      return el("div", { class: "seg", role: "radiogroup" }, values.map(function (v, i) {
        return el("label", null, el("input", { type: "radio", name: name, value: v, checked: v === checked ? true : null }), el("span", null, labels ? labels[i] : cap(v)));
      }));
    }
    var modelSelect = el("select", { id: "model", "aria-label": "Model" }, models.length ? models.map(function (m) { return option(m, m, m === preferred); }) : option("", "No local model"));
    function pick(name) { var c = document.querySelector("input[name=" + name + "]:checked"); return c ? c.value : null; }
    function submit(start) {
      var text = idea.value.trim();
      if (text.length < 8) { toast("Describe the drama in a few words first.", true); idea.focus(); return; }
      S.busy = true; buttons.forEach(function (b) { b.disabled = true; });
      rpc("create", { idea: text, genre: pick("genre"), seconds: Number(pick("length")), aspect: pick("aspect"), model: modelSelect.value, start: start })
        .then(function (p) { S.project = p; upsert(p); go("project", p.id); })
        .catch(fail)
        .then(function () { S.busy = false; buttons.forEach(function (b) { b.disabled = false; }); });
    }
    var make = el("button", { class: "btn primary", type: "button", onclick: function () { submit("all"); } }, "Make it");
    var draft = el("button", { class: "btn", type: "button", onclick: function () { submit("script"); } }, "Write the script first");
    var buttons = [make, draft];
    return el("section", { class: "card hero", "aria-labelledby": "compose-h" },
      el("div", { class: "eyebrow" }, "Microdrama studio · on this PC"),
      el("h1", { id: "compose-h" }, "From one line to a finished scene."),
      el("p", null, "McCluster writes it, Windows voices it, Blender stages, shoots and cuts it. Nothing leaves this computer."),
      idea,
      el("div", { class: "sparks", "aria-label": "Ideas to start from" }, SPARKS.map(function (s) {
        return el("button", { class: "spark", type: "button", onclick: function () { idea.value = s; idea.focus(); } }, s);
      })),
      el("div", { class: "options" },
        el("div", { class: "field" }, el("span", null, "Genre"), seg("genre", GENRES, "drama")),
        el("div", { class: "field" }, el("span", null, "Length"), seg("length", ["30", "45", "60"], "45", ["30 s", "45 s", "60 s"])),
        el("div", { class: "field" }, el("span", null, "Format"), seg("aspect", ["vertical", "wide"], "vertical", ["Vertical 9:16", "Wide 16:9"])),
        el("label", { class: "field" }, el("span", null, "Writer model"), modelSelect)),
      el("div", { class: "row" }, make, draft, el("span", { class: "muted" }, "A 45-second preview takes about 10–15 minutes on this PC.")));
  }

  // ------------------------------------------------------------------ project

  var refs = {};

  function renderProject(fromEvent) {
    var p = S.project;
    if (!p) { mainNode.textContent = ""; mainNode.appendChild(el("p", { class: "empty" }, "Opening…")); return; }
    // keep the editor the owner is typing in; refresh everything around it
    var active = document.activeElement;
    var editing = fromEvent && active && mainNode.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName) && (S.draftLines || S.draftCast);
    if (editing) { paintHead(); paintStage(); return; }
    mainNode.textContent = "";
    mainNode.className = "page project";
    document.documentElement.style.setProperty("--c1", castColor(p, "c1") || "#e0795b");
    document.documentElement.style.setProperty("--c2", castColor(p, "c2") || "#5b8fe0");
    refs.head = el("section", { class: "card head-card" });
    refs.stage = el("section", { class: "stage-col" });
    refs.work = el("section", { class: "card" });
    mainNode.appendChild(refs.head);
    mainNode.appendChild(refs.stage);
    mainNode.appendChild(refs.work);
    paintHead(); paintStage(); paintWork();
  }

  function paintHead() {
    var p = S.project, h = refs.head;
    h.textContent = "";
    var title = el("input", { class: "title", value: p.title || "", maxlength: "60", "aria-label": "Title" });
    title.addEventListener("change", function () { save({ title: title.value }); });
    var dur = p.duration_seconds ? seconds(p.duration_seconds) : "≈ " + p.target_seconds + " s";
    var steps = el("div", { class: "steps", role: "list" });
    STAGES.forEach(function (st, i) {
      var state = stateOf(p, st.key);
      var running = isRunning(p) && S.running.stage === st.key;
      if (running) state = "running";
      var detail = p.stages && p.stages[st.key] && p.stages[st.key].detail;
      var small = state === "done" ? "Done" : state === "running" ? "Working…" : state === "failed" ? "Failed" : state === "stale" ? "Needs a rerun" : state === "cancelled" ? "Stopped" : st.hint;
      steps.appendChild(el("div", { class: "step " + state, role: "listitem", "data-stage": st.key, title: detail || "" },
        el("span", { class: "num" }, "0" + (i + 1)), el("b", null, st.name), el("small", null, small)));
    });
    var next = nextStage(p);
    var running = isRunning(p);
    var busyElsewhere = S.running && !running;
    var label = running ? "Working…" : next === "script" ? "Write the script" : next === "voices" ? "Voice, build and render" : next === "scene" ? "Build and render" : next === "render" ? "Render the video" : "Render again";
    var go1 = el("button", { class: "btn primary", disabled: running || busyElsewhere ? true : null, onclick: function () { run(next ? "all" : "render"); } }, label);
    var stop = running ? el("button", { class: "btn danger", onclick: function () { rpc("cancel").catch(fail); } }, "Stop") : null;
    var quality = el("div", { class: "seg", role: "radiogroup", "aria-label": "Quality" }, ["preview", "final"].map(function (q) {
      var input = el("input", { type: "radio", name: "quality", value: q, checked: p.quality === q ? true : null, disabled: running ? true : null });
      input.addEventListener("change", function () { save({ quality: q }); });
      return el("label", null, input, el("span", null, q === "preview" ? "Preview" : "Final 720p"));
    }));
    var est = p.total_frames ? "Render ≈ " + seconds(p.total_frames * (p.quality === "final" ? 1.7 : 0.65) + 15) : "";
    var failed = STAGES.filter(function (st) { return stateOf(p, st.key) === "failed"; })[0];
    var status = running ? el("div", { class: "status", id: "status" }, el("span", { class: "pulse" }), el("span", { id: "status-text" }, (S.progress && S.progress.id === p.id && S.progress.text) || "Working…"))
      : failed ? el("div", { class: "status error" }, el("span", null, failed.name + " failed: " + (p.stages[failed.key].detail || "unknown error")))
      : busyElsewhere ? el("div", { class: "status" }, el("span", null, "Studio is busy with another drama. This one can run when it finishes.")) : null;
    add(h, [
      el("div", { class: "row" },
        el("button", { class: "btn small ghost", onclick: function () { go("home"); } }, "← Dramas"),
        el("span", { class: "spacer" }),
        el("div", { class: "meta" },
          el("span", { class: "badge" }, cap(p.genre)),
          el("span", { class: "badge" }, p.aspect === "wide" ? "16:9" : "9:16"),
          el("span", { class: "badge" }, dur))),
      el("div", { class: "head" }, title, p.logline ? el("p", { class: "logline" }, p.logline) : el("p", { class: "logline" }, "“" + p.idea + "”")),
      steps,
      status,
      el("div", { class: "row" }, go1, stop, el("span", { class: "spacer" }), quality, est ? el("span", { class: "muted" }, est) : null)
    ]);
    paintProgress();
  }

  function paintProgress() {
    var p = S.project, pr = S.progress;
    if (!p || !pr || pr.id !== p.id) return;
    var step = document.querySelector('.step[data-stage="' + pr.stage + '"]');
    if (step) { step.style.setProperty("--p", Math.round((pr.fraction || 0) * 100) + "%"); step.className = "step running"; var sm = step.querySelector("small"); if (sm) sm.textContent = Math.round((pr.fraction || 0) * 100) + "%"; }
    var t = document.getElementById("status-text");
    if (t && pr.text) t.textContent = pr.text;
  }

  function paintStage() {
    var p = S.project, s = refs.stage;
    s.textContent = "";
    var wide = p.aspect === "wide";
    var out = p.outputs || {};
    var screen = el("div", { class: "screen" + (wide ? " wide" : "") });
    var shots = p.shots || [];
    var selected = shots.filter(function (x) { return x.id === S.shot; })[0];
    if (out.video && stateOf(p, "render") === "done" && !selected) {
      refs.video = el("video", { src: media(p, out.video), controls: true, playsinline: true, preload: "metadata", poster: media(p, (out.stills || [])[0]), "aria-label": "Rendered drama" });
      screen.appendChild(refs.video);
    } else {
      refs.video = null;
      var still = selected ? selected.still : (out.stills || [])[0];
      if (still && stateOf(p, "scene") !== "pending") screen.appendChild(el("img", { src: media(p, still), alt: selected ? shotLabel(selected.kind) : "First frame" }));
      else screen.appendChild(el("div", { class: "ph" }, el("div", null, el("b", null, "Your scene appears here"), "Storyboard frames show after Blender builds the set; the video after it renders.")));
    }
    s.appendChild(screen);
    if (shots.length && p.total_frames) {
      var bar = el("div", { class: "timeline", role: "group", "aria-label": "Cut" });
      shots.forEach(function (sh) {
        var len = Math.max(1, (sh.end_frame || 0) - (sh.start_frame || 0));
        var cls = sh.subject ? sh.subject : "both";
        var b = el("button", { class: cls, "aria-pressed": S.shot === sh.id ? "true" : "false", title: shotLabel(sh.kind) + " · " + seconds(len / (p.fps || 24)), onclick: function () { pickShot(sh); } }, sh.id.replace("s0", "").replace("s", ""));
        b.style.flexGrow = String(len);
        bar.appendChild(b);
      });
      s.appendChild(bar);
    }
    var files = el("div", { class: "files" });
    if (out.video) files.appendChild(el("button", { class: "btn small", onclick: function () { rpc("openVideo", { id: p.id }).catch(fail); } }, "Open video"));
    if (out.blend) files.appendChild(el("button", { class: "btn small", onclick: function () { rpc("openBlend", { id: p.id }).then(function () { toast("Opening master.blend in Blender. Save there, then Render again."); }).catch(fail); } }, "Edit in Blender"));
    files.appendChild(el("button", { class: "btn small ghost", onclick: function () { rpc("reveal", { id: p.id }).catch(fail); } }, "Show files"));
    s.appendChild(files);
  }

  function pickShot(sh) {
    var p = S.project;
    if (refs.video && S.shot !== sh.id) {
      refs.video.currentTime = (sh.start_frame || 0) / (p.fps || 24) + 0.05;
      refs.video.play().catch(function () { });
      S.shot = null;
      document.querySelectorAll(".timeline button, .shot").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
      return;
    }
    S.shot = S.shot === sh.id ? null : sh.id;
    paintStage();
    if (S.tab === "shots") paintWork();
  }

  function paintWork() {
    var w = refs.work;
    w.textContent = "";
    var tabs = [["shots", "Shots"], ["script", "Script"], ["cast", "Cast"], ["files", "Files & log"]];
    w.appendChild(el("div", { class: "tabs", role: "tablist" }, tabs.map(function (t) {
      return el("button", { role: "tab", "aria-selected": S.tab === t[0] ? "true" : "false", onclick: function () { S.tab = t[0]; paintWork(); } }, t[1]);
    })));
    var body = el("div", { role: "tabpanel", style: { "margin-top": "16px" } });
    w.appendChild(body);
    if (S.tab === "shots") shotsTab(body);
    else if (S.tab === "script") scriptTab(body);
    else if (S.tab === "cast") castTab(body);
    else filesTab(body);
  }

  function shotsTab(body) {
    var p = S.project;
    var shots = p.shots || [];
    if (!shots.length) { body.appendChild(el("p", { class: "empty" }, "Shots are planned from the script. Write the script first.")); return; }
    var lines = {};
    (p.lines || []).forEach(function (l) { lines[l.id] = l; });
    body.appendChild(el("h2", null, "Coverage", el("small", null, shots.length + " shots · " + (p.duration_seconds ? seconds(p.duration_seconds) : ""))));
    body.appendChild(el("div", { class: "shots" }, shots.map(function (sh) {
      var first = lines[(sh.line_ids || [])[0]];
      var who = sh.subject ? castName(p, sh.subject) : "Both";
      return el("button", { class: "shot" + (p.aspect === "wide" ? " wide" : ""), "aria-pressed": S.shot === sh.id ? "true" : "false", onclick: function () { pickShot(sh); } },
        el("span", { class: "frame" }, sh.still ? el("img", { src: media(p, sh.still), alt: "" }) : shotLabel(sh.kind)),
        el("b", null, sh.id.toUpperCase() + " · " + shotLabel(sh.kind)),
        el("small", null, first ? who + ": “" + first.text + "”" : who + (sh.kind === "reaction" ? " reacts" : "")));
    })));
    body.appendChild(el("p", { class: "muted" }, "Studio cuts on dialogue: a wide to open, singles on whoever speaks (close-ups for big emotions), a reaction after the hardest lines, and a closing wide. Edit any camera in Blender, then render again."));
  }

  function scriptTab(body) {
    var p = S.project;
    if (!(p.lines || []).length) { body.appendChild(el("p", { class: "empty" }, stateOf(p, "script") === "failed" ? "The script did not come out right. Try Write the script again, or pick another model." : "The script appears here once McCluster writes it.")); return; }
    if (!S.draftLines) S.draftLines = p.lines.map(function (l) { return { id: l.id, speaker: l.speaker, text: l.text, emotion: l.emotion, duration: l.duration }; });
    var running = isRunning(p);
    var list = el("div", { class: "lines" });
    function paint() {
      list.textContent = "";
      S.draftLines.forEach(function (l, i) {
        var speaker = el("select", { "aria-label": "Speaker", disabled: running ? true : null }, (p.cast || []).map(function (c) { return option(c.id, c.name, c.id === l.speaker); }));
        speaker.addEventListener("change", function () { l.speaker = speaker.value; row.style.setProperty("--who", castColor(p, l.speaker)); dirty(); });
        var emotion = el("select", { "aria-label": "Emotion", disabled: running ? true : null }, EMOTIONS.map(function (e) { return option(e, cap(e), e === l.emotion); }));
        emotion.addEventListener("change", function () { l.emotion = emotion.value; dirty(); });
        var text = el("textarea", { class: "input", rows: "2", maxlength: "220", "aria-label": "Line " + (i + 1), disabled: running ? true : null });
        text.value = l.text;
        text.addEventListener("input", function () { l.text = text.value; dirty(); });
        var del = el("button", { class: "btn small ghost icon", "aria-label": "Remove line " + (i + 1), disabled: running || S.draftLines.length <= 2 ? true : null, onclick: function () { S.draftLines.splice(i, 1); dirty(); paint(); } }, "✕");
        var row = el("div", { class: "line", style: { "--who": castColor(p, l.speaker) || "#2a3434" } },
          el("div", { class: "controls" }, speaker, emotion, del), text,
          l.duration ? el("span", { class: "dur" }, seconds(l.duration) + " recorded") : null);
        list.appendChild(row);
      });
    }
    var saveBtn = el("button", { class: "btn primary small", disabled: true, onclick: function () {
      saveBtn.disabled = true;
      save({ lines: S.draftLines.map(function (l) { return { id: l.id, speaker: l.speaker, text: l.text, emotion: l.emotion }; }) }).then(function () { S.draftLines = null; paintWork(); });
    } }, "Save script");
    function dirty() { saveBtn.disabled = running; }
    paint();
    body.appendChild(el("h2", null, "Script", el("small", null, p.lines.length + " lines")));
    body.appendChild(list);
    body.appendChild(el("div", { class: "row", style: { "margin-top": "12px" } },
      el("button", { class: "btn small", disabled: running || S.draftLines.length >= 16 ? true : null, onclick: function () {
        var last = S.draftLines[S.draftLines.length - 1];
        S.draftLines.push({ id: null, speaker: last && last.speaker === "c1" ? "c2" : "c1", text: "", emotion: "neutral" });
        dirty(); paint(); var areas = list.querySelectorAll("textarea"); if (areas.length) areas[areas.length - 1].focus();
      } }, "+ Add line"),
      el("button", { class: "btn small ghost", onclick: function () { S.draftLines = null; paintWork(); } }, "Discard changes"),
      el("span", { class: "spacer" }), saveBtn));
    body.appendChild(el("p", { class: "muted" }, "Saving keeps every unchanged recording; only new or edited lines are voiced again."));
  }

  function castTab(body) {
    var p = S.project;
    if (!(p.cast || []).length) { body.appendChild(el("p", { class: "empty" }, "The cast appears once the script is written.")); return; }
    if (!S.draftCast) S.draftCast = p.cast.map(function (c) { return { id: c.id, name: c.name, color: c.color, skin_tone: c.skin_tone, hair: c.hair, voice: c.voice }; });
    var voices = (S.env && S.env.voices) || [];
    var running = isRunning(p);
    var saveBtn = el("button", { class: "btn primary small", disabled: true, onclick: function () {
      saveBtn.disabled = true;
      save({ cast: S.draftCast }).then(function () { S.draftCast = null; paintWork(); });
    } }, "Save cast");
    function dirty() { saveBtn.disabled = running; }
    var grid = el("div", { class: "cast" });
    S.draftCast.forEach(function (c) {
      var source = p.cast.filter(function (x) { return x.id === c.id; })[0] || {};
      var name = el("input", { class: "input", value: c.name, maxlength: "40", "aria-label": "Name", disabled: running ? true : null });
      name.addEventListener("input", function () { c.name = name.value; dirty(); });
      var color = el("input", { type: "color", value: c.color || "#888888", "aria-label": "Wardrobe colour", disabled: running ? true : null });
      color.addEventListener("input", function () { c.color = color.value; card.style.setProperty("--who", c.color); dirty(); });
      var skin = el("select", { "aria-label": "Skin tone", disabled: running ? true : null }, SKIN.map(function (s) { return option(s, cap(s), s === c.skin_tone); }));
      skin.addEventListener("change", function () { c.skin_tone = skin.value; dirty(); });
      var hair = el("select", { "aria-label": "Hair", disabled: running ? true : null }, HAIR.map(function (s) { return option(s, cap(s), s === c.hair); }));
      hair.addEventListener("change", function () { c.hair = hair.value; dirty(); });
      var voice = el("select", { "aria-label": "Voice", disabled: running ? true : null }, [option("", "Automatic", !c.voice)].concat(voices.map(function (v) { return option(v.name, v.name.replace(/^Microsoft /, "").replace(/ Desktop$/, "") + " · " + v.gender, v.name === c.voice); })));
      voice.addEventListener("change", function () { c.voice = voice.value; dirty(); });
      var card = el("div", { class: "person", style: { "--who": c.color } },
        el("div", { class: "row" }, el("label", { class: "field", style: { flex: "1" } }, el("span", null, "Name"), name), el("label", { class: "field" }, el("span", null, "Wardrobe"), color)),
        source.look ? el("p", { class: "look" }, source.look) : null,
        el("div", { class: "pair" }, el("label", { class: "field" }, el("span", null, "Skin tone"), skin), el("label", { class: "field" }, el("span", null, "Hair"), hair)),
        el("label", { class: "field" }, el("span", null, "Voice"), voice));
      grid.appendChild(card);
    });
    body.appendChild(el("h2", null, "Cast"));
    body.appendChild(grid);
    body.appendChild(el("div", { class: "row", style: { "margin-top": "12px" } }, el("span", { class: "muted" }, "A new voice re-records that character's lines; a new look rebuilds the scene."), el("span", { class: "spacer" }), saveBtn));
  }

  function filesTab(body) {
    var p = S.project, out = p.outputs || {};
    var rows = [
      ["Video", out.video ? out.video + (out.video_has_audio ? " · with dialogue" : " · no audio track") : "not rendered yet"],
      ["Blender master", out.blend || "not built yet"],
      ["3D scene (glTF)", out.glb || "not built yet"],
      ["Storyboard", out.stills && out.stills.length ? out.stills.length + " frames" : "not built yet"],
      ["Writer", p.script_generation ? p.script_generation.model + " · " + p.script_generation.runtime : p.model || "—"]
    ];
    body.appendChild(el("h2", null, "Files"));
    body.appendChild(el("div", { class: "lines" }, rows.map(function (r) { return el("div", { class: "row" }, el("b", { style: { "min-width": "130px" } }, r[0]), el("span", { class: "muted" }, r[1])); })));
    body.appendChild(el("div", { class: "row", style: { "margin": "14px 0 18px" } },
      el("button", { class: "btn small", onclick: function () { rpc("reveal", { id: p.id }).catch(fail); } }, "Show files"),
      el("span", { class: "spacer" }),
      el("button", { class: "btn small danger", disabled: isRunning(p) ? true : null, onclick: function () {
        if (!confirm("Move “" + p.title + "” to Studio's trash folder? Its files stay on this PC under studio\\_trash.")) return;
        rpc("trash", { id: p.id }).then(function () { S.projects = S.projects.filter(function (x) { return x.id !== p.id; }); toast("Moved to Studio's trash folder."); go("home"); }).catch(fail);
      } }, "Move to trash")));
    body.appendChild(el("h2", null, "Log"));
    body.appendChild(el("ol", { class: "log" }, (p.log || []).slice().reverse().map(function (l) {
      var t = new Date(l.ts);
      return el("li", null, el("time", { datetime: l.ts }, isNaN(t) ? "" : t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("span", null, cap(l.stage) + ": " + l.text));
    })));
  }

  function save(patch) {
    return rpc("update", { id: S.project.id, patch: patch }).then(function (p) { S.project = p; upsert(p); renderProject(); toast("Saved."); return p; }).catch(function (e) { fail(e); throw e; });
  }

  function run(stage) {
    rpc("run", { id: S.project.id, stage: stage }).catch(fail);
  }

  // ------------------------------------------------------------------ start

  if (bridge) bridge.listen(onMessage);
  window.addEventListener("hashchange", route);
  renderBar();
  if (!bridge) {
    mainNode.appendChild(el("p", { class: "empty" }, "Open Studio from the EquityNet app."));
    return;
  }
  rpc("env").then(function (env) { S.env = env.env || env; S.running = env.running || null; renderBar(); route(); }).catch(function (e) { fail(e); route(); });
})();

/* Equity Uprise HQ station page: /hq/station.html?id=<station>. The one app route both the 3D building and the
   scroll view open. It asks the server (GET /v1/hq/stations/<id>) on every load and shows exactly what comes back:
   the private view for an authorized account, or a plain reason (signed out, not assigned, revoked, gated, not
   wired). It never decides access itself and never puts a token in a URL.

   f4-recording-room: the private Creator Studio project. Consent first, then record a test take in the browser
   (MediaRecorder), upload it to the private bucket through a one-time signed URL, and play any ready take back
   through a short-lived link, on this device or any other signed-in device of an authorized member. The person
   who recorded a take can withdraw consent; the server keeps the record and never plays it again.
   f4-listening-wall: the same project kind, playback only (view.mode "listen").
   f1-orientation / f5-source-review / f6-tabletop-briefing: the synthetic cohort exercise (check-in, evidence
   packet and facilitator review, debrief). Fictional data only, marked so on every screen. */
import { api, esc, STATION_ID, REASONS, signedIn, interiorFigure } from "./hq-api.mjs";
import { parseEnterUrl, buildReturnUrl } from "../eu-screens/contract.mjs";
import { readEntry, clearEntry, setPendingReturn } from "../eu-screens/state.mjs";

const main = document.querySelector("[data-station]");
const $ = (sel, root = main) => root.querySelector(sel);
const params = new URLSearchParams(location.search);
const stationId = params.get("id") || "";
const enter = parseEnterUrl(location.search);

/* ---------- way back: to the building pose we came from, or to this floor in the scroll view ---------- */
function setupBack(floor) {
  const back = document.querySelector("[data-back]");
  if (enter.returnPoint) {
    back.textContent = "‹ Back to the building";
    back.href = buildReturnUrl(enter.returnPoint) || "../screens/building.html";
    back.addEventListener("click", (e) => {
      const entry = readEntry();
      if (entry && entry.token === enter.returnToken && history.length > 1) {
        e.preventDefault();
        setPendingReturn(enter.returnPoint);
        clearEntry();
        history.back();
      }
    });
  } else {
    back.textContent = "‹ All stations";
    back.href = floor ? `./index.html#floor-${encodeURIComponent(floor)}` : "./index.html";
  }
}

function header(station, extra = "") {
  document.querySelector("[data-floor]").textContent = station ? `${station.floor} · ${station.floor_title || "Equity Uprise HQ"}` : "Equity Uprise HQ";
  document.querySelector("[data-title]").textContent = station ? station.activity : "Station";
  document.querySelector("[data-meta]").innerHTML = station ? `<code class="mono">${esc(station.id)}</code> ${extra}` : "";
  document.title = station ? `${station.activity} · Equity Uprise HQ` : "Equity Uprise HQ · Station";
  place(station);
}

/* where the station stands in the HQ Interior v2 set: its anchor, and the closest committed render */
function place(station) {
  const slot = document.querySelector("[data-place]");
  if (!slot) return;
  const it = station && station.interior;
  if (!it) { slot.innerHTML = ""; return; }
  const img = it.image || (station.floor_interior && station.floor_interior.image);
  const alt = it.image ? it.alt : station.floor_interior && station.floor_interior.alt;
  slot.innerHTML = interiorFigure(img, alt, `${station.floor} · ${it.anchor} ${it.label}. A render of the HQ interior set, not a live view.`, "hq-fig hq-place");
}

function say(sel, msg, tone = "") { const n = $(sel); if (n) { n.textContent = msg || ""; n.className = "status-line " + tone; } }

/* ---------- refused states: plain, no fake launch ---------- */
function refused(res, dirStation) {
  const d = res.data || {};
  const detail = d.detail || {};
  const st = detail.state;
  header(dirStation, st === "gated" || st === "not_provisioned" ? '<span class="chip gated">Gated</span>' : st === "not_wired" ? '<span class="chip not_wired">Not wired</span>' : "");
  const next = encodeURIComponent(location.pathname + location.search);
  if (res.status === 401) {
    main.innerHTML = `<section class="panel" data-state="signed_out"><h2>Sign in to open this station</h2>
      <p>This station opens a private record. Sign in with your McCluster account; the server then checks whether your account is assigned.</p>
      <a class="btn primary" href="../account.html?next=${next}">Sign in</a></section>`;
    return;
  }
  if (res.status === 403) {
    const why = detail.reason === "revoked" ? "Your access to this private project was revoked." : detail.reason === "not_assigned" ? (d.error || "Your account is not assigned to this station.") : (d.error || "Not allowed.");
    main.innerHTML = `<section class="panel" data-state="denied" data-reason="${esc(detail.reason || "denied")}"><h2>No access</h2>
      <div class="notice deny"><p>${esc(why)}</p></div>
      ${detail.account_id ? `<p>If you should have access, give the owner your account ID: <code class="mono" data-account-id>${esc(detail.account_id)}</code></p>` : ""}
      <p>Nothing from this private record is shown here.</p></section>`;
    return;
  }
  if (st === "gated" || st === "not_provisioned") {
    main.innerHTML = `<section class="panel" data-state="gated"><h2>This station is gated</h2>
      <div class="notice warn"><p>It is wired to the app, but ${esc(REASONS[detail.reason] || REASONS[st] || "it is not open yet")}.</p></div></section>`;
    return;
  }
  if (st === "not_wired") {
    main.innerHTML = `<section class="panel" data-state="not_wired"><h2>Not wired yet</h2>
      <p>${esc(detail.note || "This station has no app behind it yet.")}</p><p>This is a directory entry, not a working lab.</p></section>`;
    return;
  }
  if (res.status === 404) {
    main.innerHTML = `<section class="panel" data-state="unknown"><h2>No such station</h2><p>Check the link, or pick a station from the floor list.</p></section>`;
    return;
  }
  main.innerHTML = `<section class="panel" data-state="error"><h2>The station could not be opened</h2><p>${esc(d.error || "The server could not be reached.")}</p>
    <button class="btn" type="button" data-retry>Try again</button></section>`;
  $("[data-retry]").addEventListener("click", load);
}

/* ---------- F4 recording booth ---------- */
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"];
function pickType() {
  if (!globalThis.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}
function fmt(ms) { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }

function renderStudio(view) {
  const p = view.project;
  const listen = view.mode === "listen";
  main.innerHTML = `
    <section class="panel" data-view="studio" data-mode="${listen ? "listen" : "record"}">
      <div class="row" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="chip live">Live</span><span class="chip">Private project</span>${p.synthetic ? '<span class="chip synthetic">Test project</span>' : ""}${listen ? '<span class="chip">Playback only</span>' : ""}</div>
      <h2 data-project-title>${esc(p.title)}</h2>
      <p>Creator Studio · you are a project ${esc(view.role)}. Only active members of this project can open it.${listen ? " This wall plays the project's ready takes; record and manage takes at the Floor 4 recording room." : ""}</p>
    </section>
    ${listen ? "" : `<section class="panel rec" data-recorder>
      <h2>Record a test take</h2>
      <div class="consent" data-consent-text>${esc(view.consent.statement)}</div>
      <label class="check"><input type="checkbox" data-consent> I have read this and I consent to recording this take.</label>
      <label class="field">Take name<input data-label maxlength="80" value="Test take"></label>
      <div class="rec-row">
        <button class="btn record" type="button" data-rec disabled aria-pressed="false">Record</button>
        <button class="btn" type="button" data-stop disabled>Stop</button>
        <span class="timer" data-timer aria-hidden="true">0:00</span>
      </div>
      <audio data-preview controls hidden></audio>
      <button class="btn primary" type="button" data-save disabled>Save take to the project</button>
      <p class="status-line" data-rec-status role="status" aria-live="polite">Tick the consent box to enable recording.</p>
    </section>`}
    <section class="panel" aria-labelledby="takes-h">
      <h2 id="takes-h" tabindex="-1" data-takes-heading>${listen ? "Listen back" : "Takes in this project"}</h2>
      <ul class="list" data-takes></ul>
      <audio data-player controls hidden></audio>
      <p class="status-line" data-play-status role="status" aria-live="polite"></p>
    </section>`;
  drawTakes(view.takes, listen);
  wireTakes(listen);
  if (!listen) wireRecorder(view);
}
function takeMeta(t) {
  return `${esc(new Date(t.created_at).toLocaleString())}${t.mine ? " · yours" : ""} · consent ${esc(t.consent_version)}`;
}
function drawTakes(takes, listen) {
  const list = $("[data-takes]");
  list.innerHTML = takes.length ? takes.map((t) => {
    if (t.status === "withdrawn") {
      return `<li data-take="${esc(t.id)}" data-status="withdrawn"><div class="row"><b>${esc(t.label)}</b><span class="chip">Withdrawn</span></div>
        <span class="mono">${takeMeta(t)} · consent withdrawn ${esc(new Date(t.withdrawn_at).toLocaleString())}</span>
        <span>Only you see this entry. It is not played again; the consent record stays.</span></li>`;
    }
    return `<li data-take="${esc(t.id)}" data-status="ready"><div class="row"><b>${esc(t.label)}</b><span class="mono">${fmt(t.duration_ms)} · ${Math.max(1, Math.round(t.byte_size / 1024))} KB</span></div>
      <span class="mono">${takeMeta(t)}</span>
      <div class="hq-actions"><button class="btn" type="button" data-play="${esc(t.id)}" aria-label="Play ${esc(t.label)}">Play</button>
      ${t.mine && !listen ? `<button class="btn" type="button" data-withdraw-ask="${esc(t.id)}" aria-expanded="false">Withdraw consent</button>` : ""}</div>
      ${t.mine && !listen ? `<div class="withdraw" data-withdraw-panel="${esc(t.id)}" hidden>
        <p>Withdrawing stops playback for good and hides this take from other members. The consent record stays.</p>
        <label class="field">Reason (optional)<input data-withdraw-reason maxlength="400"></label>
        <div class="hq-actions"><button class="btn danger" type="button" data-withdraw="${esc(t.id)}">Withdraw for good</button><button class="btn" type="button" data-withdraw-cancel="${esc(t.id)}">Keep it</button></div></div>` : ""}</li>`;
  }).join("") : `<li>${listen ? "No ready takes in this project yet." : "No takes yet."}</li>`;
}
async function refreshTakes(listen, focus) {
  const again = await api(`/v1/hq/stations/${stationId}`);
  if (again.ok) drawTakes(again.data.view.takes, listen);
  if (focus) $("[data-takes-heading]").focus();
}
let takesWired = false;
function wireTakes(listen) {
  if (takesWired) return;
  takesWired = true;
  main.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.play) {
      say("[data-play-status]", "Opening the take…");
      const r = await api(`/v1/hq/stations/${stationId}/takes/${b.dataset.play}/play`, { method: "POST", body: {} });
      if (!r.ok) return say("[data-play-status]", r.data.error || "Playback was refused.", "err");
      const player = $("[data-player]");
      player.src = r.data.url; player.hidden = false;
      player.play().catch(() => {});
      say("[data-play-status]", "Playing. The link expires in two minutes.", "ok");
    }
    if (b.dataset.withdrawAsk || b.dataset.withdrawCancel) {
      const id = b.dataset.withdrawAsk || b.dataset.withdrawCancel;
      const panel = $(`[data-withdraw-panel="${CSS.escape(id)}"]`);
      const ask = $(`[data-withdraw-ask="${CSS.escape(id)}"]`);
      const open = Boolean(b.dataset.withdrawAsk) && panel.hidden;
      panel.hidden = !open; ask.setAttribute("aria-expanded", String(open));
      (open ? panel.querySelector("[data-withdraw-reason]") : ask).focus();
    }
    if (b.dataset.withdraw) {
      const li = b.closest("li");
      const reason = li.querySelector("[data-withdraw-reason]").value.trim();
      b.disabled = true;
      const r = await api(`/v1/hq/stations/${stationId}/takes/${b.dataset.withdraw}/withdraw`, { method: "POST", body: reason ? { reason } : {} });
      if (!r.ok) { b.disabled = false; return say("[data-play-status]", r.data.error || "The withdrawal was refused.", "err"); }
      const player = $("[data-player]");
      player.pause(); player.removeAttribute("src"); player.hidden = true;
      await refreshTakes(listen, true);
      say("[data-play-status]", "Consent withdrawn. The take will not be played again.", "ok");
    }
  });
}
function wireRecorder(view) {
  const consent = $("[data-consent]");
  const recBtn = $("[data-rec]"), stopBtn = $("[data-stop]"), saveBtn = $("[data-save]");
  const preview = $("[data-preview]"), timer = $("[data-timer]");
  let recorder = null, chunks = [], blob = null, started = 0, tick = null, stream = null, duration = 0;
  const type = pickType();
  consent.addEventListener("change", () => {
    recBtn.disabled = !consent.checked || !type || Boolean(recorder);
    saveBtn.disabled = !consent.checked || !blob;
    say("[data-rec-status]", !type ? "This browser cannot record audio here. Open the station on a phone or desktop browser that supports recording." : consent.checked ? "Ready. Press Record." : "Tick the consent box to enable recording.");
  });
  recBtn.addEventListener("click", async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) { say("[data-rec-status]", "Microphone access was not allowed, so nothing was recorded.", "err"); return; }
    chunks = []; blob = null; preview.hidden = true;
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    recorder.addEventListener("dataavailable", (e) => { if (e.data && e.data.size) chunks.push(e.data); });
    recorder.addEventListener("stop", () => {
      duration = Date.now() - started;
      clearInterval(tick);
      stream.getTracks().forEach((t) => t.stop());
      blob = new Blob(chunks, { type: (recorder.mimeType || type).split(";")[0] });
      recorder = null;
      preview.src = URL.createObjectURL(blob); preview.hidden = false;
      recBtn.disabled = !consent.checked; stopBtn.disabled = true; saveBtn.disabled = !consent.checked;
      recBtn.setAttribute("aria-pressed", "false");
      say("[data-rec-status]", `Recording stopped at ${fmt(duration)}. Listen back, then save it to the project.`);
      (consent.checked ? saveBtn : preview).focus();
    });
    started = Date.now();
    recorder.start(250);
    tick = setInterval(() => { timer.textContent = fmt(Date.now() - started); if (Date.now() - started > 120000) recorder && recorder.stop(); }, 250);
    recBtn.disabled = true; stopBtn.disabled = false; saveBtn.disabled = true;
    recBtn.setAttribute("aria-pressed", "true");
    stopBtn.focus();
    say("[data-rec-status]", "Recording. Press Stop when you are done; a test take stops itself after two minutes.");
  });
  stopBtn.addEventListener("click", () => { if (recorder && recorder.state !== "inactive") recorder.stop(); });
  saveBtn.addEventListener("click", async () => {
    if (!blob || !consent.checked) return;
    saveBtn.disabled = true;
    say("[data-rec-status]", "Saving…");
    const label = $("[data-label]").value.trim() || "Test take";
    const created = await api(`/v1/hq/stations/${stationId}/takes`, { method: "POST", body: {
      label, content_type: blob.type, byte_size: blob.size, duration_ms: duration,
      consent: { accepted: true, version: view.consent.version, sha256: view.consent.sha256 },
    } });
    if (!created.ok) { saveBtn.disabled = false; return say("[data-rec-status]", created.data.error || "The server refused the take.", "err"); }
    let put;
    try {
      put = await fetch(created.data.upload.url, { method: "PUT", headers: { "content-type": created.data.upload.content_type, "x-upsert": "false" }, body: blob });
    } catch (e) { put = null; }
    if (!put || !put.ok) { saveBtn.disabled = false; return say("[data-rec-status]", "The upload did not finish. Try saving again.", "err"); }
    const fin = await api(`/v1/hq/stations/${stationId}/takes/${created.data.take.id}/finalize`, { method: "POST", body: {} });
    if (!fin.ok) { saveBtn.disabled = false; return say("[data-rec-status]", fin.data.error || "The take could not be finished.", "err"); }
    blob = null;
    await refreshTakes(false, true);
    say("[data-rec-status]", "Saved to the project. Any signed-in member device can play it.", "ok");
  });
  consent.dispatchEvent(new Event("change"));
}

/* ---------- the Release Wall: Music's track-first catalog, published releases only ---------- */
function renderCatalog(view) {
  const rel = (view.catalog && view.catalog.creator_releases) || [];
  main.innerHTML = `<section class="panel" data-view="catalog"><h2>Released, track first</h2>
      <p>Everything here is published. The full catalog, with the player that keeps playing as you move around, is Music's Tracks view.</p>
      <a class="btn primary" href="../listen.html" data-listen-link>Open Music · All tracks</a></section>
    <section class="panel"><h2>New from creators</h2><ul class="list" data-releases>${rel.length ? rel.map((t) => `<li data-release="${esc(t.id)}"><div class="row"><b>${esc(t.title)}</b><span>${esc(t.artist || "")}</span></div><span class="mono">${esc(t.genre || "")}${t.published_at ? " · " + esc(String(t.published_at).slice(0, 10)) : ""}</span></li>`).join("") : "<li>No creator releases are published yet.</li>"}</ul></section>`;
}
/* ---------- Release Control: the owner's approvals (publishing stays in Music review) ---------- */
async function renderReleaseControl() {
  const r = await api("/v1/hq/studio/release-control");
  if (!r.ok) { refused(r, null); return; }
  const rows = r.data.requests || [];
  main.innerHTML = `<section class="panel" data-view="release-control"><h2>Release requests</h2>
      <p>Approving is your go-ahead. Publishing still happens in Music review, which checks the master's hash: <a href="..${esc(r.data.publish_route)}">open Music review</a>.</p>
      <ul class="list">${rows.length ? rows.map((q) => `<li data-release-request="${esc(q.id)}" data-status="${esc(q.status)}"><div class="row"><b>${esc(q.title)}</b><span class="chip ${q.status === "requested" ? "gated" : "live"}">${esc(q.status)}</span></div>
        <span class="mono">${esc(q.project_title || "")} · ${esc(String(q.requested_at).slice(0, 10))}</span>
        ${q.status === "requested" && q.blockers && q.blockers.length ? `<p class="mono" data-release-blocked>Waiting on release consent: ${q.blockers.map((x) => esc(x.label || "a take")).join(", ")}. Approval stays refused until each recorder agrees.</p>` : ""}
        ${q.status === "requested" ? `<div class="hq-actions"><button class="btn primary" type="button" data-decide="approved" data-id="${esc(q.id)}" ${q.blockers && q.blockers.length ? "disabled" : ""}>Approve</button><button class="btn" type="button" data-decide="declined" data-id="${esc(q.id)}">Decline</button></div>` : ""}</li>`).join("") : "<li>No release requests.</li>"}</ul>
      <p class="status-line" data-rc-status role="status" aria-live="polite"></p></section>`;
  main.onclick = async (e) => {
    const b = e.target.closest("[data-decide]"); if (!b) return;
    const res = await api(`/v1/hq/studio/release-control/${b.dataset.id}/decide`, { method: "POST", body: { decision: b.dataset.decide } });
    if (!res.ok) return say("[data-rc-status]", res.data.error || "Refused.", "err");
    await renderReleaseControl();
    say("[data-rc-status]", b.dataset.decide === "approved" ? "Approved. Publish it through Music review." : "Declined.", "ok");
  };
}

/* ---------- synthetic cohort exercise ---------- */
function syntheticBanner(view) {
  return `<div class="notice synthetic" data-synthetic><b>Synthetic exercise.</b> Fictional people, places and sources only. Nothing here is a real case, credential or official record. <span class="mono">${esc(view.exercise.title)} · ${esc(view.exercise.status)}</span></div>`;
}
const NEXT = { checkin: ["f5-source-review", "Floor 5 evidence review"], evidence: ["f6-tabletop-briefing", "Floor 6 debrief"] };
function nextLink(step) { const n = NEXT[step]; return n ? `<a class="btn" href="./station.html?id=${n[0]}">Next: ${n[1]} ›</a>` : ""; }

function renderExercise(view) {
  const facilitator = view.role === "facilitator";
  let html = `<section class="panel" data-view="exercise" data-step="${esc(view.step)}" data-role="${esc(view.role)}">
    <div style="display:flex;flex-wrap:wrap;gap:8px"><span class="chip live">Live</span><span class="chip synthetic">Synthetic</span><span class="chip">${facilitator ? "Facilitator" : "Participant"}</span></div>
    ${syntheticBanner(view)}</section>`;
  if (view.step === "checkin") html += facilitator ? rosterPanel(view) : checkinPanel(view);
  if (view.step === "evidence") html += facilitator ? reviewPanel(view) : evidencePanel(view);
  if (view.step === "debrief") html += facilitator ? debriefForm(view) : debriefRead(view);
  html += `<p class="status-line" data-ex-status role="status" aria-live="polite"></p><div class="hq-actions">${nextLink(view.step)}</div>`;
  main.innerHTML = html;
}
function checkinPanel(view) {
  if (view.me.checked_in) return `<section class="panel"><h2>You are checked in</h2><p>Checked in ${esc(new Date(view.me.checked_in_at).toLocaleString())}. Your sandbox session is open for this exercise.</p></section>`;
  return `<section class="panel"><h2>Check in</h2><p>Checking in adds you to this exercise's roster and opens a sandbox lab session that records what you submit.</p>
    <label class="check"><input type="checkbox" data-ack> I understand this is a synthetic exercise and I will use fictional information only.</label>
    <button class="btn primary" type="button" data-checkin>Check in</button></section>`;
}
function rosterPanel(view) {
  return `<section class="panel"><h2>Roster</h2><ul class="list">${view.roster.length ? view.roster.map((r) => `<li><div class="row"><span class="mono">participant ${esc(r.participant)}</span><span>${r.packets} packet${r.packets === 1 ? "" : "s"}</span></div><span class="mono">checked in ${esc(new Date(r.checked_in_at).toLocaleString())}</span></li>`).join("") : "<li>Nobody has checked in yet.</li>"}</ul></section>`;
}
function evidencePanel(view) {
  if (!view.me.checked_in) return `<section class="panel"><h2>Check in first</h2><p>Check in at Floor 1 before you submit evidence.</p><a class="btn" href="./station.html?id=f1-orientation">Go to Floor 1 check-in</a></section>`;
  return `<section class="panel"><h2>Submit an evidence packet</h2><p>Compare two fictional sources about the severe-weather warning, say what is uncertain, and record your conclusion.</p>
    <div class="grid2">
      <label class="field">Source 1<input data-s1 maxlength="160" placeholder="Fictional county alert feed"></label>
      <label class="field">What source 1 says<input data-s1s maxlength="200" placeholder="Warning issued; shelter now"></label>
      <label class="field">Source 2<input data-s2 maxlength="160" placeholder="Fictional neighbour's group chat"></label>
      <label class="field">What source 2 says<input data-s2s maxlength="200" placeholder="Storm already passed"></label>
    </div>
    <label class="field">What is uncertain<textarea data-unc maxlength="1200"></textarea></label>
    <label class="field">Your conclusion<textarea data-con maxlength="1200"></textarea></label>
    <label class="check"><input type="checkbox" data-ack> These sources and facts are fictional.</label>
    <button class="btn primary" type="button" data-submit-evidence>Submit packet</button></section>
    <section class="panel"><h2>Your packets</h2><ul class="list">${view.me.packets.length ? view.me.packets.map((p) => `<li><div class="row"><b>Packet ${p.seq}</b><span>${p.reviewed ? "reviewed" : "awaiting review"}</span></div><span>${esc(p.payload.conclusion)}</span><span class="mono">hash ${esc(p.event_hash.slice(0, 16))}…</span></li>`).join("") : "<li>None yet.</li>"}</ul>
    ${view.me.reviews.length ? `<h3>Facilitator reviews</h3><ul class="list">${view.me.reviews.map((r) => `<li><div class="row"><b>${esc(r.rating)} · ${esc(r.criterion_id)}</b><span>${esc(r.observation_type.replace(/_/g, " "))}</span></div><span>${esc(r.observation)}</span></li>`).join("")}</ul>` : ""}</section>`;
}
function reviewPanel(view) {
  const crit = view.criteria.map((c) => `<option>${esc(c)}</option>`).join("");
  return `<section class="panel"><h2>Evidence packets</h2><ul class="list">${view.packets.length ? view.packets.map((p) => `<li data-packet="${esc(p.session_id)}:${p.seq}"><div class="row"><b>participant ${esc(p.participant)} · packet ${p.seq}</b><span>${p.reviewed ? "reviewed" : "awaiting review"}</span></div>
      <span>${(p.payload.sources || []).map((s) => esc(s.label + ": " + s.stance)).join(" · ")}</span><span><b>Uncertain:</b> ${esc(p.payload.uncertainty)}</span><span><b>Conclusion:</b> ${esc(p.payload.conclusion)}</span>
      <div class="grid2"><label class="field">Criterion<select data-crit>${crit}</select></label><label class="field">Rating<select data-rating><option value="P">P · performed without challenges</option><option value="S">S · some challenges</option><option value="M">M · major challenges</option><option value="U">U · unable to perform</option></select></label>
      <label class="field">Observation type<select data-otype><option value="strength">Strength</option><option value="area_for_improvement">Area for improvement</option></select></label>
      <label class="field">Observation<input data-obs maxlength="400"></label></div>
      <button class="btn" type="button" data-review="${esc(p.session_id)}|${p.seq}">Record review</button></li>`).join("") : "<li>No packets yet.</li>"}</ul></section>`;
}
function debriefForm(view) {
  const d = view.debrief || {};
  const aar = d.aar || {};
  if (view.exercise.status === "aar_final") return debriefRead(view);
  const reviewed = view.evaluations.length;
  return `<section class="panel"><h2>Facilitator debrief</h2><p>${reviewed} review${reviewed === 1 ? "" : "s"} recorded at Floor 5. Finalizing needs at least one.</p>
    <label class="field">Hotwash notes<textarea data-hot maxlength="20000">${esc(d.hotwash_notes || "")}</textarea></label>
    <label class="field">AAR summary<textarea data-sum maxlength="20000">${esc(aar.summary || "")}</textarea></label>
    <label class="field">Strengths (one per line)<textarea data-str>${esc((aar.strengths || []).join("\n"))}</textarea></label>
    <label class="field">Areas for improvement (one per line)<textarea data-afi>${esc((aar.areas_for_improvement || []).join("\n"))}</textarea></label>
    <label class="check"><input type="checkbox" data-ack> This debrief covers a synthetic exercise only.</label>
    <div class="hq-actions"><button class="btn" type="button" data-debrief="draft">Save draft</button><button class="btn primary" type="button" data-debrief="final">Finalize AAR</button></div></section>`;
}
function debriefRead(view) {
  const d = view.debrief;
  if (!d || !d.aar) return `<section class="panel"><h2>Debrief</h2><p>The facilitator has not finalized the debrief yet.</p></section>`;
  return `<section class="panel" data-aar="${esc(d.aar.status)}"><h2>After-action review · ${esc(d.aar.status)}</h2><p>${esc(d.aar.summary || "")}</p>
    <h3>Strengths</h3><ul>${(d.aar.strengths || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
    <h3>Areas for improvement</h3><ul>${(d.aar.areas_for_improvement || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></section>`;
}
function wireExercise() {
  main.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const ack = $("[data-ack]")?.checked === true;
    let r = null;
    if (t.matches("[data-checkin]")) r = await api(`/v1/hq/stations/${stationId}/checkin`, { method: "POST", body: { synthetic_ack: ack } });
    if (t.matches("[data-submit-evidence]")) r = await api(`/v1/hq/stations/${stationId}/evidence`, { method: "POST", body: {
      synthetic_ack: ack,
      sources: [{ label: $("[data-s1]").value, stance: $("[data-s1s]").value || "unstated" }, { label: $("[data-s2]").value, stance: $("[data-s2s]").value || "unstated" }],
      uncertainty: $("[data-unc]").value, conclusion: $("[data-con]").value,
    } });
    if (t.dataset.review) {
      const [session_id, seq] = t.dataset.review.split("|");
      const li = t.closest("li");
      r = await api(`/v1/hq/stations/${stationId}/review`, { method: "POST", body: { session_id, seq: Number(seq), criterion_id: li.querySelector("[data-crit]").value, rating: li.querySelector("[data-rating]").value, observation_type: li.querySelector("[data-otype]").value, observation: li.querySelector("[data-obs]").value } });
    }
    if (t.dataset.debrief) {
      const lines = (sel) => $(sel).value.split("\n").map((s) => s.trim()).filter(Boolean);
      r = await api(`/v1/hq/stations/${stationId}/debrief`, { method: "POST", body: { synthetic_ack: ack, hotwash_notes: $("[data-hot]").value, summary: $("[data-sum]").value, strengths: lines("[data-str]"), areas_for_improvement: lines("[data-afi]"), finalize: t.dataset.debrief === "final" } });
    }
    if (!r) return;
    if (!r.ok) return say("[data-ex-status]", r.data.error || "Refused.", "err");
    await load("Saved.");
  });
}

/* ---------- load ---------- */
let wired = false;
async function load(message) {
  if (!STATION_ID.test(stationId)) { setupBack(null); refused({ status: 404, data: {} }, null); return; }
  const dir = await api("/v1/hq/stations");
  const dirStation = dir.ok ? dir.data.floors.flatMap((f) => f.stations.map((s) => ({ ...s, floor: f.id, floor_title: f.title, floor_interior: f.interior || null }))).find((s) => s.id === stationId) : null;
  setupBack(dirStation?.floor || null);
  if (dirStation && dirStation.status === "not_wired") { refused({ status: 409, data: { detail: { state: "not_wired", note: dirStation.note } } }, dirStation); return; }
  if (!signedIn() && !(dirStation && dirStation.kind === "music_catalog")) { refused({ status: 401, data: {} }, dirStation); focusFirstHeading(); return; }
  const res = await api(`/v1/hq/stations/${stationId}`);
  if (!res.ok) { refused(res, dirStation); focusFirstHeading(); return; }
  const { station, view } = res.data;
  header({ ...station, floor_interior: dirStation ? dirStation.floor_interior : null, interior: station.interior || (dirStation && dirStation.interior) });
  if (view.kind === "creator_studio_project" && view.daw) {
    /* Floor 4: the object opens its view of the bound project in the Creator Studio DAW, the same component and
       the same project Creator Studio opens (creator.html?project=…); the server checks membership on every call */
    const { mountDaw } = await import("../creator-daw/daw.mjs");
    const host = document.createElement("div");
    main.replaceChildren(host);
    const link = document.createElement("p");
    link.className = "hq-anchor";
    link.innerHTML = `Also in Creator Studio: <a href="../creator.html?project=${encodeURIComponent(view.daw.project_id)}&view=${encodeURIComponent(view.daw.view)}" data-creator-studio-link>open this project there</a>`;
    main.append(link);
    globalThis.MCC_STUDIO_DAW = await mountDaw(host, { projectId: view.daw.project_id, view: view.daw.view, views: view.daw.views || null, api, context: `${station.floor} · ${station.activity}` });
  } else if (view.kind === "creator_studio_project") renderStudio(view);
  else if (view.kind === "music_catalog") renderCatalog(view);
  else if (view.kind === "release_control") renderReleaseControl();
  else { renderExercise(view); if (!wired) { wireExercise(); wired = true; } }
  if (message) { say("[data-ex-status]", message, "ok"); return; }
  /* the page was rebuilt from the server's answer: move focus to its first heading so a screen reader starts there */
  focusFirstHeading();
}
function focusFirstHeading() {
  const h = main.querySelector("h2");
  if (!h) return;
  if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  h.focus({ preventScroll: true });
}
/* ?lab=<lab> opens the free lab (js/hq/hq-lab.mjs) on this same route; everything else is a station */
if (params.get("lab")) {
  import("./hq-lab.mjs").then((m) => m.mountLab(main, params));
} else {
  if (globalThis.MCC && globalThis.MCC.onAccountChange) globalThis.MCC.onAccountChange(() => location.reload());
  load();
}

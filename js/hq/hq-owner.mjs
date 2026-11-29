/* Equity Uprise HQ owner controls: bind or switch off a station, create the private Creator Studio project the
   booth and the listening wall open, grant or revoke its members, withdraw a take on its recorder's request, create the synthetic cohort exercise, and read the HQ rows of the
   audit ledger. Loaded only after GET /v1/hq/admin/state answered 2xx (requireHouseOwner); every action is checked
   again by the server and recorded in control_audit. */
import { api, esc } from "./hq-api.mjs";

export function mountOwnerControls(el, state, dir) {
  if (!el) return;
  el.hidden = false;
  const body = el.querySelector("[data-owner-body]");
  const wired = dir.floors.flatMap((f) => f.stations).filter((s) => s.status !== "not_wired");
  const draw = (s) => {
    const members = (pid) => s.members.filter((m) => m.project_id === pid);
    const takes = (pid) => (s.takes || []).filter((t) => t.project_id === pid);
    body.innerHTML = `
      <div class="panel">
        <h2>Station bindings</h2>
        <ul class="list">${wired.map((st) => {
          const b = s.bindings.find((x) => x.station_id === st.id);
          return `<li><div class="row"><b class="mono">${esc(st.id)}</b><span class="mono">${b ? (b.enabled ? "on" : "off") : "unbound"}</span></div>
            <span class="mono">${b ? esc(b.target_kind + " " + b.target_id + (b.cohort_id ? " · cohort " + b.cohort_id : "")) : "—"}</span>
            ${b ? `<button class="btn" type="button" data-toggle="${esc(st.id)}" data-on="${b.enabled ? "0" : "1"}">${b.enabled ? "Switch off" : "Switch on"}</button>` : ""}</li>`;
        }).join("")}</ul>
      </div>
      <div class="panel">
        <h2>Creator Studio private projects</h2>
        <form data-new-project class="grid2"><label class="field">Title<input name="title" required minlength="3" maxlength="120" placeholder="Booth test project"></label>
          <label class="check"><input type="checkbox" name="synthetic" checked> Test project (synthetic)</label>
          <button class="btn primary" type="submit">Create project</button></form>
        <ul class="list">${s.projects.map((p) => `<li><div class="row"><b>${esc(p.title)}</b><span class="mono">${esc(p.id)}</span></div>
          <div class="hq-actions"><button class="btn" type="button" data-bind-booth="${esc(p.id)}">Bind to f4-recording-room</button>
          <button class="btn" type="button" data-bind-wall="${esc(p.id)}">Bind to f4-listening-wall</button></div>
          <ul class="list">${members(p.id).map((m) => `<li><div class="row"><span class="mono">${esc(m.user_id)}</span><span>${esc(m.role)}${m.revoked_at ? " · revoked" : ""}</span></div>
            ${m.role !== "owner" && !m.revoked_at ? `<button class="btn" type="button" data-revoke="${esc(p.id)}|${esc(m.user_id)}">Revoke</button>` : ""}
            ${m.revoked_at ? `<button class="btn" type="button" data-regrant="${esc(p.id)}|${esc(m.user_id)}">Grant again</button>` : ""}</li>`).join("")}</ul>
          <details><summary>Takes (${takes(p.id).length})</summary>
            <p>Metadata only. Withdraw a take here only when the person who recorded it asks you to; they can also do it themselves at the booth.</p>
            <ul class="list">${takes(p.id).map((t) => `<li><div class="row"><b>${esc(t.label)}</b><span class="mono">${esc(t.status)}</span></div>
              <span class="mono">${esc(new Date(t.created_at).toLocaleString())} · recorded by ${esc(String(t.created_by).slice(0, 8))}</span>
              ${t.status === "withdrawn" ? "" : `<form data-owner-withdraw="${esc(p.id)}|${esc(t.id)}" class="grid2"><label class="field">Request noted as<input name="reason" required minlength="3" maxlength="400" placeholder="Asked in person, 2026-11-29"></label><button class="btn danger" type="submit">Withdraw on their request</button></form>`}</li>`).join("") || "<li>No takes.</li>"}</ul>
          </details>
          <form data-grant="${esc(p.id)}" class="grid2"><label class="field">Member account ID<input name="user_id" required pattern="[0-9a-fA-F-]{36}" placeholder="the account ID the station shows them"></label><button class="btn" type="submit">Grant access</button></form>
        </li>`).join("")}</ul>
      </div>
      <div class="panel">
        <h2>Synthetic cohort exercise</h2>
        <p>Creates a learning exercise (severe-weather tabletop, fictional data only) and binds Floor 1, Floor 5 and Floor 6 to it for one cohort.</p>
        <form data-new-exercise class="grid2"><label class="field">Cohort ID<input name="cohort_id" required pattern="[0-9a-fA-F-]{36}"></label>
          <label class="field">Title<input name="title" maxlength="160" placeholder="Shelter in Place for Severe Weather"></label>
          <label class="check"><input type="checkbox" name="ack" required> This exercise is synthetic and uses fictional data only.</label>
          <button class="btn primary" type="submit">Create and bind</button></form>
      </div>
      <div class="panel"><h2>Audit</h2><ul class="list audit" data-audit><li>Loading…</li></ul></div>
      <p class="status-line" data-owner-status role="status" aria-live="polite"></p>`;
    loadAudit();
  };
  const say = (msg, tone = "") => { const n = body.querySelector("[data-owner-status]"); if (n) { n.textContent = msg; n.className = "status-line " + tone; } };
  async function refresh(msg) { const r = await api("/v1/hq/admin/state"); if (r.ok) { draw(r.data); if (msg) say(msg, "ok"); } else say(r.data.error || "Could not reload.", "err"); }
  async function loadAudit() {
    const r = await api("/v1/hq/admin/audit");
    const list = body.querySelector("[data-audit]");
    if (!list) return;
    list.innerHTML = r.ok && r.data.rows.length
      ? r.data.rows.slice(0, 25).map((a) => `<li><b class="mono">${esc(a.event)}</b> <span class="mono">${esc(a.resource_type)} ${esc(a.resource_id)}</span> <span>${esc(new Date(a.at).toLocaleString())}</span></li>`).join("")
      : "<li>No HQ actions recorded yet.</li>";
  }
  async function act(path, payload, done) {
    const r = await api(path, { method: "POST", body: payload });
    if (r.ok) await refresh(done); else say(r.data.error || "Refused.", "err");
    return r;
  }
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = Object.fromEntries(new FormData(f));
    if (f.matches("[data-new-project]")) await act("/v1/hq/admin/projects", { title: v.title, synthetic: Boolean(v.synthetic) }, "Project created.");
    if (f.matches("[data-owner-withdraw]")) { const [p, t] = f.dataset.ownerWithdraw.split("|"); await act(`/v1/hq/admin/projects/${p}/takes/${t}/withdraw`, { reason: v.reason.trim() }, "Take withdrawn on request."); }
    if (f.matches("[data-grant]")) await act(`/v1/hq/admin/projects/${f.dataset.grant}/members`, { user_id: v.user_id.trim() }, "Access granted.");
    if (f.matches("[data-new-exercise]")) {
      const r = await api("/v1/hq/admin/exercises", { method: "POST", body: { cohort_id: v.cohort_id.trim(), title: v.title || undefined, synthetic_ack: Boolean(v.ack) } });
      if (!r.ok) return say(r.data.error || "Refused.", "err");
      for (const id of ["f1-orientation", "f5-source-review", "f6-tabletop-briefing"]) {
        const b = await api(`/v1/hq/admin/stations/${id}/binding`, { method: "POST", body: { target_id: r.data.exercise.id, cohort_id: v.cohort_id.trim(), synthetic_ack: true, enabled: true } });
        if (!b.ok) return say(`${id}: ${b.data.error || "refused"}`, "err");
      }
      await refresh("Exercise created and bound to F1, F5 and F6.");
    }
  });
  body.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.bindWall) await act("/v1/hq/admin/stations/f4-listening-wall/binding", { target_id: t.dataset.bindWall, enabled: true }, "Listening wall bound.");
    if (t.dataset.bindBooth) await act("/v1/hq/admin/stations/f4-recording-room/binding", { target_id: t.dataset.bindBooth, enabled: true }, "Booth bound.");
    if (t.dataset.revoke) { const [p, u] = t.dataset.revoke.split("|"); await act(`/v1/hq/admin/projects/${p}/members/${u}/revoke`, {}, "Access revoked."); }
    if (t.dataset.regrant) { const [p, u] = t.dataset.regrant.split("|"); await act(`/v1/hq/admin/projects/${p}/members`, { user_id: u }, "Access granted again."); }
    if (t.dataset.toggle) {
      const st = state.bindings.find((x) => x.station_id === t.dataset.toggle) || {};
      const cur = (await api("/v1/hq/admin/state")).data.bindings.find((x) => x.station_id === t.dataset.toggle) || st;
      await act(`/v1/hq/admin/stations/${t.dataset.toggle}/binding`, { target_id: cur.target_id, cohort_id: cur.cohort_id || undefined, synthetic_ack: true, enabled: t.dataset.on === "1" }, t.dataset.on === "1" ? "Station on." : "Station off.");
    }
  });
  draw(state);
}

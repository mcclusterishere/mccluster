/* Equity Uprise HQ facilitator panel: the pilots this account facilitates (the house owner sees every pilot and
   finished free runs), each learner's run, its evidence chain, a grade against the versioned rubric, and an
   internal completion record. Loaded only after GET /v1/hq/facilitate answered 2xx; the server scopes every read
   and write to the facilitator's own pilots, so another organization's runs never reach this page. Learners are
   shown by the first eight characters of their account ID only. */
import { api, esc } from "./hq-api.mjs";

export function mountFacilitate(el, data) {
  if (!el) return;
  const body = el.querySelector("[data-facilitate-body]");
  el.hidden = false;
  const runRow = (r) => `<li data-run="${esc(r.session_id)}"><div class="row"><span class="mono">learner ${esc(r.learner)}</span><span>${r.completed_at ? "finished" : "in progress"}${r.auto_total != null ? ` · auto ${esc(r.auto_total)}/12` : ""}${r.grade ? ` · graded ${esc(r.grade.total)}/${esc(r.grade.max_total)}` : ""}${r.completion ? (r.completion.revoked_at ? " · record revoked" : " · completion issued") : ""}</span></div>
    <button class="btn" type="button" data-review="${esc(r.session_id)}">Review evidence</button><div data-review-slot="${esc(r.session_id)}"></div></li>`;
  const draw = (d) => {
    body.innerHTML = `${d.pilots.map((p) => `<div class="panel" data-fac-pilot="${esc(p.id)}"><h2>${esc(p.org_name || "Pilot")}</h2>
        <p>${esc(p.seats_taken)}/${esc(p.seat_limit)} seats · lab ${esc(p.lab_id)} v${esc(p.lab_version)} · ${esc(p.status)}</p>
        <ul class="list">${p.runs.length ? p.runs.map(runRow).join("") : "<li>No runs yet.</li>"}</ul></div>`).join("") || "<p>No pilots assigned to you.</p>"}
      ${d.owner && d.free_runs.length ? `<div class="panel"><h2>Finished free runs</h2><ul class="list">${d.free_runs.map(runRow).join("")}</ul></div>` : ""}
      <p class="status-line" data-fac-status role="status" aria-live="polite"></p>`;
  };
  const say = (msg, tone = "") => { const n = body.querySelector("[data-fac-status]"); if (n) { n.textContent = msg; n.className = "status-line " + tone; } };
  async function review(sessionId) {
    const slot = body.querySelector(`[data-review-slot="${CSS.escape(sessionId)}"]`);
    const r = await api(`/v1/hq/facilitate/runs/${sessionId}`);
    if (!r.ok) { slot.innerHTML = `<p class="status-line err">${esc(r.data.error || "Refused.")}</p>`; return; }
    const v = r.data;
    const latest = v.grades[0];
    slot.innerHTML = `<div class="panel" data-review-panel>
      <h3 tabindex="-1">Evidence (hash-chained)</h3>
      <ol class="mono">${v.evidence.map((e) => `<li>${esc(e.seq)} · ${esc(e.type)} · ${esc(e.action)}${e.detail ? ` · ${esc(e.detail)}` : ""} · ${esc(e.status)} · ${esc(e.hash.slice(0, 10))}…</li>`).join("")}</ol>
      <p>Relevant checks: ${esc(v.state.checks.filter((c) => c.relevant).length)} of ${esc(v.state.checks.length)} run · diagnosis attempts ${esc(v.state.diagnoses.length)} · fix attempts ${esc(v.state.fixes.length)}</p>
      <p class="mono">Automated suggestion: ${Object.entries(v.auto.scores).map(([k, x]) => `${esc(k)} ${esc(x)}`).join(" · ")} = ${esc(v.auto.total)}/${esc(v.auto.max_total)}</p>
      ${latest ? `<p>Latest grade: ${esc(latest.total)}/${esc(latest.max_total)} (rubric ${esc(latest.rubric_id)} v${esc(latest.rubric_version)}): ${esc(latest.feedback)}</p>` : ""}
      ${v.run.completed_at ? `<form data-grade="${esc(sessionId)}" class="grid2">
        ${v.rubric.criteria.map((c) => `<label class="field">${esc(c.label)}<select name="${esc(c.criterion_id)}">${v.rubric.levels.map((l) => `<option ${l === v.auto.scores[c.criterion_id] ? "selected" : ""}>${l}</option>`).join("")}</select></label>`).join("")}
        <label class="field">Feedback to the learner<textarea name="feedback" required minlength="3" maxlength="4000"></textarea></label>
        <button class="btn primary" type="submit">Save grade (rubric v${esc(v.rubric.version)})</button></form>` : "<p>The learner has not finished yet.</p>"}
      ${latest && !v.completion ? `<button class="btn" type="button" data-complete="${esc(sessionId)}">Issue internal completion record</button><p>Needs a latest grade of at least ${esc(v.rubric.completion_threshold)}. It is an internal Equity Uprise record, not a certification.</p>` : ""}
      ${v.completion ? `<p>Completion record ${v.completion.revoked_at ? "revoked" : `issued ${esc(new Date(v.completion.issued_at).toLocaleDateString())}`}.</p>` : ""}
    </div>`;
    slot.querySelector("h3").focus();
  }
  async function refresh(msg, tone) {
    const r = await api("/v1/hq/facilitate");
    if (r.ok) draw(r.data);
    if (msg) say(msg, tone);
  }
  body.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.review) return review(b.dataset.review);
    if (b.dataset.complete) {
      const r = await api(`/v1/hq/facilitate/runs/${b.dataset.complete}/complete`, { method: "POST", body: {} });
      await refresh(r.ok ? "Completion record issued." : (r.data.error || "Refused."), r.ok ? "ok" : "err");
    }
  });
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!f.dataset.grade) return;
    const v = Object.fromEntries(new FormData(f));
    const scores = {};
    for (const [k, x] of Object.entries(v)) if (k !== "feedback") scores[k] = Number(x);
    const r = await api(`/v1/hq/facilitate/runs/${f.dataset.grade}/grade`, { method: "POST", body: { scores, feedback: v.feedback } });
    if (!r.ok) return say(r.data.error || "Refused.", "err");
    await refresh("Grade saved. The learner sees your feedback on their report.", "ok");
    await review(f.dataset.grade);
  });
  draw(data);
}

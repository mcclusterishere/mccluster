/* Equity Uprise HQ free lab: /hq/station.html?lab=<lab>. Floor 1 introduces a fictional machine and records the
   check-in; Floor 5 runs diagnostic checks, then the diagnosis and the fix, with feedback and retries; Floor 6
   builds a printable report from what this learner actually recorded. Every step is decided and recorded by the
   server (GET/POST /v1/hq/lab/<lab>/…); this page only shows the answer it gets back, and the page rebuilds from
   the server on every load, so a learner resumes on any signed-in device where they left off.

   A shared report (/hq/station.html?lab=<lab>#share=<secret>) shows only the redacted copy the server returns for
   that link; the secret stays in the fragment, so it never reaches a server log or a Referer header.
   Fictional equipment and data only, marked so on every screen. */
import { api, esc, signedIn, interiorFigure } from "./hq-api.mjs";

const SOURCE = /^[a-z0-9_-]{1,40}$/;
let main, labId, source;
const $ = (sel, root = main) => root.querySelector(sel);
function say(sel, msg, tone = "") { const n = $(sel); if (n) { n.textContent = msg || ""; n.className = "status-line " + tone; } }
function focusHeading(sel) { const h = $(sel); if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: false }); } }

function synthetic(lab) {
  return `<div class="notice synthetic" data-synthetic><b>Fictional lab.</b> ${esc(lab.synthetic_notice)}</div>`;
}
function progress(step) {
  const steps = [["F1", "Check in"], ["F5", "Diagnose"], ["F6", "Report"]];
  const at = steps.findIndex(([f]) => f === step);
  return `<ol class="lab-steps" aria-label="Lab progress">${steps.map(([f, label], i) => `<li data-step="${f}" ${i === at ? 'aria-current="step"' : ""} class="${i < at ? "done" : i === at ? "now" : ""}"><span class="mono">${f}</span> ${label}</li>`).join("")}</ol>`;
}
function header(lab, step) {
  document.querySelector("[data-floor]").textContent = `${lab.floors[step].heading}`;
  document.querySelector("[data-title]").textContent = lab.title;
  document.querySelector("[data-meta]").innerHTML = `<span class="chip synthetic">Fictional</span> <span class="mono">${esc(lab.lab_id)} · v${esc(lab.version)}</span>`;
  document.title = `${lab.title} · Equity Uprise HQ`;
  const pic = lab.floors[step].picture;
  document.querySelector("[data-place]").innerHTML = interiorFigure(pic, "", `${lab.floors[step].heading}. A render of the HQ interior set, not a live view.`, "hq-fig hq-place");
  const back = document.querySelector("[data-back]");
  back.textContent = "‹ Equity Uprise HQ"; back.href = "./index.html";
}

/* ---------- F1 ---------- */
function machineCard(lab) {
  const m = lab.machine;
  return `<section class="panel" data-machine aria-labelledby="m-h"><h2 id="m-h">${esc(m.name)}</h2>
    <p class="mono">Serial ${esc(m.serial)} · ${esc(m.maker)}</p>
    <ul>${m.specs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    <h3>The ticket</h3><p>${esc(m.ticket)}</p></section>`;
}
function f1(view) {
  const { lab, me, signed_in: signedInNow } = view;
  const run = me && me.run && !me.run.completed_at ? me.run : null;
  const assignments = (me && me.assignments) || [];
  let action;
  if (!signedInNow) {
    const next = encodeURIComponent(location.pathname + location.search);
    action = `<section class="panel" data-state="signed_out"><h2>Check in</h2><p>Checking in starts your private lab record. Sign in with your McCluster account so you can stop and pick up again on any device.</p>
      <a class="btn primary" href="../account.html?next=${next}">Sign in to check in</a></section>`;
  } else if (run) {
    action = `<section class="panel"><h2>You are checked in</h2><p>Your lab is open. Pick up on Floor 5.</p><button class="btn primary" type="button" data-goto="F5">Go to Floor 5 ›</button></section>`;
  } else {
    action = `<section class="panel" data-checkin-panel><h2>Check in</h2><p>${esc(lab.floors.F1.intro)}</p>
      ${assignments.length ? `<label class="field">Run this lab for<select data-pilot><option value="">Myself (free lab)</option>${assignments.map((a) => `<option value="${esc(a.pilot_id)}">${esc(a.org_name)} cohort pilot</option>`).join("")}</select></label>` : ""}
      <label class="check"><input type="checkbox" data-ack> I understand the machine, the maker and every reading are fictional.</label>
      <button class="btn primary" type="button" data-checkin>Check in and start</button>
      <p class="status-line" data-lab-status role="status" aria-live="polite"></p></section>`;
  }
  return `${progress("F1")}${synthetic(lab)}<section class="panel"><h2 data-step-heading>Floor 1 · Meet the machine</h2><p>${esc(lab.short)} About ${esc(lab.minutes)} minutes.</p></section>${machineCard(lab)}${action}`;
}

/* ---------- F5 ---------- */
function f5(view) {
  const { lab, me } = view;
  const run = me.run;
  const ran = new Map(run.checks.map((c) => [c.check_id, c]));
  const seatGone = run.seat === "revoked";
  const tried = (list, id) => list.filter((x) => x[id]);
  return `${progress("F5")}${synthetic(lab)}
    ${seatGone ? `<div class="notice deny" data-seat-revoked><p>Your seat in this pilot was revoked, so this run is read-only. Nothing you recorded was deleted.</p></div>` : ""}
    <section class="panel"><h2 data-step-heading>Floor 5 · Gather evidence</h2><p>${esc(lab.floors.F5.intro)}</p>
      <h3>What the customer sees</h3><ul>${lab.symptoms.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></section>
    <section class="panel" aria-labelledby="checks-h"><h2 id="checks-h">Diagnostic checks</h2>
      <ul class="list" data-checks>${lab.checks.map((c) => {
        const r = ran.get(c.check_id);
        return `<li data-check="${esc(c.check_id)}" data-ran="${r ? "1" : "0"}"><div class="row"><b>${esc(c.label)}</b>${r ? '<span class="chip live">Done</span>' : ""}</div>
          ${r ? `<p class="lab-result">${esc(r.result)}</p>` : `<button class="btn" type="button" data-run-check="${esc(c.check_id)}" ${seatGone ? "disabled" : ""}>Run this check</button>`}</li>`;
      }).join("")}</ul>
      <p class="status-line" data-check-status role="status" aria-live="polite"></p></section>
    <section class="panel" aria-labelledby="dx-h"><h2 id="dx-h">What is wrong?</h2>
      ${run.diagnosed ? `<div class="notice" data-dx-done><b>Diagnosis:</b> ${esc(run.diagnoses.find((d) => d.correct).label)}</div>` : `
      <fieldset class="choices"><legend class="sr">Choose a diagnosis</legend>${lab.diagnoses.map((d) => `<label class="check"><input type="radio" name="dx" value="${esc(d.diagnosis_id)}"> ${esc(d.label)}</label>`).join("")}</fieldset>
      <button class="btn primary" type="button" data-diagnose ${seatGone || !run.checks.length ? "disabled" : ""}>Submit diagnosis</button>
      ${run.checks.length ? "" : '<p class="status-line">Run at least one check first.</p>'}`}
      ${tried(run.diagnoses, "diagnosis_id").length ? `<ul class="list" data-dx-history>${run.diagnoses.map((d, i) => `<li data-correct="${d.correct ? 1 : 0}"><div class="row"><b>Attempt ${i + 1}</b><span class="chip ${d.correct ? "live" : "gated"}">${d.correct ? "Correct" : "Not yet"}</span></div><span>${esc(d.label)}</span><span>${esc(d.feedback)}</span></li>`).join("")}</ul>` : ""}
      <p class="status-line" data-dx-status role="status" aria-live="polite"></p></section>
    ${run.diagnosed ? `<section class="panel" aria-labelledby="fx-h"><h2 id="fx-h">How do you fix it?</h2>
      ${run.fixed ? `<div class="notice" data-fix-done><b>Fix:</b> ${esc(run.fixes.find((f) => f.correct).label)}</div>` : `
      <fieldset class="choices"><legend class="sr">Choose a fix</legend>${lab.fixes.map((f) => `<label class="check"><input type="radio" name="fx" value="${esc(f.fix_id)}"> ${esc(f.label)}</label>`).join("")}</fieldset>
      <button class="btn primary" type="button" data-fix ${seatGone ? "disabled" : ""}>Submit fix</button>`}
      ${run.fixes.length ? `<ul class="list" data-fix-history>${run.fixes.map((f, i) => `<li data-correct="${f.correct ? 1 : 0}"><div class="row"><b>Attempt ${i + 1}</b><span class="chip ${f.correct ? "live" : "gated"}">${f.correct ? "Correct" : "Not yet"}</span></div><span>${esc(f.label)}</span><span>${esc(f.feedback)}</span></li>`).join("")}</ul>` : ""}
      <p class="status-line" data-fix-status role="status" aria-live="polite"></p></section>` : ""}
    ${run.diagnosed && run.fixed ? `<section class="panel"><h2>Ready for your report</h2><p>Floor 6 writes it up from exactly what you did here.</p><button class="btn primary" type="button" data-finish ${seatGone ? "disabled" : ""}>Go to Floor 6 and build my report ›</button><p class="status-line" data-finish-status role="status" aria-live="polite"></p></section>` : ""}`;
}

/* ---------- F6 / report ---------- */
export function reportHtml(r) {
  const money = (a) => (a == null ? "—" : a);
  return `<article class="report" data-report data-redacted="${r.redacted ? 1 : 0}">
    <header class="report-head"><p class="hq-eyebrow">Equity Uprise HQ · Diagnostic report</p>
      <h2>${esc(r.lab.title)}</h2>
      <p class="mono">${esc(r.machine.name)} · serial ${esc(r.machine.serial)} · lab ${esc(r.lab.lab_id)} v${esc(r.lab.version)}${r.completed_on ? ` · completed ${esc(r.completed_on)}` : ""}</p>
      <p class="report-notice"><b>Fictional lab.</b> ${esc(r.synthetic_notice)}${r.redacted ? " Shared copy: it names no person and shows no account." : ""}</p></header>
    <section><h3>Reported problem</h3><p>${esc(r.machine.ticket)}</p><ul>${r.symptoms.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></section>
    <section><h3>Evidence gathered</h3>${r.checks.length ? `<ol>${r.checks.map((c) => `<li><b>${esc(c.label)}.</b> ${esc(c.result)}</li>`).join("")}</ol>` : "<p>No checks were run.</p>"}</section>
    <section><h3>Diagnosis</h3><p>${esc(money(r.diagnosis))}</p><p class="mono">Attempts: ${esc(r.diagnosis_attempts)}</p></section>
    <section><h3>Recommended fix</h3><p>${esc(money(r.fix))}</p><p class="mono">Attempts: ${esc(r.fix_attempts)}</p></section>
    <section><h3>Automated rubric suggestion (${esc(r.auto.rubric_id)} v${esc(r.auto.rubric_version)})</h3>
      <p class="mono">${Object.entries(r.auto.scores).map(([k, v]) => `${esc(k)} ${esc(v)}/3`).join(" · ")} · total ${esc(r.auto.total)}/${esc(r.auto.max_total)}</p>
      <p>A suggestion from the recorded steps, not a grade. Only a facilitator grades, and any completion record is an internal Equity Uprise record, not a certification.</p></section>
    ${!r.redacted && r.timeline ? `<section><h3>Timeline</h3><ol class="mono">${r.timeline.map((t) => `<li>${esc(String(t.at).replace("T", " ").slice(0, 19))} · ${esc(t.what)}</li>`).join("")}</ol></section>` : ""}
  </article>`;
}
function f6(view, report) {
  const { lab, me } = view;
  const run = me.run;
  return `${progress("F6")}${synthetic(lab)}
    <section class="panel no-print"><h2 data-step-heading>Floor 6 · Your diagnostic report</h2><p>${esc(lab.floors.F6.intro)}</p>
      <div class="hq-actions"><button class="btn primary" type="button" data-print>Print or save as PDF</button><button class="btn" type="button" data-share>Create a share link</button></div>
      <p class="status-line" data-report-status role="status" aria-live="polite"></p>
      <div data-share-out></div>
      ${run.shares.length ? `<h3>Active share links</h3><ul class="list" data-shares>${run.shares.map((s) => `<li><div class="row"><span>Created ${esc(new Date(s.created_at).toLocaleString())}</span><button class="btn danger" type="button" data-revoke-share="${esc(s.id)}">Revoke</button></div></li>`).join("")}</ul>` : ""}
      <p>A share link shows a redacted copy: no name, no account, no timeline. You can revoke it at any time.</p></section>
    ${run.grade ? `<section class="panel no-print" data-feedback><h2>Facilitator feedback</h2><p class="mono">${Object.entries(run.grade.scores).map(([k, v]) => `${esc(k)} ${esc(v)}/3`).join(" · ")} · ${esc(run.grade.total)}/${esc(run.grade.max_total)} (rubric v${esc(run.grade.rubric_version)})</p><p>${esc(run.grade.feedback)}</p></section>` : ""}
    ${run.completion ? `<section class="panel no-print" data-completion><h2>Completion record</h2><p>${run.completion.revoked ? "This completion record was revoked." : `Issued ${esc(new Date(run.completion.issued_at).toLocaleDateString())}. An internal Equity Uprise record, not a certification.`}</p><p class="mono">record ${esc(run.completion.record_sha256.slice(0, 16))}…</p></section>` : ""}
    ${reportHtml(report)}
    <section class="panel no-print"><h2>Try it again</h2><p>Start a fresh run of the same machine. This report stays as it is.</p><button class="btn" type="button" data-again>Start a new run</button></section>`;
}

/* ---------- load and wire ---------- */
let view = null;
async function load(focus = true) {
  const r = await api(`/v1/hq/lab/${labId}`);
  if (!r.ok) {
    main.innerHTML = `<section class="panel" data-state="error"><h2>The lab could not be opened</h2><p>${esc(r.data.error || "The server could not be reached.")}</p><button class="btn" type="button" data-retry>Try again</button></section>`;
    return;
  }
  view = r.data;
  const run = view.me && view.me.run;
  let step = "F1";
  if (run && !run.completed_at) step = "F5";
  if (run && run.completed_at && !view.fresh) step = "F6";
  header(view.lab, step);
  if (step === "F6") {
    const rep = await api(`/v1/hq/lab/${labId}/report?session=${encodeURIComponent(run.session_id)}`);
    main.innerHTML = rep.ok ? f6(view, rep.data.report) : `<section class="panel"><h2>Report unavailable</h2><p>${esc(rep.data.error || "")}</p></section>`;
  } else {
    main.innerHTML = step === "F5" ? f5(view) : f1(view);
  }
  if (focus) focusHeading("[data-step-heading]");
}
function wire() {
  main.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const pilot = view && view.me && view.me.run ? view.me.run.pilot_id : null;
    const body = (extra) => ({ ...(pilot ? { pilot_id: pilot } : {}), ...extra });
    if (b.matches("[data-retry]")) return load();
    if (b.dataset.goto) return load();
    if (b.matches("[data-checkin]")) {
      const ack = $("[data-ack]").checked;
      const pick = $("[data-pilot]") ? $("[data-pilot]").value : "";
      b.disabled = true;
      const r = await api(`/v1/hq/lab/${labId}/checkin`, { method: "POST", body: { synthetic_ack: ack, source, ...(pick ? { pilot_id: pick } : {}) } });
      b.disabled = false;
      if (!r.ok) return say("[data-lab-status]", r.data.error || "Check-in was refused.", "err");
      view.fresh = false;
      return load();
    }
    if (b.dataset.runCheck) {
      b.disabled = true;
      const r = await api(`/v1/hq/lab/${labId}/check`, { method: "POST", body: body({ check_id: b.dataset.runCheck }) });
      if (!r.ok) { b.disabled = false; return say("[data-check-status]", r.data.error || "The check was refused.", "err"); }
      await load(false);
      say("[data-check-status]", `${r.data.check.label}: ${r.data.check.result}`, "ok");
      const li = $(`[data-check="${CSS.escape(r.data.check.check_id)}"]`); if (li) { li.setAttribute("tabindex", "-1"); li.focus(); }
      return;
    }
    if (b.matches("[data-diagnose]")) {
      const pick = main.querySelector('input[name="dx"]:checked');
      if (!pick) return say("[data-dx-status]", "Choose a diagnosis first.", "err");
      const r = await api(`/v1/hq/lab/${labId}/diagnose`, { method: "POST", body: body({ diagnosis_id: pick.value }) });
      if (!r.ok) return say("[data-dx-status]", r.data.error || "Refused.", "err");
      await load(false);
      say("[data-dx-status]", `${r.data.correct ? "Correct." : "Not yet."} ${r.data.feedback}`, r.data.correct ? "ok" : "err");
      focusHeading(r.data.correct ? "#fx-h" : "#dx-h");
      return;
    }
    if (b.matches("[data-fix]")) {
      const pick = main.querySelector('input[name="fx"]:checked');
      if (!pick) return say("[data-fix-status]", "Choose a fix first.", "err");
      const r = await api(`/v1/hq/lab/${labId}/fix`, { method: "POST", body: body({ fix_id: pick.value }) });
      if (!r.ok) return say("[data-fix-status]", r.data.error || "Refused.", "err");
      await load(false);
      say("[data-fix-status]", `${r.data.correct ? "Correct." : "Not yet."} ${r.data.feedback}`, r.data.correct ? "ok" : "err");
      focusHeading("#fx-h");
      return;
    }
    if (b.matches("[data-finish]")) {
      b.disabled = true;
      const r = await api(`/v1/hq/lab/${labId}/report`, { method: "POST", body: body({}) });
      if (!r.ok) { b.disabled = false; return say("[data-finish-status]", r.data.error || "The report could not be built.", "err"); }
      return load();
    }
    if (b.matches("[data-print]")) {
      api(`/v1/hq/lab/${labId}/report/export`, { method: "POST", body: { session_id: view.me.run.session_id, kind: "print" } });
      window.print();
      return;
    }
    if (b.matches("[data-share]")) {
      b.disabled = true;
      const r = await api(`/v1/hq/lab/${labId}/report/share`, { method: "POST", body: { session_id: view.me.run.session_id } });
      b.disabled = false;
      if (!r.ok) return say("[data-report-status]", r.data.error || "The link could not be created.", "err");
      const url = new URL(r.data.share.path, location.href).href;
      await load(false);
      $("[data-share-out]").innerHTML = `<label class="field">Your share link (shown once; copy it now)<input readonly data-share-url value="${esc(url)}"></label>`;
      $("[data-share-url]").focus(); $("[data-share-url]").select();
      say("[data-report-status]", "Link created. Anyone with it sees the redacted copy until you revoke it.", "ok");
      return;
    }
    if (b.dataset.revokeShare) {
      const r = await api(`/v1/hq/lab/${labId}/report/share/${b.dataset.revokeShare}/revoke`, { method: "POST", body: {} });
      if (!r.ok) return say("[data-report-status]", r.data.error || "Refused.", "err");
      await load(false);
      return say("[data-report-status]", "Link revoked. It no longer opens anything.", "ok");
    }
    if (b.matches("[data-again]")) {
      view.fresh = true;
      header(view.lab, "F1");
      main.innerHTML = f1({ ...view, me: { ...view.me, run: null } });
      focusHeading("[data-step-heading]");
    }
  });
}

async function shared(secret) {
  document.querySelector("[data-floor]").textContent = "Equity Uprise HQ · Shared report";
  document.querySelector("[data-title]").textContent = "Diagnostic report";
  const back = document.querySelector("[data-back]"); back.textContent = "‹ Try the lab yourself"; back.href = `./station.html?lab=${encodeURIComponent(labId)}&src=shared-report`;
  const r = await api(`/v1/hq/lab/shared/${encodeURIComponent(secret)}`);
  if (!r.ok) {
    main.innerHTML = `<section class="panel" data-state="share_gone"><h2 data-step-heading>This link does not open a report</h2><p>It was revoked by the person who made it, or it never existed.</p><a class="btn primary" href="./station.html?lab=${esc(labId)}&src=shared-report">Can you diagnose this machine?</a></section>`;
  } else {
    document.title = `${r.data.report.lab.title} · shared report`;
    main.innerHTML = `${reportHtml(r.data.report)}<section class="panel no-print"><h2>Think you can do better?</h2><a class="btn primary" href="./station.html?lab=${esc(labId)}&src=shared-report">Try the lab</a></section>`;
  }
  focusHeading("[data-step-heading], .report h2");
}

export async function mountLab(root, params) {
  main = root;
  labId = params.get("lab") || "";
  const src = (params.get("src") || "").toLowerCase();
  source = SOURCE.test(src) ? src : "direct";
  const m = /(?:^|&)share=([A-Za-z0-9_-]{32,64})(?:&|$)/.exec(location.hash.slice(1));
  if (m) return shared(m[1]);
  wire();
  await load();
  if (globalThis.MCC && globalThis.MCC.onAccountChange) globalThis.MCC.onAccountChange(() => load());
  return signedIn();
}

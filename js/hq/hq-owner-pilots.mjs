/* Equity Uprise HQ owner operations for cohort pilots and the funnel: pilot pricing and seat limits (no price is
   ever filled in for the owner), booking requests through inquiry → quoted → accepted → scheduled, the pilots
   themselves (seats, lab, facilitator), completion revocation, and funnel counts by source. Loaded only after
   GET /v1/hq/admin/pilots answered 2xx (requireHouseOwner); every action is checked again by the server and
   recorded in control_audit. A quote link is shown once, here, for the owner to send; nothing is sent from here. */
import { api, esc } from "./hq-api.mjs";

const usd = (cents, cur = "usd") => (cents == null ? "not set" : new Intl.NumberFormat(undefined, { style: "currency", currency: cur.toUpperCase() }).format(cents / 100));
const STAGE_LABEL = { hq_tour_view: "Tour", hq_lab_start: "Lab start", hq_lab_complete: "Lab done", hq_report_export: "Report export", hq_pilot_inquiry: "Pilot inquiry" };

export function mountOwnerPilots(el, state) {
  if (!el) return;
  let s = state;
  const draw = (funnel, link) => {
    const st = s.settings;
    el.innerHTML = `
      <div class="panel" data-owner-pilot-settings>
        <h2>Pilot pricing and seats</h2>
        <p>Stripe: <b>${esc(s.stripe_mode || "not connected")}</b>. Checkout ${st.checkout_enabled ? "on" : "off"}; live charges ${st.live_charges_enabled ? "on" : "off"}.</p>
        <form data-settings class="grid2">
          <label class="field">Price per seat in cents (empty = no price)<input type="number" name="price" min="100" step="1" value="${st.price_per_seat_cents ?? ""}"></label>
          <label class="field">Currency<input name="currency" maxlength="3" value="${esc(st.currency)}"></label>
          <label class="field">Fewest seats<input type="number" name="seat_min" min="1" max="1000" value="${esc(st.seat_min)}"></label>
          <label class="field">Most seats<input type="number" name="seat_max" min="1" max="1000" value="${esc(st.seat_max)}"></label>
          <label class="check"><input type="checkbox" name="checkout_enabled" ${st.checkout_enabled ? "checked" : ""}> Partners may pay an accepted quote by card</label>
          <label class="check"><input type="checkbox" name="live_charges_enabled" ${st.live_charges_enabled ? "checked" : ""}> Allow live charges (otherwise only a Stripe test key works)</label>
          <button class="btn" type="submit">Save pilot settings</button>
        </form>
      </div>
      <div class="panel" data-owner-requests>
        <h2>Pilot requests</h2>
        ${link ? `<div class="notice" data-quote-link><p>Quote link (shown once; send it yourself):</p><input readonly value="${esc(new URL(link, location.href).href)}"></div>` : ""}
        <ul class="list">${s.requests.length ? s.requests.map((r) => `<li data-request="${esc(r.id)}" data-status="${esc(r.status)}">
          <div class="row"><b>${esc(r.org_name)}</b><span class="chip ${r.status === "scheduled" ? "live" : r.status === "declined" || r.status === "cancelled" ? "not_wired" : "gated"}">${esc(r.status)}</span></div>
          <span>${esc(r.org_type.replace(/_/g, " "))} · ${esc(r.seat_count)} seats requested · from ${esc(r.source)} · ${esc(new Date(r.created_at).toLocaleDateString())}</span>
          <span>${esc(r.contact_name)} · <span class="mono">${esc(r.contact_email)}</span>${r.contact_phone ? ` · ${esc(r.contact_phone)}` : ""}</span>
          ${r.preferred_start || r.schedule_notes ? `<span>Schedule: ${esc(r.preferred_start || "")} ${esc(r.schedule_notes || "")}</span>` : ""}
          ${r.equipment_loan_interest ? `<span>Wants to borrow equipment${r.equipment_notes ? `: ${esc(r.equipment_notes)}` : ""}</span>` : ""}
          ${r.quote_total_cents != null ? `<span>Quote: <b>${esc(usd(r.quote_total_cents, r.quote_currency))}</b> for ${esc(r.quote_seat_count)} seats · payment ${esc(r.payment_status)}${r.payment_livemode === false ? " (test)" : ""}</span>` : ""}
          ${["inquiry", "quoted"].includes(r.status) ? `<form data-quote-form="${esc(r.id)}" class="grid2">
            <label class="field">Seats<input type="number" name="seat_count" min="${esc(st.seat_min)}" max="${esc(st.seat_max)}" value="${esc(r.quote_seat_count || r.seat_count)}"></label>
            <label class="field">Total in cents${st.price_per_seat_cents == null ? " (required: no price set)" : " (empty = seats × price)"}<input type="number" name="total_cents" min="100" step="1" ${st.price_per_seat_cents == null ? "required" : ""}></label>
            <label class="field">Note to the partner (optional)<input name="note" maxlength="1000"></label>
            <button class="btn primary" type="submit">${r.status === "quoted" ? "Revise quote (new link)" : "Send quote"}</button></form>` : ""}
          ${r.status === "accepted" ? `<form data-schedule-form="${esc(r.id)}" class="grid2">
            <label class="field">Starts<input type="date" name="starts_on"></label><label class="field">Ends<input type="date" name="ends_on"></label>
            <label class="field">Facilitator account ID (optional)<input name="facilitator_user_id" pattern="[0-9a-fA-F-]{36}"></label>
            <button class="btn primary" type="submit">Schedule the pilot</button></form>` : ""}
          <div class="hq-actions">${["inquiry", "quoted"].includes(r.status) ? `<button class="btn" type="button" data-decline="${esc(r.id)}">Decline</button>` : ""}${["inquiry", "quoted", "accepted"].includes(r.status) ? `<button class="btn danger" type="button" data-cancel="${esc(r.id)}">Cancel</button>` : ""}</div>
        </li>`).join("") : "<li>No requests yet.</li>"}</ul>
      </div>
      <div class="panel" data-owner-pilots>
        <h2>Scheduled pilots</h2>
        <ul class="list">${s.pilots.length ? s.pilots.map((p) => `<li data-pilot-id="${esc(p.id)}">
          <div class="row"><b>${esc(p.org_name || "Pilot")}</b><span class="mono">${esc(p.seats.length)}/${esc(p.seat_limit)} seats · ${esc(p.status)}</span></div>
          <span>Lab ${esc(p.lab_id)} v${esc(p.lab_version)} · ${esc(p.starts_on || "start not set")} → ${esc(p.ends_on || "end not set")} · facilitator ${p.facilitator_user_id ? `<span class="mono">${esc(p.facilitator_user_id.slice(0, 8))}</span>` : "not assigned"}</span>
          <ul class="list">${p.seats.map((x) => `<li><div class="row"><span class="mono">${esc(x.user_id || "unknown")}</span><button class="btn danger" type="button" data-revoke-seat="${esc(p.id)}|${esc(x.user_id)}">Revoke seat</button></div></li>`).join("")}</ul>
          <form data-seat-form="${esc(p.id)}" class="grid2"><label class="field">Learner account ID<input name="user_id" required pattern="[0-9a-fA-F-]{36}"></label><button class="btn" type="submit">Grant a seat</button></form>
          <form data-assign-form="${esc(p.id)}" class="grid2"><label class="field">Facilitator account ID<input name="facilitator_user_id" pattern="[0-9a-fA-F-]{36}" value="${esc(p.facilitator_user_id || "")}"></label>
            <label class="field">Lab<select name="lab_id"><option value="diagnose-bench-07">diagnose-bench-07 · Can you diagnose this machine?</option></select></label>
            <button class="btn" type="submit">Assign lab and facilitator</button></form>
        </li>`).join("") : "<li>No pilots scheduled.</li>"}</ul>
      </div>
      <div class="panel" data-owner-funnel>
        <h2>Funnel by source</h2>
        ${funnel ? `<div class="table-wrap"><table class="funnel"><thead><tr><th>Source</th>${funnel.stages.map((x) => `<th>${esc(STAGE_LABEL[x] || x)}</th>`).join("")}<th>Tour → lab</th><th>Lab → done</th><th>Tour → inquiry</th></tr></thead>
          <tbody>${funnel.sources.map((r) => `<tr data-funnel-source="${esc(r.source)}"><td>${esc(r.source)}</td>${funnel.stages.map((x) => `<td>${esc(r.counts[x])}</td>`).join("")}<td>${r.conversion.tour_to_lab_start ?? "—"}${r.conversion.tour_to_lab_start != null ? "%" : ""}</td><td>${r.conversion.lab_start_to_complete ?? "—"}${r.conversion.lab_start_to_complete != null ? "%" : ""}</td><td>${r.conversion.tour_to_pilot_inquiry ?? "—"}${r.conversion.tour_to_pilot_inquiry != null ? "%" : ""}</td></tr>`).join("") || `<tr><td colspan="9">No funnel events yet.</td></tr>`}</tbody></table></div>
          <p>${esc(funnel.note)}</p>` : "<p>Loading…</p>"}
      </div>
      <p class="status-line" data-pilots-status role="status" aria-live="polite"></p>`;
  };
  const say = (msg, tone = "") => { const n = el.querySelector("[data-pilots-status]"); if (n) { n.textContent = msg; n.className = "status-line " + tone; } };
  let funnel = null;
  async function refresh(msg, link) {
    const [r, f] = await Promise.all([api("/v1/hq/admin/pilots"), api("/v1/hq/admin/funnel")]);
    if (r.ok) s = r.data;
    if (f.ok) funnel = f.data.funnel;
    draw(funnel, link);
    if (msg) say(msg, r.ok ? "ok" : "err");
  }
  async function act(path, payload, done) {
    const r = await api(path, { method: "POST", body: payload });
    if (!r.ok) { say(r.data.error || "Refused.", "err"); return r; }
    await refresh(done, r.data.link && r.data.link.path);
    return r;
  }
  el.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = Object.fromEntries(new FormData(f));
    if (f.matches("[data-settings]")) await act("/v1/hq/admin/pilot/settings", { price_per_seat_cents: v.price === "" ? null : Number(v.price), currency: v.currency, seat_min: Number(v.seat_min), seat_max: Number(v.seat_max), checkout_enabled: Boolean(v.checkout_enabled), live_charges_enabled: Boolean(v.live_charges_enabled) }, "Pilot settings saved.");
    if (f.dataset.quoteForm) await act(`/v1/hq/admin/pilot/requests/${f.dataset.quoteForm}/quote`, { seat_count: Number(v.seat_count), total_cents: v.total_cents === "" ? undefined : Number(v.total_cents), note: v.note || undefined }, "Quote ready. Copy the link above and send it yourself.");
    if (f.dataset.scheduleForm) await act(`/v1/hq/admin/pilot/requests/${f.dataset.scheduleForm}/schedule`, { starts_on: v.starts_on || undefined, ends_on: v.ends_on || undefined, facilitator_user_id: v.facilitator_user_id || undefined }, "Pilot scheduled.");
    if (f.dataset.seatForm) await act(`/v1/hq/admin/pilots/${f.dataset.seatForm}/seats`, { user_id: v.user_id.trim() }, "Seat granted.");
    if (f.dataset.assignForm) await act(`/v1/hq/admin/pilots/${f.dataset.assignForm}/assign`, { facilitator_user_id: v.facilitator_user_id.trim() || null, lab_id: v.lab_id }, "Pilot updated.");
  });
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.decline) await act(`/v1/hq/admin/pilot/requests/${b.dataset.decline}/decline`, {}, "Request declined.");
    if (b.dataset.cancel) await act(`/v1/hq/admin/pilot/requests/${b.dataset.cancel}/cancel`, {}, "Request cancelled.");
    if (b.dataset.revokeSeat) { const [p, u] = b.dataset.revokeSeat.split("|"); await act(`/v1/hq/admin/pilots/${p}/seats/${u}/revoke`, {}, "Seat revoked. The learner's record stays."); }
  });
  draw(null);
  refresh();
}

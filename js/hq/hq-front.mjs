/* Equity Uprise HQ front door (/hq/): the short tour with its two calls to action, the cohort pilot request form,
   and a partner's quote (/hq/index.html#quote=<secret>: the secret stays in the fragment, never in a request URL's
   query or a Referer). The server decides everything: the seat limits and whether a price exists come from
   GET /v1/hq/pilot/terms, a request is accepted or refused by POST /v1/hq/pilot/requests, and whether checkout is
   possible, and exactly why not, comes back with the quote. Nothing here charges money by itself.

   Funnel: one tour view per browser visit (a random id kept in sessionStorage for this tab), never under Global
   Privacy Control or Do Not Track; the source is the page's ?src= (or utm_source), carried on the lab link. */
import { api, esc } from "./hq-api.mjs";

const SOURCE = /^[a-z0-9_-]{1,40}$/;
const params = new URLSearchParams(location.search);
export const source = (() => { const v = (params.get("src") || params.get("utm_source") || "").toLowerCase(); return SOURCE.test(v) ? v : "direct"; })();
const usd = (cents, cur = "usd") => (cents == null ? "—" : new Intl.NumberFormat(undefined, { style: "currency", currency: cur.toUpperCase() }).format(cents / 100));

function privacySignal() {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || globalThis.doNotTrack === "1";
}
function tourVisit() {
  let id = null;
  try { id = sessionStorage.getItem("hq-tour-visit"); } catch (e) { id = null; }
  if (!id) { id = crypto.randomUUID(); try { sessionStorage.setItem("hq-tour-visit", id); } catch (e) { /* private mode: count this view alone */ } }
  return id;
}
function countTour() {
  if (privacySignal()) return;
  api("/v1/hq/funnel/tour", { method: "POST", body: { visit: tourVisit(), source } });
}
function carrySource() {
  const lab = document.querySelector("[data-lab-cta]");
  if (lab && source !== "direct") lab.href = `./station.html?lab=diagnose-bench-07&src=${encodeURIComponent(source)}`;
}

/* ---------- pilot request ---------- */
function form(terms) {
  const price = terms.priced ? `<p>Pilot pricing: <b>${esc(usd(terms.price_per_seat_cents, terms.currency))}</b> per seat. Your quote confirms the total.</p>` : "<p>Pricing is quoted per pilot.</p>";
  return `${price}
    <form data-pilot-form class="grid2" novalidate>
      <label class="field">Organization<input name="org_name" required minlength="2" maxlength="160" autocomplete="organization"></label>
      <label class="field">Type<select name="org_type" required><option value="">Choose…</option><option value="school">School</option><option value="workforce_program">Workforce program</option><option value="repair_shop">Repair shop</option><option value="other">Other</option></select></label>
      <label class="field">Your name<input name="contact_name" required minlength="2" maxlength="120" autocomplete="name"></label>
      <label class="field">Email<input type="email" name="contact_email" required maxlength="254" autocomplete="email"></label>
      <label class="field">Phone (optional)<input type="tel" name="contact_phone" maxlength="32" autocomplete="tel"></label>
      <label class="field">Seats (${esc(terms.seat_min)}–${esc(terms.seat_max)})<input type="number" name="seat_count" required min="${esc(terms.seat_min)}" max="${esc(terms.seat_max)}" step="1" inputmode="numeric"></label>
      <label class="field">Preferred start (optional)<input type="date" name="preferred_start"></label>
      <label class="field">Scheduling notes (optional)<textarea name="schedule_notes" maxlength="1000" placeholder="Days, times, term dates, time zone"></textarea></label>
      <label class="check"><input type="checkbox" name="equipment_loan_interest"> We would like to borrow lab equipment</label>
      <label class="field">Equipment notes (optional)<textarea name="equipment_notes" maxlength="1000"></textarea></label>
      <label class="sr" aria-hidden="true">Leave empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <button class="btn primary" type="submit">Request a pilot</button>
    </form>
    <p class="status-line" data-pilot-status role="status" aria-live="polite"></p>`;
}
async function mountPilot() {
  const body = document.querySelector("[data-pilot-body]");
  if (!body) return;
  const t = await api("/v1/hq/pilot/terms");
  if (!t.ok) { body.innerHTML = `<p class="status-line err">Pilot requests are not open right now. ${esc(t.data.error || "")}</p>`; return; }
  body.innerHTML = form(t.data.terms);
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = Object.fromEntries(new FormData(f));
    const status = body.querySelector("[data-pilot-status]");
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true; status.textContent = "Sending…"; status.className = "status-line";
    const r = await api("/v1/hq/pilot/requests", { method: "POST", body: {
      org_name: v.org_name, org_type: v.org_type, contact_name: v.contact_name, contact_email: v.contact_email,
      contact_phone: v.contact_phone || undefined, seat_count: Number(v.seat_count), preferred_start: v.preferred_start || undefined,
      schedule_notes: v.schedule_notes || undefined, equipment_loan_interest: Boolean(v.equipment_loan_interest),
      equipment_notes: v.equipment_notes || undefined, website: v.website || undefined, source,
    } });
    btn.disabled = false;
    if (!r.ok) { status.textContent = r.data.error || "The request was refused."; status.className = "status-line err"; return; }
    body.innerHTML = `<div class="notice" data-pilot-sent tabindex="-1"><p><b>Request received.</b> We'll reply with a quote. Reference <span class="mono">${esc(String(r.data.request_id).slice(0, 8))}</span>.</p></div>`;
    body.querySelector("[data-pilot-sent]").focus();
  });
}

/* ---------- a partner's quote ---------- */
const BLOCKED = {
  already_paid: "This quote is paid.",
  quote_not_accepted: "Accept the quote first.",
  no_price_configured: "Online payment is not set up for pilots yet; we will invoice you.",
  checkout_disabled_by_owner: "Online payment is switched off for pilots; we will invoice you.",
  stripe_not_configured: "Online payment is not connected yet; we will invoice you.",
  stripe_key_unrecognized: "Online payment is misconfigured; we will invoice you.",
  live_charges_off: "Online payment is in test mode only and cannot take a real card yet; we will invoice you.",
};
async function mountQuote(secret) {
  const slot = document.querySelector("[data-quote]");
  if (!slot) return;
  const draw = async (msg, tone) => {
    const r = await api(`/v1/hq/pilot/quote/${encodeURIComponent(secret)}`);
    if (!r.ok) { slot.innerHTML = `<div class="notice deny" data-quote-state="missing"><p>${esc(r.data.error || "This quote link does not open a quote.")}</p></div>`; return; }
    const qv = r.data.quote;
    const paid = qv.payment.status === "paid";
    slot.innerHTML = `<section class="panel" data-quote-state="${esc(qv.status)}" data-payment="${esc(qv.payment.status)}" aria-labelledby="q-h">
      <h3 id="q-h" tabindex="-1">Your quote · ${esc(qv.org_name)}</h3>
      <p class="money">${esc(usd(qv.total_cents, qv.currency))}</p>
      <p>${esc(qv.seats)} seats · status <b>${esc(qv.status)}</b>${paid ? ` · paid${qv.payment.test_mode ? " (test mode, no real charge)" : ""}` : ""}</p>
      ${qv.note ? `<p>${esc(qv.note)}</p>` : ""}
      <div class="hq-actions">
        ${qv.status === "quoted" ? '<button class="btn primary" type="button" data-accept>Accept this quote</button>' : ""}
        ${qv.checkout.available ? '<button class="btn primary" type="button" data-pay>Pay by card</button>' : ""}
      </div>
      ${!qv.checkout.available && qv.status !== "quoted" && !paid ? `<p data-checkout-blocked="${esc(qv.checkout.blocked_by)}">${esc(BLOCKED[qv.checkout.blocked_by] || "Online payment is not available for this quote.")}</p>` : ""}
      <p class="status-line" data-quote-status role="status" aria-live="polite"></p></section>`;
    if (msg) { const s = slot.querySelector("[data-quote-status]"); s.textContent = msg; s.className = "status-line " + (tone || ""); }
  };
  slot.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.matches("[data-accept]")) {
      const r = await api(`/v1/hq/pilot/quote/${encodeURIComponent(secret)}/accept`, { method: "POST", body: {} });
      return draw(r.ok ? "Quote accepted. We'll be in touch to schedule." : (r.data.error || "Refused."), r.ok ? "ok" : "err");
    }
    if (b.matches("[data-pay]")) {
      b.disabled = true;
      const r = await api(`/v1/hq/pilot/quote/${encodeURIComponent(secret)}/checkout`, { method: "POST", body: {} });
      if (r.ok && r.data.url) { location.assign(r.data.url); return; }
      b.disabled = false;
      return draw(BLOCKED[r.data.detail && r.data.detail.blocked_by] || r.data.error || "Checkout could not start.", "err");
    }
  });
  await draw();
  document.getElementById("pilot").scrollIntoView();
  slot.querySelector("#q-h")?.focus({ preventScroll: true });
}

export function mountFront() {
  carrySource();
  countTour();
  mountPilot();
  const m = /(?:^|&)quote=([A-Za-z0-9_-]{32,64})(?:&|$)/.exec(location.hash.slice(1));
  if (m) mountQuote(m[1]);
  const done = params.get("checkout");
  if (done) {
    const slot = document.querySelector("[data-quote]");
    if (slot && !m) slot.innerHTML = `<div class="notice" data-checkout-return="${esc(done)}"><p>${done === "done" ? "Thank you. Open your quote link again to see the payment confirmed." : "Checkout was cancelled; nothing was charged."}</p></div>`;
  }
}

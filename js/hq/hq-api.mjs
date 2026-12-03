/* Equity Uprise HQ: the one way these pages talk to Worker mccluster. The session is the shared M Account
   (js/mcc-auth.js); a token goes only in the Authorization header, never in a URL. The server decides every
   access; nothing here is a permission check. */
/* The API host. A local staging run (scripts/staging/hq-funnel/serve.mjs) may point loopback pages at its own
   in-process Worker; nothing but a loopback page can change it. */
const LOOPBACK = /^(127\.0\.0\.1|localhost)$/.test(globalThis.location ? location.hostname : "");
export const API = (LOOPBACK && typeof globalThis.MCC_HQ_API_ORIGIN === "string" && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(globalThis.MCC_HQ_API_ORIGIN))
  ? globalThis.MCC_HQ_API_ORIGIN : "https://api.mccluster.org";
export const STATION_ID = /^(b1|f[1-6]|l7)-[a-z0-9-]{2,60}$/;
export const FLOOR_ORDER = ["L7", "F6", "F5", "F4", "F3", "F2", "F1", "B1"];

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function signedIn() {
  try { return Boolean(globalThis.MCC && globalThis.MCC.session && globalThis.MCC.session()?.access_token); } catch (e) { return false; }
}
export function accountId() {
  try { return globalThis.MCC && globalThis.MCC.account ? globalThis.MCC.account() : null; } catch (e) { return null; }
}

/* Calls the API; answers { ok, status, data }. A refused call is data, not an exception. */
export async function api(path, { method = "GET", body } = {}) {
  const init = { method, headers: { "content-type": "application/json" }, cache: "no-store" };
  if (body !== undefined) init.body = JSON.stringify(body);
  let res;
  try {
    res = globalThis.MCC && globalThis.MCC.authFetch ? await globalThis.MCC.authFetch(API + path, init) : await fetch(API + path, init);
  } catch (error) {
    return { ok: false, status: error && error.status ? error.status : 0, data: { error: error && error.message ? error.message : "The server could not be reached." } };
  }
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { ok: res.ok, status: res.status, data: data || {} };
}

export function chip(status) {
  const label = { live: "Live", gated: "Gated", not_wired: "Not wired" }[status] || "Not wired";
  return `<span class="chip ${esc(status in { live: 1, gated: 1 } ? status : "not_wired")}">${label}</span>`;
}

export const REASONS = {
  not_bound: "the owner has not bound it to a project or exercise yet",
  disabled: "the owner has switched it off",
  misbound: "it is bound to the wrong kind of record",
  not_provisioned: "its database tables are not provisioned yet",
  unavailable: "the station register could not be read just now",
};

/* A picture of where a floor or station sits in the HQ Interior v2 set: a downscaled review render committed
   under /hq/interiors/ (see manifest.json). It is a picture, not a plan, and never stands in for a working lab. */
const IMAGE = /^[A-Z0-9_]{3,40}$/;
export function interiorFigure(name, alt, caption = "", cls = "hq-fig") {
  if (!name || !IMAGE.test(name)) return "";
  return `<figure class="${esc(cls)}"><img src="./interiors/${name}.webp" width="960" height="540" loading="lazy" decoding="async" alt="${esc(alt || "")}">${caption ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`;
}
export function anchorLine(interior) {
  if (!interior || !interior.anchor) return "";
  return `<p class="hq-anchor"><span class="mono">${esc(interior.anchor)}</span> ${esc(interior.label)}</p>`;
}

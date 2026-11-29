/* Equity Uprise HQ scroll view: the mobile 2D way into the building. Floor by floor, a sticky elevator, and a
   card per station with its true status. Live and gated stations link to the one station route
   (/hq/station.html?id=<station>), the same route the 3D building opens; a station that is not wired has no button.
   The owner's controls at the foot load only after the server says this account is the house owner. */
import { api, esc, chip, REASONS, FLOOR_ORDER, signedIn, interiorFigure, anchorLine } from "./hq-api.mjs";
import { mountFront } from "./hq-front.mjs";

const floorsEl = document.querySelector("[data-floors]");
const elevator = document.querySelector("[data-elevator] ol");

function stationCard(st) {
  const wired = st.status !== "not_wired";
  const reason = st.status === "gated" && st.reason ? `<p>Gated: ${esc(REASONS[st.reason] || st.reason.replace(/_/g, " "))}.</p>` : "";
  const synthetic = st.synthetic ? '<span class="chip synthetic">Synthetic</span>' : "";
  const href = wired ? `.${st.route.slice(3)}` : null; // "/hq/station.html?id=…" -> "./station.html?id=…"
  return `<article class="hq-card" data-station-card="${esc(st.id)}" data-status="${esc(st.status)}">
    <div class="meta">${chip(st.status)}${synthetic}<code>${esc(st.id)}</code><span>${esc(st.module)}</span></div>
    <h3>${esc(st.activity)}</h3>
    ${anchorLine(st.interior)}
    <p>${esc(st.note)}</p>
    ${reason}
    ${wired ? `<div class="hq-actions"><a class="btn ${st.status === "live" ? "primary" : ""}" href="${esc(href)}">Open station</a></div>` : ""}
  </article>`;
}

function render(dir) {
  const floors = [...dir.floors].sort((a, b) => FLOOR_ORDER.indexOf(a.id) - FLOOR_ORDER.indexOf(b.id));
  elevator.innerHTML = floors.map((f) => `<li><a href="#floor-${esc(f.id)}" data-elev="${esc(f.id)}"><span>${esc(f.id)}</span><span class="hq-elev-label">${esc(f.title)}</span></a></li>`).join("");
  floorsEl.innerHTML = floors.map((f) => `<section class="hq-floor" id="floor-${esc(f.id)}" aria-labelledby="h-${esc(f.id)}">
      <h2 id="h-${esc(f.id)}"><span class="lv">${esc(f.id)}</span>${esc(f.title)}</h2>
      <p class="hq-training">${esc(f.training)}</p>
      ${f.interior ? interiorFigure(f.interior.image, f.interior.alt, "", "hq-fig hq-floor-fig") : ""}
      <div class="hq-cards">${f.stations.map(stationCard).join("")}</div>
    </section>`).join("");
  watchFloors(floors.map((f) => f.id));
}

function watchFloors(ids) {
  if (!("IntersectionObserver" in globalThis)) return;
  const links = new Map(ids.map((id) => [id, elevator.querySelector(`[data-elev="${id}"]`)]));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const id = e.target.id.replace("floor-", "");
      for (const [k, a] of links) a && a.setAttribute("aria-current", String(k === id));
    }
  }, { rootMargin: "-30% 0px -60% 0px" });
  for (const id of ids) { const s = document.getElementById("floor-" + id); if (s) io.observe(s); }
}

async function boot() {
  mountFront();
  const res = await api("/v1/hq/stations");
  if (!res.ok || !Array.isArray(res.data.floors)) {
    floorsEl.innerHTML = `<p class="status-line err">The station directory could not be loaded. ${esc(res.data.error || "")}</p>`;
    return;
  }
  render(res.data);
  if (location.hash && document.querySelector(location.hash.replace(/[^#a-zA-Z0-9_-]/g, ""))) {
    document.querySelector(location.hash.replace(/[^#a-zA-Z0-9_-]/g, "")).scrollIntoView();
  }
  if (signedIn()) {
    const [owner, pilots, facilitate] = await Promise.all([api("/v1/hq/admin/state"), api("/v1/hq/admin/pilots"), api("/v1/hq/facilitate")]);
    if (owner.ok) {
      const { mountOwnerControls } = await import("./hq-owner.mjs");
      mountOwnerControls(document.querySelector("[data-owner]"), owner.data, res.data);
    }
    if (pilots.ok) {
      const { mountOwnerPilots } = await import("./hq-owner-pilots.mjs");
      document.querySelector("[data-owner]").hidden = false;
      mountOwnerPilots(document.querySelector("[data-owner-pilots-body]"), pilots.data);
    }
    if (facilitate.ok) {
      const { mountFacilitate } = await import("./hq-facilitate.mjs");
      mountFacilitate(document.querySelector("[data-facilitate]"), facilitate.data);
    }
  }
}
boot();

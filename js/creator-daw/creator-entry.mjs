/* Creator Studio (creator.html): the normal-navigation way into the DAW. Without ?project it lists the private
   projects this account belongs to (and lets any signed-in member create one); with ?project=<id>[&view=…] it
   opens the DAW over that project. The project is the same one the Floor 4 objects open in the HQ, and the server
   decides access from its membership on every call (GET/POST /v1/hq/studio/projects[/<id>]). */
import { api, signedIn } from "../hq/hq-api.mjs";
import { mountDaw } from "./daw.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const params = new URLSearchParams(location.search);
const project = params.get("project");
const UUID = /^[0-9a-f-]{36}$/i;

function renderProjectList(list, { projects, error, unprovisioned, invalidParam }) {
  list.hidden = false;
  list.innerHTML = `<h2>Studio projects</h2>
    <p>Private multitrack sessions for recording vocals, arranging beats and stems, mixing, and exporting masters. The same projects open from Floor 4 of Equity Uprise HQ.</p>
    ${invalidParam ? '<p class="creator-status bad" role="status">That project link was invalid. Open one of your projects below or start a new one.</p>' : ""}
    ${unprovisioned ? '<p class="creator-status" role="status">Multitrack DAW project tables are awaiting database migration in this environment. You can still record with the Take bench and submit releases below.</p>' : `
      <form class="studio-create-form" id="studioCreateForm">
        <label class="sr-only" for="studioProjectTitle">New project title</label>
        <input id="studioProjectTitle" name="title" type="text" minlength="3" maxlength="120" required placeholder="New DAW session title (e.g. Late Night Verses)">
        <button class="creator-btn primary" id="studioCreateBtn" type="submit">+ New DAW project</button>
      </form>
      <div class="creator-status${error ? " bad" : ""}" id="studioCreateStatus" role="status" aria-live="polite">${error ? esc(error) : ""}</div>
    `}
    ${projects.length ? `<ul class="studio-project-list">${projects.map((p) => `<li data-studio-project="${esc(p.id)}"><b>${esc(p.title)}</b> <span>${esc(p.role)}</span>
      <span class="studio-project-links"><a href="creator.html?project=${esc(p.id)}&view=record">Record</a> · <a href="creator.html?project=${esc(p.id)}&view=arrange">Arrange</a> · <a href="creator.html?project=${esc(p.id)}&view=mixer">Mix</a> · <a href="creator.html?project=${esc(p.id)}&view=archive">Archive</a></span></li>`).join("")}</ul>`
      : (unprovisioned ? "" : '<div class="creator-status">No DAW projects yet. Start your first session above.</div>')}`;

  const form = document.getElementById("studioCreateForm");
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("studioProjectTitle");
    const btn = document.getElementById("studioCreateBtn");
    const st = document.getElementById("studioCreateStatus");
    const title = (input?.value || "").trim();
    if (title.length < 3) {
      if (st) { st.textContent = "Give the project at least 3 characters."; st.className = "creator-status bad"; }
      return;
    }
    if (btn) btn.disabled = true;
    if (st) { st.textContent = "Creating project…"; st.className = "creator-status"; }
    const created = await api("/v1/hq/studio/projects", { method: "POST", body: { title } });
    if (!created.ok || !created.data?.project?.id) {
      if (btn) btn.disabled = false;
      if (st) { st.textContent = created.data?.error || "Could not create project."; st.className = "creator-status bad"; }
      return;
    }
    location.assign(`creator.html?project=${encodeURIComponent(created.data.project.id)}&view=record`);
  });
}

async function boot() {
  if (project && UUID.test(project)) {
    document.body.classList.add("studio-daw-mode");
    const back = document.getElementById("studioProjects");
    if (back) {
      back.hidden = false;
      back.innerHTML = '<div class="creator-actions"><a class="creator-btn quiet" href="creator.html">← All DAW projects &amp; releases</a></div>';
    }
    const host = document.getElementById("studioDaw");
    host.hidden = false;
    if (!signedIn()) {
      const next = encodeURIComponent(location.pathname + location.search);
      host.innerHTML = `<section class="creator-card wide"><h2>Sign in to open this project</h2><p>Private projects open only for their members.</p><a class="button" href="account.html?next=${next}">Sign in</a></section>`;
      return;
    }
    window.MCC_STUDIO_DAW = await mountDaw(host, { projectId: project, view: params.get("view") || "record", api, context: "Creator Studio" });
    return;
  }
  const list = document.getElementById("studioProjects");
  if (!list || !signedIn()) return;
  const r = await api("/v1/hq/studio/projects");
  const projects = Array.isArray(r.data?.projects) ? r.data.projects : [];
  const unprovisioned = !r.ok && (r.status === 503 || r.data?.detail?.state === "not_provisioned");
  const error = !r.ok && !unprovisioned ? (r.data?.error || "Could not load Studio projects.") : "";
  renderProjectList(list, { projects, error, unprovisioned, invalidParam: Boolean(project) });
}
boot();

/* Creator Studio (creator.html): the normal-navigation way into the DAW. Without ?project it lists the private
   projects this account belongs to; with ?project=<id>[&view=…] it opens the DAW over that project. The project
   is the same one the Floor 4 objects open in the HQ, and the server decides access from its membership on every
   call (GET /v1/hq/studio/projects[/<id>]). */
import { api, signedIn } from "../hq/hq-api.mjs";
import { mountDaw } from "./daw.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const params = new URLSearchParams(location.search);
const project = params.get("project");
const UUID = /^[0-9a-f-]{36}$/i;

async function boot() {
  if (project && UUID.test(project)) {
    document.body.classList.add("studio-daw-mode");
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
  if (!r.ok || !projects.length) return;
  list.hidden = false;
  list.innerHTML = `<h2>Studio projects</h2><p>Private projects you are a member of. Each opens in the DAW; the same projects open from Floor 4 of the HQ.</p>
    <ul class="studio-project-list">${projects.map((p) => `<li data-studio-project="${esc(p.id)}"><b>${esc(p.title)}</b> <span>${esc(p.role)}</span>
      <a href="creator.html?project=${esc(p.id)}&view=record">Record</a> · <a href="creator.html?project=${esc(p.id)}&view=arrange">Arrange</a> · <a href="creator.html?project=${esc(p.id)}&view=mixer">Mix</a> · <a href="creator.html?project=${esc(p.id)}&view=archive">Archive</a></li>`).join("")}</ul>`;
}
boot();

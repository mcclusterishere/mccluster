/* Control · iPhone app: per section, the native screens or the website page inside the app (NAV destination
   "app-experience", mount point "appExperience").

   Presentation over the Worker's /v1/app/experience (workers/mccluster/src/app-experience.js): anyone may read it
   (the app does, at launch); only the house owner may change it, checked by the Worker and again by the database
   (supabase/pending/app_experience_settings_v1.sql). This module creates no permission: a 403 shows the owner-only
   notice and changes nothing. Until the SQL is applied the read answers every section 'native' (source 'default')
   and a change answers 503 APP_EXPERIENCE_NOT_APPLIED, which is shown as such, never as a saved change.

   The owner area of the app (Control) is always native and is not offered here, so the screen that switches back
   can never be switched away. The app applies a change the next time it opens. Contract:
   docs/control-plane/APP-EXPERIENCE.md */
(function () {
  "use strict";
  window.CR = window.CR || {};

  var SECTIONS = [
    ["play", "Play", "Music: the catalogue, albums and the player."],
    ["home", "M", "Home and the product doors."],
    ["world", "World", "The news globe and feed."],
    ["uprise", "Uprise", "Creator spaces, invites and the visitor home."]
  ];
  var MODES = [["native", "Native app"], ["web", "Website"]];

  var S = { host: null, data: null, saving: "", status: "", error: "", denied: false, notApplied: false, loading: false };

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; }); }

  function render() { return '<section class="cr-appx" id="crAppExperience" aria-live="polite"><p class="cr-muted">Loading the iPhone app setting…</p></section>'; }

  function sectionCard(key, name, about) {
    var sections = (S.data && S.data.sections) || {};
    var urls = (S.data && S.data.web_urls) || {};
    var mode = sections[key] === "web" ? "web" : "native";
    var busy = S.saving === key;
    var radios = MODES.map(function (m) {
      var id = "crAppx-" + key + "-" + m[0];
      return '<label class="cr-appx__choice" for="' + id + '"><input type="radio" id="' + id + '" name="crAppx-' + key + '" value="' + m[0] + '" data-appx-section="' + key + '"' +
        (mode === m[0] ? " checked" : "") + (busy || S.denied ? " disabled" : "") + '> ' + esc(m[1]) + '</label>';
    }).join("");
    var page = urls[key] ? '<p class="cr-muted cr-appx__url">Website page: <a href="' + esc(urls[key]) + '" target="_blank" rel="noopener">' + esc(urls[key]) + '</a></p>' : "";
    return '<article class="cr-card cr-appx__card" data-appx-card="' + key + '" data-mode="' + mode + '">' +
      '<div class="cr-appx__head"><h3>' + esc(name) + '</h3><span class="cr-pill">' + (mode === "web" ? "Shows the website" : "Shows the native app") + '</span></div>' +
      '<p class="cr-muted">' + esc(about) + '</p>' +
      '<fieldset class="cr-appx__modes"><legend class="cr-appx__sr">' + esc(name) + ' experience</legend>' + radios + '</fieldset>' + page +
      (busy ? '<p class="cr-muted">Saving…</p>' : "") + '</article>';
  }

  function paint() {
    var root = document.getElementById("crAppExperience");
    if (!root) return;
    if (S.denied) { root.innerHTML = '<p class="cr-state cr-state--warn">Owner only. Only the owner of the house workspace can change the iPhone app.</p>'; return; }
    var source = S.data && S.data.source;
    var notice = S.notApplied
      ? '<p class="cr-state cr-state--warn" data-appx-notice="not-applied">The setting is not live yet: its database change (app_experience_settings_v1) still needs your approval to apply. Until then the app shows the native screens everywhere.</p>'
      : (source === "default" ? '<p class="cr-state cr-state--info" data-appx-notice="default">Showing the default (native everywhere). The saved setting could not be read, or has never been applied.</p>' : "");
    root.innerHTML =
      '<p class="cr-appx__lede">Choose what people see in each part of the McCluster iPhone app: the native screens, or that part of the website inside the app. The app picks up a change the next time it opens. Control in the app always stays native.</p>' +
      notice +
      (S.error ? '<p class="cr-state cr-state--bad" role="alert">' + esc(S.error) + '</p>' : "") +
      (S.status ? '<p class="cr-state cr-state--ok">' + esc(S.status) + '</p>' : "") +
      '<div class="cr-appx__list">' + SECTIONS.map(function (s) { return sectionCard(s[0], s[1], s[2]); }).join("") + '</div>' +
      (S.data && S.data.updated_at ? '<p class="cr-muted">Last changed ' + esc(new Date(S.data.updated_at).toLocaleString()) + '</p>' : "");
  }

  function load() {
    if (!S.host || typeof S.host.request !== "function") return;
    S.loading = true;
    var host = S.host;
    host.request("/v1/app/experience").then(function (data) {
      if (S.host !== host) return;
      S.data = data; S.loading = false; paint();
    }).catch(function (e) {
      if (S.host !== host) return;
      S.loading = false; S.error = (e && e.message) || "Could not read the iPhone app setting."; paint();
    });
  }

  function save(section, mode) {
    var host = S.host, prior = S.data;
    S.saving = section; S.error = ""; S.status = ""; paint();
    host.request("/v1/app/experience", { method: "PATCH", body: { section: section, mode: mode } }).then(function (data) {
      if (S.host !== host) return;
      S.data = data; S.saving = ""; S.notApplied = false;
      var name = SECTIONS.filter(function (s) { return s[0] === section; })[0][1];
      S.status = name + " now shows " + (mode === "web" ? "the website" : "the native app") + " in the iPhone app.";
      paint();
    }).catch(function (e) {
      if (S.host !== host) return;
      S.saving = ""; S.data = prior;   // a refused change leaves the switches where the server has them
      if (e && e.status === 403) S.denied = true;
      else if (e && e.status === 503 && e.detail && e.detail.code === "APP_EXPERIENCE_NOT_APPLIED") S.notApplied = true;
      else S.error = (e && e.message) || "The change was not saved.";
      paint();
    });
  }

  function onChange(ev) {
    var t = ev.target;
    if (!(t && t.matches && t.matches("[data-appx-section]"))) return;
    if (S.denied || S.saving) return;
    save(t.getAttribute("data-appx-section"), t.value);
  }

  var bound = false;
  function bind(root, host) {
    if (!document.getElementById("crAppExperience")) return;
    S.host = host; S.error = ""; S.status = "";
    if (!bound) { document.addEventListener("change", onChange); bound = true; }
    load();
  }

  window.CR.appExperience = { render: render, bind: bind, _state: S, _sections: SECTIONS };
})();

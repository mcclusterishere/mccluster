/* The native local chat asks this page to verify the signed-in house owner.
   Sign-in remains on the existing account page. Only static error codes and
   three nonsecret identifiers are projected to the native caller. */
(function () {
  "use strict";
  const SITE = window.MCC_SITE;
  const VIEW = SITE && SITE.platform && SITE.platform.origin ? SITE.platform.origin + "/auth/owner-local.html" : "";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validId = value => typeof value === "string" && UUID.test(value);
  const exactView = () => Boolean(VIEW) && window.top === window && location.href === VIEW;
  if (!exactView()) return;

  // The shared account client also handles sign-in callback fragments. Load
  // it only on the literal verifier URL, which accepts no callback data.
  const adapter = document.createElement("script");
  adapter.src = "/js/backend.js?v=__STAMP__";
  adapter.onload = install;
  adapter.onerror = () => { document.getElementById("account-status").textContent = "The account service could not load."; };
  document.head.appendChild(adapter);

  function install() {
    if (!exactView() || !window.MCC_SUPA || window.McClusterOwnerChatV1) return;
    const jobs = new Map();
    let scope = null;
    const error = code => ({ status: "error", code });
    function clear(except) {
      scope = null;
      for (const [id, job] of jobs) {
        if (job === except) continue;
        clearTimeout(job.timer);
        job.abort.abort();
        jobs.delete(id);
      }
    }
    function claims(token) {
      try {
        const raw = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(atob(raw));
      } catch { return {}; }
    }
    function identity() {
      if (!exactView()) return null;
      try {
        const session = JSON.parse(localStorage.getItem("mccdb_session"));
        const jwt = claims(session?.access_token);
        if (!validId(jwt.sub) || !validId(jwt.session_id) || window.MCC_SUPA.uid() !== jwt.sub) return null;
        return { principal: jwt.sub, login: jwt.session_id, preferred: localStorage.getItem("mcc.control.org"), expires: Number(jwt.exp) * 1000 };
      } catch { return null; }
    }
    function showAccount() {
      const signedIn = Boolean(window.MCC_SUPA.uid());
      document.getElementById("account-status").textContent = signedIn ? "Signed in on this device." : "Sign in to use owner-local chat.";
      const link = document.getElementById("account-link");
      link.href = signedIn ? "/account.html?stay=1" : "/account.html?next=%2Fauth%2Fowner-local.html";
      link.textContent = signedIn ? "Manage account or sign out" : "Sign in to McCluster";
    }
    showAccount();
    function same(a, b) {
      return a && b && a.principal === b.principal && a.login === b.login && a.preferred === b.preferred;
    }
    function live(id, job) {
      return jobs.get(id) === job && Date.now() < job.expires && same(job.identity, identity());
    }
    async function read(path, token, signal) {
      const response = await fetch("https://api.mccluster.org" + path, {
        method: "GET", headers: { authorization: "Bearer " + token }, cache: "no-store",
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal
      });
      if (!response.ok) throw Object.assign(new Error(), { status: response.status });
      return response.json();
    }
    async function verify(id, job) {
      let result;
      try {
        const token = await window.MCC_SUPA.token();
        const jwt = claims(token), who = job.identity;
        const expires = typeof jwt.exp === "number" ? jwt.exp * 1000 : 0;
        if (!live(id, job)) return;
        if (jwt.sub !== who.principal || jwt.session_id !== who.login ||
            !Number.isSafeInteger(expires) || expires <= Date.now()) {
          clear(job); job.result = error("OWNER_REQUIRED"); return;
        }
        const [status, account] = await Promise.all([
          read("/v1/status", token, job.abort.signal), read("/v1/workspaces/me", token, job.abort.signal)
        ]);
        if (!live(id, job)) return;
        const selected = who.preferred || account?.default_org_id;
        const house = Array.isArray(account?.workspaces) && account.workspaces.find(row =>
          row?.org_id === selected && row.slug === "mccluster" && row.kind === "studio" &&
          row.role === "owner" && row.enabled === true);
        if (status?.ok !== true || account?.ok !== true || status.operator?.id !== who.principal ||
            account.profile?.id !== who.principal || !validId(selected) || !house || expires <= Date.now()) {
          clear(job); result = error("OWNER_REQUIRED");
        } else {
          if (!scope || !same(scope, who) || scope.org !== selected) {
            if (scope) clear(job);
            scope = { ...who, org: selected, id: crypto.randomUUID() };
          }
          job.expires = Math.min(job.expires, expires, Date.now() + 3000);
          result = { status: "ok", result: { owner_id: who.principal, org_id: selected, session_id: scope.id } };
        }
      } catch (cause) {
        if (!live(id, job)) return;
        clear(job);
        result = error(cause?.status === 401 || cause?.status === 403 ? "OWNER_REQUIRED" : "UNAVAILABLE");
      }
      job.result = result;
    }
    const api = Object.freeze({
      begin(id, op, args) {
        if (!validId(id) || op !== "verify_owner_local" || !args || typeof args !== "object" ||
            Array.isArray(args) || Object.keys(args).length) return error("REJECTED");
        const who = identity();
        if (!who) { clear(); return error("OWNER_REQUIRED"); }
        if (scope && !same(scope, who)) clear();
        if (jobs.has(id) || jobs.size >= 8) return error("UNAVAILABLE");
        const job = { identity: who, abort: new AbortController(), expires: Date.now() + 15000, result: { status: "pending" } };
        jobs.set(id, job);
        job.timer = setTimeout(() => { job.abort.abort(); jobs.delete(id); }, 15000);
        void verify(id, job);
        return job.result;
      },
      take(id) {
        if (!validId(id)) return error("REJECTED");
        const job = jobs.get(id);
        const who = identity();
        if (!who) { clear(); return error("OWNER_REQUIRED"); }
        if (!job || !live(id, job)) return error("CHANGED");
        if (job.result.status === "ok" && (!Number.isSafeInteger(who.expires) || who.expires <= Date.now())) {
          clear(); return error("OWNER_REQUIRED");
        }
        if (job.result.status !== "pending") { clearTimeout(job.timer); jobs.delete(id); }
        return job.result;
      }
    });
    Object.defineProperty(window, "McClusterOwnerChatV1", { value: api });
    window.addEventListener("pagehide", () => clear());
    window.addEventListener("mcc:auth-changed", () => { clear(); showAccount(); });
    window.addEventListener("storage", event => {
      // Refresh of the same Supabase login preserves the handle. Account,
      // organization or sign-out changes discard every outstanding proof.
      if (event.key === null || event.key === "mcc_sess_out" || event.key === "mcc.control.org") clear();
      if (event.key === null || ["mccdb_session", "mcc_sess_out"].includes(event.key)) showAccount();
      if (event.key === "mccdb_session") {
        const who = identity();
        if (!who || (scope && !same(scope, who)) || [...jobs.values()].some(job => !same(job.identity, who))) clear();
      }
    });
  }
})();

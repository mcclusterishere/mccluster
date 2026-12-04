/* Owner-only presentation for the existing signed Core image job lane. */
(function () {
  "use strict";

  var implementation = "sd15.vulkan.local";
  var modelHash = "e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916";
  var uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
  var nodeId = /^node_[a-f\d]{32}$/i;
  var reasons = {
    unsupported: "This Core does not advertise Prime image generation.",
    offline: "Prime is offline. Wake Prime and check again.",
    unpaired: "Pair Prime with the image capability before sending an image request.",
    unavailable: "Prime has no verified image worker available.",
    ready: "Prime is ready."
  };
  function validPrompt(value) {
    return value.length > 0 && value.length <= 512 && !/^[\s-]|[<>\\/:]|\p{Cc}/u.test(value);
  }
  function freshState() {
    return { open: false, prompt: "", mode: "text-to-image", consent: false,
      availability: "", node: null, checked: 0, busy: false, job: null, request: null, message: "", uncertain: false };
  }
  window.CR = window.CR || {};
  window.CR.createOwnerImagePanel = function (app) {
    var scope, panels = new Map();
    function panel() {
      var owner = app.owner();
      if (!owner || owner !== scope) { panels.clear(); scope = owner; }
      if (!owner) return null;
      var key = app.thread() || "new";
      if (!panels.has(key)) panels.set(key, freshState());
      return panels.get(key);
    }
    function current(view, stamp) { return app.authorized(stamp) && app.owner() === scope && panel() === view; }
    function supported() {
      return ["discover", "submit", "get"].every(function (verb) { return app.available("core.compute.image." + verb); });
    }
    function call(verb, args) { return app.call("core.compute.image." + verb, Object.assign({ org_id: app.org() }, args)); }
    function ready(view) {
      return supported() && view.node && view.availability === "ready" && Date.now() - view.checked < 150000;
    }
    function canSend(view) {
      return ready(view) && !view.busy && !view.job && view.consent && validPrompt(view.prompt.trim()) && !app.hasAttachments();
    }
    function discover(view) {
      if (view.busy || view.job) return;
      view.node = null;
      if (!supported()) { view.availability = "unsupported"; app.render(); return; }
      var stamp = app.snapshot();
      view.busy = true;
      view.availability = "";
      app.render();
      return call("discover", {}).then(function (result) {
        if (!current(view, stamp)) return;
        var valid = result && result.supported === true && result.target === "prime" &&
          result.implementation === implementation && result.ready === true && result.reason === "ready" && nodeId.test(result.node_id);
        view.node = valid ? result.node_id : null;
        view.checked = Date.now();
        view.availability = valid ? "ready" : (result && Object.hasOwn(reasons, result.reason) && result.reason !== "ready" ? result.reason : "unavailable");
      }).catch(function () {
        if (current(view, stamp)) view.availability = "unavailable";
      }).finally(function () { view.busy = false; if (current(view, stamp)) app.render(); });
    }
    function accept(view, result) {
      var expected = view.request;
      if (!result || !expected || !uuid.test(result.job_id) || result.target !== "prime" || result.node_id !== expected.node_id ||
          (view.job && view.job.id !== result.job_id) || !["pending","completed","failed"].includes(result.status))
        throw Error("Invalid image job response");
      var receipt = result.receipt;
      if (result.status === "completed" && (!receipt || receipt.node_id !== expected.node_id || !uuid.test(receipt.lease_id) ||
          !Number.isSafeInteger(receipt.attempt) || receipt.attempt < 1 || receipt.backend !== "Vulkan0" ||
          receipt.model !== "sd-v1-5-pruned-emaonly-fp16" || receipt.model_sha256 !== modelHash ||
          receipt.runtime_version !== "master-1147-3b0426f" || !/^[a-f\d]{64}$/i.test(receipt.output_sha256) ||
          receipt.width !== 320 || receipt.height !== 320)) throw Error("Unverified image job receipt");
      view.job = { id: result.job_id, status: result.status, receipt: result.status === "completed" ? receipt : null };
      view.uncertain = false;
      view.message = "";
    }
    function transact(view, verb) {
      var stamp = app.snapshot(), args = verb === "get" ? { job_id: view.job.id } : view.request;
      view.busy = true;
      view.message = "";
      app.render();
      return call(verb, args).then(function (result) {
        if (current(view, stamp)) accept(view, result);
      }).catch(function () {
        if (!current(view, stamp)) return;
        view.uncertain = !view.job;
        view.message = view.job ? "Core could not verify a new status. Check again." :
          "Core did not confirm acceptance. Recheck the same request.";
      }).finally(function () { view.busy = false; if (current(view, stamp)) app.render(); });
    }
    function open(prompt) {
      var view = panel();
      if (!view) return;
      if (!view.job && !view.request && typeof prompt === "string") view.prompt = prompt;
      view.open = true;
      if (!view.job && !view.request && !view.busy) discover(view); else app.render();
    }
    function action(name) {
      if (!name.startsWith("ai-image-")) return false;
      var view = panel();
      if (!view) return true;
      if (name === "ai-image-open") { open(); return true; }
      if (!view.open || view.busy) return true;
      if (name === "ai-image-close") view.open = false;
      if (name === "ai-image-refresh") {
        if (view.job && view.job.status === "pending" && supported()) transact(view, "get");
        else if (!view.request) discover(view);
        return true;
      }
      if (name === "ai-image-send" && canSend(view)) {
        view.request = { node_id: view.node, target: "prime", implementation: implementation, request_id: app.uuid(),
          prompt: view.prompt.trim(), mode: view.mode, consent: true };
        transact(view, "submit");
        return true;
      }
      if (name === "ai-image-recheck" && view.request && view.uncertain && supported()) {
        transact(view, "submit");
        return true;
      }
      if (name === "ai-image-new" && view.job && view.job.status !== "pending") {
        Object.assign(view, freshState()); open(); return true;
      }
      app.render();
      return true;
    }
    function button(action, label, enabled, primary) {
      return '<button class="cr-btn' + (primary ? ' cr-btn--primary' : '') + '" type="button" data-action="ai-image-' + action + '"' + (enabled ? '' : ' disabled') + '>' + label + '</button>';
    }
    function html() {
      var view = panel();
      if (!view || !view.open) return "";
      var e = app.escape, job = view.job, locked = view.request || view.busy;
      var close = button("close", "Back to chat", !view.busy);
      var status = "";
      if (job) {
        status = job.status === "pending" ? "Pending on Prime. Prime must accept and complete the job." :
          job.status === "completed" ? "Saved on Prime. Core verified the signed worker lease." : "Prime did not complete this job.";
        var r = job.receipt;
        return '<section class="cr-prime-image" aria-label="Prime image job"><strong>Image on Prime</strong><p role="status">' +
          status + '</p><span>Job ' + e(job.id) + '</span>' + (r ? '<details><summary>Execution receipt</summary><p>Worker ' +
          e(r.node_id) + '<br>Lease ' + e(r.lease_id) + ' · attempt ' + r.attempt + '<br>' + e(r.backend) + ' · 320 × 320<br>Output SHA-256 ' +
          e(r.output_sha256) + '</p></details>' : '') + '<p>' + e(view.message) + '</p><div>' +
          (job.status === "pending" ? button("refresh", "Check status", !view.busy && supported()) : button("new", "New image", true)) + close + '</div></section>';
      }
      var checked = view.consent ? " checked" : "", disabled = locked ? " disabled" : "";
      status = !supported() ? reasons.unsupported : view.busy ? "Contacting Core…" : reasons[view.availability] || reasons.unavailable;
      return '<section class="cr-prime-image" aria-label="Make an image on Prime"><strong>Make an image on Prime</strong><label>Image prompt' +
        '<textarea id="crPrimePrompt" maxlength="512" rows="2"' + disabled + '>' + e(view.prompt) + '</textarea></label><label>Reference<select id="crPrimeMode"' + disabled +
        '><option value="text-to-image">No reference</option><option value="image-to-image"' + (view.mode === "image-to-image" ? " selected" : "") +
        '>Choose a reference on Prime</option></select></label><label class="cr-prime-consent"><input type="checkbox" id="crPrimeConsent"' + checked + disabled +
        '>Send this prompt to Prime through Core. Keep image files on Prime.</label><p role="status">' + e(view.message || (app.hasAttachments() ? "Remove browser attachments before sending an image request." : status)) +
        '</p><div>' + (view.uncertain ? button("recheck", "Recheck request", supported() && !view.busy) :
          button("send", "Send to Prime", canSend(view), true) + button("refresh", "Check Prime", supported() && !locked)) + close + '</div></section>';
    }
    function bind(root) {
      var view = panel();
      if (!view || !view.open || view.request || view.busy) return;
      var prompt = root.querySelector("#crPrimePrompt"), mode = root.querySelector("#crPrimeMode"), consent = root.querySelector("#crPrimeConsent");
      var send = root.querySelector('[data-action="ai-image-send"]');
      if (!prompt || !mode || !consent || !send) return;
      function update() {
        view.prompt = prompt.value;
        view.mode = mode.value === "image-to-image" ? "image-to-image" : "text-to-image";
        view.consent = consent.checked;
        send.disabled = !canSend(view);
      }
      prompt.addEventListener("input", update);
      mode.addEventListener("change", update);
      consent.addEventListener("change", update);
    }
    return { open: open, action: action, html: html, bind: bind, isOpen: function () { var view = panel(); return Boolean(view && view.open); } };
  };
})();

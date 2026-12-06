/* Control · R&D: the owner-only Research & Development tracker (NAV destination "rnd", mount point "rnd").

   Presentation over the owner-only Core tools core.rnd.list / core.rnd.upsert (core/src/tools/rnd.mjs), which
   extend the workstream checkpoints in ai_context (supabase/pending/ai_context_rnd_records_v1.sql). This module
   creates no permission: it asks nothing of Core unless the signed-in account is the owner of the house
   workspace, Core refuses any other actor, and the database refuses again. A 403 conceals the records.

   One record = one experiment or feature, from idea to release. The experiment RESULT (idea, pending, running,
   verified, failed, inconclusive) and the feature's IMPLEMENTATION and RELEASE are separate fields and separate
   badges: a verified result does not mean it shipped, and a shipped feature can carry a failed later experiment.
   Contract: docs/control-plane/RND-TRACKER.md */
(function () {
  "use strict";
  window.CR = window.CR || {};

  var RESULTS = [
    ["idea", "Idea", "info"], ["pending", "Pending", "warn"], ["running", "Running", "info"],
    ["verified", "Verified", "ok"], ["failed", "Failed", "bad"], ["inconclusive", "Inconclusive", "warn"]
  ];
  var IMPLEMENTATION = [["not_started", "Not started"], ["prototype", "Prototype"], ["in_progress", "In progress"], ["implemented", "Implemented"], ["abandoned", "Abandoned"]];
  var RELEASE = [["not_released", "Not released"], ["preview", "Preview"], ["staging", "Staging"], ["released", "Released"], ["rolled_back", "Rolled back"]];
  var RESULT_ICON = { verified: "✓", failed: "✕", pending: "…", running: "▶", inconclusive: "?", idea: "◇" };
  var FIELDS = [
    ["title", "Title", "input", true], ["hypothesis", "Hypothesis", "area", true], ["owner_device", "Owner / device", "input"],
    ["branch", "Branch", "input"], ["commit", "Commit", "input"], ["test_procedure", "Test procedure", "area"],
    ["expected_result", "Expected result", "area"], ["observed_result", "Observed result", "area"],
    ["decision", "Decision", "area"], ["next_step", "Next step", "area"]
  ];

  var S = { host: null, records: [], counts: {}, total: 0, filter: { result_status: "", release_status: "", q: "" }, editing: null, status: "", error: "", loading: false, denied: false };

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; }); }
  function label(list, key) { var hit = list.filter(function (x) { return x[0] === key; })[0]; return hit ? hit[1] : key; }
  function tone(key) { var hit = RESULTS.filter(function (x) { return x[0] === key; })[0]; return hit ? hit[2] : "info"; }

  function render() { return '<section class="cr-rnd" id="crRnd" aria-live="polite"><p class="cr-muted">Loading R&amp;D…</p></section>'; }

  function resultBadge(status) {
    return '<span class="cr-state cr-state--' + tone(status) + ' cr-rnd__result" data-result="' + esc(status) + '">' +
      '<span aria-hidden="true">' + esc(RESULT_ICON[status] || "") + '</span> Result: ' + esc(label(RESULTS, status)) + '</span>';
  }
  function deliveryBadge(record) {
    return '<span class="cr-pill cr-rnd__delivery" data-release="' + esc(record.release_status) + '">Build: ' + esc(label(IMPLEMENTATION, record.implementation_status)) +
      ' · Release: ' + esc(label(RELEASE, record.release_status)) + '</span>';
  }

  function benchmarkDraft(input) {
    var fail = function () { throw new Error("This isn’t a supported pipeline benchmark summary."); };
    var hash = /^[0-9a-f]{64}$/;
    var stages = { encode: ["crf23", "crf28"], "x5-stitch": ["seam-off", "seam-on"] };
    var expected = input && stages[input.stage];
    function keys(obj, allowed) { return obj && !Array.isArray(obj) && Object.keys(obj).every(function (k) { return allowed.indexOf(k) !== -1; }); }
    if (!keys(input, ["schema", "run_id", "device", "stage", "input_sha256", "fixture", "arms"]) ||
        input.schema !== "mccluster.pipeline-benchmark/1" || !/^[0-9a-f]{12}$/.test(input.run_id) ||
        ["Hitman", "Ink"].indexOf(input.device) === -1 || !Array.isArray(expected) || !hash.test(input.input_sha256) ||
        typeof input.fixture !== "boolean" || !Array.isArray(input.arms) || input.arms.length !== expected.length) fail();
    var seen = [];
    var lines = input.arms.map(function (a) {
      if (!keys(a, ["arm", "status", "elapsed_ms", "rss_bytes", "output_bytes", "output_sha256", "ssim"]) ||
          expected.indexOf(a.arm) === -1 || seen.indexOf(a.arm) !== -1 ||
          ["passed", "failed"].indexOf(a.status) === -1 || !Number.isInteger(a.elapsed_ms) || a.elapsed_ms < 0 || a.elapsed_ms > 120000) fail();
      if (a.rss_bytes != null && (!Number.isSafeInteger(a.rss_bytes) || a.rss_bytes <= 0)) fail();
      if (a.ssim != null && (!Number.isFinite(a.ssim) || a.ssim < 0 || a.ssim > 1 || input.stage !== "encode")) fail();
      if (a.status === "passed" && (!Number.isSafeInteger(a.output_bytes) || a.output_bytes <= 0 || !hash.test(a.output_sha256))) fail();
      seen.push(a.arm);
      return a.arm + ": " + a.status + ", " + a.elapsed_ms + " ms" +
        (a.rss_bytes ? ", " + (a.rss_bytes / 1048576).toFixed(1) + " MiB direct-process peak RSS" : "") +
        (a.status === "passed" ? ", " + a.output_bytes + " bytes" : "") +
        (a.ssim == null ? "" : ", SSIM " + a.ssim.toFixed(5));
    });
    var passed = input.arms.every(function (a) { return a.status === "passed"; });
    return { _benchmarkId: "pipeline-" + input.run_id, fixture: input.fixture,
      title: "Pipeline A/B: " + input.stage + " on " + input.device,
      hypothesis: "Run two named presets on identical input to compare output and cost.",
      owner_device: input.device,
      test_procedure: "Local benchmark with identical input and an output decode check for each preset.",
      expected_result: "Both presets complete and produce decodable output.",
      observed_result: lines.join("\n"), result_status: passed ? "verified" : "failed",
      evidence: [{ label: "Local benchmark summary", ref: "receipt:pipeline-" + input.run_id }],
      decision: "No preset is promoted automatically.",
      implementation_status: "prototype", release_status: "not_released" };
  }

  function viewList() {
    var f = S.filter;
    var chips = [["", "All", S.total_all]].concat(RESULTS.map(function (r) { return [r[0], r[1], S.counts[r[0]] || 0]; })).map(function (c) {
      return '<button type="button" class="cr-chip' + (f.result_status === c[0] ? " is-active" : "") + '" data-rnd-result="' + esc(c[0]) + '" aria-pressed="' + (f.result_status === c[0]) + '">' +
        esc(c[1]) + (c[2] != null ? ' <span class="cr-muted">' + esc(c[2]) + '</span>' : '') + '</button>';
    }).join("");
    var release = '<label class="cr-rnd__field cr-rnd__field--inline"><span>Release</span><select class="cr-select" data-rnd-release>' +
      '<option value="">Any</option>' + RELEASE.map(function (r) { return '<option value="' + r[0] + '"' + (f.release_status === r[0] ? " selected" : "") + '>' + esc(r[1]) + '</option>'; }).join("") + '</select></label>';
    var cards = S.records.map(function (r) {
      var evidence = (r.evidence || []).map(function (e) {
        var link = /^https:\/\//.test(e.ref) ? '<a href="' + esc(e.ref) + '" rel="noopener noreferrer" target="_blank">' + esc(e.label) + '</a>' : esc(e.label) + ' <code>' + esc(e.ref) + '</code>';
        return '<li>' + link + '</li>';
      }).join("");
      return '<article class="cr-card cr-rnd__card cr-rnd__card--' + esc(r.result_status) + '" data-rnd-id="' + esc(r.id) + '">' +
        '<header class="cr-rnd__head"><h3>' + esc(r.title) + '</h3>' + (r.fixture ? '<span class="cr-state cr-state--ai">Fixture data</span>' : '') + '</header>' +
        '<div class="cr-rnd__badges">' + resultBadge(r.result_status) + deliveryBadge(r) + '</div>' +
        '<p><strong>Hypothesis.</strong> ' + esc(r.hypothesis) + '</p>' +
        (r.observed_result ? '<p><strong>Observed.</strong> ' + esc(r.observed_result) + '</p>' : '<p class="cr-muted">No observed result yet.</p>') +
        '<dl class="cr-rnd__meta">' +
          '<div><dt>Owner / device</dt><dd>' + esc(r.owner_device || "—") + '</dd></div>' +
          '<div><dt>Branch / commit</dt><dd>' + esc([r.branch, r.commit && r.commit.slice(0, 12)].filter(Boolean).join(" @ ") || "—") + '</dd></div>' +
          '<div><dt>Decision / next</dt><dd>' + esc([r.decision, r.next_step].filter(Boolean).join(" Next: ") || "—") + '</dd></div>' +
        '</dl>' +
        (evidence ? '<details><summary>Evidence (' + (r.evidence || []).length + ')</summary><ul class="cr-rnd__evidence">' + evidence + '</ul></details>' : '<p class="cr-muted">No evidence yet.</p>') +
        '<div class="cr-rnd__actions"><button type="button" class="cr-btn" data-rnd-edit="' + esc(r.id) + '">Edit</button></div>' +
      '</article>';
    }).join("");
    return '<div class="cr-rnd__bar"><button type="button" class="cr-btn cr-btn--primary" data-rnd-new>New record</button>' +
      '<label class="cr-rnd__field cr-rnd__field--inline"><span>Import benchmark summary</span><input type="file" accept="application/json,.json" data-rnd-benchmark></label>' +
      '<input class="cr-input" type="search" placeholder="Search title or hypothesis" aria-label="Search R&D records" value="' + esc(f.q) + '" data-rnd-q></div>' +
      '<div class="cr-chips cr-rnd__filters" role="group" aria-label="Filter by result">' + chips + '</div>' + release +
      (S.status ? '<p class="cr-state cr-state--ok" role="status">' + esc(S.status) + '</p>' : '') +
      (S.error ? '<p class="cr-state cr-state--bad" role="alert">' + esc(S.error) + '</p>' : '') +
      (S.loading ? '<p class="cr-muted">Reading records…</p>' : '') +
      (!S.loading && !S.records.length ? '<p class="cr-muted">No records match this filter.</p>' : '') +
      '<div class="cr-rnd__list">' + cards + '</div>';
  }

  function viewForm() {
    var r = S.editing || {};
    var isNew = !r.id;
    var inputs = FIELDS.map(function (f) {
      var value = esc(r[f[0]] || "");
      var control = f[2] === "area" ? '<textarea class="cr-input" rows="3" name="' + f[0] + '"' + (f[3] ? " required" : "") + '>' + value + '</textarea>'
        : '<input class="cr-input" name="' + f[0] + '" value="' + value + '"' + (f[3] ? " required" : "") + '>';
      return '<label class="cr-rnd__field"><span>' + esc(f[1]) + (f[3] ? ' *' : '') + '</span>' + control + '</label>';
    }).join("");
    function select(name, list, value) {
      return '<select class="cr-select" name="' + name + '">' + list.map(function (x) { return '<option value="' + x[0] + '"' + (value === x[0] ? " selected" : "") + '>' + esc(x[1]) + '</option>'; }).join("") + '</select>';
    }
    var evidence = (r.evidence || []).map(function (e) { return e.label + " | " + e.ref; }).join("\n");
    return '<form class="cr-rnd__form" data-rnd-form novalidate>' +
      '<h3>' + (isNew ? "New R&amp;D record" : "Edit " + esc(r.title)) + '</h3>' +
      (isNew ? '<label class="cr-rnd__field"><span>ID (lowercase, dashes) *</span><input class="cr-input" name="id" value="' + esc(r._benchmarkId || "") + '" required pattern="[a-z0-9][a-z0-9-]{1,62}"></label>' : '<input type="hidden" name="id" value="' + esc(r.id) + '">') +
      inputs +
      '<fieldset class="cr-rnd__group"><legend>Experiment result</legend><label class="cr-rnd__field"><span>Result</span>' + select("result_status", RESULTS, r.result_status || "pending") + '</label></fieldset>' +
      '<fieldset class="cr-rnd__group"><legend>Feature delivery (separate from the result)</legend>' +
        '<label class="cr-rnd__field"><span>Implementation</span>' + select("implementation_status", IMPLEMENTATION, r.implementation_status || "not_started") + '</label>' +
        '<label class="cr-rnd__field"><span>Release</span>' + select("release_status", RELEASE, r.release_status || "not_released") + '</label></fieldset>' +
      '<label class="cr-rnd__field"><span>Evidence, one per line: label | reference (https://…, repo:, commit:, pr:, doc:, receipt:, test:). No private paths, photos, coordinates or voice samples.</span>' +
        '<textarea class="cr-input" rows="3" name="evidence">' + esc(evidence) + '</textarea></label>' +
      (S.error ? '<p class="cr-state cr-state--bad" role="alert">' + esc(S.error) + '</p>' : '') +
      '<div class="cr-rnd__actions"><button type="submit" class="cr-btn cr-btn--primary">' + (isNew ? "Create" : "Save changes") + '</button>' +
      '<button type="button" class="cr-btn cr-btn--ghost" data-rnd-cancel>Cancel</button></div></form>';
  }

  function paint() {
    var root = document.getElementById("crRnd");
    if (!root) return;
    if (S.denied) {
      root.innerHTML = '<div class="cr-card"><h3>Owner only</h3><p class="cr-muted">Research &amp; Development records are visible to the owner of the house workspace. This account cannot read them.</p></div>';
      return;
    }
    root.innerHTML = '<p class="cr-muted cr-rnd__lede">Experiments and features from idea to release. The result says what the test showed; Build and Release say whether it shipped.</p>' +
      (S.editing ? viewForm() : viewList());
  }

  function load() {
    if (!S.host) return;
    S.loading = true; S.error = ""; paint();
    var args = { org_id: S.host.orgId };
    if (S.filter.result_status) args.result_status = S.filter.result_status;
    if (S.filter.release_status) args.release_status = S.filter.release_status;
    if (S.filter.q) args.q = S.filter.q;
    S.host.callCoreTool("core.rnd.list", args).then(function (res) {
      S.records = res.records || []; S.counts = res.result_counts || {}; S.total = res.total || 0;
      S.total_all = Object.keys(S.counts).reduce(function (n, k) { return n + Number(S.counts[k] || 0); }, 0);
    }).catch(function (e) {
      if (/owner/i.test(e.message || "") || e.status === 403) S.denied = true;
      else S.error = e.message || "R&D records could not be read.";
    }).then(function () { S.loading = false; paint(); });
  }

  function fromForm(form) {
    var data = new FormData(form), record = {};
    ["id"].concat(FIELDS.map(function (f) { return f[0]; })).concat(["result_status", "implementation_status", "release_status"]).forEach(function (k) {
      if (data.has(k)) record[k] = String(data.get(k) || "").trim();
    });
    record.evidence = String(data.get("evidence") || "").split("\n").map(function (line) { return line.trim(); }).filter(Boolean).map(function (line) {
      var at = line.lastIndexOf("|");
      return at > 0 ? { label: line.slice(0, at).trim(), ref: line.slice(at + 1).trim() } : { label: line, ref: line };
    });
    return record;
  }

  function onClick(ev) {
    var t = ev.target.closest("[data-rnd-result],[data-rnd-new],[data-rnd-edit],[data-rnd-cancel]");
    if (!t || !document.getElementById("crRnd") || !document.getElementById("crRnd").contains(t)) return;
    S.status = "";
    if (t.hasAttribute("data-rnd-result")) { S.filter.result_status = t.getAttribute("data-rnd-result"); load(); }
    else if (t.hasAttribute("data-rnd-new")) { S.editing = {}; S.error = ""; paint(); }
    else if (t.hasAttribute("data-rnd-edit")) { S.editing = S.records.filter(function (r) { return r.id === t.getAttribute("data-rnd-edit"); })[0] || null; S.error = ""; paint(); }
    else if (t.hasAttribute("data-rnd-cancel")) { S.editing = null; S.error = ""; paint(); }
  }
  function onChange(ev) {
    if (ev.target.matches && ev.target.matches("[data-rnd-benchmark]") && !S.denied && S.host && S.host.owner) {
      var file = ev.target.files && ev.target.files[0], host = S.host;
      if (!file) return;
      if (file.size > 16384) { S.error = "Benchmark summary must be under 16 KB."; paint(); return; }
      file.text().then(function (value) {
        if (S.host !== host || S.denied) return;
        S.editing = benchmarkDraft(JSON.parse(value)); S.error = ""; S.status = ""; paint();
      }).catch(function () {
        if (S.host !== host || S.denied) return;
        S.error = "Could not import that file. Choose a pipeline benchmark summary, not a private log or media file."; paint();
      });
      return;
    }
    if (ev.target.matches && ev.target.matches("[data-rnd-release]")) { S.filter.release_status = ev.target.value; load(); }
  }
  var searchTimer = null;
  function onInput(ev) {
    if (!(ev.target.matches && ev.target.matches("[data-rnd-q]"))) return;
    clearTimeout(searchTimer);
    var value = ev.target.value;
    searchTimer = setTimeout(function () { S.filter.q = value.trim(); load(); }, 300);
  }
  function onSubmit(ev) {
    if (!(ev.target.matches && ev.target.matches("[data-rnd-form]"))) return;
    ev.preventDefault();
    var record = fromForm(ev.target);
    if (S.editing && S.editing._benchmarkId) record.fixture = S.editing.fixture;
    var wasNew = !S.editing || !S.editing.id;
    S.error = "";
    S.host.callCoreTool("core.rnd.upsert", { org_id: S.host.orgId, record: record }).then(function () {
      S.editing = null; S.status = (wasNew ? "Created " : "Saved ") + record.title + "."; load();
    }).catch(function (e) {
      // Keep what the owner typed: a refused save redraws the form with their input, not the stored record.
      var kept = {}, prior = S.editing || {};
      Object.keys(prior).forEach(function (k) { kept[k] = prior[k]; });
      Object.keys(record).forEach(function (k) { kept[k] = record[k]; });
      if (wasNew) delete kept.id;
      S.editing = kept;
      S.draftId = wasNew ? record.id : null;
      if (e.status === 403) S.denied = true; else S.error = e.message || "The record was not saved.";
      paint();
      var idField = wasNew && document.querySelector("[data-rnd-form] [name=id]");
      if (idField) idField.value = S.draftId || "";
    });
  }

  var bound = false;
  function bind(root, host) {
    if (!document.getElementById("crRnd")) return;
    S.host = host; S.denied = !host || !host.owner;
    if (!bound) {
      document.addEventListener("click", onClick);
      document.addEventListener("change", onChange);
      document.addEventListener("input", onInput);
      document.addEventListener("submit", onSubmit);
      bound = true;
    }
    if (S.denied) { paint(); return; }
    load();
  }

  window.CR.rnd = { render: render, bind: bind, _state: S, _benchmarkDraft: benchmarkDraft };
})();

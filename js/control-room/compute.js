/* Control · Compute (ComputeOS, product one of the 2027–2030 plan). Earn · Price · Trust · How it works.

   Every number here comes from js/compute/economics.mjs, the one engine the Worker prices with
   (docs/control-plane/COMPUTEOS-ECONOMICS.md). This module only draws it: it charges no one, stores nothing and
   reads no account. Inputs recompute in place, so typing never loses focus. */
(function () {
  "use strict";
  var C = {
    E: null, failed: false, rerender: null,
    earn: { hw: "rtx-4090", kwh: 0.3, util: 60 },
    price: { kind: "llm", util: 40, q: {} },
    trust: { jobs: 200, value: 12000, fails: 0, payout: 1, inflight: 10, held: 200 }
  };
  var DEFAULTS = {
    llm: { paramsB: 8, bits: 4, tokensIn: 500, tokensOut: 1000, batch: 1 },
    embedding: { paramsB: 0.33, tokens: 100000 },
    diffusion: { paramsB: 2.6, megapixels: 1, steps: 30, images: 4 },
    transcription: { paramsB: 1.55, audioSeconds: 3600 },
    training: { paramsB: 1, tokens: 10000000 },
    render: { referenceSeconds: 600 },
    generic: { flops: 1e15, bytes: 1e12 }
  };
  var FIELD = {
    paramsB: ["Model size", "billion parameters"], activeParamsB: ["Active per token", "billion, mixture-of-experts only"], contextTokens: ["Context length", "tokens"], kvBytesPerToken: ["KV cache", "bytes per context token"], bits: ["Weight precision", "bits"], tokensIn: ["Prompt", "tokens"],
    tokensOut: ["Output", "tokens"], batch: ["Batch", "requests served together"], tokens: ["Tokens", ""],
    megapixels: ["Image size", "megapixels"], steps: ["Steps", ""], images: ["Images", ""], audioSeconds: ["Audio", "seconds"],
    referenceSeconds: ["Scene cost", "reference seconds"], flops: ["FLOPs", ""], bytes: ["Bytes moved", ""]
  };
  Object.keys(DEFAULTS).forEach(function (k) { C.price.q[k] = Object.assign({}, DEFAULTS[k]); });

  var src = (document.currentScript && document.currentScript.src) || "";
  var engineUrl = src ? src.replace(/js\/control-room\/compute\.js.*$/, "js/compute/economics.mjs") : "js/compute/economics.mjs";
  import(engineUrl).then(function (E) { C.E = E; if (C.rerender) C.rerender(); }).catch(function () { C.failed = true; if (C.rerender) C.rerender(); });

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(usd) {
    var a = Math.abs(usd), s = usd < 0 ? "−$" : "$";
    return s + (a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(2) : a >= 0.01 ? a.toFixed(3) : a.toPrecision(2));
  }
  function num(v, d) { return Number(v).toLocaleString("en-US", { maximumFractionDigits: d == null ? 2 : d }); }
  function pct(v, d) { return (v * 100).toFixed(d == null ? 1 : d) + "%"; }
  function field(id, label, input, hint) {
    return '<label class="cx-field" for="' + id + '"><span class="cx-field__label">' + esc(label) + (hint ? ' <em>' + esc(hint) + '</em>' : "") + '</span>' + input + '</label>';
  }
  function numberInput(id, key, value, step, min) {
    return '<input class="cx-input" id="' + id + '" type="number" inputmode="decimal" data-cx="' + key + '" value="' + esc(value) + '" step="' + (step || "any") + '" min="' + (min == null ? 0 : min) + '">';
  }
  function range(id, key, value, min, max, step) {
    return '<input class="cx-range" id="' + id + '" type="range" data-cx="' + key + '" value="' + esc(value) + '" min="' + min + '" max="' + max + '" step="' + (step || 1) + '">';
  }

  /* ---------- Earn ---------- */
  function earnControls() {
    var E = C.E, opts = Object.keys(E.HARDWARE).map(function (k) {
      return '<option value="' + k + '"' + (k === C.earn.hw ? " selected" : "") + '>' + esc(E.HARDWARE[k].label) + '</option>';
    }).join("");
    return '<div class="cx-controls">' +
      field("cxHw", "Graphics card", '<select class="cx-input" id="cxHw" data-cx="earn.hw">' + opts + '</select>') +
      field("cxKwh", "Your electricity", numberInput("cxKwh", "earn.kwh", C.earn.kwh, "0.01"), "$ per kWh") +
      field("cxUtil", "Time it works for the network", range("cxUtil", "earn.util", C.earn.util, 0, 100) + '<output data-cx-show="earn.util">' + C.earn.util + '%</output>') +
    '</div>';
  }
  function earnOut() {
    var E = C.E, s = C.earn, u = s.util / 100;
    var r = E.providerEarnings({ hardwareKey: s.hw, kwhPriceUsd: s.kwh, utilization: u, reputation: 0.5 });
    var all = Object.keys(E.HARDWARE).map(function (k) { return { k: k, e: E.providerEarnings({ hardwareKey: k, kwhPriceUsd: s.kwh, utilization: u }) }; })
      .sort(function (a, b) { return b.e.netPer30DaysUsd - a.e.netPer30DaysUsd; });
    var max = Math.max.apply(null, all.map(function (x) { return Math.abs(x.e.netPer30DaysUsd); }).concat([1]));
    var rows = all.map(function (x) {
      var w = Math.max(2, Math.abs(x.e.netPer30DaysUsd) / max * 100), loss = x.e.netPer30DaysUsd < 0;
      return '<li class="cx-bar' + (x.k === s.hw ? " is-on" : "") + (loss ? " is-loss" : "") + '"><span class="cx-bar__name">' + esc(E.HARDWARE[x.k].label.replace("NVIDIA ", "")) + '</span>' +
        '<span class="cx-bar__track"><span class="cx-bar__fill" style="width:' + w.toFixed(1) + '%"></span></span>' +
        '<span class="cx-bar__val">' + money(x.e.netPer30DaysUsd) + '</span></li>';
    }).join("");
    return '<div class="cx-hero' + (r.profitable ? " is-good" : " is-loss") + '">' +
        '<span class="cx-hero__label"><b class="cx-sim">Simulated</b> ' + (r.profitable ? "Earns, after your electricity" : "Costs more to run than it earns") + '</span>' +
        '<span class="cx-hero__value">' + money(r.netPer30DaysUsd) + '<small> / 30 days</small></span>' +
        '<span class="cx-hero__sub">' + money(r.netPerHourUsd) + ' an hour on average · break-even at ' + money(r.breakEvenKwhUsd) + '/kWh' +
          (r.profitable && !r.viable ? ' · below the minimum margin, so not offered work by default' : '') + '</span>' +
      '</div>' +
      '<div class="cx-stats">' +
        stat("Speed", num(r.speed, 3) + " NCU/s", r.estimated ? "a spec-sheet estimate; pay uses verified benchmarks" : "measured") +
        stat("Paid for work", money(r.grossPerHourUsd) + "/h", "verified output × $0.36 per reference-hour") +
        stat("Your electricity", money(r.energyPerHourUsd) + "/h", r.watts + " W working, " + r.idleWatts + " W waiting") +
        stat("Held back", pct(r.heldBackShare, 0), "waits 7 days; falls to 10% as audits pass") +
      '</div>' +
      '<h3 class="cx-h3">Every card, at your electricity price</h3><ol class="cx-bars">' + rows + '</ol>' +
      '<p class="cx-note"><strong>Simulated, not money.</strong> These are estimates from spec sheets and provisional rates. A device\'s real speed comes from its verified benchmarks, and nothing is withdrawable: settlement and payouts are off until they are approved.</p>';
  }
  function stat(label, value, sub) {
    return '<div class="cx-stat"><span class="cx-stat__label">' + esc(label) + '</span><strong class="cx-stat__value">' + esc(value) + '</strong>' + (sub ? '<span class="cx-stat__sub">' + esc(sub) + '</span>' : "") + '</div>';
  }

  /* ---------- Price ---------- */
  function priceControls() {
    var E = C.E, kind = C.price.kind, q = C.price.q[kind];
    var kinds = Object.keys(E.WORKLOADS).map(function (k) { return '<option value="' + k + '"' + (k === kind ? " selected" : "") + '>' + esc(E.WORKLOADS[k].label) + '</option>'; }).join("");
    var fields = E.WORKLOADS[kind].fields.map(function (f) {
      var meta = FIELD[f] || [f, ""];
      return field("cxQ_" + f, meta[0], numberInput("cxQ_" + f, "q." + f, q[f], "any"), meta[1]);
    }).join("");
    return '<div class="cx-controls">' +
      field("cxKind", "Workload", '<select class="cx-input" id="cxKind" data-cx="price.kind" data-cx-redraw="1">' + kinds + '</select>') +
      fields +
      field("cxBusy", "How busy the network is", range("cxBusy", "price.util", C.price.util, 0, 100) + '<output data-cx-show="price.util">' + C.price.util + '%</output>') +
    '</div>';
  }
  var SPLIT = [["provider", "Provider", "cx-s1"], ["verification", "Verification", "cx-s2"], ["network", "Network & storage", "cx-s3"], ["reserve", "Reserve", "cx-s4"], ["margin", "McCluster", "cx-s5"]];
  function priceOut() {
    var E = C.E, kind = C.price.kind, r = E.quote({ kind: kind, quantities: C.price.q[kind], utilization: C.price.util / 100 });
    var lines = Object.assign({}, r.lines); lines.network = lines.network + lines.storage;
    var bar = SPLIT.map(function (p) { var v = lines[p[0]] / r.microUsd; return v > 0 ? '<span class="cx-split__seg ' + p[2] + '" style="flex-grow:' + v.toFixed(4) + '" title="' + esc(p[1]) + '"></span>' : ""; }).join("");
    var legend = SPLIT.map(function (p) {
      return '<li><span class="cx-dot ' + p[2] + '"></span><span>' + esc(p[1]) + '</span><strong>' + pct(lines[p[0]] / r.microUsd) + '</strong><em>' + num(lines[p[0]], 0) + ' µ$</em></li>';
    }).join("");
    var v = E.VERIFICATION[kind];
    return '<div class="cx-hero is-good">' +
        '<span class="cx-hero__label">' + esc(E.WORKLOADS[kind].label) + '</span>' +
        '<span class="cx-hero__value">' + num(r.credits, 0) + '<small> MCC · ' + money(r.usd) + '</small></span>' +
        '<span class="cx-hero__sub">' + num(r.work.ncu, 3) + ' NCU · ' + (r.work.bound === "memory" ? "memory-bound" : r.work.bound === "compute" ? "compute-bound" : "no work") + (r.surge > 1 ? " · busy ×" + r.surge : "") +
          (r.minimumApplied ? " · the 1-credit minimum applies" : r.retailMicroUsd < r.microUsd ? " · rounded up to whole credits" : "") + '</span>' +
      '</div>' +
      '<div class="cx-split" role="img" aria-label="Where the price goes">' + bar + '</div><ul class="cx-legend">' + legend + '</ul>' +
      '<p class="cx-fine">Shares of what the customer pays. The price comes through the gateway\'s existing rule: cost ÷ (1 − ' + (E.POLICY.marginBps / 100).toFixed(2) + '% margin), charged in whole credits; the reserve is part of the margin. Verification is one pooled network rate (' + pct(E.POLICY.audit.pooledRate, 0) + ' of provider pay). Provisional, and nothing is charged with it yet.</p>' +
      '<div class="cx-note"><strong>How it is checked:</strong> ' + esc(v.method) + ' — ' + esc(v.detail) + '. Pass: ' + esc(v.threshold) + '.</div>';
  }

  /* ---------- Trust ---------- */
  function trustControls() {
    var t = C.trust;
    return '<div class="cx-controls">' +
      field("cxJobs", "Jobs verified", numberInput("cxJobs", "trust.jobs", t.jobs, "1")) +
      field("cxVal", "Work verified", numberInput("cxVal", "trust.value", t.value, "1"), "NCU") +
      field("cxFail", "Audits failed", numberInput("cxFail", "trust.fails", t.fails, "1")) +
      field("cxPay", "This job pays", numberInput("cxPay", "trust.payout", t.payout, "any"), "MCC") +
      field("cxFly", "Others in flight", numberInput("cxFly", "trust.inflight", t.inflight, "any"), "MCC unsettled") +
      field("cxHeld", "Held back", numberInput("cxHeld", "trust.held", t.held, "any"), "MCC") +
    '</div>';
  }
  function trustOut() {
    var E = C.E, t = C.trust, mcc = E.POLICY.microUsdPerMcc;
    /* value-weighted passes: one per reference-minute of verified work, at most one per job */
    var pv = Math.min(t.jobs, t.value / E.POLICY.reputation.ncuPerPass);
    var rep = E.reputation({ passValue: pv, fails: t.fails });
    var args = { reputation: rep, benchmarked: true, verifiedJobs: t.jobs, verifiedNcu: t.value, jobPayoutMicroUsd: t.payout * mcc, inFlightMicroUsd: t.inflight * mcc, heldBackMicroUsd: t.held * mcc };
    var a = E.auditRate(args);
    var ev = E.cheatValue({ rate: a.rate, jobPayoutMicroUsd: t.payout * mcc, inFlightMicroUsd: t.inflight * mcc, heldBackMicroUsd: t.held * mcc }) / mcc;
    var cap = E.exposureLimit({ heldBackMicroUsd: t.held * mcc, targetRate: E.POLICY.audit.base }) / mcc;
    var pts = [], W = 300, H = 110;
    for (var n = 0; n <= 100; n += 2) pts.push((n / 100 * W).toFixed(1) + "," + (H - E.catchProbability(a.rate, n) * H).toFixed(1));
    var c20 = E.catchProbability(a.rate, 20), c100 = E.catchProbability(a.rate, 100);
    return '<div class="cx-hero' + (ev <= 0 ? " is-good" : " is-loss") + '">' +
        '<span class="cx-hero__label">Faking everything in flight is worth</span>' +
        '<span class="cx-hero__value">' + (ev > 0 ? "+" : "") + num(ev, 2) + '<small> MCC on average</small></span>' +
        '<span class="cx-hero__sub">' + (ev <= 0 ? "Cheating loses money at this audit rate." : "Not deterred: raise the audit rate or the holdback.") + '</span>' +
      '</div>' +
      '<div class="cx-stats">' +
        stat("Audit rate", pct(a.rate), a.reason) +
        stat("Reputation", num(rep, 3), "weighted by verified work; a failure weighs ten") +
        stat("Held back", pct(E.holdbackFraction(rep), 0), "of each payout, for 7 days") +
        stat("Most in flight", num(cap, 0) + " MCC", "past this the scheduler stops leasing, so audits stay at " + pct(E.POLICY.audit.base, 0)) +
      '</div>' +
      '<h3 class="cx-h3">Chance a cheater is caught, by how many jobs they fake</h3>' +
      '<figure class="cx-curve"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><polyline points="0,' + H + ' ' + pts.join(" ") + ' ' + W + ',' + H + '" class="cx-curve__area"/><polyline points="' + pts.join(" ") + '" class="cx-curve__line"/></svg>' +
        '<figcaption>' + pct(c20, 0) + ' after 20 faked jobs · ' + pct(c100, 0) + ' after 100</figcaption></figure>';
  }

  /* ---------- How it works ---------- */
  function how() {
    var E = C.E, P = E.POLICY;
    function card(title, body, formula) { return '<article class="cx-card"><h3>' + esc(title) + '</h3><p>' + esc(body) + '</p>' + (formula ? '<code class="cx-formula">' + esc(formula) + '</code>' : "") + '</article>'; }
    return '<div class="cx-cards">' +
      card("Paid for work, not time", "1 NCU is one second of the McCluster reference device's work. A job's NCU comes from what it produced, so it is the same number on any machine. A slow card takes longer and earns the same per job.", "NCU = Σ max(FLOPs ÷ 82.6 T, bytes ÷ 705.6 G)") +
      card("Speed is measured, never declared", "McCluster sends benchmark jobs with fresh inputs and times them itself, separately for each kind of work, precision and batch size. A result faster than the card's physics allows is flagged.", "S[class | precision | batch] = verified NCU ÷ server-observed seconds") +
      card("The price is itemised", "Provider pay, the cost of checking, network and storage, then a stated reserve and McCluster's margin. Every receipt shows the split.", "retail = ⌈cost ÷ (1 − " + (P.marginBps / 10000) + ")⌉ · charged in whole credits") +
      card("Cheating loses money", "A share of jobs is re-run by someone else; some are canaries with known answers. A failed audit forfeits what is held back. The audit rate never drops below the point where faking pays.", "ρ = min(1, max(trust, 2·E ÷ (E + L))), E = all in flight") +
      card("Language models screened cheaply", "The auditor scores the returned tokens under the claimed model in one pass instead of generating them again. It is a screen, not proof: a low score triggers a full re-run, and re-runs and canary jobs keep running alongside it. The threshold is provisional until calibrated.", "") +
      card("Credits are the platform's", "1,000 MCC = $1, the credits McCluster already sells. Prepaid service credits: not a token, not tradable, not an investment.", "") +
    '</div>';
  }

  /* ---------- shell ---------- */
  var VIEWS = { earn: [earnControls, earnOut], price: [priceControls, priceOut], trust: [trustControls, trustOut] };
  function render(view) {
    if (C.failed) return '<div class="cx"><p class="cx-note">The compute engine could not load. Refresh Control.</p></div>';
    if (!C.E) return '<div class="cx"><p class="cx-note">Loading the compute engine…</p></div>';
    if (view === "how") return '<div class="cx" data-cx-view="how">' + how() + '</div>';
    var v = VIEWS[view] || VIEWS.earn;
    return '<div class="cx" data-cx-view="' + esc(VIEWS[view] ? view : "earn") + '"><div class="cx-layout"><form class="cx-form" onsubmit="return false">' + v[0]() + '</form><section class="cx-out" data-cx-out aria-live="polite">' + v[1]() + '</section></div></div>';
  }
  function set(key, value) {
    var p = key.split("."), v = value;
    if (p[0] === "q") { var n = Number(v); C.price.q[C.price.kind][p[1]] = Number.isFinite(n) && n >= 0 ? n : 0; return; }
    if (key !== "earn.hw" && key !== "price.kind") { v = Number(v); if (!Number.isFinite(v) || v < 0) v = 0; }
    C[p[0]][p[1]] = v;
  }
  function bind(root) {
    if (!root || root.__cxBound) return;
    root.__cxBound = true;
    root.addEventListener("input", onInput);
    root.addEventListener("change", onInput);
  }
  function onInput(e) {
    var el = e.target, key = el && el.getAttribute && el.getAttribute("data-cx");
    if (!key || !C.E) return;
    set(key, el.value);
    var box = el.closest(".cx");
    if (!box) return;
    var show = box.querySelector('[data-cx-show="' + key + '"]');
    if (show) show.textContent = el.value + "%";
    if (el.hasAttribute("data-cx-redraw")) { if (C.rerender) C.rerender(); return; }
    var view = box.getAttribute("data-cx-view"), out = box.querySelector("[data-cx-out]");
    if (out && VIEWS[view]) out.innerHTML = VIEWS[view][1]();
  }

  window.CR = window.CR || {};
  window.CR.compute = { init: function (opts) { C.rerender = opts && opts.render; }, render: render, bind: bind, state: C };
})();

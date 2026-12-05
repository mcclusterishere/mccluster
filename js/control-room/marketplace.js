/* McCluster OS — Mini-App Marketplace (mixed per-module billing via /v1/os/modules & /v1/os/checkout). */
(function () {
  "use strict";

  window.CR = window.CR || {};

  var state = {
    loading: false,
    error: "",
    notice: "",
    busyKey: "",
    category: "all",
    query: "",
    data: null,
    orders: [],
    applications: [],
    checkoutNote: ""
  };

  var ctx = { request: null, render: null, apiBase: "", openGate: null, token: null };
  var FOLDED_INTO_HUB = {
    "ai-reply": "inbox",
    "outreach": "inbox",
    "clients": "inbox",
    "bookings": "orders",
    "renewals": "payments",
    "library": "media-studio"
  };
  var BUNDLED_DESCRIPTIONS = {
    "inbox": "Unified Messaging Hub: live customer DMs, Desk Bot rules, Outreach email campaigns, and Client project threads.",
    "orders": "Orders & Bookings: track sales sparklines and fulfill print, merch, record, booking, and custom orders.",
    "payments": "Payments & Renewals: track client service billing, verified receipts, hosting, subscriptions, and retainers.",
    "media-studio": "Media Studio & Library: generate AI images, video frames, campaign creatives, and manage your asset vault."
  };
  var CATEGORY_TABS = [
    ["all", "All"],
    ["unlocked", "Unlocked"],
    ["core", "Core"],
    ["commerce", "Commerce"],
    ["music", "Music"],
    ["creator", "Creator"],
    ["crm", "CRM"],
    ["analytics", "Analytics"]
  ];

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function formatMoney(cents, currency) {
    var n = Number(cents);
    if (!isFinite(n) || n <= 0) return "";
    var cur = String(currency || "usd").toUpperCase();
    var sym = cur === "USD" ? "$" : cur + " ";
    return sym + (n % 100 === 0 ? String(Math.round(n / 100)) : (n / 100).toFixed(2));
  }

  function barOsState() {
    var os = window.MCC_BAR && typeof window.MCC_BAR.os === "function" ? window.MCC_BAR.os() : null;
    if (os && os.active && Array.isArray(os.modules) && os.modules.length) return os;
    return state.data;
  }

  function readCheckoutBanner() {
    try {
      var qs = new URLSearchParams(location.search);
      var status = qs.get("os_checkout");
      var mod = qs.get("module");
      if (!status) return;
      if (status === "success") {
        state.checkoutNote = mod
          ? "Checkout received for " + mod + ". Your mini-app access updates as soon as Stripe confirms payment."
          : "Checkout received. Refreshing your unlocked mini-apps.";
      } else if (status === "cancel") {
        state.checkoutNote = "Checkout was canceled. No charge was made.";
      }
      qs.delete("os_checkout");
      qs.delete("module");
      qs.delete("session_id");
      var cleanSearch = qs.toString();
      if (window.history && history.replaceState) {
        history.replaceState(null, "", location.pathname + (cleanSearch ? "?" + cleanSearch : "") + location.hash);
      }
    } catch (e) {}
  }

  async function apiJson(path, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    var tok = ctx.token ? await ctx.token().catch(function () { return null; }) : null;
    if (tok) headers.authorization = "Bearer " + tok;
    var base = ctx.apiBase || (window.MCC_BAR && window.MCC_BAR.apiOrigin) || "";
    if (!base) throw new Error("API origin unavailable");
    var res = await fetch(base + path, {
      method: opts.method || "GET",
      headers: headers,
      cache: "no-store",
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      throw new Error((data && (data.error || data.message)) || ("HTTP " + res.status));
    }
    return data;
  }

  async function refreshModules(force) {
    if (state.loading) return;
    if (!force && barOsState()) return;
    state.loading = true;
    state.error = "";
    try {
      var res = await apiJson("/v1/os/modules");
      if (res && res.contract === "mccluster-os-modules/v1") {
        state.data = res;
      }
      if (window.MCC_BAR && typeof window.MCC_BAR.refreshOs === "function") {
        await window.MCC_BAR.refreshOs();
      }
    } catch (err) {
      state.error = String((err && err.message) || err || "Could not load Marketplace modules.");
    } finally {
      state.loading = false;
      if (ctx.render) ctx.render();
    }
  }

  function pricingText(m) {
    if (m.access_mode === "public" && m.pricing_model === "none") return "Included free";
    if (m.access_mode === "free" || m.pricing_model === "free") return "Free account module";
    if (m.access_mode === "admin_only") return "Owner / Admin only";
    if (m.access_mode === "invite_only") return "By invite or admin grant";
    var mo = formatMoney(m.monthly_price_cents, m.currency);
    var one = formatMoney(m.one_time_price_cents, m.currency);
    if (m.pricing_model === "both" && mo && one) return mo + "/mo · or " + one + " lifetime";
    if (m.pricing_model === "subscription" && mo) return mo + "/mo";
    if (m.pricing_model === "one_time" && one) return one + " one-time";
    return "Custom plan";
  }

  function statusBadge(m, isAdmin) {
    if (isAdmin) return '<span class="cro-pill cro-pill--ok">Admin Access</span>';
    if (m.entitlement_source === "admin_override" && m.unlocked) return '<span class="cro-pill cro-pill--ok">Enabled by Admin</span>';
    if (m.entitlement_source === "stripe_subscription") return '<span class="cro-pill cro-pill--ok">Active Plan</span>';
    if (m.entitlement_source === "stripe_one_time") return '<span class="cro-pill cro-pill--ok">Owned</span>';
    if (m.unlocked) return '<span class="cro-pill cro-pill--muted">Unlocked</span>';
    if (m.access_mode === "admin_only" || m.access_mode === "invite_only") return '<span class="cro-pill cro-pill--muted">Locked</span>';
    return '<span class="cro-pill cro-pill--accent">Available</span>';
  }

  function openTarget(m) {
    if (m.external_page) return esc(m.external_page);
    return esc(m.route_hash || "#home:today");
  }

  function renderModuleCard(m, os) {
    var busy = state.busyKey === m.module_key;
    var actions = "";
    if (m.unlocked) {
      actions = '<a class="cro-btn cro-btn--primary" href="' + openTarget(m) + '">Open Mini-App →</a>';
    } else if (!os.signed_in && (m.pricing_model !== "none" || m.access_mode === "free")) {
      actions = '<button class="cro-btn cro-btn--primary" type="button" data-mk-action="signin">Sign in to unlock</button>';
    } else if (m.access_mode === "admin_only" || m.access_mode === "invite_only") {
      actions = '<span class="cro-muted-note">Managed by workspace owner</span>';
    } else {
      var btns = [];
      if (m.pricing_model === "subscription" || m.pricing_model === "both") {
        var mo = formatMoney(m.monthly_price_cents, m.currency) || "Plan";
        btns.push('<button class="cro-btn cro-btn--primary" type="button" data-mk-action="checkout" data-mk-key="' + esc(m.module_key) + '" data-mk-mode="subscription"' + (busy ? " disabled" : "") + '>' + (busy ? "Starting…" : "Subscribe " + esc(mo) + "/mo") + '</button>');
      }
      if (m.pricing_model === "one_time" || m.pricing_model === "both") {
        var one = formatMoney(m.one_time_price_cents, m.currency) || "Buy";
        btns.push('<button class="cro-btn cro-btn--ghost" type="button" data-mk-action="checkout" data-mk-key="' + esc(m.module_key) + '" data-mk-mode="one_time"' + (busy ? " disabled" : "") + '>' + (busy ? "Starting…" : "Buy " + esc(one) + " Once") + '</button>');
      }
      actions = btns.join("") || '<span class="cro-muted-note">Requires Stripe setup or owner grant</span>';
    }

    var desc = BUNDLED_DESCRIPTIONS[m.module_key] || m.description || "";
    return '<article class="cro-mod-card' + (m.unlocked ? " is-unlocked" : "") + '" data-module-card="' + esc(m.module_key) + '">' +
      '<div class="cro-mod-card__top">' +
        '<div><strong>' + esc(m.title) + '</strong><small>' + esc(m.tagline || m.category) + '</small></div>' +
        statusBadge(m, os.is_admin) +
      '</div>' +
      '<p class="cro-mod-card__desc">' + esc(desc) + '</p>' +
      '<div class="cro-mod-card__foot">' +
        '<span class="cro-mod-card__price">' + esc(pricingText(m)) + '</span>' +
        '<div class="cro-mod-card__actions">' + actions + '</div>' +
      '</div>' +
    '</article>';
  }

  function render() {
    readCheckoutBanner();
    var os = barOsState();
    if (!os && !state.loading && !state.error) {
      setTimeout(function () { refreshModules(false); }, 0);
    }
    var allModules = (os && Array.isArray(os.modules)) ? os.modules : [];
    var modules = allModules.filter(function (m) {
      return !FOLDED_INTO_HUB[m.module_key] && (window.MCC_HIDDEN_OS_MODULES || []).indexOf(m.module_key) === -1;
    });
    var q = state.query.trim().toLowerCase();
    var filtered = modules.filter(function (m) {
      if (state.category === "unlocked" && !m.unlocked) return false;
      if (state.category !== "all" && state.category !== "unlocked" && m.category !== state.category) return false;
      if (!q) return true;
      var extra = FOLDED_INTO_HUB[m.module_key] ? "" : (BUNDLED_DESCRIPTIONS[m.module_key] || "");
      return (m.title + " " + m.tagline + " " + m.description + " " + extra + " " + m.category + " " + m.module_key).toLowerCase().indexOf(q) >= 0;
    });

    var unlockedCount = modules.filter(function (m) { return !!m.unlocked; }).length;
    var chips = CATEGORY_TABS.map(function (c) {
      var on = state.category === c[0];
      return '<button type="button" class="cro-pill-tab' + (on ? " is-on" : "") + '" data-mk-cat="' + esc(c[0]) + '" aria-pressed="' + on + '">' + esc(c[1]) + '</button>';
    }).join("");

    var banner = "";
    if (state.checkoutNote) banner += '<div class="cro-banner cro-banner--ok">' + esc(state.checkoutNote) + '</div>';
    if (state.notice) banner += '<div class="cro-banner cro-banner--ok">' + esc(state.notice) + '</div>';
    if (state.error) banner += '<div class="cro-banner cro-banner--err">' + esc(state.error) + '</div>';

    var body = state.loading && !modules.length
      ? '<div class="cro-empty">Loading Mini-App catalog…</div>'
      : (filtered.length
          ? '<div class="cro-mod-grid">' + filtered.map(function (m) { return renderModuleCard(m, os || {}); }).join("") + '</div>'
          : '<div class="cro-empty">No mini-apps match that filter.</div>');

    return '<section class="cro-screen cro-marketplace">' +
      '<div class="cro-hero-head">' +
        '<div><h1 class="cro-title">Marketplace</h1><p class="cro-sub">Unlock standalone McCluster OS mini-apps for your bottom dock (' + unlockedCount + ' of ' + modules.length + ' active)</p></div>' +
        '<button type="button" class="cro-btn cro-btn--ghost" data-mk-action="refresh">Refresh</button>' +
      '</div>' +
      banner +
      '<div class="cro-search-row">' +
        '<input id="crMkSearch" class="cro-input" type="search" value="' + esc(state.query) + '" placeholder="Search mini-apps (Inbox, Orders, Stems, AI…)" aria-label="Search mini-apps">' +
      '</div>' +
      '<div class="cro-pill-tabs" role="group" aria-label="Mini-app categories">' + chips + '</div>' +
      body +
    '</section>';
  }

  async function startCheckout(key, billingMode) {
    state.busyKey = key;
    state.error = "";
    state.notice = "";
    if (ctx.render) ctx.render();
    try {
      var res = await apiJson("/v1/os/checkout", {
        method: "POST",
        body: { module_key: key, billing_mode: billingMode }
      });
      if (res && res.url) {
        location.assign(res.url);
        return;
      }
      state.error = "Checkout session did not return a payment URL.";
    } catch (err) {
      state.error = String((err && err.message) || err || "Unable to start Stripe checkout.");
    } finally {
      state.busyKey = "";
      if (ctx.render) ctx.render();
    }
  }

  function bind(root) {
    if (!root) return;
    var search = root.querySelector("#crMkSearch");
    if (search) {
      search.addEventListener("input", function () {
        state.query = search.value;
        var caret = search.selectionStart;
        if (ctx.render) ctx.render();
        var next = document.getElementById("crMkSearch");
        if (next) {
          next.focus();
          try { if (caret !== null) next.setSelectionRange(caret, caret); } catch (e) {}
        }
      });
    }
    root.querySelectorAll("[data-mk-cat]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.category = btn.getAttribute("data-mk-cat") || "all";
        if (ctx.render) ctx.render();
      });
    });
    root.querySelectorAll("[data-mk-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var action = btn.getAttribute("data-mk-action");
        if (action === "refresh") {
          refreshModules(true);
        } else if (action === "signin") {
          if (ctx.openGate) ctx.openGate();
          else location.href = "account.html";
        } else if (action === "checkout") {
          startCheckout(btn.getAttribute("data-mk-key"), btn.getAttribute("data-mk-mode"));
        }
      });
    });
  }

  function init(options) {
    ctx = Object.assign({}, ctx, options || {});
    window.addEventListener("mcc:os-modules", function (e) {
      if (e && e.detail && e.detail.active) {
        state.data = e.detail;
      }
    });
  }

  window.CR.marketplace = {
    init: init,
    render: render,
    bind: bind,
    orders: function () { return state.orders; },
    applications: function () { return state.applications; },
    refresh: function () { return refreshModules(true); }
  };
})();

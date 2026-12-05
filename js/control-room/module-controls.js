/* McCluster OS — Admin Switchboard (per-user module kill switches + per-module Marketplace pricing). */
(function () {
  "use strict";

  window.CR = window.CR || {};

  var state = {
    tab: "users",
    loading: false,
    loaded: false,
    error: "",
    notice: "",
    query: "",
    moduleFilter: "",
    selectedUserId: "",
    busyToggle: "",
    busyModule: "",
    users: [],
    modules: []
  };

  var ctx = { request: null, render: null };

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  async function loadUsersAndModules(force) {
    if (state.loading || !ctx.request) return;
    if (state.loaded && !force) return;
    state.loading = true;
    state.error = "";
    try {
      var q = state.query ? "?q=" + encodeURIComponent(state.query) : "";
      var res = await ctx.request("/v1/os/admin/users" + q);
      state.users = Array.isArray(res && res.users) ? res.users : [];
      state.modules = Array.isArray(res && res.modules) ? res.modules : [];
      if (!state.selectedUserId && state.users.length) {
        var firstMember = state.users.find(function (u) { return !u.is_self_owner; }) || state.users[0];
        state.selectedUserId = firstMember.id;
      }
      state.loaded = true;
    } catch (err) {
      state.error = String((err && err.message) || err || "Unable to load OS Switchboard.");
    } finally {
      state.loading = false;
      if (ctx.render) ctx.render();
    }
  }

  function effectiveUserAccess(mod, user) {
    if (!user) return { unlocked: false, source: "none", override: null };
    if (user.is_self_owner) return { unlocked: true, source: "house_owner", override: null };
    var ov = (user.overrides || []).find(function (r) { return r.module_key === mod.module_key; });
    if (ov && ov.source === "admin_override") {
      return { unlocked: ov.enabled !== false && ov.status === "active", source: ov.enabled ? "admin_grant" : "admin_blocked", override: ov };
    }
    if (ov && (ov.source === "stripe_subscription" || ov.source === "stripe_one_time") && (ov.status === "active" || ov.status === "trialing")) {
      return { unlocked: true, source: ov.source, override: ov };
    }
    if (mod.enabled !== false && (mod.access_mode === "public" || mod.access_mode === "free")) {
      return { unlocked: true, source: "default_" + mod.access_mode, override: ov || null };
    }
    return { unlocked: false, source: "locked", override: ov || null };
  }

  function renderUserList() {
    if (!state.users.length) return '<div class="cro-empty">No matching accounts found.</div>';
    return '<div class="cro-sb-users" role="listbox" aria-label="Workspace members">' +
      state.users.map(function (u) {
        var on = String(u.id) === String(state.selectedUserId);
        var ovCount = (u.overrides || []).length;
        return '<button type="button" class="cro-sb-user' + (on ? " is-on" : "") + '" data-sb-user="' + esc(u.id) + '" aria-selected="' + on + '">' +
          '<div><strong>' + esc(u.display_name || u.handle || "Account") + '</strong>' +
          '<small>' + esc(u.handle ? "@" + u.handle : u.id.slice(0, 8)) + ' · ' + esc(u.role || "member") + '</small></div>' +
          '<span class="cro-pill ' + (u.is_self_owner ? "cro-pill--ok" : "cro-pill--muted") + '">' +
            (u.is_self_owner ? "Owner" : (ovCount ? ovCount + " custom" : "Default")) +
          '</span></button>';
      }).join("") +
    '</div>';
  }

  function renderUserSwitches() {
    var user = state.users.find(function (u) { return String(u.id) === String(state.selectedUserId); });
    if (!user) return '<div class="cro-empty">Select a user on the left to manage their mini-app switches.</div>';
    var q = state.moduleFilter.trim().toLowerCase();
    var mods = state.modules.filter(function (m) {
      if (!q) return true;
      return (m.title + " " + m.module_key + " " + m.category).toLowerCase().indexOf(q) >= 0;
    });

    var rows = mods.map(function (m) {
      var eff = effectiveUserAccess(m, user);
      var key = user.id + ":" + m.module_key;
      var busy = state.busyToggle === key;
      var hasAdminOv = eff.override && eff.override.source === "admin_override";
      var labelSource = eff.source === "house_owner" ? "Always ON (Owner)"
        : eff.source === "admin_grant" ? "Forced ON by Admin"
        : eff.source === "admin_blocked" ? "Forced OFF by Admin"
        : eff.source === "stripe_subscription" ? "Paid · Subscription"
        : eff.source === "stripe_one_time" ? "Paid · Lifetime"
        : eff.unlocked ? "Default (" + m.access_mode + ")" : "Locked (" + m.access_mode + ")";

      return '<div class="cro-sb-row" data-sb-mod="' + esc(m.module_key) + '">' +
        '<div class="cro-sb-row__info">' +
          '<strong>' + esc(m.title) + '</strong>' +
          '<small>' + esc(labelSource) + ' · ' + esc(m.module_key) + '</small>' +
        '</div>' +
        '<div class="cro-sb-row__ctrl">' +
          (hasAdminOv && !user.is_self_owner
            ? '<button type="button" class="cro-btn cro-btn--ghost cro-btn--xs" data-sb-clear="' + esc(m.module_key) + '" data-sb-uid="' + esc(user.id) + '"' + (busy ? " disabled" : "") + '>Reset</button>'
            : '') +
          '<button type="button" class="cro-switch' + (eff.unlocked ? " is-on" : "") + '" role="switch" aria-checked="' + eff.unlocked + '" ' +
            'data-sb-toggle="' + esc(m.module_key) + '" data-sb-uid="' + esc(user.id) + '" data-sb-next="' + (!eff.unlocked) + '"' +
            (user.is_self_owner || busy ? " disabled" : "") + '>' +
            '<span class="cro-switch__thumb"></span><span>' + (eff.unlocked ? "ON" : "OFF") + '</span></button>' +
        '</div>' +
      '</div>';
    }).join("");

    return '<div class="cro-sb-detail">' +
      '<div class="cro-sb-detail__head">' +
        '<div><h2>' + esc(user.display_name || user.handle || "Member") + '</h2>' +
        '<p class="cro-sub">' + (user.is_self_owner ? "House owner keeps every mini-app unlocked on the dock." : "Toggle any mini-app ON or OFF immediately for this account.") + '</p></div>' +
        '<input id="crSbModFilter" class="cro-input cro-input--sm" type="search" value="' + esc(state.moduleFilter) + '" placeholder="Filter modules…">' +
      '</div>' +
      '<div class="cro-sb-rows">' + rows + '</div>' +
    '</div>';
  }

  function renderCatalogPricing() {
    if (!state.modules.length) return '<div class="cro-empty">No modules loaded.</div>';
    return '<div class="cro-sb-catalog">' +
      state.modules.map(function (m) {
        var busy = state.busyModule === m.module_key;
        var moDollars = m.monthly_price_cents != null ? (m.monthly_price_cents / 100).toFixed(0) : "";
        var oneDollars = m.one_time_price_cents != null ? (m.one_time_price_cents / 100).toFixed(0) : "";
        return '<form class="cro-sb-cat-row" data-sb-form="' + esc(m.module_key) + '">' +
          '<div class="cro-sb-cat-head"><strong>' + esc(m.title) + '</strong><span>' + esc(m.module_key) + '</span>' +
            '<label class="cro-chk"><input type="checkbox" name="enabled"' + (m.enabled !== false ? " checked" : "") + '> Global active</label></div>' +
          '<div class="cro-sb-cat-fields">' +
            '<label>Access<select class="cro-select" name="access_mode">' +
              ["public", "free", "paid", "invite_only", "admin_only"].map(function (v) {
                return '<option value="' + v + '"' + (m.access_mode === v ? " selected" : "") + '>' + v + '</option>';
              }).join("") +
            '</select></label>' +
            '<label>Pricing<select class="cro-select" name="pricing_model">' +
              ["none", "free", "subscription", "one_time", "both"].map(function (v) {
                return '<option value="' + v + '"' + (m.pricing_model === v ? " selected" : "") + '>' + v + '</option>';
              }).join("") +
            '</select></label>' +
            '<label>$ / mo<input class="cro-input" type="number" min="0" step="1" name="monthly_dollars" value="' + esc(moDollars) + '" placeholder="—"></label>' +
            '<label>$ once<input class="cro-input" type="number" min="0" step="1" name="one_time_dollars" value="' + esc(oneDollars) + '" placeholder="—"></label>' +
            '<button class="cro-btn cro-btn--primary" type="submit"' + (busy ? " disabled" : "") + '>' + (busy ? "Saving…" : "Save") + '</button>' +
          '</div>' +
        '</form>';
      }).join("") +
    '</div>';
  }

  function render() {
    if (!state.loaded && !state.loading && !state.error) {
      setTimeout(function () { loadUsersAndModules(false); }, 0);
    }
    var banner = "";
    if (state.notice) banner += '<div class="cro-banner cro-banner--ok">' + esc(state.notice) + '</div>';
    if (state.error) banner += '<div class="cro-banner cro-banner--err">' + esc(state.error) + '</div>';

    var body = "";
    if (state.loading && !state.loaded) {
      body = '<div class="cro-empty">Loading accounts and mini-app catalog…</div>';
    } else if (state.tab === "catalog") {
      body = renderCatalogPricing();
    } else {
      body = '<div class="cro-sb-grid">' +
        '<div class="cro-sb-sidebar">' +
          '<input id="crSbUserSearch" class="cro-input" type="search" value="' + esc(state.query) + '" placeholder="Search users by name or handle…">' +
          renderUserList() +
        '</div>' +
        renderUserSwitches() +
      '</div>';
    }

    return '<section class="cro-screen cro-switchboard">' +
      '<div class="cro-hero-head">' +
        '<div><h1 class="cro-title">Switchboard</h1><p class="cro-sub">Control mini-app visibility and pricing across every McCluster account</p></div>' +
        '<button type="button" class="cro-btn cro-btn--ghost" data-sb-refresh="1">Refresh</button>' +
      '</div>' +
      banner +
      '<div class="cro-pill-tabs" role="tablist" aria-label="Switchboard sections">' +
        '<button type="button" class="cro-pill-tab' + (state.tab === "users" ? " is-on" : "") + '" data-sb-tab="users">Users &amp; Toggles</button>' +
        '<button type="button" class="cro-pill-tab' + (state.tab === "catalog" ? " is-on" : "") + '" data-sb-tab="catalog">Pricing &amp; Access</button>' +
      '</div>' +
      body +
    '</section>';
  }

  async function toggleUserModule(userId, moduleKey, nextEnabled, clearOverride) {
    state.busyToggle = userId + ":" + moduleKey;
    state.error = "";
    state.notice = "";
    if (ctx.render) ctx.render();
    try {
      await ctx.request("/v1/os/admin/toggle", {
        method: "POST",
        body: clearOverride
          ? { user_id: userId, module_key: moduleKey, clear_override: true }
          : { user_id: userId, module_key: moduleKey, enabled: nextEnabled }
      });
      state.notice = clearOverride
        ? "Cleared override for " + moduleKey + "."
        : (moduleKey + " switched " + (nextEnabled ? "ON" : "OFF") + ".");
      state.loaded = false;
      await loadUsersAndModules(true);
      if (window.MCC_BAR && typeof window.MCC_BAR.refreshOs === "function") {
        await window.MCC_BAR.refreshOs();
      }
    } catch (err) {
      state.error = String((err && err.message) || err || "Unable to update toggle.");
    } finally {
      state.busyToggle = "";
      if (ctx.render) ctx.render();
    }
  }

  async function saveCatalogModule(moduleKey, form) {
    state.busyModule = moduleKey;
    state.error = "";
    state.notice = "";
    if (ctx.render) ctx.render();
    try {
      var fd = new FormData(form);
      var mo = String(fd.get("monthly_dollars") || "").trim();
      var one = String(fd.get("one_time_dollars") || "").trim();
      var payload = {
        module_key: moduleKey,
        enabled: form.querySelector('input[name="enabled"]').checked,
        access_mode: String(fd.get("access_mode") || "paid"),
        pricing_model: String(fd.get("pricing_model") || "none"),
        monthly_price_cents: mo === "" ? null : Math.round(Number(mo) * 100),
        one_time_price_cents: one === "" ? null : Math.round(Number(one) * 100)
      };
      await ctx.request("/v1/os/admin/module", { method: "POST", body: payload });
      state.notice = "Updated pricing and visibility for " + moduleKey + ".";
      state.loaded = false;
      await loadUsersAndModules(true);
      if (window.MCC_BAR && typeof window.MCC_BAR.refreshOs === "function") {
        await window.MCC_BAR.refreshOs();
      }
    } catch (err) {
      state.error = String((err && err.message) || err || "Failed to save module settings.");
    } finally {
      state.busyModule = "";
      if (ctx.render) ctx.render();
    }
  }

  function bind(root) {
    if (!root) return;
    var userSearch = root.querySelector("#crSbUserSearch");
    if (userSearch) {
      userSearch.addEventListener("input", function () {
        state.query = userSearch.value;
        state.loaded = false;
        loadUsersAndModules(true);
      });
    }
    var modFilter = root.querySelector("#crSbModFilter");
    if (modFilter) {
      modFilter.addEventListener("input", function () {
        state.moduleFilter = modFilter.value;
        var pos = modFilter.selectionStart;
        if (ctx.render) ctx.render();
        var next = document.getElementById("crSbModFilter");
        if (next) {
          next.focus();
          try { if (pos !== null) next.setSelectionRange(pos, pos); } catch (e) {}
        }
      });
    }
    root.querySelectorAll("[data-sb-tab]").forEach(function (b) {
      b.addEventListener("click", function () { state.tab = b.getAttribute("data-sb-tab"); if (ctx.render) ctx.render(); });
    });
    root.querySelectorAll("[data-sb-refresh]").forEach(function (b) {
      b.addEventListener("click", function () { state.loaded = false; loadUsersAndModules(true); });
    });
    root.querySelectorAll("[data-sb-user]").forEach(function (b) {
      b.addEventListener("click", function () { state.selectedUserId = b.getAttribute("data-sb-user"); if (ctx.render) ctx.render(); });
    });
    root.querySelectorAll("[data-sb-toggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        toggleUserModule(b.getAttribute("data-sb-uid"), b.getAttribute("data-sb-toggle"), b.getAttribute("data-sb-next") === "true", false);
      });
    });
    root.querySelectorAll("[data-sb-clear]").forEach(function (b) {
      b.addEventListener("click", function () {
        toggleUserModule(b.getAttribute("data-sb-uid"), b.getAttribute("data-sb-clear"), false, true);
      });
    });
    root.querySelectorAll("[data-sb-form]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        saveCatalogModule(form.getAttribute("data-sb-form"), form);
      });
    });
  }

  function init(options) {
    ctx = Object.assign({}, ctx, options || {});
  }

  window.CR.moduleControls = {
    init: init,
    render: render,
    bind: bind
  };
})();

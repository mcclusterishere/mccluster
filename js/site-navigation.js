/* Shared navigation presentation. The Worker still authorizes every operation.
   Control's route contract is reused here; no parallel route list or auth stack. */
(function () {
  'use strict';
  const bar = window.MCC_BAR;
  if (!bar || document.body.hasAttribute('data-no-appbar')) return;
  const {root, house, world, go} = bar.navigation;
  /* where one of the site's pages is linked from here: the bar's own answer (MCC_BAR.navigation.page, the table's
     serving host; review V2-1, 2026-11-24). Control and the product doors go where the table serves them from either
     host; only the bar's Music, account and artist doors keep Matthew's host until P3 (the P1 amendment), and `house`
     answers that rule, so it is never the base for these. With an older bar, beside its house as before. */
  const page = path => bar.navigation.page ? new URL(bar.navigation.page(path), location.href).href : new URL(path, house).href;
  const dock = document.querySelector('.appbar');
  const get = id => document.getElementById(id);
  let coreReady, panel, profile, installed = false, group = 'All', showAdvanced = false, opening = 0, lastControlTap = null;
  // The six Control sections come from NAV (js/control-room/nav.js); Products are the product doors.
  const groups = ['All', 'Home', 'Inbox', 'Sell', 'Create', 'Analytics', 'System', 'Products'];
  function element(tag, className, text) {
    const el = document.createElement(tag); el.className = className;
    if (text) el.textContent = text; return el;
  }
  function core() {
    if (window.CR?.workspaceCore) return Promise.resolve(window.CR.workspaceCore);
    if (!coreReady) coreReady = new Promise((resolve, reject) => {
      const load = path => new Promise((done, fail) => {
        const s = document.createElement('script'); s.src = root + path + '?v=__STAMP__';
        s.onload = done; s.onerror = fail; document.head.appendChild(s);
      });
      (window.CR?.nav ? Promise.resolve() : load('js/control-room/nav.js'))
        .then(() => load('js/control-room/workspace-core.js'))
        .then(() => window.CR?.workspaceCore ? resolve(window.CR.workspaceCore) : reject(Error('Routes unavailable')), reject);
    }).catch(error => {coreReady = null; throw error;});
    return coreReady;
  }
  function controlHref(hash) {
    // Same-page changes keep the active organization and workspace presentation.
    const url = /\/control\.html$/.test(location.pathname) ? new URL(location.href) : new URL(page('control.html'));
    url.hash = hash; return url.href;
  }
  function entries() {
    const C = window.CR.workspaceCore;
    const native = C.routes.map(route => ({
      href: controlHref(route.hash), hash: route.hash,
      label: route.label, group: route.group, context: route.group
    }));
    // Existing product doors; these are links, not newly granted entitlements.
    return native.concat([
      {label:'World', group:'Products', href:world, context:'Equity Uprise'},
      {label:'Policy', group:'Products', href:world + '&policy=1', context:'Owner preview · Go Live · Globe · Feed'},
      {label:'Your desk', group:'Inbox', href:new URL('mnet.html?view=feed&desk', root).href, context:'Personal work'},
      /* ONE HALO (owner, 2026-10-22: "it takes you to multiple different places. Not everything is consolidated"): every
         Halo door opens the four screens on the globe (World, Missions, People, Intelligence), never the separate app */
      {label:'Hitman’s Halo', group:'Products', href:page('action-globe.html?explore=1&halo=1'), context:'World · Missions · People · Intelligence'},
      {label:'PRIM3', group:'Products', href:page('prim3.html'), context:'Learning'},
      /* the learning hub is now the game hub (owner, 2026-11-03): a mini game per course, each with its paired music */
      {label:'Game Hub', group:'Products', href:page('game-hub.html'), context:'Course mini games'},
      /* the owner's mission globe and World builder (owner, 2026-11-02: "its own tab … only admin can see as its own app");
         this panel is the owner's only, and the page checks the owner again itself */
      {label:'PRIM3 World', group:'Products', href:page('prim3-world.html'), context:'Missions · World builder'},
      /* the admin-only E=Up product workspace (owner, 2026-11-09: "an admin only experience … the E=Up tab in the admin
         experience"): Control › System › E=Up; the Worker's /v1/eup routes repeat the owner check on every request */
      {label:'E=Up', group:'Products', href:page('control.html#system:eup'), context:'Admin only · League · Civic · Companies · Sources'},
      {label:'Whip', group:'Products', href:page('whip.html'), context:'Mobility'},
      {label:'WE Manufacture', group:'Products', href:page('we-manufacture.html'), context:'Manufacturing'}
    ]);
  }
  function closePanel(focus = false) {
    ++opening; lastControlTap = null; // a double tap is two taps with nothing chosen or closed between them
    if (panel?.matches(':popover-open')) panel.hidePopover();
    const button = get('mccControlToggle');
    button?.setAttribute('aria-expanded', 'false');
    if (focus) button?.focus();
  }
  /* The six Control sections, straight from NAV, with the live counts Control
     publishes when it is the page underneath (window.CR.navBadges). */
  function renderSections() {
    const host = get('mccSections'), N = window.CR?.nav;
    if (!host || !N) return;
    const here = /\/control\.html$/.test(location.pathname) ? window.CR.workspaceCore.resolve(location.hash).section : null;
    const badges = window.CR.navBadges || {};
    host.replaceChildren();
    N.NAV.forEach(section => {
      if (!section.phone) return; // Analytics and System live under More (the destination list below).
      const link = element('a', 'mcc-section'); link.href = controlHref(section.route);
      link.dataset.controlSection = section.id;
      link.innerHTML = N.icon(section.icon);
      link.append(element('strong', '', section.label));
      const count = Number(badges[section.id]) || 0;
      if (count) { const b = element('span', 'mcc-section__badge', count > 99 ? '99+' : String(count)); b.setAttribute('aria-label', count + ' waiting'); link.append(b); }
      if (here === section.id) link.setAttribute('aria-current', 'true');
      host.appendChild(link);
    });
  }
  function render() {
    if (!panel) return;
    renderSections();
    const query = get('mccDestinationSearch').value.trim().toLowerCase();
    /* Everyday destinations first; Advanced, filters and not-yet-available views
       appear when searching or after "Show advanced". */
    const everyday = item => !item.tier || item.tier === 'primary' || item.tier === 'more';
    const hiddenCount = entries().filter(item => !everyday(item) && item.tier !== 'hidden').length;
    const items = entries().filter(item => (showAdvanced || query || everyday(item)) && (group === 'All' || item.group === group) &&
      query.split(/\s+/).every(word => `${item.label} ${item.group} ${item.context} ${item.hash || ''}`.toLowerCase().includes(word)));
    const list = get('mccDestinationList'); list.replaceChildren();
    groups.slice(1).forEach(name => {
      const rows = items.filter(item => item.group === name); if (!rows.length) return;
      const section = element('section', 'mcc-destinations__group');
      section.appendChild(element('h3', '', name));
      const grid = element('div', 'mcc-destinations__grid');
      rows.forEach(item => {
        const link = element('a', 'mcc-destination'); link.href = item.href;
        if (item.hash) link.dataset.controlRoute = item.hash;
        const on = item.hash && /\/control\.html$/.test(location.pathname) && window.CR.workspaceCore.resolve(location.hash).hash === item.hash;
        if (on) link.setAttribute('aria-current', 'page');
        link.append(element('strong', '', item.label), element('small', '', on ? 'Current section' : item.context));
        grid.appendChild(link);
      });
      section.appendChild(grid); list.appendChild(section);
    });
    const more = get('mccDestinationMore');
    if (more) { more.hidden = !!query || !hiddenCount; more.textContent = showAdvanced ? 'Hide advanced' : `Show advanced (${hiddenCount})`; more.setAttribute('aria-pressed', String(showAdvanced)); }
    get('mccDestinationCount').textContent = items.length ? `${items.length} destinations` : 'No destinations match. Try another search.';
    panel.querySelectorAll('[data-destination-group]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.destinationGroup === group)));
  }
  function createPanel() {
    if (panel) return;
    panel = element('section', 'mcc-destinations'); panel.id = 'mccDestinations';
    panel.setAttribute('popover', 'auto'); panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Home destinations');
    panel.innerHTML = '<header><div><small>HOME · TAP TWICE FOR TODAY</small><h2>Where do you want to go?</h2></div><button type="button" id="mccDestinationsClose" aria-label="Close destinations">×</button></header>' +
      '<label class="mcc-destinations__search">Find a destination<input id="mccDestinationSearch" type="search" placeholder="Inbox, missions, publishing…" autocomplete="off"></label>' +
      '<nav class="mcc-sections" id="mccSections" aria-label="Home sections"></nav>' +
      '<div class="mcc-destinations__groups" role="group" aria-label="Destination groups"></div>' +
      '<nav id="mccDestinationList" aria-label="Admin destinations"></nav><button type="button" id="mccDestinationMore" class="mcc-destinations__more" aria-pressed="false"></button><p id="mccDestinationCount" role="status" aria-live="polite"></p>';
    groups.forEach(name => {
      const button = element('button', '', name); button.type = 'button'; button.dataset.destinationGroup = name;
      button.onclick = () => {group = name; render(); get('mccDestinationList').scrollTop = 0;};
      panel.querySelector('.mcc-destinations__groups').appendChild(button);
    });
    document.body.appendChild(panel);
    get('mccDestinationMore').onclick = () => { showAdvanced = !showAdvanced; render(); };
    get('mccDestinationsClose').onclick = () => closePanel(true);
    get('mccDestinationSearch').oninput = render;
    panel.addEventListener('toggle', event => get('mccControlToggle')?.setAttribute('aria-expanded', String(event.newState === 'open')));
    panel.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      if (!bar.admin()) {closePanel(); return;}
      const destination = link.href; closePanel(); go(destination);
      if (/\/control\.html$/.test(location.pathname)) requestAnimationFrame(() => {
        const main = get('crMain'); if (main) {main.tabIndex = -1; main.focus({preventScroll:true});}
      });
    });
  }
  /* THE CONTROL BUTTON, ONE TAP AND TWO (owner, 2026-11-02: "you tap it once
     and it'll open up the bar and then you tap it twice, it actually goes to
     the situation"). One tap: a light haptic tick and the sections panel,
     drawn from NAV (js/control-room/nav.js). Two taps inside DOUBLE_TAP_MS
     (the same 350 ms gap the World's globe double tap uses,
     js/world-countries.js TAP_GAP): a double tick and straight to Control →
     Home → Today. The vibration is a no-op where the platform has none, and
     is skipped when the person asked for reduced motion. */
  const DOUBLE_TAP_MS = 350;
  function haptic(pattern) {
    try {
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {}
  }
  function controlTap(event) {
    const now = event && event.timeStamp ? event.timeStamp : performance.now();
    const double = lastControlTap !== null && now - lastControlTap <= DOUBLE_TAP_MS;
    lastControlTap = double ? null : now;
    if (double) {
      haptic([12, 40, 12]);
      closePanel();
      if (!bar.admin()) return;
      go(controlHref('#home:today'));
      return;
    }
    haptic(10);
    openPanel();
  }
  async function openPanel() {
    if (panel?.matches(':popover-open')) {closePanel(true); return;}
    const attempt = ++opening, button = get('mccControlToggle');
    if (!button) return;
    button.setAttribute('aria-busy', 'true');
    const allowed = await bar.verifyAdmin();
    button.removeAttribute('aria-busy');
    if (attempt !== opening || !allowed || !bar.admin()) return;
    createPanel(); group = 'All'; showAdvanced = false; get('mccDestinationSearch').value = ''; render();
    // Keep the phone keyboard closed until the person chooses to search.
    panel.showPopover(); get('mccDestinationsClose').focus({preventScroll:true});
  }
  function ready() { if (document.body.dataset.siteNavigation === 'ready') window.dispatchEvent(new Event('mcc:navigation-ready')); }
  window.addEventListener('mcc:navigation-style-ready', () => { if (!bar.admin() || installed) ready(); });
  let dockHints, dockLeft, dockRight, dockObservers = false;
  // The installed app keeps its player outside this scrolling navigation strip.
  // Ordinary browser bars remain their own scroll container.
  function dockItems() { return dock.querySelector('.appbar__tabs') || dock; }
  function revealDockItem(item) {
    if (!item || !bar.admin()) return;
    const strip = dockItems(), r = item.getBoundingClientRect(), d = strip.getBoundingClientRect();
    /* A tab pinned at the strip's start (the installed app's Music tab while it is the one Play/Pause,
       css/installed-app-dock.css) is in view by itself and the other tabs pass under it: a focused tab comes to rest
       clear of it, never hidden beneath it. */
    const pinned = n => getComputedStyle(n).position === 'sticky';
    if (pinned(item)) { updateDockHints(); return; }
    const pin = [...strip.querySelectorAll('[data-appnav]')].find(pinned), start = pin ? Math.max(d.left, pin.getBoundingClientRect().right) : d.left;
    if (r.left < start + 4) strip.scrollLeft -= start + 4 - r.left;
    else if (r.right > d.right - 4) strip.scrollLeft += r.right - d.right + 4;
    updateDockHints();
  }
  function updateDockHints() {
    if (!dockHints) return;
    const strip = dockItems(), overflow = bar.admin() && strip.scrollWidth > strip.clientWidth + 2;
    dockLeft.hidden = !overflow || strip.scrollLeft <= 2;
    dockRight.hidden = !overflow || strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 2;
    [dockLeft,dockRight].forEach(button=>button.setAttribute('aria-controls',strip.id || dock.id));
    dockHints.hidden = !overflow;
    const focus = document.activeElement;
    if ((focus === dockLeft || focus === dockRight) && focus.hidden) {
      const next = !dockLeft.hidden ? dockLeft : !dockRight.hidden ? dockRight : dock.querySelector('[aria-current="page"],[data-appnav]');
      next?.focus({preventScroll:true});
    }
  }
  function syncDockSections() {
    const N = window.CR?.nav;
    if (!bar.admin() || !N) {updateDockHints();return;}
    N.NAV.filter(section => !['home','people'].includes(section.id) && section.phone).forEach(section => {
      let link = dock.querySelector('[data-dock-section="'+section.id+'"]');
      if (!link) {
        link = element('a', 'appbar__tab'); link.dataset.appnav = 'admin-'+section.id; link.dataset.dockSection = section.id;
        link.innerHTML = N.icon(section.icon); link.append(element('span', '', section.label)); dockItems().append(link);
      }
      link.href = controlHref(section.route);
    });
    if (!dockHints) {
      dock.id = dock.id || 'mccAppbar';
      dockHints = element('div', 'mcc-dock-hints'); dockHints.id = 'mccDockHints';
      dockLeft = element('button', '', '‹'); dockRight = element('button', '', '›');
      [dockLeft,dockRight].forEach((button,i) => {
        button.type = 'button'; button.setAttribute('aria-label',i?'Scroll navigation right':'Scroll navigation left'); button.setAttribute('aria-controls',dock.id);
        button.onclick = () => {const strip=dockItems();strip.scrollBy({left:(i?1:-1)*strip.clientWidth*.7,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});};
        dockHints.append(button);
      });
      document.body.append(dockHints);
    }
    if (!dockObservers) {
      dockObservers = true;
      dock.addEventListener('scroll',updateDockHints,{passive:true,capture:true});
      dock.addEventListener('focusin',event=>revealDockItem(event.target.closest('[data-appnav]')));
      dock.addEventListener('keydown',event=>{
        if (!bar.admin() || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
        const items=[...dock.querySelectorAll('[data-appnav]')],index=items.indexOf(document.activeElement);
        if(index<0)return;
        event.preventDefault();
        const next=event.key==='Home'?0:event.key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,index+(event.key==='ArrowRight'?1:-1)));
        items[next].focus({preventScroll:true});revealDockItem(items[next]);
      });
      const resized=()=>{revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]'));updateDockHints();};
      new ResizeObserver(resized).observe(dock);
      new MutationObserver(updateDockHints).observe(dock,{childList:true,subtree:true});
      window.addEventListener('resize',resized);
      window.addEventListener('mcc:installed-dock',resized);
    }
    requestAnimationFrame(()=>{revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]'));updateDockHints();});
  }

  async function syncAdmin() {
    if (!bar.admin()) {
      closePanel(); panel?.remove(); panel = null; installed = false;
      delete document.body.dataset.adminNavigation; updateDockHints(); ready(); return;
    }
    try { await core(); } catch (_) { ready(); return; } // Original Home link and rails remain usable on load failure.
    if (!bar.admin()) return;
    const old = dock.querySelector('[data-appnav="admin-home"]');
    if (!old) return;
    if (!get('mccControlToggle')) {
      const button = element('button', old.className); button.type = 'button';
      button.id = 'mccControlToggle'; button.dataset.appnav = 'admin-home';
      button.innerHTML = old.innerHTML;
      button.querySelector('span').textContent = 'Home';
      button.setAttribute('aria-label', 'Home: tap for sections, tap twice for Today');
      button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-controls', 'mccDestinations');
      button.setAttribute('aria-haspopup', 'dialog'); button.onclick = controlTap;
      old.replaceWith(button);
    }
    syncDockSections();
    installed = true; document.body.dataset.adminNavigation = 'ready';
    markCurrent(); ready();
  }
  let lastDockDestination = null;
  function markCurrent() {
    if (!installed) return;
    const button = get('mccControlToggle');
    const on = /\/control\.html$/.test(location.pathname) && window.CR.workspaceCore.resolve(location.hash).section === 'home';
    button?.classList.toggle('is-here', on);
    if (on) button?.setAttribute('aria-current', 'page'); else button?.removeAttribute('aria-current');
    // Analytics uses the same document, preserving org, draft editors and the globe instance.
    const analytics = dock.querySelector('[data-appnav="analytics"]');
    if (analytics) analytics.href = controlHref('#insights:overview');
    const inbox = dock.querySelector('[data-appnav="admin-inbox"]');
    if (inbox) {
      inbox.href = controlHref('#people:inbox:conversations');
      const active = /\/control\.html$/.test(location.pathname) && window.CR.workspaceCore.resolve(location.hash).section === 'people';
      inbox.classList.toggle('is-here', active);
      if (active) inbox.setAttribute('aria-current', 'page'); else inbox.removeAttribute('aria-current');
    }
    dock.querySelectorAll('[data-dock-section]').forEach(link=>{
      const active = /\/control\.html$/.test(location.pathname) && window.CR.workspaceCore.resolve(location.hash).section === link.dataset.dockSection;
      link.classList.toggle('is-here',active);if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    });
    const destination = dock.querySelector('[aria-current="page"]')?.dataset.appnav || null;
    if(destination !== lastDockDestination){lastDockDestination = destination;requestAnimationFrame(()=>revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]')));}
    if (panel?.matches(':popover-open')) render();
  }
  function closeProfile(focus = false) {
    if (profile?.matches(':popover-open')) profile.hidePopover();
    get('mccAuthChip')?.setAttribute('aria-expanded', 'false');
    if (focus) get('mccAuthChip')?.focus();
  }
  function syncProfileOwner() {
    [get('mnMenu'), get('crAccountMenu')].filter(Boolean).forEach(menu => {
      if (!menu.querySelector('[data-owner-profile-action="home"]')) {
        const home = element('a', '', 'Home · Command Room'); home.dataset.ownerProfileAction = 'home'; home.href = controlHref('#home:today');
        menu.appendChild(home);
      }
    });
    [profile, get('mnMenu'), get('crAccountMenu')].filter(Boolean).forEach(menu => {
      menu.querySelectorAll('[data-owner-profile-action]').forEach(el => {el.hidden = !bar.admin();});
    });
  }
  function syncProfile() {
    syncProfileOwner();
    const chip = get('mccAuthChip'); if (!chip) return;
    const signed = bar.auth().signed_in;
    document.body.toggleAttribute('data-native-profile', !!get('mnMe') && !get('mnMe').hidden && signed);
    chip.removeAttribute('aria-haspopup'); chip.removeAttribute('aria-controls'); chip.removeAttribute('aria-expanded');
    if (!signed) {closeProfile(); return;}
    chip.setAttribute('aria-haspopup', 'dialog');
    chip.setAttribute('aria-controls', get('crAccountMenu') ? 'crAccountMenu' : 'mccProfileMenu');
    chip.setAttribute('aria-expanded', 'false');
  }
  document.addEventListener('click', event => {
    const chip = event.target.closest('#mccAuthChip');
    if (!chip || !bar.auth().signed_in || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); event.stopPropagation(); closePanel();
    const native = get('crAccountMenu');
    if (native && !get('crApp')?.hidden && document.body.dataset.cwBlocked !== 'true') {
      const open = !native.classList.contains('is-open');
      native.classList.toggle('is-open', open); chip.setAttribute('aria-expanded', String(open));
      if (open) native.querySelector('a,button')?.focus(); return;
    }
    if (!profile) {
      profile = element('nav', 'mcc-profile-menu'); profile.id = 'mccProfileMenu';
      profile.setAttribute('popover', 'auto'); profile.setAttribute('role', 'dialog'); profile.setAttribute('aria-label', 'Profile and account');
      const view = element('a', '', 'View profile'); view.href = new URL(world).origin === location.origin ? new URL(world).href.replace('view=feed','view=profile') : new URL('mnet.html?view=profile', root).href;
      const account = element('a', '', 'Settings & account'); account.href = root + 'account.html?stay=1';
      const close = element('button', '', 'Close'); close.type = 'button'; close.onclick = () => closeProfile(true);
      const home = element('a', '', 'Home · Command Room'); home.href = controlHref('#home:today'); home.dataset.ownerProfileAction = 'home';
      const search = element('button', '', 'Search commands'); search.type = 'button'; search.dataset.ownerProfileAction = 'search';
      search.onclick = async () => {if (!await bar.verifyAdmin()) {syncProfileOwner();return;}closeProfile();if (window.MCC_PALETTE) window.MCC_PALETTE.open();else openPanel();};
      profile.append(view, account, home, search, close); document.body.appendChild(profile);
      profile.addEventListener('toggle', event => get('mccAuthChip')?.setAttribute('aria-expanded', String(event.newState === 'open')));
    }
    syncProfileOwner();
    if (profile.matches(':popover-open')) closeProfile(true);
    else {profile.showPopover(); profile.querySelector('a').focus();}
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (panel?.matches(':popover-open')) {event.preventDefault(); closePanel(true);}
    if (profile?.matches(':popover-open')) {event.preventDefault(); closeProfile(true);}
    if (get('crAccountMenu')?.classList.contains('is-open')) {get('crAccountMenu').classList.remove('is-open');get('mccAuthChip')?.setAttribute('aria-expanded','false');get('mccAuthChip')?.focus();}
  });
  document.addEventListener('focusin', event => {
    if (panel?.matches(':popover-open') && !panel.contains(event.target) && !dock.contains(event.target)) closePanel();
    if (profile?.matches(':popover-open') && !profile.contains(event.target) && event.target !== get('mccAuthChip')) closeProfile();
    const account = get('crAccountMenu');
    if (account?.classList.contains('is-open') && !account.contains(event.target) && event.target !== get('mccAuthChip')) account.classList.remove('is-open');
  });
  if (get('crAccountMenu')) new MutationObserver(() => {
    get('mccAuthChip')?.setAttribute('aria-expanded', String(get('crAccountMenu').classList.contains('is-open')));
  }).observe(get('crAccountMenu'), {attributes:true,attributeFilter:['class']});
  window.addEventListener('hashchange', markCurrent);
  window.addEventListener('mcc:appbar-admin', () => {syncAdmin();syncProfileOwner();});
  window.addEventListener('mcc:auth-state', () => {syncProfile(); if (!bar.auth().signed_in) {closePanel();closeProfile();get('crAccountMenu')?.classList.remove('is-open');}});
  window.addEventListener('pagehide', () => {closePanel();closeProfile();});
  if (get('mnMe')) new MutationObserver(syncProfile).observe(get('mnMe'), {attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {closePanel();closeProfile();}
    else if (bar.auth().signed_in) bar.verifyAdmin();
  });
  syncProfile(); syncAdmin();
})();

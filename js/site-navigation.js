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
  let coreReady, panel, profile, installed = false, group = 'All', opening = 0, lastControlTap = null;
  // The Control apps come from NAV (js/control-room/nav.js); Products are the product doors.
  const groups = ['All', 'Home', 'Music & Studio', 'Action Network', 'Screens & HQ', 'Inbox', 'Sell', 'Create', 'Compute', 'Analytics', 'Uprise', 'System', 'Products'];
  const OS_ORDER = [
    'play', 'home', 'inbox', 'here', 'analytics', 'world', 'games', 'marketplace', 'ai',
    'orders', 'bookings', 'payments', 'renewals', 'shop',
    'direct-sales', 'music-catalog', 'lyrics-stems', 'artists', 'song-test',
    'media-studio', 'library', 'social-publish', 'instagram', 'site-builder', 'clipping',
    'crm', 'deals', 'clients', 'outreach', 'ai-reply',
    'eup', 'missions', 'funding', 'code-build', 'system-health', 'module-controls'
  ];
  const OS_SHORT = {
    'home': 'Home', 'play': 'Play', 'inbox': 'Inbox', 'here': 'M', 'analytics': 'Stats',
    'world': 'Globe', 'games': 'Games', 'marketplace': 'Market', 'ai': 'Ask AI',
    'orders': 'Orders', 'bookings': 'Bookings', 'payments': 'Pay', 'renewals': 'Renewals',
    'shop': 'Shop Ops', 'direct-sales': 'Direct', 'music-catalog': 'Catalog',
    'lyrics-stems': 'Stems', 'artists': 'Artists', 'song-test': 'Song Test',
    'media-studio': 'Studio', 'library': 'Library', 'social-publish': 'Publish',
    'instagram': 'IG', 'site-builder': 'Pages', 'clipping': 'Clipping',
    'crm': 'Contacts', 'deals': 'Pipeline', 'clients': 'Clients',
    'outreach': 'Outreach', 'ai-reply': 'Desk Bot', 'eup': 'E=Up',
    'missions': 'Missions', 'funding': 'Funding', 'code-build': 'Build',
    'system-health': 'System', 'module-controls': 'Switchboard'
  };
  /* ONE TAB PER APP (owner, 2026-12-05: "way too many tabs… each one of these sections should be their own app").
     A module folds into its app's host, and the host's tab is named for the app; inside, Control's own tabs reach
     the rest (js/control-room/nav.js). A locked host still shows when any module of its app is open. */
  const OS_APP_LABEL = {
    'inbox': 'Inbox', 'orders': 'Sell', 'music-catalog': 'Music', 'media-studio': 'Create',
    'missions': 'Uprise', 'system-health': 'System'
  };
  const OS_DOCK_FOLD = {
    'ai': 'home',
    'ai-reply': 'inbox', 'outreach': 'inbox', 'clients': 'inbox', 'crm': 'inbox', 'deals': 'inbox',
    'bookings': 'orders', 'payments': 'orders', 'renewals': 'orders', 'shop': 'orders', 'marketplace': 'orders', 'direct-sales': 'orders',
    'lyrics-stems': 'music-catalog', 'artists': 'music-catalog', 'song-test': 'music-catalog',
    'library': 'media-studio', 'social-publish': 'media-studio', 'instagram': 'media-studio', 'site-builder': 'media-studio', 'clipping': 'media-studio',
    'eup': 'missions', 'funding': 'missions',
    'code-build': 'system-health', 'module-controls': 'system-health'
  };
  const OS_LEGACY_APPNAV = {
    'play': 'music', 'inbox': 'admin-inbox', 'home': 'admin-home',
    'here': 'home', 'analytics': 'analytics', 'world': 'world', 'games': 'games'
  };
  function localNonSiteHost() {
    const S = window.MCC_SITE;
    return !S || !S.hostRole(location.hostname);
  }
  function resolvedWorldHref() {
    return localNonSiteHost() ? new URL('mnet.html?view=feed', root).href : world;
  }
  function consolidateDockModules(unlockedList, os) {
    const unlockedSet = new Set((unlockedList || []).map(m => m.module_key));
    const foldedByHost = new Map();
    const out = [];
    for (const mod of unlockedList || []) {
      const key = mod.module_key;
      const hostKey = OS_DOCK_FOLD[key];
      if (!hostKey) {
        foldedByHost.set(key, mod);
        out.push(mod);
        continue;
      }
      if (!unlockedSet.has(hostKey) && !foldedByHost.has(hostKey)) {
        const parentMeta = os?.byKey?.[hostKey];
        const proxy = Object.assign({}, parentMeta || mod, {
          module_key: hostKey,
          route_hash: mod.route_hash || parentMeta?.route_hash || '#home:today',
          external_page: mod.external_page || parentMeta?.external_page || null,
          sort_order: parentMeta ? parentMeta.sort_order : mod.sort_order
        });
        foldedByHost.set(hostKey, proxy);
        out.push(proxy);
      }
    }
    return out;
  }
  function osState() { return bar.os ? bar.os() : null; }
  function osActive() { const o = osState(); return !!(o && o.active && Array.isArray(o.unlocked)); }
  function multiDockActive() { return !!(bar.admin() || osActive()); }
  function osIconSvg(iconKey) {
    const s = 'viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
    switch (iconKey) {
      case 'play': return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 4.8v14.4L19 12z" fill="currentColor"/></svg>';
      case 'home': return `<svg ${s}><path d="M3.5 10.6 12 3.8l8.5 6.8"/><path d="M6 9v11h4.4v-5.6h3.2V20H18V9"/></svg>`;
      case 'chat': return `<svg ${s}><path d="M4 5h16v11H9l-5 4z"/></svg>`;
      case 'chart': return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="4.5" y="11" width="3" height="9" rx="1"/><rect x="10.5" y="4" width="3" height="16" rx="1"/><rect x="16.5" y="8" width="3" height="12" rx="1"/></svg>';
      case 'globe': return `<svg ${s}><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`;
      case 'games': return `<svg ${s}><rect x="3" y="6" width="18" height="13" rx="4"/><path d="M6 12h6M9 9v6M16 11h1M18 14h1"/></svg>`;
      case 'store': return `<svg ${s}><path d="M4 9l1.5-5h13L20 9"/><path d="M4 9v11h16V9"/><path d="M9 14h6"/></svg>`;
      case 'spark': return `<svg ${s}><path d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7z"/><path d="M18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>`;
      case 'bag': return `<svg ${s}><path d="M6 8h12l1 12H5z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>`;
      case 'cal': return `<svg ${s}><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>`;
      case 'card': return `<svg ${s}><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/></svg>`;
      case 'repeat': return `<svg ${s}><path d="M17 2l3 3-3 3"/><path d="M3 11V9a4 4 0 0 1 4-4h13"/><path d="M7 22l-3-3 3-3"/><path d="M21 13v2a4 4 0 0 1-4 4H4"/></svg>`;
      case 'shirt': return `<svg ${s}><path d="M16 4l4 3-2 4-2-1v10H8V10l-2 1-2-4 4-3a4 4 0 0 0 8 0z"/></svg>`;
      case 'note': return `<svg ${s}><path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>`;
      case 'disc': return `<svg ${s}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>`;
      case 'waves': return `<svg ${s}><path d="M4 12v0M8 8v8M12 4v16M16 7v10M20 10v4"/></svg>`;
      case 'users': case 'people': return `<svg ${s}><circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14a4.5 4.5 0 0 1 4 4.5"/></svg>`;
      case 'check': return `<svg ${s}><path d="M5 13l4 4L19 7"/></svg>`;
      case 'frame': return `<svg ${s}><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/></svg>`;
      case 'folder': return `<svg ${s}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
      case 'send': return `<svg ${s}><path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/></svg>`;
      case 'camera': return `<svg ${s}><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/></svg>`;
      case 'layout': return `<svg ${s}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/></svg>`;
      case 'scissors': return `<svg ${s}><circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8.5 8.5L20 17M8.5 15.5L20 7"/></svg>`;
      case 'kanban': return `<svg ${s}><rect x="4" y="4" width="4" height="14" rx="1"/><rect x="10" y="4" width="4" height="9" rx="1"/><rect x="16" y="4" width="4" height="12" rx="1"/></svg>`;
      case 'briefcase': return `<svg ${s}><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
      case 'mail': return `<svg ${s}><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>`;
      case 'bot': return `<svg ${s}><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/></svg>`;
      case 'shield': return `<svg ${s}><path d="M12 3l8 3.5v5.5c0 4.5-3.3 8.2-8 9.5-4.7-1.3-8-5-8-9.5V6.5z"/></svg>`;
      case 'flag': return `<svg ${s}><path d="M5 21V4m0 0h12l-2 4 2 4H5"/></svg>`;
      case 'award': return `<svg ${s}><circle cx="12" cy="9" r="5"/><path d="M9 14l-1 7 4-2 4 2-1-7"/></svg>`;
      case 'code': return `<svg ${s}><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>`;
      case 'chip': return `<svg ${s}><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9.5 9.5h5v5h-5z"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/></svg>`;
      case 'sliders': return `<svg ${s}><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/></svg>`;
      case 'system':
      default: return `<svg ${s}><circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
    }
  }
  function musicHouseHref(path) {
    return bar.navigation.house ? new URL(path, new URL(bar.navigation.house, location.href)).href : page(path);
  }
  function osHref(mod) {
    if (!mod) return controlHref('#home:today');
    if (mod.module_key === 'here') return page('index.html');
    if (mod.module_key === 'world') return resolvedWorldHref();
    if (mod.external_page === 'listen.html') return musicHouseHref('listen.html');
    if (mod.external_page) return page(mod.external_page);
    return controlHref(mod.route_hash || '#home:today');
  }
  function resolveActiveOsKey(unlockedList, dockKeys) {
    const unlockedSet = dockKeys || new Set((unlockedList || []).map(m => m.module_key));
    const mapDock = key => {
      if (unlockedSet.has(key)) return key;
      const parentKey = OS_DOCK_FOLD[key];
      return parentKey && unlockedSet.has(parentKey) ? parentKey : null;
    };
    const p = location.pathname.toLowerCase();
    if (/\/creator\.html$/.test(p)) return 'creator-studio';
    if (/\/table-read\.html$/.test(p)) return 'table-read';
    if (/\/control\.html$/.test(p) && /^#compute(?::|$)/i.test(location.hash || '')) return 'compute';
    if (/\/(?:listen|album|track)\.html$|\/tracks\//.test(p)) return unlockedSet.has('play') ? 'play' : null;
    if (/\/mnet\.html$/.test(p)) return unlockedSet.has('world') ? 'world' : null;
    if (/\/(?:game-hub|prim3.*|city-arcade|fictional-city|equity-uprise-server-lab.*)\.html$/.test(p)) return unlockedSet.has('games') ? 'games' : null;
    if (/\/action-globe\.html$/.test(p)) {
      const qs = new URLSearchParams(location.search);
      if (qs.has('games') && unlockedSet.has('games')) return 'games';
      return unlockedSet.has('world') ? 'world' : null;
    }
    if (/\/index\.html$/.test(p)) return unlockedSet.has('here') ? 'here' : null;
    if (p === '/' || !/\/control\.html$/.test(p)) return unlockedSet.has('here') ? 'here' : (unlockedSet.has('world') ? 'world' : null);
    const rawHash = (location.hash || '#home:today').toLowerCase();
    const resolved = window.CR?.workspaceCore ? window.CR.workspaceCore.resolve(location.hash).hash.toLowerCase() : rawHash;
    const h = rawHash.startsWith('#sell:store:marketplace') || rawHash.startsWith('#system:modules') ? rawHash : resolved;
    const prefixMap = [
      ['#system:modules', 'module-controls'],
      ['#sell:store:marketplace', 'marketplace'],
      ['#home:ask', 'ai'],
      ['#home:ai', 'ai'],
      ['#people:inbox:ai-reply', 'ai-reply'],
      ['#people:inbox', 'inbox'],
      ['#people:contacts', 'crm'],
      ['#people:deals', 'deals'],
      ['#people:clients', 'clients'],
      ['#people:outreach', 'outreach'],
      ['#sell:orders:booking', 'bookings'],
      ['#sell:orders', 'orders'],
      ['#sell:payments:renewals', 'renewals'],
      ['#sell:payments', 'payments'],
      ['#sell:store:operations', 'shop'],
      ['#sell:store:direct', 'direct-sales'],
      ['#sell:music:lyrics', 'lyrics-stems'],
      ['#sell:music:artists', 'artists'],
      ['#sell:music', 'music-catalog'],
      ['#create:song-test', 'song-test'],
      ['#create:projects:library', 'library'],
      ['#create:projects', 'media-studio'],
      ['#create:publish:instagram', 'instagram'],
      ['#create:publish', 'social-publish'],
      ['#create:front-page', 'site-builder'],
      ['#create:clipping', 'clipping'],
      ['#create:level-forge', 'games'],
      ['#insights', 'analytics'],
      ['#analytics', 'analytics'],
      ['#system:eup', 'eup'],
      ['#system:uprise:funding', 'funding'],
      ['#system:uprise', 'missions'],
      ['#system:build', 'code-build'],
      ['#system:', 'system-health'],
      ['#home:', 'home']
    ];
    for (const [prefix, key] of prefixMap) {
      if (h.startsWith(prefix) || rawHash.startsWith(prefix)) {
        const target = mapDock(key);
        if (target) return target;
      }
    }
    const section = window.CR?.workspaceCore ? window.CR.workspaceCore.resolve(location.hash).section : 'home';
    const fallbackBySec = { home: 'home', people: 'inbox', sell: 'orders', create: 'media-studio', insights: 'analytics', system: 'system-health' };
    if (unlockedSet.has(fallbackBySec[section])) return fallbackBySec[section];
    return unlockedSet.has('home') ? 'home' : null;
  }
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
  const currentLocation = () => window.MCC_MUSIC_JOURNEYS?.location() || location;
  function controlHref(hash) {
    const location = currentLocation();
    // Same-page changes keep the active organization and workspace presentation.
    const url = /\/control\.html$/.test(location.pathname) ? new URL(location.href) : new URL(page('control.html'));
    url.hash = hash; return url.href;
  }
  function entries() {
    const C = window.CR.workspaceCore;
    let list = C.routes.map(route => ({
      href: controlHref(route.hash), hash: route.hash,
      label: route.label,
      group: route.hash.startsWith('#sell:music:') || route.hash === '#create:song-test' ? 'Music & Studio' : route.group,
      context: route.hash.startsWith('#sell:music:') || route.hash === '#create:song-test' ? 'Music & Studio' : route.group
    })).concat([
      {label:'Listen Engine', group:'Music & Studio', href:musicHouseHref('listen.html'), context:'Streaming player · Albums · All tracks', osKey:'play'},
      {label:'Creator Studio', group:'Music & Studio', href:page('creator.html'), context:'DAW · Releases · Albums · Stems · Licensing', osKey:'play'},
      {label:'Table Read', group:'Music & Studio', href:page('table-read.html'), context:'Phone-facing script teleprompter · Multi-cam takes', osKey:'play'},
      {label:'I AM HERE (Album)', group:'Music & Studio', href:musicHouseHref('album.html'), context:'6-track player deck · Lock-screen controls', osKey:'play'},
      {label:'Music Videos', group:'Music & Studio', href:page('music-videos.html'), context:'Vertical swipe lyric-video feed', osKey:'play'},
      {label:'Registered Catalogue', group:'Music & Studio', href:page('catalogue.html'), context:'Public ISRC discography & sync', osKey:'play'},
      {label:'Website Studio', group:'Create', href:page('mccluster-creator-studio.html'), context:'Creator landing & portfolio studio', osKey:'media-studio'},
      {label:'Front Studio', group:'Create', href:page('front-studio.html'), context:'Front-page layout & showcase studio', osKey:'site-builder'},
      {label:'Films & Reels', group:'Create', href:page('films.html'), context:'Directed films & video releases', osKey:'media-studio'},
      {label:'Photography & Shots', group:'Create', href:page('shots.html'), context:'Editorial photography showcase', osKey:'media-studio'},
      {label:'Sites & Domains', group:'Create', href:page('sites.html'), context:'Hosted sites directory', osKey:'site-builder'},
      {label:'Prints Shop', group:'Sell', href:page('prints.html'), context:'Fine art prints & drops', osKey:'shop'},
      {label:'Closet Commissions', group:'Sell', href:page('closet/commission.html'), context:'Custom garment commissions', osKey:'shop'},
      {label:'HQ Tour & Stations', group:'Screens & HQ', href:page('hq/index.html'), context:'Equity Uprise HQ · Floor 1–6 & repair lab', osKey:'here'},
      {label:'HQ Floor 4 Stations', group:'Screens & HQ', href:page('hq/station.html'), context:'Floor 4 DAW & diagnostic stations', osKey:'here'},
      {label:'Screen · Building', group:'Screens & HQ', href:page('screens/building.html'), context:'HQ building live wall display', osKey:'system-health'},
      {label:'Screen · NOC', group:'Screens & HQ', href:page('screens/noc.html'), context:'Network operations display monitor', osKey:'system-health'},
      {label:'Screen · Studio', group:'Screens & HQ', href:page('screens/studio.html'), context:'Production suite display', osKey:'media-studio'},
      {label:'Screen · VMS', group:'Screens & HQ', href:page('screens/vms.html'), context:'Virtual compute wall display', osKey:'system-health'},
      {label:'Screen · Evidence', group:'Screens & HQ', href:page('screens/evidence.html'), context:'Verification stream monitor', osKey:'system-health'},
      {label:'Screen · Kiosk', group:'Screens & HQ', href:page('screens/kiosk.html'), context:'Lobby interactive check-in kiosk', osKey:'here'},
      {label:'Role · Artist', group:'Action Network', href:page('action-network-artist.html'), context:'Recording artist creator workspace', osKey:'artists'},
      {label:'Role · Audio Engineer', group:'Action Network', href:page('action-network-audio-engineer.html'), context:'Mixing, stems & engineering desk', osKey:'lyrics-stems'},
      {label:'Role · Producer', group:'Action Network', href:page('action-network-producer.html'), context:'Beats & arrangement production desk', osKey:'artists'},
      {label:'Role · Videographer', group:'Action Network', href:page('action-network-videographer.html'), context:'Camera shoots & film production', osKey:'media-studio'},
      {label:'Role · Video Editor', group:'Action Network', href:page('action-network-video-editor.html'), context:'Reels, cuts & motion editing', osKey:'media-studio'},
      {label:'Role · Clippers', group:'Action Network', href:page('action-network-clippers.html'), context:'Paid short-form clipping campaigns', osKey:'clipping'},
      {label:'Role · Influencers', group:'Action Network', href:page('action-network-influencers.html'), context:'Creator distribution & talent network', osKey:'social-publish'},
      {label:'Action Cohorts', group:'Action Network', href:page('action-network-cohorts.html'), context:'Creator cohorts & onboarding', osKey:'missions'},
      {label:'Hire & Agency', group:'Products', href:page('hire.html'), context:'Brand films, web builds & campaign strategy', osKey:'here'},
      {label:'City Arcade', group:'Products', href:page('city-arcade.html'), context:'Interactive spatial arcade', osKey:'games'},
      {label:'Fictional City', group:'Products', href:page('fictional-city.html'), context:'Bridgeport & spatial city explorer', osKey:'games'},
      {label:'PRIM3 City Tactics', group:'Products', href:page('prim3-city-tactics.html'), context:'Turn-based hex tactical simulator', osKey:'games'},
      {label:'PRIM3 Level Builder', group:'Products', href:page('prim3-level-builder/index.html'), context:'3D tactical level authoring tool', osKey:'games'},
      {label:'Server Lab 3D', group:'Products', href:page('equity-uprise-server-lab-3d.html'), context:'3D facility & server rack walkthrough', osKey:'games'},
      {label:'Live · Standalone Studio', group:'Create', href:page('live.html'), context:'Browser WebRTC & OBS RTMPS broadcaster', osKey:'media-studio'},
      {label:'Client Site · Shiloh', group:'Create', href:page('demos/shiloh/index.html'), context:'Hosted client church portal', osKey:'site-builder'},
      {label:'World News Desk', group:'Products', href:page('world-news.html'), context:'Global news verification desk', osKey:'world'},
      {label:'Weather & Climate Desk', group:'Products', href:page('weather-desk.html'), context:'Regional climate intelligence desk', osKey:'world'},
      {label:'Docket 516 / League', group:'Products', href:page('docket-516.html'), context:'EJ League filings & action audio', osKey:'eup'},
      {label:'Whip · Rentals', group:'Products', href:page('whip/rentals/index.html'), context:'Fleet rentals storefront', osKey:'here'},
      {label:'Whip · Rider App', group:'Products', href:page('whip/rider/index.html'), context:'Rider booking app', osKey:'here'},
      {label:'Whip · Driver App', group:'Products', href:page('whip/driver/index.html'), context:'Driver intake & dispatch', osKey:'here'},
      {label:'World', group:'Products', href:resolvedWorldHref(), context:'Equity Uprise', osKey:'world'},
      {label:'EquiQuant', group:'Products', href:page('research.html'), context:'Equity Uprise · Quantitative civic & market research', osKey:'world'},
      {label:'Policy', group:'Products', href:resolvedWorldHref() + (resolvedWorldHref().includes('?') ? '&' : '?') + 'policy=1', context:'Owner preview · Go Live · Globe · Feed', osKey:'missions'},
      {label:'Your desk', group:'Inbox', href:new URL('mnet.html?view=feed&desk', root).href, context:'Personal work', osKey:'inbox'},
      /* ONE HALO (owner, 2026-10-22: "it takes you to multiple different places. Not everything is consolidated"): every
         Halo door opens the four screens on the globe (World, Missions, People, Intelligence), never the separate app */
      {label:'Hitman’s Halo', group:'Products', href:page('action-globe.html?explore=1&halo=1'), context:'World · Missions · People · Intelligence', osKey:'world'},
      {label:'PRIM3', group:'Products', href:page('prim3.html'), context:'Learning', osKey:'games'},
      /* the learning hub is now the game hub (owner, 2026-11-03): a mini game per course, each with its paired music */
      {label:'Game Hub', group:'Products', href:page('game-hub.html'), context:'Course mini games', osKey:'games'},
      /* the owner's mission globe and World builder (owner, 2026-11-02: "its own tab … only admin can see as its own app");
         this panel is the owner's only, and the page checks the owner again itself */
      {label:'PRIM3 World', group:'Products', href:page('prim3-world.html'), context:'Missions · World builder', osKey:'missions'},
      /* the owner's face capture for animation (owner, 2026-11-29: "its own module in the web app for admin"): neutral,
         expression range and the Floor 6 phone call, tracked in the browser and saved to the owner's own disk; the page
         repeats the owner check itself before it shows anything */
      {label:'Face Capture Studio', group:'Create', href:page('face-studio.html'), context:'Owner only · Neutral · Range · Floor 6 call', osKey:'media-studio'},
      {label:'Ultimate Studio · Script Reader', group:'Create', href:page('ultimate-studio/web/reader.html'), context:'Two-track teleprompter & cue deck', osKey:'media-studio'},
      /* the admin-only E=Up product workspace (owner, 2026-11-09: "an admin only experience … the E=Up tab in the admin
         experience"): Control › System › E=Up; the Worker's /v1/eup routes repeat the owner check on every request */
      {label:'E=Up', group:'Products', href:page('control.html#system:eup'), context:'Admin only · League · Civic · Companies · Sources', osKey:'eup'},
      {label:'Whip', group:'Products', href:page('whip.html'), context:'Mobility', osKey:'here'},
      {label:'WE Manufacture', group:'Products', href:page('we-manufacture.html'), context:'Manufacturing', osKey:'here'}
    ]);
    if (osActive()) {
      const unlocked = new Set((osState()?.unlocked || []).map(m => m.module_key));
      const hashToOs = {
        '#home:today': 'home', '#home:activity': 'home', '#home:ask': 'ai', '#home:actions': 'ai',
        '#people:inbox:conversations': 'inbox', '#people:inbox:desk-bot': 'ai-reply', '#people:inbox:ai-reply': 'ai-reply',
        '#people:contacts': 'crm', '#people:deals:pipeline': 'deals', '#people:clients:clients': 'clients', '#people:outreach': 'outreach',
        '#sell:orders:all': 'orders', '#sell:orders:booking-records': 'bookings',
        '#sell:payments:payments': 'payments', '#sell:payments:renewals': 'renewals',
        '#sell:store:marketplace': 'marketplace', '#sell:store:operations': 'shop', '#sell:store:direct': 'direct-sales',
        '#sell:music:catalog': 'music-catalog', '#sell:music:lyrics': 'lyrics-stems', '#sell:music:artists': 'artists',
        '#create:projects:projects': 'media-studio', '#create:projects:library': 'library',
        '#create:publish:channels': 'social-publish', '#create:publish:instagram': 'instagram',
        '#create:front-page': 'site-builder', '#create:live': 'media-studio', '#create:clipping': 'clipping',
        '#create:song-test': 'song-test', '#create:level-forge': 'games',
        '#insights:overview': 'analytics', '#system:modules': 'module-controls', '#system:eup': 'eup',
        '#system:uprise:missions': 'missions', '#system:uprise:funding': 'funding', '#system:build': 'code-build', '#system:overview': 'system-health'
      };
      list = list.filter(item => {
        const key = item.osKey || (item.hash && hashToOs[item.hash]);
        if (!key) return bar.admin();
        return unlocked.has(key);
      });
    }
    return list;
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
      if (section.id === 'insights') return; // Analytics has its own bottom destination.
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
    const items = entries().filter(item => (group === 'All' || item.group === group) &&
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
      '<nav id="mccDestinationList" aria-label="Admin destinations"></nav><p id="mccDestinationCount" role="status" aria-live="polite"></p>';
    groups.forEach(name => {
      const button = element('button', '', name); button.type = 'button'; button.dataset.destinationGroup = name;
      button.onclick = () => {group = name; render(); get('mccDestinationList').scrollTop = 0;};
      panel.querySelector('.mcc-destinations__groups').appendChild(button);
    });
    document.body.appendChild(panel);
    get('mccDestinationsClose').onclick = () => closePanel(true);
    get('mccDestinationSearch').oninput = render;
    panel.addEventListener('toggle', event => get('mccControlToggle')?.setAttribute('aria-expanded', String(event.newState === 'open')));
    panel.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      if (!bar.admin() && !osActive()) {closePanel(); return;}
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
      if (!multiDockActive()) return;
      go(controlHref('#home:today'));
      return;
    }
    haptic(10);
    openPanel();
  }
  async function openPanel(initialGroup = 'All', focusEl = null) {
    if (panel?.matches(':popover-open')) {
      if (initialGroup !== 'All' && group !== initialGroup) {
        group = initialGroup; get('mccDestinationSearch').value = ''; render(); return;
      }
      closePanel(true); return;
    }
    const attempt = ++opening, button = focusEl || get('mccControlToggle');
    if (!button) return;
    const allowed = osActive() && !bar.admin() ? true : await (async () => {
      button.setAttribute('aria-busy', 'true');
      const ok = await bar.verifyAdmin();
      button.removeAttribute('aria-busy');
      return ok;
    })();
    if (attempt !== opening || (!allowed && !osActive()) || (!bar.admin() && !osActive())) return;
    createPanel(); group = initialGroup || 'All'; get('mccDestinationSearch').value = ''; render();
    // Keep the phone keyboard closed until the person chooses to search.
    panel.showPopover(); get('mccDestinationsClose').focus({preventScroll:true});
  }
  function ready() { if (document.body.dataset.siteNavigation === 'ready') window.dispatchEvent(new Event('mcc:navigation-ready')); }
  window.addEventListener('mcc:navigation-style-ready', () => { if (!multiDockActive() || installed) ready(); });
  let dockHints, dockLeft, dockRight, dockObservers = false;
  // The installed app keeps its player outside this scrolling navigation strip.
  // Ordinary browser bars remain their own scroll container.
  function dockItems() { return dock.querySelector('.appbar__tabs') || dock; }
  function revealDockItem(item) {
    if (!item || !multiDockActive()) return;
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
    const strip = dockItems(), overflow = multiDockActive() && strip.scrollWidth > strip.clientWidth + 2;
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
  function ensureDockObservers() {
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
        if (!multiDockActive() || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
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
  }
  function bindPlayHold(a) {
    let holdTimer = null, holdTriggered = false;
    a.addEventListener('pointerdown', e => {
      if (e.button && e.button !== 0) return;
      holdTriggered = false;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => { holdTriggered = true; haptic(10); openPanel('Music & Studio', a); }, 420);
    });
    ['pointerup', 'pointercancel', 'pointermove'].forEach(ev => a.addEventListener(ev, () => clearTimeout(holdTimer)));
    a.addEventListener('click', e => { if (holdTriggered) { e.preventDefault(); e.stopPropagation(); holdTriggered = false; } }, true);
    a.addEventListener('contextmenu', e => { e.preventDefault(); openPanel('Music & Studio', a); });
  }
  function makeShortcutLink(id, label, iconKey, href, desc, category) {
    const a = document.createElement('a');
    a.className = 'appbar__tab appbar__tab--os appbar__tab--shortcut';
    a.href = href;
    a.dataset.appnav = 'os-' + id;
    a.dataset.osShortcut = id;
    a.dataset.osCat = category;
    a.setAttribute('aria-label', `${label}: ${desc}`);
    a.innerHTML = osIconSvg(iconKey) + `<span>${label}</span>`;
    return a;
  }
  function syncOsDock() {
    const os = osState();
    if (!osActive() || !dock) { dock?.classList.remove('appbar--os'); delete document.body.dataset.osDock; return false; }
    const strip = dockItems();
    if (!strip) return false;
    const rank = k => { const i = OS_ORDER.indexOf(k); return i === -1 ? 1000 : i; };
    const unlocked = consolidateDockModules(os.unlocked, os).sort((a, b) => {
      const ra = rank(a.module_key), rb = rank(b.module_key);
      if (ra !== rb) return ra - rb;
      return (Number(a.sort_order) || 9999) - (Number(b.sort_order) || 9999);
    });
    const sig = `${os.is_admin ? 1 : 0}:${unlocked.map(m => m.module_key).join(',')}`;
    dock.classList.add('appbar--os');
    if (bar.admin()) dock.classList.add('appbar--admin');
    else dock.classList.remove('appbar--admin');
    if (dock.dataset.osDockSig !== sig || !dock.querySelector('[data-os-module]')) {
      dock.dataset.osDockSig = sig;
      strip.replaceChildren();
      let prevCat = '';
      let studioAdded = false;
      unlocked.forEach((mod, idx) => {
        const key = mod.module_key;
        const appnav = OS_LEGACY_APPNAV[key] || ('os-' + key);
        const label = OS_APP_LABEL[key] || OS_SHORT[key] || mod.title || key;
        const cat = mod.category || 'core';
        const isCatStart = idx > 8 && prevCat && cat !== prevCat;
        prevCat = cat;
        if (key === 'home') {
          const button = document.createElement('button');
          button.className = 'appbar__tab appbar__tab--os';
          button.type = 'button';
          button.id = 'mccControlToggle';
          button.dataset.appnav = appnav;
          button.dataset.osModule = key;
          button.dataset.osCat = cat;
          button.setAttribute('aria-label', 'Home: tap for categorized apps, tap twice for Today');
          button.setAttribute('aria-expanded', 'false');
          button.setAttribute('aria-controls', 'mccDestinations');
          button.setAttribute('aria-haspopup', 'dialog');
          button.innerHTML = osIconSvg(mod.icon_key || 'home') + '<span>Home</span>';
          button.onclick = controlTap;
          strip.append(button);
          return;
        }
        const a = document.createElement('a');
        a.href = osHref(mod);
        a.dataset.appnav = appnav;
        a.dataset.osModule = key;
        a.dataset.osCat = cat;
        if (isCatStart) a.dataset.osCatStart = '1';
        if (key === 'here') {
          a.className = 'appbar__tab appbar__tab--mid appbar__tab--os';
          a.setAttribute('aria-label', 'McCluster home door');
          a.innerHTML = `<img class="appbar__m" src="${root}assets/img/m-mark.png" alt=""><span class="appbar__sr">McCluster</span>`;
        } else if (key === 'play') {
          a.className = 'appbar__tab appbar__tab--os';
          a.id = 'appbarNP';
          a.setAttribute('aria-label', 'Play music: Listen, Creator Studio and Music Suite (hold or right-click for menu)');
          a.innerHTML = osIconSvg('play') + '<span>Play</span>';
          bindPlayHold(a);
        } else {
          a.className = 'appbar__tab appbar__tab--os' + (key === 'world' ? ' appbar__world' : '');
          a.setAttribute('aria-label', OS_APP_LABEL[key] ? `${OS_APP_LABEL[key]} app` : `${mod.title}${mod.tagline ? ': ' + mod.tagline : ''}`);
          a.innerHTML = osIconSvg(mod.icon_key) + `<span>${label}</span>`;
        }
        strip.append(a);
        if (!studioAdded && (key === 'ai' || (idx === unlocked.length - 1 && unlocked.some(m => m.module_key === 'play')))) {
          studioAdded = true;
          const creatorLink = makeShortcutLink('creator-studio', 'Creator', 'note', page('creator.html'), 'Creator Studio DAW, releases & stems', 'music');
          creatorLink.dataset.osCatStart = '1';
          strip.append(creatorLink);
          /* ComputeOS (docs/control-plane/COMPUTEOS-ECONOMICS.md): the owner's door to the Compute app until the
             module catalog carries it */
          if (bar.admin()) strip.append(makeShortcutLink('compute', 'Compute', 'chip', controlHref('#compute:earn'), 'earn with your GPU, price a job, see the checks', 'system'));
        }
      });
    }
    ensureDockObservers();
    document.body.dataset.osDock = 'ready';
    if (bar.admin() || /\/control\.html$/.test(location.pathname)) document.body.dataset.adminNavigation = 'ready';
    else delete document.body.dataset.adminNavigation;
    installed = true;
    markCurrent();
    requestAnimationFrame(() => { revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]')); updateDockHints(); });
    ready();
    return true;
  }
  function syncDockSections() {
    const N = window.CR?.nav;
    if (!bar.admin() || !N) {updateDockHints();return;}
    N.NAV.filter(section => !['home','people','insights'].includes(section.id)).forEach(section => {
      let link = dock.querySelector('[data-dock-section="'+section.id+'"]');
      if (!link) {
        link = element('a', 'appbar__tab'); link.dataset.appnav = 'admin-'+section.id; link.dataset.dockSection = section.id;
        link.innerHTML = N.icon(section.icon); link.append(element('span', '', section.label)); dockItems().append(link);
      }
      link.href = controlHref(section.route);
    });
    ensureDockObservers();
    requestAnimationFrame(()=>{revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]'));updateDockHints();});
  }

  async function syncAdmin() {
    if (osActive()) {
      try { await core(); } catch (_) {}
      if (syncOsDock()) return;
    }
    if (!bar.admin()) {
      closePanel(); panel?.remove(); panel = null; installed = false;
      delete document.body.dataset.adminNavigation; dock?.classList.remove('appbar--os'); delete document.body.dataset.osDock;
      updateDockHints(); ready(); return;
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
    const location = currentLocation();
    if (!installed) return;
    if (osActive()) {
      const os = osState();
      const dockKeys = new Set([...dock.querySelectorAll('[data-os-module]')].map(link => link.dataset.osModule));
      const activeKey = resolveActiveOsKey(os.unlocked, dockKeys);
      dock.querySelectorAll('[data-os-shortcut]').forEach(link => {
        const on = link.dataset.osShortcut === activeKey;
        link.classList.toggle('is-here', on);
        if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      });
      dock.querySelectorAll('[data-os-module]').forEach(link => {
        const modKey = link.dataset.osModule;
        const on = modKey === activeKey;
        link.classList.toggle('is-here', on);
        if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
        if (link.tagName === 'A') {
          const mod = os.byKey?.[modKey];
          if (mod && mod.module_key !== 'play' && mod.module_key !== 'here' && mod.module_key !== 'world' && !mod.external_page && mod.route_hash) {
            link.href = controlHref(mod.route_hash);
          }
        }
      });
      if (activeKey !== lastDockDestination) {
        lastDockDestination = activeKey;
        requestAnimationFrame(() => revealDockItem(dock.querySelector(':focus') || dock.querySelector('[aria-current="page"]')));
      }
      if (panel?.matches(':popover-open')) render();
      return;
    }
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
      const wHref = resolvedWorldHref();
      const view = element('a', '', 'View profile'); view.href = new URL(wHref).origin === location.origin ? new URL(wHref).href.replace('view=feed','view=profile') : new URL('mnet.html?view=profile', root).href;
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
  window.addEventListener('mcc:journey-route', markCurrent);
  window.addEventListener('mcc:appbar-admin', () => {syncAdmin();syncProfileOwner();});
  window.addEventListener('mcc:os-modules', () => {syncAdmin();});
  window.addEventListener('mcc:auth-state', () => {syncProfile(); if (!bar.auth().signed_in) {closePanel();closeProfile();get('crAccountMenu')?.classList.remove('is-open');}});
  window.addEventListener('pagehide', () => {closePanel();closeProfile();});
  if (get('mnMe')) new MutationObserver(syncProfile).observe(get('mnMe'), {attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {closePanel();closeProfile();}
    else if (bar.auth().signed_in) bar.verifyAdmin();
  });
  syncProfile(); syncAdmin();
})();

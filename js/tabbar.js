/* ============================================================
   THE BAR: one tap goes where it says. That's the whole grammar.
   A tap on any tab or wing slot navigates immediately, like every
   app on earth. The wings survive as a held-press flourish: hold a
   tab ~450ms and it morphs open in place (the anchor law holds:
   the held tab never moves); hold a slot and its peek card rises.
   Release before the threshold and it's just a tap. Nothing needs
   teaching, so the old first-boot Walk tutorial is retired.
   ============================================================ */
(function () {
  "use strict";
  /* where the house root sits, read off this script's own address, so a
     page in walls/, tracks/, or closet/ morphs its wings into real rooms
     instead of phantom siblings (the same trick masthead.js uses) */
  var ROOT = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/js\/tabbar\.js.*$/, "") : "";
  })();

  /* A MUSIC VIEW HAS NO BAR OF ITS OWN (music slice M5, js/music-shell.js). The retained music document under it
     keeps the one bar, the account chip, the installed app's dock, the sign-in handoff and the World; a view builds
     none of them and loads no World module. Its scripts that ask the bar (MCC_BAR) are given the retained one, and
     the markup bar some pages carry, hidden before first paint by js/shell-boot.js, is taken out. */
  if (window.MCC_MUSIC_VIEW) {
    try { if (!window.MCC_BAR && window.MCC_MUSIC_VIEW.bar) window.MCC_BAR = window.MCC_MUSIC_VIEW.bar(); } catch (e) {}
    Array.prototype.forEach.call(document.querySelectorAll(".appbar"), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    return;
  }

  // Only our exact retained same-origin frame inherits the existing transport.
  let retainedMusicRoom = false;
  try {
    retainedMusicRoom = parent !== window && !!parent.MCC_MUSIC_JOURNEYS?.attach(window);
  } catch (_) { /* unrelated/cross-origin embeds retain their own contract */ }
  const journeyPaths = /^\/(?:listen|game-hub|control|prim3-transit|prim3|prim3-world|city-arcade|fictional-city|equity-uprise-server-lab-3d)\.html$|^\/screens\/terminal\.html$/;
  // Reloading/bookmarking a retained room opens its canonical page normally.
  if (location.hash.startsWith('#mcc_music_room=')) {
    try {
      const destination = new URL(decodeURIComponent(location.hash.slice(16)), location.href);
      if (destination.origin === location.origin && journeyPaths.test(destination.pathname) && !destination.hash.includes('mcc_handoff=')) {
        location.replace(destination.href); return;
      }
    } catch (_) { /* malformed fragment is not navigation */ }
  }
  let journeyModule;
  function musicJourney(href) {
    if (retainedMusicRoom) return false;
    let u; try { u = new URL(href, location.href); } catch (_) { return false; }
    if (u.origin !== location.origin || !journeyPaths.test(u.pathname) ||
        !(window.MCC_MUSIC?.current() || window.MCC_MUSIC_JOURNEYS?.active())) return false;
    /* On a music page the music shell (js/music-shell.js) owns its own routes: Listen, an artist and the account open
       as views over the one player, or reveal it again. A journey room is for what the shell does not hold, or once
       a journey is already open. */
    try {
      const shell = window.MCC_MUSIC_SHELL;
      if (shell?.active() && !window.MCC_MUSIC_JOURNEYS?.active() && /^(?:view|reveal)$/.test(shell.route(u.href).action)) return false;
    } catch (_) { /* the shell decides nothing it cannot read */ }
    if (window.MCC_MUSIC_JOURNEYS) return window.MCC_MUSIC_JOURNEYS.navigate(u.href);
    journeyModule ||= import(ROOT + 'js/music-journeys.mjs?v=__STAMP__');
    journeyModule.then(m => m.installMusicJourneys({ root: ROOT }).navigate(u.href)).catch(() => {
      // Never silently unload a playing document after a failed helper load.
      journeyModule = null;
      let notice = document.getElementById('mccMusicJourneyRetry');
      if (!notice) {
        notice = document.createElement('button'); notice.id = 'mccMusicJourneyRetry';
        notice.type = 'button'; notice.textContent = 'Page could not open. Retry';
        notice.style.cssText = 'position:fixed;top:64px;left:12px;z-index:10000;min-height:44px;font:16px system-ui';
        document.body.append(notice);
      }
      notice.onclick = () => { notice.remove(); musicJourney(u.href); };
    });
    return true;
  }
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
        a.hasAttribute('download') || a.target && a.target !== '_self' || a.closest('.appbar, #mccDestinations')) return;
    if (musicJourney(a.href)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // Loaded on the globe's embedded document too: its first trusted touch can
  // reach the same-origin World soundtrack without an asynchronous message.
  var worldAudioReady = null, worldAudioPending = null, worldAudioNotice = null, worldCancelTap = null;
  function loadWorldAudio() {
    if (window.MCC_WORLD_AUDIO) return Promise.resolve(true);
    if (worldAudioReady) return worldAudioReady;
    /* The World soundtrack is a player too: the one helper every player asks
       before it plays (the playback audio session, js/now-playing.js) goes in
       first. Neither is async, so the two run in the order they were added. */
    if (!window.MCC_NOW_PLAYING && !document.querySelector("script[data-mcc-now-playing]")) {
      var helper = document.createElement("script");
      helper.src = ROOT + "js/now-playing.js?v=__STAMP__";
      helper.async = false;
      helper.setAttribute("data-mcc-now-playing", "");
      document.head.appendChild(helper);
    }
    worldAudioReady = new Promise(function (resolve) {
      var script = document.createElement("script");
      script.src = ROOT + "js/world-audio-continuity.js?v=__STAMP__";
      script.async = false;
      script.onload = function () {
        var ready = !!window.MCC_WORLD_AUDIO;
        if (!ready) worldAudioReady = null;
        resolve(ready);
      };
      script.onerror = function () { worldAudioReady = null; script.remove(); resolve(false); };
      document.head.appendChild(script);
    });
    return worldAudioReady;
  }
  if (!retainedMusicRoom) {
    loadWorldAudio();
    /* ONE PLAYER ACROSS MUSIC PAGES (music slice M5). A music page loaded as the top document (it says which on
       <html data-music-view>) may stay the one document that plays while the other music pages open over it as
       views (js/music-shell.js, which holds the routes and their one switch). */
    if (window.parent === window && document.documentElement.hasAttribute("data-music-view") && !window.MCC_MUSIC_SHELL &&
        !document.querySelector("script[data-mcc-music-shell]")) {
      var musicShell = document.createElement("script");
      musicShell.src = ROOT + "js/music-shell.js?v=__STAMP__";
      musicShell.async = false;
      musicShell.setAttribute("data-mcc-music-shell", "");
      document.head.appendChild(musicShell);
    }
  }

  /* ---------- THE SITE'S HOSTS, ONE BAR (SPEC-PLATFORM 2.2 and 4) ----------
     Which host serves which page, and where the World is, are the one table's (window.MCC_SITE: the generated block at
     the top of js/shell-boot.js, from data/seo/domain-architecture.json), never a host written here. Each decision is
     one small function below. From P1 the platform (mccluster.org) serves every page at its path, so standing on it the
     bar is local: Music listen.html, the M the HERE front door (index.html), the Globe the World at its root. Standing on
     Matthew's host (it serves every page until P3, and opens on his HERE page), the Globe points at the platform's World
     and the M at his own root; Music, the account and an artist's page stay on his host until P3, so a song playing
     there keeps playing (pageBase, the P1 amendment of 2026-11-24); every other page is the platform's. With P0's table
     these functions answer what the literals they replaced did:
     the World's hosts served the World and its rooms, and the bar linked Matthew's rooms on his host outright. With no
     table (a preview, a local server) every link stays beside this page. A session is per origin (localStorage); the
     carry (js/carry.js, P1) brings a member's sign-in to the platform, never in a URL.
     Static files always come from ROOT (both hosts carry them). */
  /* is this page on a host that serves the World at its root (the platform, its www door, a World door)? */
  function onWorldHost() {
    var S = window.MCC_SITE;
    return !!S && S.isWorldHost(location.hostname);
  }
  /* is `path` the World's own address on `host` (this page's host when none is named): the World's document
     (mnet.html) on any host, and the root of a World host; before P1 the old root document name there too, which the
     Worker sent to the root. From P1 /index.html on the platform is the HERE front door, never the World. */
  function isWorldPath(path, host) {
    var S = window.MCC_SITE, p = String(path || "");
    if (/(?:^|\/)mnet\.html$/.test(p)) return true;
    if (!S || !S.isWorldHost(host == null ? location.hostname : host)) return false;
    return p === S.world.root || (S.switches.platform_serves !== "everything" && p === S.platform.front_door_path);
  }
  /* where one of the site's pages (a path beside the root; query and fragment ride along) is linked from here: on the
     site's own hosts, where the table serves it (from P1 the platform for all but Whip Equipped and the owner's own
     pages, which are his host's alone; before P1 his host for all but the World's rooms), except the M, the HERE front
     door, which on his host is his own root. Anywhere else, beside this page. */
  function pageBase(path) {
    var S = window.MCC_SITE;
    if (!S || !S.hostRole(location.hostname)) return ROOT;
    var p = "/" + String(path == null ? "" : path);
    if (location.origin === S.profile.origin && S.cleanPath(p) === S.profile.root_path) return S.profile.origin + "/";
    /* THE SONG KEEPS PLAYING ON HIS HOST UNTIL P3 (the P1 amendment of 2026-11-24, SPEC-PLATFORM 4). Matthew: "We must
       prepare without breaking anything to do that" and "I want a singular fucking music engine with 1 fucking player at
       all times". A door to another origin is a page load (js/music-shell.js decide()), which ends a song playing on his
       album or artist page; so while his host serves every page (until P3 answers its 301s), the bar's doors to the
       pages the one player opens over itself as views (Listen, an artist's page, the account: the music shell's view
       routes) stay on his host, as at P0. Every other page is where the table serves it; the platform is unchanged. */
    if (location.origin === S.profile.origin && S.switches.profile_host_routed !== true &&
        /^\/(?:listen|music-creator|account)\.html$/.test(S.cleanPath(p))) return S.profile.origin + "/";
    return S.servingOrigin(p) + "/";
  }
  function pageHref(path) { return pageBase(path) + path; }
  /* the World's address seen from here: the root of this host when it is a World host, else the platform's World; with
     no table, mnet.html beside this page */
  function worldBase() {
    var S = window.MCC_SITE;
    if (!S) return ROOT + "mnet.html";
    return onWorldHost() ? location.origin + S.world.root : S.platform.world_url;
  }
  function worldAt(query) { return worldBase() + (query || ""); }
  /* the house's root with the World's query is the World: on to mnet.html on this origin, query and fragment (an old
     link's carried sign-in) intact (once his host is routed, P3, the Worker answers it with a 301 to the platform) */
  if (!onWorldHost() && /(?:^\?|&)view=/.test(location.search)) {
    var atRoot = false;
    try { atRoot = location.pathname.replace(/index\.html$/, "") === new URL(ROOT || "./", location.href).pathname; } catch (e) {}
    if (atRoot) { location.replace(ROOT + "mnet.html" + location.search + location.hash); return; }
  }

  /* ---------- THE BAR EXISTS WHEREVER THIS SCRIPT DOES ----------

     The bar was twenty lines of inline SVG pasted into each page, and
     `if (!dock) return` meant a page that had not been pasted into simply
     had no bar — no way home, no way to the record. That was twenty-eight
     pages, including every wall, the travel desk and the whole checkout.
     Keeping it markup also meant the emblems lived in seventy places at
     once, and a page in walls/ needed every href rewritten by hand.

     So the markup becomes a fallback the script can build. Pages that
     already carry the bar are untouched — theirs is found and used as-is,
     which keeps album.html's id="appbarNP" hook and anything else a page
     has wired to its own copy. Pages that do not get this one, with every
     path resolved through ROOT so a wall two directories deep gets real
     doors instead of phantom siblings. */
  var EQ_PATHS =
    '<path d="M0 5.01H11.59V8.64H3.84V12.41H10.7V16.05H3.84V20.24H11.8V24H0Z"/>' +
    '<rect x="14.82" y="11.25" width="8.57" height="2.6" rx="0.5"/>' +
    '<rect x="14.82" y="16.05" width="8.57" height="2.61" rx="0.5"/>';
  /* The shop's glyph. It lives up here beside EQ_PATHS rather than down in
     ICONS because buildBar() runs before ICONS is assigned — the bar has to
     be able to draw itself at the top of the file. ICONS.laptop below is
     this same string, so the tab and its wing slot are the one drawing. */
  var LAPTOP =
    '<path d="M5.2 5.6h13.6a1.4 1.4 0 0 1 1.4 1.4v8.4H3.8V7a1.4 1.4 0 0 1 1.4-1.4z"/>' +
    '<path d="M2.2 15.4h19.6l-1 2a1.6 1.6 0 0 1-1.5.9H4.7a1.6 1.6 0 0 1-1.5-.9z"/>';

  /* Legacy room glyphs stay in the icon map because the full-house drawer
     can still link to rooms that are no longer primary app-bar columns.
     They are room icons, not app-bar destinations. */
  var CHAT =
    '<path d="M4.4 4.9h15.2a1.6 1.6 0 0 1 1.6 1.6v8.2a1.6 1.6 0 0 1-1.6 1.6H10l-4.5 3.4v-3.4H4.4a1.6 1.6 0 0 1-1.6-1.6V6.5a1.6 1.6 0 0 1 1.6-1.6z"/>' +
    '<path d="M7.6 9.3h8.8"/><path d="M7.6 12.2h5.6"/>';

  function eqSvg(np) {
    var a = np ? ' class="np-arrow"' : '', b = np ? ' class="np-bar"' : '';
    return '<svg class="appbar__eq" viewBox="0 0 45.7 24" aria-hidden="true">' + EQ_PATHS +
      '<path' + a + ' d="M26.2 16.4C32 15 37.4 11.6 42 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path' + a + ' d="M45.6 0.4 44.9 6.5 39.9 2.8Z"/>' +
      '<rect' + b + ' x="25.99" y="18.8" width="4.05" height="5.2" rx="0.7"/>' +
      '<rect' + b + ' x="31.21" y="16.88" width="3.98" height="7.12" rx="0.7"/>' +
      '<rect' + b + ' x="36.43" y="14.06" width="4.05" height="9.94" rx="0.7"/>' +
      '<rect' + b + ' x="41.64" y="10.63" width="4.05" height="13.37" rx="0.7"/></svg>';
  }
  var WORLD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.3" ry="9"/><path d="M3 12h18M5 7h14M5 17h14"/></svg>';
  function buildBar() {
    var nav = document.createElement("nav");
    nav.className = "appbar";
    nav.setAttribute("aria-label", "Sections");
    nav.innerHTML =
      '<a class="appbar__tab" id="appbarNP" href="' + pageHref("listen.html") + '" data-appnav="music">' +
        eqSvg(true) + '<span>Music</span></a>' +
      '<a class="appbar__tab" href="' + pageHref("index.html") + '" data-appnav="home">' +
        '<img class="appbar__m" src="' + ROOT + 'assets/img/m-mark.png" alt=""><span>HERE</span></a>' +
      /* LAST COLUMN: the Globe, Equity Uprise's World screen. It replaced the
         Profile column (owner, 2026-10-14): Music | M | Globe for everyone.
         Account and profile are contextual now (the auth chip, the header
         avatar, and the Globe wing's Account room). */
      '<a class="appbar__tab appbar__world" href="' + worldAt("?view=feed") + '" data-appnav="world">' +
        WORLD_SVG + '<span>Globe</span></a>';
    document.body.appendChild(nav);
    return nav;
  }

  /* THE OPT-OUT IS ABOUT THE PAGE, NOT ABOUT THE MARKUP.

     This used to be checked only when a page had NO bar of its own, so
     data-no-appbar silently did nothing on the ~30 pages that ship the bar
     as hand-written markup — the attribute was there, read, and ignored.
     It now means what it says: this page has no bar. If one was written
     into the HTML anyway, it is removed rather than left, because a nav
     hidden with CSS still reaches a screen reader and still takes tab
     focus.

     matthew-mccluster.html used to opt out, on the reasoning that a hiring
     manager opening it from a job application should not be handed a bar
     reading "Music · Equity Uprise · HERE · Shakes · Profile". The bar is
     three columns now and the site is the music, the house and Equity Uprise, so
     that reasoning no longer holds: the page was simply a dead end with no
     way onward. It carries the bar like everything else. demo.html and
     embed.html still opt out, and should: one is a client's own site
     preview and the other renders inside somebody else's page, and our
     navigation belongs in neither. */
  var dock = document.querySelector(".appbar");
  /* Installed music controls surround a stable navigation container. All role,
     perspective and wing rebuilds replace only the tabs, leaving the live
     transport's DOM and focus intact. In a browser the original bar is used. */
  function barMarkup(value) {
    var items = dock.querySelector(".appbar__tabs") || dock;
    if (arguments.length) items.innerHTML = value;
    return items.innerHTML;
  }
  if (document.body.hasAttribute("data-no-appbar")) {
    if (dock && dock.parentNode) dock.parentNode.removeChild(dock);
    return;
  }
  if (!dock) dock = buildBar();
  /* Trinity: preserve the existing Music, emblem and Profile tabs.
     Remove any legacy Record/Create tab, including inline page copies. */
  Array.prototype.forEach.call(dock.querySelectorAll('[data-appnav="create"]'), function (tab) {
    tab.remove();
  });


  /* THE GLOBE COLUMN. Hand-written bars on older pages still carry the
     retired Profile column; the Globe takes its place, in the same cell,
     and the ORDER sweep below removes anything else. One World for
     everyone: the World screen (globe, context strip, feed) in mnet.html,
     read-only for guests, with their own feed for members. */
  var worldTab = dock.querySelector('[data-appnav="world"]');
  if (!worldTab) {
    worldTab = document.createElement("a");
    worldTab.className = "appbar__tab appbar__world";
    worldTab.setAttribute("data-appnav", "world");
    worldTab.innerHTML = WORLD_SVG + '<span>Globe</span>';
    var profileTab = dock.querySelector('[data-appnav="profile"]');
    if (profileTab) dock.insertBefore(worldTab, profileTab);
    else dock.appendChild(worldTab);
  }
  worldTab.setAttribute("aria-label", "Open the World globe");
  var worldLabel = worldTab.querySelector("span:last-child");
  if (worldLabel) worldLabel.textContent = "Globe";
  worldTab.href = worldAt("?view=feed");

  /* the page tail clears the bar; the padding rule existed in the
     stylesheet for months while nothing ever applied the class */
  document.body.classList.add("has-appbar");

  /* the map is a door, not a room: this sentinel sits where a path would
     and hands off to the drawer in js/masthead.js */
  var MAP = "#map";

  /* slots: [href, icon, label, peek {ic, title, sub, dyn}]. The primary
     bar has three wings; deeper rooms remain one slot away through Everything. */
  var WINGS = {
    /* Trim law: three winged tabs give each wing exactly TWO room slots.
       The tab you held keeps its own column, the record button keeps its
       own, and the other two cells become that wing's rooms, so the capsule
       never changes width. morph() sizes
       the open bar from slots.length; if ORDER changes, every wing must
       change with it. */
    music: {
      /* THE TAP GOES TO THE WHOLE SHELF, NOT ONE RECORD. `home` is what a
         tap on a winged tab actually navigates to — see dest below, which
         prefers it over the anchor's own href — so changing the href in
         thirty-three pages moved nothing until this line moved too. */
      home: "listen.html",
      slots: [
        ["album.html", "note", "The album", { title: "I AM HERE, the album",
          sub: "Six tracks in the site's own player: the deck, lock-screen controls, and a memory. It picks up where you left off." }],
        ["music-videos.html", "film", "Music Videos", { title: "Music videos, one swipe",
          sub: "The whole catalog as lyric videos. Swipe, and every record plays its own music video with the words live on the picture." }],
      ],
    },
    home: {
      home: "index.html",
      slots: [
        ["hire.html", "case", "Hire", { title: "Hire the agency",
          sub: "Brand films, photography, web builds, campaign strategy. One team, start to finish." }],
        [MAP, "grid", "Everything", { title: "Every room in the house",
          sub: "The full map: the tracks, the gallery, the print shop, the archive, the desks. Everything the three wings do not carry." }],
      ],
    },
    world: {
      home: "mnet.html?view=feed",
      slots: [
        /* MISSIONS ARE THE ADMIN'S FOR NOW (owner, 2026-11-03: the Missions tab and the mission surfaces are hidden behind
           admin until they are brought back). Kept, not deleted: the fifth field gates the room on the server's owner
           answer (ADMIN_ON, GET /v1/status). For everyone else morph() keeps its column empty, so the wing still holds
           two cells and the held tab never moves. */
        ["mnet.html?view=missions", "folk", "Missions", { title: "Equity Uprise missions",
          sub: "Pick a mission, do the work, send proof. Verified action builds your record on Equity Uprise." }, { admin: true }],
        ["account.html?stay=1", "key", "Account", { title: "Your M Account",
          sub: "Sign in, manage credentials and keep the same identity across every McCluster-powered product." }],
      ],
    },
  };
  /* every wing door resolves against its own host, wherever the page sits:
     the site's pages where the table serves them, the World at the World's
     address, and the account through sessionRoom (a session is per origin).
     The map is not a room, so it never takes a path. */
  function resolveRoom(wing, path) {
    if (path === MAP) return MAP;
    if (path.indexOf("mnet.html") === 0) return worldAt(path.slice("mnet.html".length));
    return wing === "world" ? sessionRoom(path) : pageOrHere(path);
  }
  /* a page of the site, seen from that very page: the tab is this page (a tap goes back to the top, and on Listen it is
     the player's own Play and Pause), never a load of the same page from another host, which would stop the song.
     Anywhere else it is where the table serves the page (pageHref): from P1, on Matthew's host, the platform. */
  function pageOrHere(path) {
    return onPage(ROOT + path) ? ROOT + path : pageHref(path);
  }
  /* a room whose page reads this host's own session (the account): before P1 the page's own host, since a session is
     per origin and nothing carried it there; from P1 where the table serves it (the platform, where the carry brings
     the sign-in) */
  function sessionRoom(path) {
    var S = window.MCC_SITE;
    return S && S.switches.carry === true ? pageHref(path) : ROOT + path;
  }
  /* the Music tab, drawn by this script or written into the page, points where its tap goes (WINGS.music.home): a
     page link written beside this page would stay on this host */
  function pointMusicTab() {
    var music = dock.querySelector('[data-appnav="music"]');
    if (music) music.href = WINGS.music.home;
  }
  Object.keys(WINGS).forEach(function (k) {
    WINGS[k].home = resolveRoom(k, WINGS[k].home);
    WINGS[k].slots.forEach(function (s) { s[0] = resolveRoom(k, s[0]); });
  });
  pointMusicTab();
  /* ORDER is the bar's DOM order, and morph() reads it as such: the column a
     held tab keeps is its index here, so this list and the hand-written
     markup in every page must stay in step.

     THE ANCHOR LAW SCALES WITH THIS LIST. morph() opens a wing as
     slots.length + 1 cells plus every FIXED column, so a bar of N winged
     tabs needs wings of N-1 rooms or the capsule changes width on a
     long-press and drags the held tab out of its own column. Three winged
     tabs, therefore two rooms per wing; the record button is FIXED and
     simply keeps its cell. Change this list and every wing changes with it. */
  var ORDER = ["music", "home", "world"];
  /* columns that never open a wing and keep their cell while one is open */
  var FIXED = {};

  /* THE BAR IS FOUR COLUMNS NOW (three wings and the record button), AND
     THIS ENFORCES IT.

     Equity Uprise, Whip Equipped and PRIM3 are put away while the site
     concentrates on the music and on Equity Uprise. Put away, not deleted: every
     page and every route still exists and still answers, and restoring a
     column is adding its tab back to ORDER and its wing back to WINGS.

     Thirty-two pages carry the bar as hand-written markup rather than
     letting buildBar() make it, so editing this file alone could leave
     stale columns in copied markup. Those pages are normalized too — but
     a bar is also the kind of markup that gets copy-pasted into the next
     page somebody writes, so anything in the DOM claiming a column this
     build does not serve is removed here as well. Removed, not hidden with
     CSS: a hidden nav still reaches a screen reader and still takes tab
     focus, which is the opposite of putting something away. */
  Array.prototype.forEach.call(dock.querySelectorAll("[data-appnav]"), function (tab) {
    if (ORDER.indexOf(tab.getAttribute("data-appnav")) === -1 && tab.parentNode) {
      tab.parentNode.removeChild(tab);
    }
  });

  /* the coin: the wing this page lives in wears the filled gold circle */
  var PAGE_WING = {
    "listen.html": "music",
    "album.html": "music", "music-videos.html": "music", "catalogue.html": "music",
    "license.html": "music",
    /* The civic rooms had their own column; it is put away, so they claim
       no coin rather than lighting one that is not on the bar. The pages
       still answer — nothing here deletes a room, it only stops the bar
       pointing at one. */
    /* the front door is the house: the landing page opens on the emblem,
       so / and /index.html light the M coin; the record lives behind Music */
    "": "home", "index.html": "home",
    "hire.html": "home",
    "ecosystem.html": "home",
    "portfolio.html": "home", "shots.html": "home", "production.html": "home", "archive.html": "home", "gallery.html": "home", "prints.html": "home",
    "create.html": "create",
    /* the Globe column is the World: Equity Uprise and its public shell.
       Account rooms light no coin; they are contextual, not a column. */
    "mnet.html": "world", "action-globe.html": "world", "world-news.html": "world",
    "press.html": "home", "matthew-mccluster.html": "home",
    /* Rooms from shelved columns keep working; they simply light the
       closest surviving house coin and remain reachable through Everything. */
    "sites.html": "home", "inner-room.html": "home",
    "sent.html": "home", "give.html": "home"
    /* policy.html and policy-memo-dna.html carry the bar now but claim no
       wing: the site's own ledger files them under matthew, and neither page
       says the word "uprise" anywhere. Lighting a coin there would be an
       editorial claim the pages do not make. Left for the owner to call. */
  };
  var PAGE_KEY = location.pathname.split("/").pop();
  /* the World's own address lights the Globe: a World host's root, never the HERE front door (isWorldPath) */
  if (isWorldPath(location.pathname)) PAGE_KEY = "mnet.html";
  var hereTab = dock.querySelector('[data-appnav="' + (PAGE_WING[PAGE_KEY] || "") + '"]');
  if (hereTab) hereTab.classList.add("is-here");
  /* The tab you are already on: a tap used to reload the same page (slow in
     the in-app browsers, and it lost the place), so people tapped it again.
     It does what every phone app's current tab does: back to the top. */
  dock.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a.appbar__tab.is-here") : null;
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    /* the Music tab on the player that gives the bar its transport is that player's Play or Pause (the tap
       dispatch below), not a scroll: on listen.html this scroll took every tap (music slice M3 follow-up, V-3) */
    if (a.getAttribute("data-appnav") === "music" && musicTransportHere(e)) return;
    var to;
    try { to = new URL(a.getAttribute("href") || "", location.href); } catch (err) { return; }
    /* "/" and "/index.html" are the same page (the HERE tab links the
       latter; the canonical home URL is the former) */
    var same = function (p) { return p.replace(/\/index\.html$/, "/"); };
    if (to.origin !== location.origin || same(to.pathname) !== same(location.pathname)) return;
    e.preventDefault();
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (err) { window.scrollTo(0, 0); }
  });
  var HOME_BAR = barMarkup();
  var wingOn = null;
  var AUTH_STATE = { signed_in: false, verified: false, user: null };

  /* ---------- A CREATOR'S PERSPECTIVE ----------
     Owner, 2026-10-14: from Music, "if they select one individual, they
     should be able to go to their front page and experience the site from
     their perspective, just like they experience the site from my
     perspective" with the M in the middle. A creator's front page
     (music-creator.html?handle=) tells the bar whose it is (the
     mcc:perspective event from js/music-creator-profile.js), and for the
     rest of the session the middle cell is that creator: their own avatar,
     round, or the initial of their name (never a mark drawn for them,
     AGENTS.md), and it opens their front page. The held wing keeps the way
     to McCluster's house, the M as supplied, beside Everything. The house
     clears it: standing at Matthew's front door, the M is back. */
  var PERSPECTIVE_KEY = "mcc_perspective";
  var PERSPECTIVE_SUB_KEY = "mcc_perspective_account";
  var SELF_PROFILE = null, selfProfileEpoch = 0, lastVerifiedSubject = "";
  var HANDLE_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;
  var HOUSE_ROOM = WINGS.home.slots[0];
  var HOUSE_LABEL = (function () {
    var t = dock.querySelector('[data-appnav="home"] span:last-child');
    return t && t.textContent ? t.textContent : "HERE";
  })();
  function textOf(x) { var d = document.createElement("i"); d.textContent = x == null ? "" : String(x); return d.innerHTML; }
  function attrOf(x) { return textOf(x).replace(/"/g, "&quot;"); }
  function cleanPerspective(p) {
    if (!p || typeof p !== "object") return null;
    if (p.kind === "house") return { kind:"house" };
    var handle = String(p.handle || "").trim().toLowerCase();
    if (!HANDLE_RE.test(handle)) return null;
    var name = String(p.name || "").replace(/\s+/g, " ").trim().slice(0, 60) || "@" + handle;
    var avatar = "", rawAvatar = String(p.avatar || "").trim();
    /* no picture is no picture: an empty value resolved to this page's own address, which every member without a photo
       then wore as a broken image in the middle tab; they get the initial of their name instead */
    if (rawAvatar) try { var u = new URL(rawAvatar, location.href); if (u.protocol === "https:") avatar = u.href; } catch (e) {}
    return { kind:p.kind === "artist" ? "artist" : "member", handle:handle, name:name, avatar:avatar };
  }
  function currentSubject() {
    var session = readAuthSession(), token = session && session.access_token;
    return token ? String(jwtPayload(token).sub || "") : "";
  }
  function readPerspective() {
    try {
      var sub=currentSubject();
      return sub && sessionStorage.getItem(PERSPECTIVE_SUB_KEY)===sub
        ? cleanPerspective(JSON.parse(sessionStorage.getItem(PERSPECTIVE_KEY)||"null")) : null;
    } catch(e) { return null; }
  }
  function storePerspective(p) {
    try {
      var sub=currentSubject();
      if(p && sub) {
        sessionStorage.setItem(PERSPECTIVE_KEY,JSON.stringify(p));
        sessionStorage.setItem(PERSPECTIVE_SUB_KEY,sub);
      } else {
        sessionStorage.removeItem(PERSPECTIVE_KEY);
        sessionStorage.removeItem(PERSPECTIVE_SUB_KEY);
      }
    }catch(e){}
  }
  /* Visiting the actual founder's profile is an explicit perspective switch.
     Opening /index.html normally does not replace the signed-in member's home.
     Wherever his pages are served (from P1 the platform too), never on the World. */
  var HOUSE_VISIT = !isWorldPath(location.pathname) && (/matthew-mccluster\.html$/.test(location.pathname) ||
    new URLSearchParams(location.search).get("front")==="house");
  var PERSPECTIVE=readPerspective();
  if(HOUSE_VISIT && currentSubject()) {
    PERSPECTIVE={kind:"house"};storePerspective(PERSPECTIVE);
  }
  function initialOf(name) { var m = String(name).match(/[A-Za-z0-9\u00C0-\u024F]/); return m ? m[0].toUpperCase() : "@"; }
  function shortName(name) { var w = String(name).split(" ")[0]; return w.length > 12 ? w.slice(0, 11) + "\u2026" : w; }
  function paintPerspective() {
    var homeTab = dock.querySelector('[data-appnav="home"]');
    if (!homeTab) return;
    var p = PERSPECTIVE || (AUTH_STATE.signed_in ? SELF_PROFILE : null),
      label = homeTab.querySelector("span:last-child"), coin = homeTab.querySelector(".appbar__m");
    if(p && p.kind==="house") p=null;
    /* THE OWNER'S M IS HIS FRONT PAGE (owner, 2026-10-21: "My front page as the admin is not my actual site's front
       page ... it should represent as my actual front page"). With the owner's bar on, the M is index.html, the page
       Control → Create → Front page shows and controls, never a member card. */
    if (ADMIN_ON) p = null;
    if (!p) {
      /* M is the McCluster platform home for everyone (owner, 2026-10-14);
         the member feed lives in World, not behind the emblem. */
      homeTab.href = pageHref("index.html");
      homeTab.setAttribute("aria-label", "Open the McCluster home");
      homeTab.removeAttribute("data-perspective");
      if (coin && (coin.tagName !== "IMG" || coin.classList.contains("appbar__m--creator"))) {
        coin.outerHTML = '<img class="appbar__m" src="' + ROOT + 'assets/img/m-mark.png" alt="">';
      }
      if (label) label.textContent = HOUSE_LABEL;
      WINGS.home.home = pageHref("index.html");
      WINGS.home.slots[0] = HOUSE_ROOM;
      return;
    }
    var door = pageHref((p.kind==="artist" ? "music-creator.html" : "member-front.html") +
      "?handle=" + encodeURIComponent(p.handle));
    homeTab.href = door;
    homeTab.setAttribute("aria-label", "Open " + p.name + "\u2019s front page");
    homeTab.setAttribute("data-perspective", p.handle);
    if (coin) {
      coin.outerHTML = p.avatar
        ? '<img class="appbar__m appbar__m--creator" src="' + attrOf(p.avatar) + '" alt="">'
        : '<span class="appbar__m appbar__m--initial" aria-hidden="true">' + textOf(initialOf(p.name)) + "</span>";
    }
    if (label) label.textContent = shortName(p.name);
    /* their own front page lights the middle coin, as the house lights the M */
    var theirs = /(?:music-creator|member-front)\.html$/.test(location.pathname) &&
      String(new URLSearchParams(location.search).get("handle") || "").toLowerCase() === p.handle;
    homeTab.classList.toggle("is-here", theirs);
    WINGS.home.home = door;
    WINGS.home.slots[0] = [pageHref("index.html?front=house"), "mmark", "McCluster", { title: "McCluster, the house",
      sub: "Matthew McCluster\u2019s front door: the M, the records and the World from his side." }];
  }
  function setPerspective(raw) {
    var p = cleanPerspective(raw);
    if (!p || !AUTH_STATE.signed_in) return false;
    PERSPECTIVE = p;
    storePerspective(p);
    if (wingOn) revert();
    paintPerspective();
    HOME_BAR = barMarkup();
    return true;
  }
  function clearPerspective() {
    PERSPECTIVE = null;
    storePerspective(null);
    if (wingOn) revert();
    paintPerspective();
    HOME_BAR = barMarkup();
  }
  window.addEventListener("mcc:perspective",function(e) { if(AUTH_STATE.signed_in)setPerspective(e.detail); });
  window.addEventListener("mcc:perspective-house",function() {
    if(AUTH_STATE.signed_in)setPerspective({kind:"house"});
  });
  function resolveOwnPerspective(subject,user) {
    var seq=++selfProfileEpoch,token=(readAuthSession()||{}).access_token;
    if(!subject||!user||!token)return;
    /* With the token this lookup has just verified. MCC.api would refresh it once more wherever a session is stale
       on every call: a second refresh for every page, landing under the owner check and under every other tab. */
    fetch(API_ORIGIN+"/v1/mnet/bootstrap?app_key=mccluster-web",{headers:{authorization:"Bearer "+token,"content-type":"application/json"}}).then(function(response) {
      if(!response.ok)throw Error("Profile unavailable");
      return response.json();
    }).then(function(data) {
      if(seq!==selfProfileEpoch||!AUTH_STATE.signed_in||currentSubject()!==subject)return;
      var id=data&&data.identity||{},profile=data&&data.profile||{};
      SELF_PROFILE=cleanPerspective({kind:"member",handle:id.mccluster_id,
        name:profile.display_name||id.mccluster_id,avatar:profile.avatar_url});
      if(!PERSPECTIVE&&SELF_PROFILE&&!wingOn) {
        paintPerspective();
        HOME_BAR=barMarkup();
      }
      // An open wing will pick up SELF_PROFILE when revert() restores the
      // closed bar. Never overwrite the wing's anchor while it is open.
    }).catch(function(){/* An unfinished account still has the normal platform entrance. */});
  }

  function readAuthSession() {
    try { return JSON.parse(localStorage.getItem("mccdb_session") || "null"); }
    catch (e) { return null; }
  }
  function jwtPayload(token) {
    try {
      var raw = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (raw.length % 4) raw += "=";
      return JSON.parse(decodeURIComponent(Array.prototype.map.call(atob(raw), function (c) {
        return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
      }).join("")));
    } catch (e) { return {}; }
  }
  function authDisplay(user, payload) {
    var meta = (user && user.user_metadata) || payload.user_metadata || {};
    var email = (user && user.email) || payload.email || "";
    return meta.name || meta.full_name || (email ? email.split("@")[0] : "Member");
  }
  function ensureAuthStyle() {
    if (document.getElementById("mccAuthStateStyle")) return;
    var style = document.createElement("style");
    style.id = "mccAuthStateStyle";
    style.textContent =
      ".mcc-auth-chip{position:fixed;right:max(12px,env(safe-area-inset-right));top:max(12px,env(safe-area-inset-top));bottom:auto;z-index:999;display:flex;align-items:center;justify-content:center;gap:.42rem;min-width:44px;min-height:44px;max-width:104px;padding:8px 12px;box-sizing:border-box;border:1px solid rgba(244,239,230,.18);border-radius:999px;background:#161619;color:#f4efe6;text-decoration:none;font:600 12px/1.1 var(--ui,system-ui);box-shadow:0 8px 24px rgba(0,0,0,.2)}"+
      ".mcc-auth-chip__dot{width:.46rem;height:.46rem;border-radius:50%;background:#787878;box-shadow:0 0 0 3px rgba(255,255,255,.04)}"+
      ".mcc-auth-in .mcc-auth-chip{color:var(--cream,#f4efe6);border-color:rgba(229,56,59,.42)}"+
      ".mcc-auth-in .mcc-auth-chip__dot{background:#6fd584;box-shadow:0 0 0 3px rgba(111,213,132,.11)}"+
      ".mcc-auth-in .appbar [data-appnav=profile]{color:var(--cream,#f4efe6)}"+
      ".mcc-auth-in .appbar [data-appnav=profile]::after{content:'';position:absolute;top:.34rem;right:calc(50% - .9rem);width:.42rem;height:.42rem;border-radius:50%;background:#6fd584;box-shadow:0 0 0 2px rgba(14,14,15,.9)}";
    document.head.appendChild(style);
  }
  function paintAuthState(signedIn, user, verified) {
    AUTH_STATE = { signed_in: !!signedIn, verified: !!verified, user: user || null };
    /* one World, signed in or not: the same screen, read-only for guests */
    var worldDoor = dock.querySelector('[data-appnav="world"]');
    if (worldDoor) worldDoor.href = worldAt("?view=feed");
    WINGS.world.home = worldAt("?view=feed");
    var body = document.body;
    body.classList.toggle("mcc-auth-in", !!signedIn);
    body.classList.toggle("mcc-auth-out", !signedIn);
    body.setAttribute("data-mcc-auth", signedIn ? "in" : "out");

    /* Center tab: visited profile > authenticated owner profile > original guest house. */
    paintPerspective();
    /* Exactly three columns, signed in or not. Record and Analytics were
       member-only columns; they are contextual now (Create in the World
       composer, a creator's analytics on their profile), so any copy of
       them is removed rather than hidden. */
    Array.prototype.forEach.call(dock.querySelectorAll('[data-member-tab]'), function (node) { node.remove(); });
    var session = readAuthSession();
    var payload = session && session.access_token ? jwtPayload(session.access_token) : {};
    var name = authDisplay(user, payload);
    var tab = dock.querySelector('[data-appnav="profile"]');
    if (tab) {
      var label = tab.querySelector("span:last-child");
      var svg = tab.querySelector(":scope > svg");
      var av = tab.querySelector(".appbar__auth-avatar");
      tab.href = signedIn ? worldAt("?view=profile") : sessionRoom("account.html");
      tab.setAttribute("aria-label", signedIn ? "Open your member workspace" : "Sign in or create an account");
      tab.classList.toggle("is-authenticated", !!signedIn);
      if (label) label.textContent = signedIn ? "Me" : "Sign in";
      /* The person icon stays, signed in or not: that is the owner's call.
         Signed in is shown by the green dot on the tab (the ::after rule
         below), not by swapping the icon for initials. */
      if (av) av.remove();
      if (svg) svg.style.display = "";
    }

    ensureAuthStyle();
    var chip = document.getElementById("mccAuthChip");
    if (!chip) {
      chip = document.createElement("a");
      chip.id = "mccAuthChip";
      chip.className = "mcc-auth-chip";
      chip.innerHTML = '<span class="mcc-auth-chip__dot" aria-hidden="true"></span><span class="mcc-auth-chip__text"></span>';
      /* inside a landmark, so a screen reader's region list reaches it; the
         wrapper has no box of its own (the chip is fixed), so nothing moves */
      var chipNav = document.createElement("nav");
      chipNav.className = "mcc-auth-nav";
      chipNav.setAttribute("aria-label", "Account");
      chipNav.appendChild(chip);
      document.body.appendChild(chipNav);
    }
    chip.href = signedIn ? worldAt("?view=profile") : sessionRoom("account.html");
    chip.querySelector(".mcc-auth-chip__text").textContent = signedIn ? "Profile" : "Sign in";
    chip.setAttribute("aria-label", signedIn ? "Profile and account: " + name : "Sign in or create an account");
    window.MCC_AUTH_STATE = AUTH_STATE;
    try { window.dispatchEvent(new CustomEvent("mcc:auth-state", { detail: AUTH_STATE })); } catch (e) {}
    if (!wingOn) HOME_BAR = barMarkup();
  }
  /* ---------- THE OWNER'S SEVEN TABS (owner, 2026-10-15: "admin first; push features down to other users later") ----------
     For the house owner only, the bar widens to seven: Play (the player), Inbox, Home (the Control Room: the admin back end lives
     under Home now), the M (as supplied, assets/img/m-mark.png: scaled, never redrawn, no plate added), Analytics (its
     own tab, control.html#analytics), the Globe and Games. Everyone else keeps the three columns above.
     Who is the owner is the server's answer, never this browser's: GET /v1/status, the same owner check the Control Room
     and js/owner-control-redirect.js use (requireHouseOwner in the Worker). The answer is remembered for this tab's
     session only for negative answers (sessionStorage, one minute, tied to the user).
     Owner access is rechecked on each page and whenever the destination panel opens.

     INTEGRATION POINT for other bar add-ons (e.g. the member Desk tab, PR #457): when this bar is on, the dock carries
     class "appbar--admin" and body carries data-appbar-admin; an add-on that would add a sixth column checks
       if (dock.classList.contains("appbar--admin")) return null;
     and lives under Home instead (the Control Room's account menu links the Desk: mnet.html?view=feed&desk). The
     "mcc:appbar-admin" event fires whenever this changes. */
  var ADMIN_KEY = "mcc_appbar_admin", ADMIN_TTL = 60000, ADMIN_ON = false, BASE_BAR = null;
  var OS_CACHE_PREFIX = "mcc_os_modules_v1|";
  var HIDDEN_OS_MODULES = ["song-test"];
  window.MCC_HIDDEN_OS_MODULES = HIDDEN_OS_MODULES.slice();
  var OS_STATE = { active: false, loaded: false, contract: null, is_admin: false, signed_in: false, pending_sql: false, modules: [], unlocked: [], byKey: {} };
  var osEpoch = 0, osFlight = null, osActiveKey = null;
  function osCacheStorageKey() {
    var session = readAuthSession();
    var token = session && session.access_token ? String(session.access_token) : "";
    var sub = token ? String(jwtPayload(token).sub || "member") : "guest";
    return OS_CACHE_PREFIX + API_ORIGIN + "|" + sub;
  }
  function hydrateOsCache() {
    try {
      var raw = sessionStorage.getItem(osCacheStorageKey());
      if (!raw) return false;
      var parsed = normalizeOsModules(JSON.parse(raw));
      if (!parsed.active) return false;
      parsed.loaded = false;
      OS_STATE = parsed;
      window.MCC_OS_STATE = OS_STATE;
      return true;
    } catch (e) { return false; }
  }
  function normalizeOsModules(data) {
    if (!data || data.contract !== "mccluster-os-modules/v1" || !Array.isArray(data.modules)) {
      return { active: false, loaded: false, contract: null, is_admin: false, signed_in: false, pending_sql: false, modules: [], unlocked: [], byKey: {} };
    }
    /* hidden for now, still alive (owner, 2026-12-05): its route and its rows stay; no dock, catalog or list shows it */
    var list = data.modules.filter(function (m) { return !(m && HIDDEN_OS_MODULES.indexOf(m.module_key) !== -1); }).sort(function (a, b) {
      return (Number(a.sort_order) || 9999) - (Number(b.sort_order) || 9999);
    });
    var byKey = {}, unlocked = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || !m.module_key) continue;
      byKey[m.module_key] = m;
      if (m.unlocked) unlocked.push(m);
    }
    return {
      active: true,
      loaded: true,
      contract: data.contract,
      is_admin: !!data.is_admin,
      signed_in: !!data.signed_in,
      pending_sql: !!data.pending_sql,
      modules: list,
      unlocked: unlocked,
      byKey: byKey
    };
  }
  function applyOsState(nextState, rawPayload) {
    OS_STATE = nextState;
    window.MCC_OS_STATE = OS_STATE;
    if (nextState && nextState.active && rawPayload) {
      try { sessionStorage.setItem(osCacheStorageKey(), JSON.stringify(rawPayload)); } catch (e) {}
    }
    try { window.dispatchEvent(new CustomEvent("mcc:os-modules", { detail: OS_STATE })); } catch (e) {}
  }
  function fetchOsModules(force) {
    var session = readAuthSession();
    var token = session && session.access_token ? String(session.access_token) : "";
    var cacheKey = token || "guest";
    if (!force && osFlight && osFlight.key === cacheKey && osFlight.epoch === osEpoch) return osFlight.promise;
    if (!force && osActiveKey === cacheKey && OS_STATE.loaded) return Promise.resolve(OS_STATE);
    var attempt = ++osEpoch;
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 6000);
    var headers = token ? { authorization: "Bearer " + token } : {};
    var flight = { key: cacheKey, epoch: attempt, promise: null };
    osFlight = flight;
    flight.promise = fetch(API_ORIGIN + "/v1/os/modules", { headers: headers, cache: "no-store", signal: controller.signal })
      .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
      .then(function (data) {
        if (attempt !== osEpoch) return OS_STATE;
        osActiveKey = cacheKey;
        var normalized = normalizeOsModules(data);
        applyOsState(normalized, data);
        return OS_STATE;
      })
      .catch(function () { return OS_STATE; })
      .finally(function () {
        clearTimeout(timeout);
        if (osFlight === flight) osFlight = null;
      });
    return flight.promise;
  }
  hydrateOsCache();
  var navPermissionReady = false, navPresentationReady = false;
  function revealNavigation() {
    if (navPermissionReady && navPresentationReady) window.MCC_SHELL?.navigationReady();
  }
  window.addEventListener('mcc:navigation-ready', function () { navPresentationReady = true; revealNavigation(); });
  var adminEpoch = 0, authEpoch = 0, adminSession = null, adminFlight = null;
  var PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 4.8v14.4L19 12z" fill="currentColor"/></svg>';
  var HOME_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3.5 10.6 12 3.8l8.5 6.8"/><path d="M6 9v11h4.4v-5.6h3.2V20H18V9"/></svg>';
  var CHART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="4.5" y="11" width="3" height="9" rx="1"/><rect x="10.5" y="4" width="3" height="16" rx="1"/><rect x="16.5" y="8" width="3" height="12" rx="1"/></svg>';
  // Shared owner-only active-state registry. These links do not grant access;
  // every destination retains its existing server gate.
  var ADMIN_GAME_PAGES = ['city-arcade.html','fictional-city.html','game-hub.html','prim3.html','prim3-world.html','prim3-transit.html','prim3-range.html','prim3-courtyard.html','prim3-tactics-preview.html','equity-uprise-server-lab-3d.html'];
  function adminHere() {
    const location = window.MCC_MUSIC_JOURNEYS?.location() || window.location;
    if (ADMIN_GAME_PAGES.indexOf(location.pathname.split("/").pop()) !== -1) return "games";
    /* the owner's globe is Hitman's Halo: lit while Halo is on screen */
    if (/action-globe\.html$/.test(location.pathname) && new URLSearchParams(location.search).has("games")) return "games";
    if (/action-globe\.html$/.test(location.pathname) && new URLSearchParams(location.search).has("halo")) return "halo";
    if (!/control\.html$/.test(location.pathname)) return null;
    if (/^#(?:people|inbox)(?::|$)|^#work(?::(?:inbox|people|companies|pipeline|tasks|clients|relationships|projects|deliverables|outreach|desk-bot))?$/i.test(location.hash)) return "admin-inbox";
    return /^#(analytics|insights)/i.test(location.hash) ? "analytics" : "admin-home";
  }
  function adminBar() {
    return '<a class="appbar__tab appbar__tab--icon" id="appbarNP" href="' + pageHref("listen.html") + '" data-appnav="music" aria-label="Play: the player">' + PLAY_SVG + '<span class="appbar__sr">Play</span></a>' +
      '<a class="appbar__tab" href="' + pageHref("control.html#people:inbox:conversations") + '" data-appnav="admin-inbox" aria-label="Inbox"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 5h16v11H9l-5 4z"/></svg><span>Inbox</span></a>' +
      '<a class="appbar__tab" href="' + pageHref("control.html#home") + '" data-appnav="admin-home" aria-label="Home: admin workspace">' + HOME_SVG + '<span>Home</span></a>' +
      '<a class="appbar__tab appbar__tab--mid" href="' + pageHref("index.html") + '" data-appnav="home"><img class="appbar__m" src="' + ROOT + 'assets/img/m-mark.png" alt=""><span class="appbar__sr">' + textOf(HOUSE_LABEL) + '</span></a>' +
      '<a class="appbar__tab" href="' + pageHref("control.html#analytics") + '" data-appnav="analytics" aria-label="Analytics">' + CHART_SVG + '<span>Analytics</span></a>' +
      /* The owner also needs the consumer World. Halo keeps its separate Products and Control doors. */
      '<a class="appbar__tab appbar__tab--icon appbar__world" href="' + worldAt("?view=feed") + '" data-appnav="world" aria-label="Open the World globe">' + WORLD_SVG + '<span class="appbar__sr">World globe</span></a>' +
      '<a class="appbar__tab" href="' + pageHref("game-hub.html") + '" data-appnav="games" aria-label="Games: courses, arcade and worlds"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="6" width="18" height="13" rx="4"/><path d="M6 12h6M9 9v6M16 11h1M18 14h1"/></svg><span>Games</span></a>';
  }
  function markAdminHere() {
    if (!ADMIN_ON) return;
    var here = adminHere();
    Array.prototype.forEach.call(dock.querySelectorAll("[data-appnav]"), function (t) {
      var k = t.getAttribute("data-appnav"), on = here ? k === here : (k === (PAGE_WING[(window.MCC_MUSIC_JOURNEYS?.location() || location).pathname.split("/").pop()] || ""));
      t.classList.toggle("is-here", on);
      if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
    });
  }
  function paintAdmin(on) {
    on = !!on;
    navPermissionReady = true;
    if (!on) revealNavigation();
    if (on === ADMIN_ON) { markAdminHere(); return; }
    if (wingOn) revert();
    if (on) { BASE_BAR = barMarkup(); barMarkup(adminBar()); }
    else if (BASE_BAR !== null) { barMarkup(BASE_BAR); BASE_BAR = null; }
    ADMIN_ON = on;
    dock.classList.toggle("appbar--admin", on);
    if (on) document.body.setAttribute("data-appbar-admin", ""); else document.body.removeAttribute("data-appbar-admin");
    paintPerspective();
    markAdminHere();
    var chipText = document.querySelector("#mccAuthChip .mcc-auth-chip__text");
    if (chipText && AUTH_STATE.signed_in) chipText.textContent = "Profile";
    HOME_BAR = barMarkup();
    try { paintSound(); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent("mcc:appbar-admin", { detail: { admin: on } })); } catch (e) {}
  }
  function readAdminMemo(sub) {
    try { var m = JSON.parse(sessionStorage.getItem(ADMIN_KEY) || "null"); return m && m.admin === false && m.sub === sub && Date.now() >= m.at && Date.now() - m.at < ADMIN_TTL ? m : null; } catch (e) { return null; }
  }
  function checkAdmin(force) {
    var session = readAuthSession();
    var token = session && session.access_token, sub = token ? jwtPayload(token).sub : null;
    if (!AUTH_STATE.signed_in || !token || !sub) { ++adminEpoch; adminSession = null; adminFlight = null; try { sessionStorage.removeItem(ADMIN_KEY); } catch (e) {} paintAdmin(false); if (typeof fetchOsModules === "function") fetchOsModules(force); return Promise.resolve(false); }
    if (typeof fetchOsModules === "function") fetchOsModules(force);
    // Independent owner panels may verify together. Share only an in-flight
    // check for this exact session and epoch; never reuse a completed grant.
    if (adminFlight && adminFlight.token === token && adminFlight.epoch === adminEpoch) return adminFlight.promise;
    var attempt = ++adminEpoch;
    var memo = !force && readAdminMemo(sub);
    if (memo) { paintAdmin(memo.admin); return Promise.resolve(memo.admin); }
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 5000);
    /* The answer is about the account, not the token that asked: a token refreshed for the same account while the
       check was in the air (another request on the page, another tab) does not discard it. Discarded, nothing was
       painted and the navigation stayed hidden until the shell's own fallback. */
    function current() { return attempt === adminEpoch && AUTH_STATE.signed_in && currentSubject() === String(sub); }
    var flight = { token: token, epoch: attempt, promise: null };
    adminFlight = flight;
    flight.promise = fetch(API_ORIGIN + "/v1/status", { headers: { authorization: "Bearer " + token }, cache: "no-store", signal: controller.signal })
      .then(function (r) {
        if (!current()) return false;
        /* Only definite answers are cached. An unavailable authority closes navigation. */
        if (r.ok || r.status === 401 || r.status === 403) {
          try {
            if (r.ok) sessionStorage.removeItem(ADMIN_KEY);
            else sessionStorage.setItem(ADMIN_KEY, JSON.stringify({ sub: sub, at: Date.now(), admin: r.ok }));
          } catch (e) {}
        } else {
          try { sessionStorage.removeItem(ADMIN_KEY); } catch (e) {}
        }
        adminSession = r.ok ? token : null;
        paintAdmin(r.ok);
        return r.ok;
      }).catch(function () { if (current()) { paintAdmin(false); try { sessionStorage.removeItem(ADMIN_KEY); } catch (e) {} } return false; })
      .finally(function () { clearTimeout(timeout); if (adminFlight === flight) adminFlight = null; });
    return flight.promise;
  }
  window.addEventListener("hashchange", markAdminHere);
  window.addEventListener("mcc:journey-route", markAdminHere);
  function loadCanonicalAuth() {
    if (window.MCC && typeof window.MCC.user === "function") return Promise.resolve(window.MCC);
    if (authLoader) return authLoader;
    if (authLoaderAttempts >= AUTH_LOADER_MAX_ATTEMPTS) return Promise.reject(new Error("auth loader gave up after " + authLoaderAttempts + " attempts"));
    authLoaderAttempts += 1;
    /* One shared attempt with a terminal state. A failed attempt removes its
       script node and clears the shared promise, so the next focus/restore
       recheck appends a fresh script instead of listening on a node whose
       load/error event has already fired and will never repeat (audit A5). */
    authLoader = new Promise(function (resolve, reject) {
      var stale = document.querySelector('script[data-mcc-auth-loader]');
      if (stale) { try { if (stale.parentNode) stale.parentNode.removeChild(stale); } catch (e) {} }
      var script = document.createElement("script");
      var done = false, timer = null;
      function finish(err) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        script.onload = null; script.onerror = null;
        if (!err && !(window.MCC && typeof window.MCC.user === "function")) err = new Error("auth loader exported no MCC");
        if (err) {
          try { if (script.parentNode) script.parentNode.removeChild(script); } catch (e) {}
          authLoader = null;
          reject(err);
          return;
        }
        resolve(window.MCC);
      }
      script.src = ROOT + "js/mcc-auth.js?v=__STAMP__";
      script.async = true;
      script.setAttribute("data-mcc-auth-loader", "1");
      script.onload = function () { finish(null); };
      script.onerror = function (e) { finish(e instanceof Error ? e : new Error("auth loader failed")); };
      timer = setTimeout(function () { finish(new Error("auth loader timed out")); }, AUTH_LOADER_DEADLINE_MS);
      document.head.appendChild(script);
    });
    return authLoader;
  }
  var authLoader = null, authLoaderAttempts = 0;
  var AUTH_LOADER_MAX_ATTEMPTS = 5, AUTH_LOADER_DEADLINE_MS = 20000;
  /* A NEW TOKEN IS NOT A NEW SIGN-IN. The canonical client may refresh the token while it
     fetches the user, and the user it returns was fetched with the refreshed one. So when
     the stored token moved under a lookup but still names the account the lookup began
     with (the JWT sub), and the answer is about that same account, the answer stands.
     Anything else that moved (another account, a sign-out, no answer) is never painted
     from the old answer: the session now stored is looked up again, AUTH_LOOKUPS lookups
     at most for one auth event (the page opening, a sign-in or sign-out here, another
     account or none in storage), and then the bar settles signed out. Three, because a
     tab restored beside another can lose the refresh to it twice (that tab's lookup, then
     a request of its page) and has no answer either time. A bar left signed out over a
     stored session is not left for good: it asks again when that session is next written
     or a page asks, once AUTH_REST has passed since its last lookup.
     The lookup used to repeat for as long as the token kept changing, and a session that
     is stale on every call (a device clock ahead of the server's, a short token lifetime)
     changes it every time: one refresh and one lookup a turn, the bar never painted,
     until the auth service answered 429 for everyone behind that address. */
  var AUTH_LOOKUPS = 3, AUTH_REST = 30000, AGAIN = {}, authLookups = 0, authLookedAt = 0, authFlight = null;
  function refreshAuthState(again) {
    var attempt = ++authEpoch;
    ++adminEpoch;
    authLookups = again === AGAIN ? authLookups + 1 : 1;
    authLookedAt = Date.now();
    var session = readAuthSession();
    var oldSubject = adminSession ? jwtPayload(adminSession).sub : null;
    var newSubject = session?.access_token ? jwtPayload(session.access_token).sub : null;
    if (!session || oldSubject && oldSubject !== newSubject) paintAdmin(false);
    if (!session || !session.access_token) {
      ++selfProfileEpoch; SELF_PROFILE=null; PERSPECTIVE=null;
      lastVerifiedSubject=""; storePerspective(null);
      paintAuthState(false, null, true);
      paintAdmin(false);
      if (typeof fetchOsModules === "function") fetchOsModules(false);
      return Promise.resolve(AUTH_STATE);
    }
    var payload = jwtPayload(session.access_token);
    var subject = String(payload.sub || "");
    if (subject !== lastVerifiedSubject) {
      ++selfProfileEpoch; SELF_PROFILE=null;
      PERSPECTIVE=readPerspective();
      lastVerifiedSubject=subject;
    }
    /* A first answer before the lookup: the expiry the auth client stored on this device's clock. The token's exp
       claim is the server's clock, so on a device an hour ahead it painted every member signed out first. */
    var exp = (Number(session.expires_at) || Number(payload.exp || 0)) * 1000;
    paintAuthState(exp > Date.now(), null, false);
    var flight = loadCanonicalAuth().then(function (mcc) {
      if (!mcc || typeof mcc.user !== "function") throw new Error("Auth unavailable");
      return mcc.user();
    }).then(function (user) {
      if (attempt !== authEpoch) return AUTH_STATE;
      // Canonical auth may refresh the token while fetching the user. Verify
      // the new session instead of accepting an old result or leaving it pending,
      // within the budget: the same account's refreshed token keeps the answer it was fetched with.
      var stored = readAuthSession() || {};
      if (stored.access_token !== session.access_token &&
          !(user && subject && String(user.id) === subject && currentSubject() === subject)) {
        // Nothing stored any more is a sign-out. That path asks nobody, so it never waits on the budget.
        if (authLookups < AUTH_LOOKUPS || !stored.access_token) return refreshAuthState(AGAIN);
        user = null;
      }
      paintAuthState(!!user, user, true);
      if(user && subject)resolveOwnPerspective(subject,user);
      checkAdmin();
      return AUTH_STATE;
    }).catch(function () {
      if (attempt !== authEpoch) return AUTH_STATE;
      ++selfProfileEpoch; SELF_PROFILE=null; PERSPECTIVE=null;
      storePerspective(null);
      paintAuthState(false, null, true);
      paintAdmin(false);
      if (typeof fetchOsModules === "function") fetchOsModules(false);
      return AUTH_STATE;
    });
    function landed() { if (authFlight === flight) authFlight = null; }
    authFlight = flight;
    flight.then(landed, landed);
    return flight;
  }
  /* THE BAR'S ANSWER FOR WHOEVER IS STORED NOW, for a page that asks (MCC_BAR.refreshAuth) and for another tab's
     write. The account already on the bar keeps its answer: a lookup in the air is shared and a verified sign-in
     stands, because a token refreshed for the same account is the same sign-in, not a change. Asking again would
     refresh the token again wherever a session is stale on every call, and two tabs answered each other for ever.
     Another account or a sign-out is an auth event and is looked up; so is that account's session while the bar
     shows signed out (its lookup had no answer), for as long as the same budget lasts or once it has rested. */
  function currentAuthState() {
    var stored = currentSubject();
    if (!stored || stored !== lastVerifiedSubject) return refreshAuthState();
    if (authFlight) return authFlight;
    if (AUTH_STATE.verified && !AUTH_STATE.signed_in) {
      if (Date.now() - authLookedAt >= AUTH_REST) authLookups = 0;
      if (authLookups < AUTH_LOOKUPS) return refreshAuthState(AGAIN);
    }
    return Promise.resolve(AUTH_STATE);
  }


  // Restore/focus is not a new sign-in. Share pending authentication and keep
  // failed lookups within the existing budget. A verified account still asks
  // the server about owner access, bypassing a cached negative after promotion.
  function restoreAuthState() {
    var subject = currentSubject();
    if (!subject || subject !== lastVerifiedSubject) return currentAuthState();
    var ready = authFlight || (AUTH_STATE.verified && AUTH_STATE.signed_in && Date.now() - authLookedAt >= AUTH_REST
      ? refreshAuthState() : currentAuthState());
    return ready.then(function (state) {
      return state.verified && state.signed_in ? checkAdmin(true) : false;
    });
  }

  /* ---------- ONE M ACCOUNT, EVERY HOST ----------
     Owner, 2026-10-14: "one M Account works on every site". A session is
     per origin (localStorage), so crossing from one house to another
     while signed in used to mean arriving as a guest. Now the bar carries
     the sign-in across. LEAVING: a cross-host link to one of the
     ecosystem's own origins gets the member's current access token in its
     URL fragment, the way auth/seek-first-handoff.html already hands a
     token to the console: a fragment is never sent to any server and
     never appears in a Referer. ARRIVING: before anything else, the
     fragment is scrubbed from the address; then the token is exchanged at
     the API (POST /v1/auth/handoff, which answers only the ecosystem's own
     origins and checks the token with Supabase) for a one-time magic-link
     token, Supabase turns that into a session of THIS origin's own, it is
     stored the ordinary way, and the page reloads signed in. No password,
     no second sign-in. A page that already holds a session keeps it.
     FROM P1 THE WRITER IS OFF (SPEC-PLATFORM 2.6): no token rides in any
     link; the carry (js/carry.js, below) brings the sign-in to the platform
     instead. The reader only scrubs an old link from the address until P4,
     and trades nothing: a token nobody writes any more is someone else's. */
  var API_ORIGIN = "https://api.mccluster.org";
  var SB_URL = "https://zmnhbrjyhxzhkxmhkexs.supabase.co";
  var SB_KEY = "sb_publishable_kr5NujBZ1n518IUMDoa2dQ_tqQAJef4";
  var HANDOFF = "mcc_handoff";
  /* a link to another of the site's own origins (the table's site_origins); with no table nothing crosses */
  function crossesHouse(url) {
    var S = window.MCC_SITE;
    return !!(S && url && /^https?:$/.test(url.protocol) && url.origin !== location.origin && S.isSiteOrigin(url.origin));
  }
  /* the fragment hand-off writer: on until the carry is (P0), off from P1, off with no table */
  function handoffWriterOn() {
    var S = window.MCC_SITE;
    return !!(S && S.switches && S.switches.carry !== true);
  }
  /* the fragment hand-off reader trades a token for a session only while the writer writes one (P0); from P1, and with
     no table, a token in an address was put there by someone else, so it is scrubbed and traded for nothing */
  function handoffReaderTrades() {
    return handoffWriterOn();
  }
  /* the link, with the sign-in riding along when there is one to carry */
  function handoffHref(dest) {
    var url;
    try { url = new URL(dest, location.href); } catch (e) { return Promise.resolve(dest); }
    var stored = readAuthSession();
    if (!handoffWriterOn() || !crossesHouse(url) || !stored || !stored.access_token) return Promise.resolve(url.href);
    var fresh = window.MCC && typeof window.MCC.refreshIfNeeded === "function"
      ? window.MCC.refreshIfNeeded().then(function (s) { return (s && s.access_token) || stored.access_token; })
      : Promise.resolve(stored.access_token);
    return fresh.catch(function () { return stored.access_token; }).then(function (token) {
      url.hash = (url.hash && url.hash !== "#" ? url.hash + "&" : "#") + HANDOFF + "=" + encodeURIComponent(token);
      return url.href;
    });
  }
  function navigateDocument(href) {
    if (window.MCC_WORLD_AUDIO && window.MCC_WORLD_AUDIO.leaveFrame(href)) return;
    location.href = href;
  }
  function arriveWithHandoff() {
    var hash = location.hash || "";
    var m = /(?:^#|&)mcc_handoff=([^&]*)/.exec(hash);
    if (!m) return Promise.resolve(false);
    var token = null;
    try { token = decodeURIComponent(m[1] || ""); } catch (e) { token = null; }
    var rest = hash.replace(/(?:^#|&)mcc_handoff=[^&]*/, "");
    if (rest === "#") rest = "";
    try { history.replaceState(null, "", location.pathname + location.search + rest); } catch (e) {}
    /* From P1 the reader only scrubs: nothing is sent and nothing stored, and the pages waiting for a hand-off settle */
    if (!handoffReaderTrades()) { emit("mcc:handoff", { ok: false, reason: "retired" }); return Promise.resolve(false); }
    /* A malformed fragment is a finished handoff with a clear outcome, never
       an exception out of the bar's initialisation. */
    if (!token) { emit("mcc:handoff", { ok: false, reason: "malformed" }); return Promise.resolve(false); }
    /* A usable account already on this host wins over an arriving one. Only a
       stored session that can no longer be used (expired with nothing to
       refresh it) may be replaced, and even then only if nothing changes it
       while the handoff is verified. */
    var existing = readAuthSession();
    if (existing && storedSessionUsable(existing)) return Promise.resolve(false);
    var before = sessionSlots();
    return boundedFetchJson(API_ORIGIN + "/v1/auth/handoff", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: "{}" }, "handoff refused")
      .then(function (j) {
        if (!j || !j.token_hash) throw new Error("no token");
        return boundedFetchJson(SB_URL + "/auth/v1/verify", { method: "POST", headers: { apikey: SB_KEY, "content-type": "application/json" }, body: JSON.stringify({ type: "magiclink", token_hash: j.token_hash }) }, "verify refused");
      })
      .then(function (s) {
        if (!s || !s.access_token) throw new Error("no session");
        /* The commit boundary (audit A2): if either canonical slot changed
           while the two requests were in flight, a newer sign-in or sign-out
           on this host has won and the late handoff is dropped. */
        var now = sessionSlots();
        if (now.main !== before.main || now.keep !== before.keep) throw Object.assign(new Error("account changed during handoff"), { reason: "account_changed" });
        /* Its expiry on this device's clock, as the auth client writes it (js/mcc-auth.js stampExpiry): expires_in
           counts from this answer, while the server's expires_at is a time on the server's clock, kept beside it. */
        var life = Number(s.expires_in) > 0 ? Number(s.expires_in) : 0, issued = Number(s.expires_at) > 0 ? Number(s.expires_at) : 0;
        var arrived = { access_token: s.access_token, refresh_token: s.refresh_token || "",
          expires_at: life ? Math.floor(Date.now() / 1000) + life : issued || Math.floor(Date.now() / 1000) + 3600 };
        if (life && issued) arrived.server_expires_at = issued;
        var session = JSON.stringify(arrived);
        if (!writeSessionSlots(session, before)) throw Object.assign(new Error("session storage unavailable"), { reason: "storage" });
        /* NO SECOND PAINT (owner, 2026-10-20: no screen flashes). A page that can take the session where it stands says so
           by cancelling mcc:handoff (js/mnet.js, the World, which waited for it); it then hears the ordinary sign-in event
           and nothing reloads. Every other page reloads signed in, as before. */
        if (emit("mcc:handoff", { ok: true }, true)) { emit("mcc:auth-changed", { signed_in: true, carried: true }); return true; }
        location.reload();
        return true;
      })
      .catch(function (e) { emit("mcc:handoff", { ok: false, reason: (e && e.reason) || "failed" }); return false; });
  }
  function rawSlot(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function sessionSlots() { return { main: rawSlot("mccdb_session"), keep: rawSlot("mcc_sess_keep") }; }
  /* Expired with no refresh token is the only stored session a handoff may
     replace. Anything that still has an access token and either no expiry,
     a future expiry or a refresh token stays: mcc-auth.js owns renewing it. */
  function storedSessionUsable(s) {
    if (!s || !s.access_token) return false;
    var exp = Number(s.expires_at);
    if (!exp) return true;
    if (exp > Math.floor(Date.now() / 1000)) return true;
    return !!s.refresh_token;
  }
  /* Paired write with rollback: both canonical slots change together or not
     at all, restoring exactly what was there before. */
  function writeSessionSlots(session, before) {
    try { localStorage.setItem("mccdb_session", session); } catch (e) { return false; }
    try { localStorage.setItem("mcc_sess_keep", session); }
    catch (e) {
      try { if (before.main === null) localStorage.removeItem("mccdb_session"); else localStorage.setItem("mccdb_session", before.main); } catch (e2) {}
      return false;
    }
    return true;
  }
  var HANDOFF_DEADLINE_MS = 15000;
  /* Headers and body are both covered by one deadline, so a stalled body
     read cannot leave the handoff pending forever. */
  function boundedFetchJson(url, init, refusal) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(Object.assign(new Error("handoff timed out"), { reason: "timeout" })); } }, HANDOFF_DEADLINE_MS);
      Promise.resolve().then(function () { return fetch(url, init); })
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(refusal)); })
        .then(function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
              function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
  }
  /* ON THE WORLD'S HOST, A LINK TO A PAGE SERVED ELSEWHERE LOOKS SAME-ORIGIN,
     and the Worker would 301 it there without the sign-in. Where each path is served
     is the table's, as the Worker reads it (workers/mccluster/src/platform/
     router.js): before P1 Matthew's rooms (album.html, creator.html, a receipt);
     from P1 only Whip Equipped and the owner's own pages (profile_only). Such a
     link goes there outright, carrying the sign-in while the writer is on. */
  function houseBound(url) {
    var S = window.MCC_SITE;
    return !!S && onWorldHost() && url.origin === location.origin && !isWorldPath(url.pathname) &&
      S.servingOrigin(url.pathname) !== location.origin;
  }
  /* any link on the page that crosses to another of the houses carries the sign-in */
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || a.target === "_blank" || a.hasAttribute("download") || a.closest(".appbar")) return;
    var url;
    try { url = new URL(a.getAttribute("href") || "", location.href); } catch (err) { return; }
    if (houseBound(url)) url = new URL(url.pathname + url.search + url.hash, window.MCC_SITE.servingOrigin(url.pathname));
    else if (!crossesHouse(url)) return;
    var stored = readAuthSession();
    if (!stored || !stored.access_token) { if (url.origin !== location.origin) { e.preventDefault(); navigateDocument(url.href); } return; }
    e.preventDefault();
    handoffHref(url.href).then(function (h) { navigateDocument(h); }, function () { navigateDocument(url.href); });
  });

  arriveWithHandoff().then(function (carried) { if (!carried) refreshAuthState(); });

  /* ---------- THE CARRY (SPEC-PLATFORM 2.6, from P1) ----------
     A platform page with no usable session loads js/carry.js, which asks Matthew's host once (a hidden frame of his
     carry page; same site, so it reads his host's own storage) for the sign-in this browser holds there, and says the
     one clear line where nothing could be carried. Never on his host (the one asked), never on a door, never with no
     table, and never in a frame whose parent is this same origin (the globe inside the World: the World asks); the
     World framed over Music on his host asks for itself. */
  function carryWanted() {
    var S = window.MCC_SITE;
    var role = S && S.switches && S.switches.carry === true ? S.hostRole(location.hostname) : null;
    if (!role || role.role !== "platform") return false;
    if (window.parent !== window) {
      try { if (window.parent.location.origin === location.origin) return false; } catch (e) { /* another origin's frame */ }
    }
    return !storedSessionUsable(readAuthSession());
  }
  /* never asked before (no mark): the World waits for the answer, as it waited for the hand-off */
  function carryPending() {
    if (!carryWanted()) return false;
    try { return localStorage.getItem("mcc_carry_v1") === null; } catch (e) { return false; }
  }
  /* songs kept at the old address wait for their offer (SPEC-PLATFORM 2.7): js/carry.js says it on a top-level platform
     page, signed in or not (the carry may have signed this browser in on an earlier page), until it is answered */
  function keptWaiting() {
    var S = window.MCC_SITE;
    var role = S && S.switches && S.switches.carry === true ? S.hostRole(location.hostname) : null;
    if (!role || role.role !== "platform" || window.parent !== window) return false;
    try { return localStorage.getItem("mcc_carry_kept_v1") !== null; } catch (e) { return false; }
  }
  function startCarry() {
    if (!carryWanted() && !keptWaiting()) return;
    window.MCC_CARRY_PENDING = carryPending();
    if (window.MCC_CARRY || document.querySelector("script[data-mcc-carry]")) return;
    var carry = document.createElement("script");
    carry.src = ROOT + "js/carry.js?v=__STAMP__";
    carry.async = false;
    carry.setAttribute("data-mcc-carry", "");
    document.head.appendChild(carry);
  }
  startCarry();

  /* ---------- THE INSTALLED APP MOVED (SPEC-PLATFORM 2.8, from P1) ----------
     The app added to a Home Screen from Matthew's host keeps launching there (its start page, manifest.json and sw.js
     stay on his host). Launched in standalone mode on his host, it says once that the app now lives on the platform,
     in the bar's own peek card (index.html is not edited: this script, which the front door loads, draws it). */
  function moveCardWanted() {
    var S = window.MCC_SITE;
    if (!S || !S.switches || S.switches.platform_serves !== "everything" || location.origin !== S.profile.origin) return false;
    if (window.parent !== window) return false;
    var installed = false;
    try { installed = window.navigator.standalone === true || !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches); } catch (e) {}
    if (!installed) return false;
    try { return localStorage.getItem("mcc_app_moved_v1") === null; } catch (e) { return false; }
  }
  function showMoveCard() {
    var S = window.MCC_SITE;
    try { localStorage.setItem("mcc_app_moved_v1", new Date().toISOString()); } catch (e) { return; }
    var card = document.createElement("section");
    card.id = "mccAppMoved";
    card.className = "dk-peek";
    card.setAttribute("aria-label", "The app has moved");
    card.innerHTML = '<div class="dk-peek__card"><div class="dk-peek__top"><span>' +
      '<b role="status">The app now lives at ' + textOf(S.platform.host) + '.</b>' +
      '<small>Open it there and add it to your Home Screen; your sign-in and kept songs come with you.</small></span></div>' +
      '<div class="dk-peek__acts"><button class="dk-peek__go" type="button">Open ' + textOf(S.platform.host) + '</button>' +
      '<button class="dk-peek__alt" type="button">Not now</button></div></div>';
    var go = card.querySelector(".dk-peek__go"), not = card.querySelector(".dk-peek__alt");
    go.style.minHeight = not.style.minHeight = "44px";
    go.onclick = function () { location.href = S.platform.origin + S.platform.app_start_path; };
    not.onclick = function () { card.remove(); };
    document.body.appendChild(card);
  }
  if (moveCardWanted()) showMoveCard();
  window.addEventListener("storage", function (e) {
    if (!e || e.key === "mccdb_session" || e.key === "mcc_sess_keep") currentAuthState();
  });
  window.addEventListener("mcc:auth-changed", refreshAuthState);
  // iPad Safari may restore a page from the back-forward cache without a
  // storage event. The permission still comes from the server, never the UI.
  window.addEventListener("focus", function () {
    if (!ADMIN_ON || currentSubject() !== lastVerifiedSubject) restoreAuthState();
  });

  var ICONS = {
    film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 5v4M12 5v4M17 5v4"/>',
    note: '<path d="M9 18V6l10-2v11"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>',
    case: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
    key: '<circle cx="8" cy="14" r="4"/><path d="M11 11L20 2"/><path d="M17 5l2.5 2.5M14.5 7.5L17 10"/>',
    card: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19"/><path d="M6 15h4"/>',
    disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/>',
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 3.5L17 11H5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    news: '<rect x="3" y="4.5" width="15" height="15" rx="2"/><path d="M18 8h1.5a1.5 1.5 0 0 1 1.5 1.5V17a2.5 2.5 0 0 1-2.5 2.5H5"/><path d="M6.5 8.5h8M6.5 12h8M6.5 15.5h5"/>',
    desk: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    /* the round under the halo: the HM mark's silhouette, reduced to the
       two shapes that still read at 24px */
    halo: '<ellipse cx="12" cy="4.1" rx="5.2" ry="1.9"/>' +
      '<path d="M12 6.6 14.1 11v7.2a2.1 2.1 0 0 1-2.1 2.1 2.1 2.1 0 0 1-2.1-2.1V11z"/>' +
      '<path d="M9.9 15.3h4.2"/>',
    hang: '<path d="M12 6a2 2 0 1 1 2-2"/><path d="M12 6l8.2 5.8a1.5 1.5 0 0 1-.9 2.7H4.7a1.5 1.5 0 0 1-.9-2.7z"/><path d="M6.5 14.5V20M17.5 14.5V20"/>',
    shot: '<path d="M3 8.5a2 2 0 0 1 2-2h2.2l1.3-2h6.8l1.3 2H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.8" r="3.6"/>',
    lamp: '<path d="M12 20V7"/><path d="M12 7c-2.6-2.2-5.6-2.6-8-2v12c2.4-.6 5.4-.2 8 2 2.6-2.2 5.6-2.6 8-2V5c-2.4-.6-5.4-.2-8 2z"/>',
    /* Legacy/deeper-room glyphs used by the drawer and wing slots. Drawn in
       the same 24-grid, single-weight stroke as the rest. */
    frame: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.4" cy="9.8" r="1.7"/><path d="M3.6 17l4.9-4.4 3.9 3.4 3-2.5 5.1 4.2"/>',
    gift: '<rect x="3" y="9.5" width="18" height="10.5" rx="2"/><path d="M3 13.2h18M12 9.5V20"/><path d="M12 9.5C10.6 6.2 8.7 4.8 7.4 5.7c-1.3 1 .3 3.8 4.6 3.8 4.3 0 5.9-2.8 4.6-3.8-1.3-.9-3.2.5-4.6 3.8z"/>',
    rise: '<path d="M4 20h16"/><path d="M4 15.4l5.1-5 3.7 3.2 6.4-6.9"/><path d="M14.6 6.7H20v5.2"/>',
    folk: '<circle cx="9.2" cy="8.4" r="3.2"/><path d="M3.1 19a6.1 6.1 0 0 1 12.2 0"/><path d="M16.4 6.7a3.2 3.2 0 0 1 0 5.9"/><path d="M17.3 14a6.1 6.1 0 0 1 3.6 5"/>',
    seal: '<path d="M12 3.2l7 2.9v5.2c0 4.2-2.8 7.5-7 8.5-4.2-1-7-4.3-7-8.5V6.1z"/><path d="M8.9 11.9l2.2 2.2 4.1-4.4"/>',
    paper: '<path d="M6 3.2h8.4L19 7.8V20.8H6z"/><path d="M14.2 3.2v4.8H19"/><path d="M9 12.4h7M9 16h7"/>',
    laptop: LAPTOP,
    chat: CHAT,
  };
  function ic(k) {
    /* A LOGO IS NOT A GLYPH. Every slot icon here is a stroked path that
       takes the tab's own colour, which is right for a room and wrong for
       a company: Whip Equipped is a black tile with a wrench running amber
       into red, and redrawing that in one stroke weight would be drawing a
       different mark. Named marks come through as their actual artwork. */
    if (MARKS[k]) {
      return '<img class="' + MARKS[k][1] + '" src="' + ROOT + MARKS[k][0] + '" alt="">';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[k] || ICONS.desk) + "</svg>";
  }

  var MARKS = {
    whipmark: ["assets/img/we-icon-dark-bar.png", "appbar__we"],
    /* the house, when a creator holds the middle cell: the M as supplied */
    mmark: ["assets/img/m-mark.png", "appbar__m"],
  };
  /* true when a listener cancelled a cancelable event */
  function emit(n, d, cancelable) {
    var ev = null;
    try { ev = new CustomEvent(n, { detail: d || {}, cancelable: !!cancelable }); window.dispatchEvent(ev); } catch (e) {}
    return !!(ev && ev.defaultPrevented);
  }

  /* THE TRANSPORT STATE. SOUND_ON is the single source of truth for whether
     a record is running. The two pages that own a deck announce it on
     mcc:nowplaying -- album.html off the deck's own play/pause events, and
     js/main.js from inside setSound() -- and nothing in here ever reads the
     class back off the DOM to find out.
     It is painted, never remembered: HOME_BAR is a boot-time snapshot of the
     bar's HTML, and both morph() and revert() rebuild the bar out of it, so
     a class on a tab does not survive a wing opening and closing mid-song.
     Every rebuild calls paintSound() for exactly that reason. */
  var SOUND_ON = false, soundRevision = 0;
  function paintSound() {
    var mt = dock.querySelector('[data-appnav="music"]');
    /* a wing held open over the tab's column: no tab, so the installed app's dock keeps its own Play/Pause meanwhile */
    if (!mt) { document.documentElement.classList.remove("mcc-music-tab-transport"); return; }
    /* one class, one meaning: is-sound swaps the tab's play triangle for the
       pause glyph. The stylesheet also carried an is-playing equaliser dance
       that nothing had ever applied to a tab; with the tab now drawn as a
       transport button there is no equaliser left to dance, so those rules
       went out of css/style.css rather than getting a first user here. */
    mt.classList.toggle("is-sound", SOUND_ON);
    nameMusicTab(mt);
  }
  /* THE TAB'S NAME SAYS WHAT A TAP DOES (music slice M3 follow-up; review RF-3). Where the Music tab is the page's own
     Play or Pause (musicTabTransport below, the same test the tap dispatch makes), a keyboard and a screen reader are
     told so, in the words the installed app's dock and the World's transport use: "Pause music" while a song plays,
     "Play music" while it does not. The play triangle and the pause glyph are drawn in CSS, which assistive technology
     does not read, so on listen.html Enter on link "Music" paused the song and nothing said it would. Wherever the tab
     still goes somewhere (another page, the World open over the player, a World still opening) it keeps the name its
     markup gave it, kept in data-link-name because HOME_BAR snapshots carry whatever was painted last. */
  function nameMusicTab(mt) {
    if (!mt.hasAttribute("data-link-name")) mt.setAttribute("data-link-name", mt.getAttribute("aria-label") || "");
    var own = mt.getAttribute("data-link-name"), plays = musicTabTransport();
    if (plays) mt.setAttribute("aria-label", SOUND_ON ? "Pause music" : "Play music");
    else if (own) mt.setAttribute("aria-label", own);
    else mt.removeAttribute("aria-label");
    /* the installed app's dock asks the same: where the tab is the Play/Pause, the dock shows none of its own, one
       control and not two (the Release 1 dock fix; css/installed-app-dock.css) */
    document.documentElement.classList.toggle("mcc-music-tab-transport", plays);
  }
  window.addEventListener("mcc:nowplaying", function (e) {
    soundRevision++;
    SOUND_ON = !!(e.detail && e.detail.playing);
    paintSound();
  });
  /* the World opening or closing over the player changes what the tab does (js/world-audio-continuity.js) */
  window.addEventListener("mcc:world-audio-open", function () { paintSound(); });
  window.addEventListener("mcc:music-view", function () { paintSound(); });   /* a view opened or closed (music slice M5) */
  /* and on Listen, so does the player the installed app's dock shows (dockPlaysAnother, below): the tab asks again
     whenever the Now Playing owner changes and when the dock comes or goes (the Release 1 dock fix) */
  if (onPage(WINGS.music.home)) {
    window.addEventListener("mcc:installed-dock", function () { paintSound(); });
    (function followNowPlaying() {
      var np = window.MCC_NOW_PLAYING;
      if (np && typeof np.subscribe === "function") { np.subscribe(function () { paintSound(); }); return; }
      var helper = document.querySelector("script[data-mcc-now-playing]");
      if (helper) helper.addEventListener("load", followNowPlaying, { once: true });
    })();
  }

  /* Does the page give the bar its transport (MCC_NP_PLAY and MCC_NP_PAUSE)? The World open (or opening) over the
     player is the one exception: there the Music tab is the way back to the music, never its Pause. listen.html gives
     the bar its transport too since the M3 follow-up (verification V-3), and the World opens over that page. */
  function musicTransportHere(e) {
    if (worldAudioPending || (window.MCC_WORLD_AUDIO && window.MCC_WORLD_AUDIO.active && window.MCC_WORLD_AUDIO.active())) return false;
    /* a music view shown over the player (music slice M5): the tab is the way back to Listen there, never a transport */
    if (window.MCC_MUSIC_SHELL && window.MCC_MUSIC_SHELL.view && window.MCC_MUSIC_SHELL.view()) return false;
    if (e && e === worldCancelTap) return false;   // the tap that called off a World still opening stays in the music, never pauses it
    return typeof window.MCC_NP_PLAY === "function" && typeof window.MCC_NP_PAUSE === "function";
  }
  /* THE INSTALLED APP'S DOCK SHOWS THE NOW PLAYING OWNER (js/installed-app-dock.js). On Listen that is this page's
     engine, and the tab is its Play/Pause. A World song carried back from the Globe while Listen holds a record of its
     own is another player: the dock's own Play/Pause is that song's, so the tab, which would take up the held record,
     goes back to being the way to the music, or the dock would hold two (the Release 1 dock fix, verification
     DFV-2). The browser has no dock, and its bar keeps the tab as it was. */
  function dockPlaysAnother() {
    if (!document.documentElement.classList.contains("mcc-app-dock-ready")) return false;
    var s = null;
    try { s = window.MCC_NOW_PLAYING && window.MCC_NOW_PLAYING.snapshot ? window.MCC_NOW_PLAYING.snapshot() : null; } catch (e) {}
    return !!(s && s.title && s.canPlay && s.canPause && s.surface !== "listen");
  }
  /* a tap on the Music tab is the player's Play or Pause, not a way somewhere: on the page the tab points at, when that
     page gives the bar its transport (the tap dispatch below and the tab's name both ask this, so they cannot disagree) */
  function musicTabTransport(e) {
    return onPage(WINGS.music.home) && musicTransportHere(e) && !dockPlaysAnother();
  }

  /* the same idiom both of the album's own transport buttons use: ask what
     the deck is doing, then do the other thing. SOUND_ON stands in for
     deck.paused, because the bar cannot see the deck from here. */
  function transport() {
    var was = SOUND_ON, revision = soundRevision;
    if (!was) window.MCC_NP_PLAY();
    else window.MCC_NP_PAUSE();
    if (window.MCC_TRACK) window.MCC_TRACK("bar_transport", { play: !was, page: location.pathname.split("/").pop() });
    /* both implementations announce for themselves, so the wire is normally
       already live by the time this runs. If one ever does not -- a deck that
       refuses to start, some later third implementation that forgets -- then
       say out loud the one thing we can still see for certain, which is that
       nothing is playing. js/volumecall.js and the sound beacon in
       js/main.js both listen here and would otherwise sit holding a state
       the bar has already left. */
    setTimeout(function () {
      /* A Pause reply followed by a newer Play can return to the same boolean before this task runs.
         Any announcement since this tap is an answer; an older fallback cannot overwrite it. */
      if (soundRevision !== revision || SOUND_ON !== was) return;
      if (!was) return;             // we asked for sound and got none: already silent, already painted
      SOUND_ON = false;
      paintSound();
      emit("mcc:nowplaying", { title: "I AM HERE", href: pageHref("album.html"), playing: false });
    }, 0);
  }

  /* the veil the departure rides behind */
  var veil = document.createElement("div");
  veil.className = "pt-veil";
  document.body.appendChild(veil);
  /* THE VEIL IS THE COLOUR OF WHERE YOU ARE GOING (owner, 2026-10-20: "other screens flash up instead of just a smooth
     transition from screen to screen"). The house is dark and the World follows the Sun (js/daylight.js: white by day),
     so a dark veil into a day World was a dark screen and then a white one. Going to the World, the veil takes the
     World's colour for this moment: its own, standing on it, else the time zone's answer the World paints with too. */
  function worldPhase() {
    var here = document.documentElement.getAttribute("data-daylight");
    if (here === "day" || here === "night") return here;
    try { return window.MCC_DAYLIGHT_CORE ? window.MCC_DAYLIGHT_CORE.estimate(new Date()) : ""; } catch (e) { return ""; }
  }
  /* is this destination the World's screen: the World's own address on a World host, or on this one */
  function worldScreen(url) {
    if (!url || !/^https?:$/.test(url.protocol)) return false;
    var S = window.MCC_SITE;
    if (url.origin !== location.origin && !(S && S.isWorldHost(url.hostname))) return false;
    return isWorldPath(url.pathname, url.hostname);
  }
  function veilOn(dest) {
    var root = document.documentElement, url = null, phase = "";
    try { url = new URL(dest, location.href); } catch (e) {}
    if (worldScreen(url)) phase = worldPhase();
    root.classList.toggle("pt-to-day", phase === "day");
    root.classList.toggle("pt-to-night", phase === "night");
    root.classList.add("pt-out");
  }
  function veilOff() { document.documentElement.classList.remove("pt-out", "pt-to-day", "pt-to-night"); }
  /* the arithmetic only, for the veil above: the World's own page has it already, nothing else on this page is touched */
  if (!window.MCC_DAYLIGHT_CORE && !onWorldHost()) {
    var daylightCore = document.createElement("script");
    daylightCore.src = ROOT + "js/daylight.js?v=__STAMP__";
    daylightCore.async = true;
    daylightCore.setAttribute("data-daylight-core", "");
    document.head.appendChild(daylightCore);
  }
  /* a hop inside one host is a cross-document view transition (css/style.css, @view-transition): the browser holds this
     page and fades it into the next, so a veil drawn now would be caught half-way in the picture */
  var CROSS_FADE = typeof window.CSSViewTransitionRule !== "undefined";

  /* "/" and "/index.html" are the same document. Fold the implicit filename
     away so tapping the M tab while standing at the root reads as a no-op
     (scroll to top) instead of a pointless full reload. */
  function samePath(a) { return a.replace(/(^|\/)index\.html$/, "$1"); }
  /* is this destination the page we are standing on? */
  function onPage(dest) {
    if (!dest) return false;
    try {
      var target = new URL(dest, location.href);
      return target.origin === location.origin && samePath(target.pathname) === samePath(location.pathname);
    } catch (e) { return false; }
  }

  /* the map slot: hand off to the drawer instead of sailing anywhere */
  function openMap() {
    unpeek();
    if (window.MCC_MASTHEAD && window.MCC_MASTHEAD.open) {
      window.MCC_MASTHEAD.open();
      revert();
      return true;
    }
    return false;
  }

  /* from a music page the World's own address opens over the music (js/world-audio-continuity.js), and so does the
     World's document or globe page where Music itself is served (his host's copy; from P1 the platform's too) */
  function musicWorldDestination(dest) {
    if (window.parent !== window || !(window.MCC_MUSIC || document.getElementById("deck"))) return false;
    try {
      var u = new URL(dest, location.href), S = window.MCC_SITE;
      return !!S && u.protocol === "https:" &&
        (S.isWorldHost(u.hostname) && isWorldPath(u.pathname, u.hostname) ||
         (u.origin === S.profile.origin || u.origin === S.servingOrigin("/listen.html")) && /\/(?:mnet|action-globe)\.html$/.test(u.pathname));
    } catch (_) { return false; }
  }
  function cancelWorldAudio() {
    var was = worldAudioPending;
    worldAudioPending = null;
    if (worldAudioNotice) worldAudioNotice.remove();
    worldAudioNotice = null;
    if (was) paintSound();   // the Music tab is the player's again
  }
  function waitForWorldAudio(dest) {
    if (window.MCC_WORLD_AUDIO || !musicWorldDestination(dest)) return false;
    cancelWorldAudio(); unpeek(); veilOff(); revert();
    if (window.MCC_MUSIC) window.MCC_MUSIC.closeNow();
    var pending = worldAudioPending = {href:dest};
    paintSound();   // while the World is opening the Music tab calls it off, it pauses nothing
    var notice = worldAudioNotice = document.createElement("section");
    notice.id = "mccWorldAudioLoading"; notice.className = "dk-peek";
    notice.setAttribute("aria-label", "Open World");
    notice.innerHTML = '<div class="dk-peek__card"><div class="dk-peek__top"><span>' +
      '<b role="status">Opening World…</b><small>Your music stays available here.</small></span></div>' +
      '<div class="dk-peek__acts"><button class="dk-peek__go" type="button" data-world-audio-retry hidden>Retry</button>' +
      '<button class="dk-peek__alt" type="button" data-world-audio-cancel>Stay in Music</button></div></div>';
    var retry = notice.querySelector("[data-world-audio-retry]");
    var cancel = notice.querySelector("[data-world-audio-cancel]");
    retry.style.minHeight = cancel.style.minHeight = "44px";
    retry.onclick = function () { waitForWorldAudio(pending.href); };
    cancel.onclick = function () { cancelWorldAudio(); dock.querySelector('[data-appnav="world"]')?.focus(); };
    document.body.appendChild(notice);
    loadWorldAudio().then(function (ready) {
      if (worldAudioPending !== pending) return;
      // A slow helper must never unload the document that owns live music.
      // Ready clicks still use the synchronous path in sail() below.
      if (ready && window.MCC_WORLD_AUDIO.navigate(pending.href)) { cancelWorldAudio(); return; }
      notice.querySelector('[role="status"]').textContent = "World could not open.";
      retry.hidden = false;
    });
    return true;
  }

  function sail(dest, wait) {
    if (retainedMusicRoom) { parent.MCC_BAR.navigation.go(dest); return; }
    if (musicJourney(dest)) { veilOff(); revert(); return; }
    cancelWorldAudio();
    if (dest === MAP) { if (openMap()) return; dest = pageHref("index.html"); }
    unpeek();
    if (window.MCC_WORLD_AUDIO && window.MCC_WORLD_AUDIO.navigate(dest)) { veilOff(); revert(); return; }
    if (waitForWorldAudio(dest)) return;
    /* a music page over the one player (a view), or the retained page revealed again (music slice M5) */
    if (window.MCC_MUSIC_SHELL && window.MCC_MUSIC_SHELL.navigate(dest)) { veilOff(); revert(); return; }
    var url = null;
    try { url = new URL(dest, location.href); } catch (e) {}
    if (url && url.origin === location.origin && samePath(url.pathname) === samePath(location.pathname) && url.search === location.search) {
      veilOff(); revert();
      if (url.hash) location.hash = url.hash;
      else window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    /* the departure starts at once (it waited 460ms, so the page sat under a veil before the next one was even asked
       for); the veil only covers the wait for the next page */
    if (!(CROSS_FADE && url && url.origin === location.origin)) veilOn(dest);
    setTimeout(function () {
      handoffHref(dest).then(function (h) { navigateDocument(h); }, function () { navigateDocument(dest); });
    }, wait || 0);
  }

  // Also cover ordinary World links before the dynamically loaded helper can
  // install its click listener. Other destinations cancel an earlier request.
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    if (waitForWorldAudio(a.href)) { e.preventDefault(); e.stopPropagation(); }
    else if (worldAudioPending) { worldCancelTap = e; cancelWorldAudio(); }   // this tap called the World off: nothing more
  }, true);

  /* ---------- THE PEEK: one tap on a slot shows the room's widget ---------- */
  var peekEl = null, peekFor = null;
  function unpeek() {
    if (peekEl && peekEl.parentNode) peekEl.parentNode.removeChild(peekEl);
    peekEl = null; peekFor = null;
  }
  function peek(slotHref) {
    if (peekFor === slotHref) { unpeek(); return; } // tap the same slot again: the card folds
    unpeek();
    var def = null;
    Object.keys(WINGS).forEach(function (k) {
      WINGS[k].slots.forEach(function (s) { if (s[0] === slotHref) def = s; });
    });
    if (def && !roomAllowed(def)) return; // an admin-only room never opens for anyone else
    if (!def || !def[3]) { sail(slotHref, 0); return; }
    var p = def[3];
    var sub = (p.dyn && p.dyn()) || p.sub;
    peekFor = slotHref;
    peekEl = document.createElement("div");
    peekEl.className = "dk-peek";
    peekEl.innerHTML =
      '<div class="dk-peek__card">' +
      '<div class="dk-peek__top"><span class="dk-peek__ic">' + ic(def[1]) + "</span>" +
      "<span><b>" + p.title + "</b><small>" + sub + "</small></span></div>" +
      '<div class="dk-peek__acts">' +
      '<button class="dk-peek__go" type="button" data-peek-go="' + slotHref + '">Step inside &#8594;</button>' +
      '<button class="dk-peek__alt" type="button" data-peek-no>Not yet</button>' +
      "</div></div>";
    document.body.appendChild(peekEl);
    peekEl.addEventListener("click", function (e) {
      var go = e.target.closest && e.target.closest("[data-peek-go]");
      if (go) { sail(go.getAttribute("data-peek-go"), 0); return; }
      if (e.target.closest && e.target.closest("[data-peek-no]")) unpeek();
    });
    emit("mcc:bar-peek", { href: slotHref });
  }

  /* a room carrying { admin: true } opens only on the server's owner answer */
  function roomAllowed(s) { return !(s && s[4] && s[4].admin) || ADMIN_ON === true; }
  function morph(key) {
    var w = WINGS[key];
    /* the owner's five-tab bar does not open wings: five columns cannot keep the anchor law with two-room wings */
    if (!w || wingOn === key || ADMIN_ON) return;
    veilOff();
    unpeek();
    wingOn = key;
    dock.classList.add("appbar--morph");
    /* anchor law: the tapped tab holds its cell, untouched */
    var tmp = document.createElement("div");
    tmp.innerHTML = HOME_BAR;
    var anchor = tmp.querySelector('[data-appnav="' + key + '"]');
    if (anchor) anchor.classList.add("appbar__tab--wing", "is-active");
    var slotHtml = w.slots.map(function (s) {
      /* an admin-only room: an empty, inert cell for everyone the server has not said is the owner */
      if (!roomAllowed(s)) return '<span class="appbar__tab appbar__tab--slot appbar__tab--gated" aria-hidden="true"></span>';
      return '<a class="appbar__tab appbar__tab--slot" href="' + s[0] + '" data-dock="' + s[0] + '">' +
        ic(s[1]) + "<span>" + s[2] + "</span></a>";
    });
    /* the anchor law, kept exactly: a wing carries two rooms, so the open
       bar has the same three cells as the closed one, and the tab you are
       holding simply stays in its own column. It does not move at all.
       The clamp is the law's own backstop, not a layout rule: if a wing is
       ever left short a slot, the held tab gets dragged left into a column
       that is not its own. That is the symptom to look for. */
    var fixedCount = ORDER.filter(function (k) { return FIXED[k]; }).length;
    var total = slotHtml.length + 1 + fixedCount;
    var anchorAt = Math.min(ORDER.indexOf(key), total - 1);
    var cells = [], si = 0;
    for (var i = 0; i < total; i++) {
      var fixedKey = FIXED[ORDER[i]] ? ORDER[i] : null;
      var fixedTab = fixedKey && tmp.querySelector('[data-appnav="' + fixedKey + '"]');
      if (i === anchorAt) cells.push(anchor ? anchor.outerHTML : "");
      else if (fixedTab) cells.push(fixedTab.outerHTML);
      else cells.push(slotHtml[si++] || "");
    }
    barMarkup(cells.join(""));
    paintSound(); // the anchor is a fresh copy off HOME_BAR; it knows nothing yet
    emit("mcc:bar-morph", { wing: key });
  }

  function revert() {
    if (!wingOn) return;
    unpeek();
    wingOn = null;
    dock.classList.remove("appbar--morph");
    barMarkup(HOME_BAR);
    if (SELF_PROFILE && !PERSPECTIVE) {
      paintPerspective();
      HOME_BAR = barMarkup();
    }
    paintSound(); // restore live audio after refreshing the current profile
  }

  /* the hold belongs to the bar, not to the browser. Without this, a long
     press on a tab raises the phone's own link preview (iOS peek, Android
     context menu) right over the wing that is trying to open. The CSS half
     of the fix lives with .appbar in css/style.css. */
  dock.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  dock.addEventListener("dragstart", function (e) { e.preventDefault(); });

  var LP_MS = 450;
  var lpTimer = null, lpFired = false, lpX = 0, lpY = 0;
  dock.addEventListener("pointerdown", function (e) {
    var a = e.target.closest && e.target.closest("a[data-dock],a[data-appnav]");
    if (!a || !dock.contains(a)) return;
    lpFired = false; lpX = e.clientX; lpY = e.clientY;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(function () {
      lpFired = true;
      if (a.hasAttribute("data-os-module")) return;
      var key = a.getAttribute("data-appnav");
      var slot = a.getAttribute("data-dock");
      if (key && WINGS[key]) { if (wingOn === key) revert(); else morph(key); }
      else if (slot) peek(slot);
    }, LP_MS);
  });
  dock.addEventListener("pointermove", function (e) {
    if (Math.abs(e.clientX - lpX) > 8 || Math.abs(e.clientY - lpY) > 8) clearTimeout(lpTimer);
  });
  ["pointerup", "pointercancel"].forEach(function (ev) {
    dock.addEventListener(ev, function () { clearTimeout(lpTimer); });
  });

  dock.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest("a[data-dock],a[data-appnav]");
    if (!a || !dock.contains(a)) return;
    e.preventDefault();
    if (lpFired) { lpFired = false; return; } // the hold already did its work
    var key = a.getAttribute("data-appnav");
    var slot = a.getAttribute("data-dock");
    var w = key ? WINGS[key] : null;
    /* THE MUSIC TAB TAKES YOU TO THE PLAYER.

       It used to run the transport on ANY page that published the deck
       globals. Two pages publish them -- album.html, which IS the player,
       and index.html through js/main.js, which has its own scroll-driven
       soundtrack. So on the home page the coin started and stopped that
       soundtrack and never sailed, and there was no way to reach the player
       from the bar at all: the one tab whose whole job is the record was
       the one tab that would not open it.

       The home page keeps its own sound control (the SOUND button, top
       right), so nothing is lost there. The coin is a transport only where
       you are already standing on the player -- tapping it there should
       drive the deck, not sail to the page you are on -- and everywhere
       else it goes to the player, which is what it looks like it does.

       A held press never reaches this line (the lpFired gate above swallows
       it), so hold-to-open-the-music-wing is untouched. */
    var dest = w ? w.home : (slot || a.getAttribute("href"));
    if (a.hasAttribute("data-os-module")) dest = a.getAttribute("href");
    if (key === "profile") dest = AUTH_STATE.signed_in ? worldAt("?view=profile") : sessionRoom("account.html");

    /* This column used to open the desk widget in place instead of sailing
       anywhere, because the tab WAS Chat. It is the Closet now, and a tab
       that opens a chat panel when it is drawn as a hanger is the worst
       kind of surprise -- so the branch is gone and the tap sails to the
       store like every other tab sails to its room. Chat is the wing's
       second slot, and that slot still lands on sites.html, which is the
       conversation with a page around it. */

    if (key === "music" && musicTabTransport(e)) { transport(); return; }   // dest is WINGS.music.home here
    sail(dest, 0);
  });

  /* tap anywhere off the bar (and off a peek): everything folds home */
  document.addEventListener("pointerdown", function (e) {
    if (e.target.closest && (e.target.closest(".appbar") || e.target.closest(".dk-peek") || e.target.closest(".dockwalk"))) return;
    if (peekEl) unpeek();
    if (wingOn) revert();
  }, true);
  window.addEventListener("pageshow", function (event) { clearTimeout(lpTimer); veilOff(); unpeek(); revert(); if (event.persisted) restoreAuthState(); });

  window.MCC_BAR = {
    morph: morph,
    revert: revert,
    peek: peek,
    wing: function () { return wingOn; },
    refreshAuth: currentAuthState,
    auth: function () { return AUTH_STATE; },
    perspective: function (p) { return arguments.length ? setPerspective(p) : PERSPECTIVE; },
    clearPerspective: clearPerspective,
    ownPerspective: function(){return SELF_PROFILE;},
    admin: function () { return ADMIN_ON; },
    verifyAdmin: function () { return checkAdmin(true); },
    os: function () { return OS_STATE; },
    refreshOs: function () { return fetchOsModules(true); },
    osUnlocked: function (key) { return !!(OS_STATE.byKey && OS_STATE.byKey[key] && OS_STATE.byKey[key].unlocked); },
    apiOrigin: API_ORIGIN,
    /* house: the installed dock's house (Listen's base: Matthew's host until P3 there, the P1 amendment); page: where the
       table serves any other page, for js/site-navigation.js's Control and product doors (review V2-1) */
    navigation: Object.freeze({root: ROOT, house: pageBase("listen.html"), page: pageHref, world: worldAt("?view=feed"), go: function (href) { sail(href, 0); },
      // The retained Music document uses the existing, origin-bound sign-in
      // handoff for its real World frame. Credentials never enter its messages.
      handoff: handoffHref})
  };
  // One shared implementation on every page carrying the bar, including nested rooms.
  var navigationStyle = document.createElement("link");
  navigationStyle.rel = "stylesheet"; navigationStyle.href = ROOT + "css/site-navigation.css?v=__STAMP__";
  navigationStyle.onload = function () { document.body.dataset.siteNavigation = "ready"; window.dispatchEvent(new Event("mcc:navigation-style-ready")); };
  navigationStyle.onerror = function () { navPresentationReady = true; revealNavigation(); };
  document.head.appendChild(navigationStyle);
  var navigationScript = document.createElement("script");
  navigationScript.src = ROOT + "js/site-navigation.js?v=__STAMP__";
  navigationScript.onerror = function () { navPresentationReady = true; revealNavigation(); };
  document.head.appendChild(navigationScript);
  /* Installed web apps get compact chrome and the same player's transport.
     Ordinary browser documents do not load or mount the installed dock. */
  function loadInstalledDock() {
    if (window.parent !== window || !document.documentElement.classList.contains("mcc-installed-app") ||
        document.querySelector("script[data-mcc-installed-dock]")) return;
    var appDock = document.createElement("script");
    appDock.src = ROOT + "js/installed-app-dock.js?v=__STAMP__";
    appDock.async = false; appDock.setAttribute("data-mcc-installed-dock", "");
    document.head.appendChild(appDock);
  }
  loadInstalledDock();
  if (window.matchMedia) {
    var installedMode = window.matchMedia("(display-mode: standalone)");
    if (installedMode.addEventListener) installedMode.addEventListener("change", loadInstalledDock);
    else if (installedMode.addListener) installedMode.addListener(loadInstalledDock);
  }
  if (window.MCC_TRACK) window.MCC_TRACK("bar_boot", { page: location.pathname.split("/").pop() });

})();

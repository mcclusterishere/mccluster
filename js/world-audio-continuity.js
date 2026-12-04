/* Music -> World keeps the actual playing document alive. A timestamp copied
   to another origin cannot preserve an Audio element or its user activation.
   The real World host stays in its own frame/session; this document owns the
   existing music transport and shared navigation. No audio URL, session token,
   location or account record crosses the frame message bridge. */
(function (root) {
  "use strict";
  if (root.MCC_WORLD_AUDIO) return;
  /* A MUSIC VIEW (music slice M5, js/music-shell.js) is a same-origin frame over the music document that plays: no
     theme, no watchers, no way out of a frame, and no greeting, which would take the view for the World frame and
     attach it to the retained document. The World opens from the retained document, over the view. */
  if (root.MCC_MUSIC_VIEW) return;
  var doc = root.document;
  var script = doc.currentScript && doc.currentScript.src;
  var ROOT = script ? script.replace(/js\/world-audio-continuity\.js.*$/, "") : new URL("./", location.href).href;
  /* THE SITE'S HOSTS ARE THE ONE TABLE'S (window.MCC_SITE, the generated block at the top of js/shell-boot.js; SPEC-PLATFORM
     4), each decision one small function: which origins serve the World at their root, which the bridge trusts (the
     site's own), where the World and Music are. From P1 the platform serves every page, so the World opened over Music
     there is a frame of the platform's own origin; from Matthew's host it is the platform's World, cross-origin, as
     before. With no table nothing is the World but its document, and nothing is trusted. */
  function site() { return root.MCC_SITE || null; }
  function worldOrigins() { var S = site(); return S ? S.world_origins : []; }
  function houseOrigin() { var S = site(); return S ? S.profile.origin : null; }
  function trustedOrigins() { var S = site(); return S ? S.site_origins : []; }
  /* the World's own address: the platform's root */
  function worldHome() { var S = site(); return S ? S.platform.world_url : null; }
  /* the origins Music is served on: where the table serves listen.html, and Matthew's host until his host answers
     301s (P3) */
  function musicOrigins() {
    var S = site();
    if (!S) return [];
    var serving = S.servingOrigin("/listen.html"), out = [serving];
    if (serving !== houseOrigin() && !S.switches.profile_host_routed) out.push(houseOrigin());
    return out;
  }
  /* Music's address from here: where the table serves listen.html, except on Matthew's host until P3, where it stays on
     his host as the bar's Music tab does (js/tabbar.js pageBase, the P1 amendment of 2026-11-24): another origin is a
     page load, which would end the song playing here */
  function musicHome() {
    var S = site();
    if (!S) return ROOT + "listen.html";
    if (location.origin === S.profile.origin && S.switches.profile_host_routed !== true) return S.profile.origin + "/listen.html";
    return S.siteUrl("/listen.html");
  }
  /* is this address (an origin and a path) the World itself: its document (mnet.html) anywhere, or the root of a World
     host; before P1 the old root document name there too. From P1 /index.html on the platform is the HERE front door. */
  function isWorldDocument(u) {
    var S = site();
    if (!u) return false;
    if (/\/mnet\.html$/.test(u.pathname)) return true;
    if (!S || worldOrigins().indexOf(u.origin) === -1) return false;
    return u.pathname === S.world.root || (S.switches.platform_serves !== "everything" && u.pathname === S.platform.front_door_path);
  }
  var CHANNEL = "mcc-world-audio-v1";
  var PREF = "mcc_world_audio_preference";
  var IS_WORLD = isWorldDocument(location);
  var IS_GLOBE_FRAME = /\/action-globe\.html$/.test(location.pathname) && root.parent !== root;
  var theme = null, controls = null, shell = null, frame = null, status = null;
  var open = false, attached = false, parentOrigin = "", frameOrigin = "", channelId = "";
  var addressSuggestionsOpen = false;
  var worldHref = "", frameReady = false, readyTimer = null, quietTimer = null, loadGeneration = 0, openedAt = 0, frameAlive = false;
  var baseTitle = doc.title, baseHref = location.href, frameClearance = 0, titleBefore = "";
  var hiddenNodes = new Map(), observedAudio = new WeakSet();
  var lastAnnouncement = {}, preference = readPreference();
  /* THE CORNER STACK (owner, 2026-10-19): on the World screen the play/pause
     sits with the fullscreen control (#mnWorldPlay), the song title scrolls in
     the top bar (#mnNowPlaying) and timed lyrics, when a track has them in
     data/lyrics/<slug>.json, take the headline's place line by line. The
     standalone World owns its Audio element, so its button plays directly.
     Inside the Music shell the parent keeps the transport (a frame message
     cannot carry Safari's media activation); the child only displays state. */
  var headlineBase = null, lyricCache = {}, lyricLine = "", lyricSlug = "", lyricAt = 0, remoteState = null, remoteDocked = false;
  function docked() { return doc.documentElement.classList.contains("mcc-app-dock-active"); }
  function receiveDocked(value) {
    remoteDocked = value === true;
    doc.documentElement.classList.toggle("mcc-app-dock-remote", remoteDocked);
  }

  /* Before every play(): the World's song is music to the device as well. The
     one helper every player asks (js/now-playing.js, loaded just before this
     file by js/tabbar.js) sets the playback audio session where the browser has
     one, the kind iOS keeps going with the screen locked. */
  function audioSession() { if (root.MCC_NOW_PLAYING) root.MCC_NOW_PLAYING.claim(); }
  function readPreference() {
    try { var p = JSON.parse(localStorage.getItem(PREF) || "null"); return p && typeof p === "object" ? p : {}; } catch (_) { return {}; }
  }
  function savePreference() { try { localStorage.setItem(PREF, JSON.stringify(preference)); } catch (_) {} }
  function suspendTransportForSuggestions(active) {
    if (!controls) return;
    // The address selector is inside the cross-origin World frame. Its option
    // cannot rise above this parent's z-index-2201 audio transport. Hide the
    // controls temporarily, NOT the playing audio, so the input is usable.
    var quiet = active === true && (open || IS_WORLD);
    controls.classList.toggle('world-audio--suggest-open', quiet);
    controls.inert = quiet;
    controls.setAttribute('aria-hidden', String(quiet));
  }
  function event(name, detail) { root.dispatchEvent(new CustomEvent(name, {detail: detail || {}})); }
  function urlOf(href) { try { return new URL(href, location.href); } catch (_) { return null; } }
  function cleanHref(href) {
    var u = urlOf(href); if (!u) return "";
    // Handoff is consumed by tabbar.js only. Never copy it into history or a message.
    u.hash = u.hash.replace(/(?:^#|&)mcc_handoff=[^&]*/, "");
    u.searchParams.delete("mcc_audio");
    return u.href;
  }
  function worldURL(href) {
    var u = urlOf(href); if (!u || !/^https:$/.test(u.protocol) || !site()) return null;
    if (worldOrigins().indexOf(u.origin) !== -1 && isWorldDocument(u)) {
      // Both World routers canonicalize www before serving the document.
      u.hostname = u.hostname.replace(/^www\./, ""); return u;
    }
    /* the World's document or globe page where Music is served (his host's copy; from P1 the platform's too) is the
       World's own address */
    var copy = musicOrigins().indexOf(u.origin) !== -1;
    if (copy && /\/action-globe\.html$/.test(u.pathname) &&
        ['explore','halo','games','embedded'].some(function(key){return u.searchParams.has(key);})) return null;
    if (copy && /\/(?:mnet|action-globe)\.html$/.test(u.pathname)) {
      var w = new URL(worldHome()); w.search = u.search; w.hash = u.hash;
      w.searchParams.delete("embedded"); w.searchParams.delete("explore");
      return w;
    }
    return null;
  }
  function musicURL(href) {
    var u = urlOf(href);
    return !!u && musicOrigins().indexOf(u.origin) !== -1 && u.pathname === "/listen.html" && !u.search && !u.hash;
  }
  /* from P1 the World's frame shares an origin with Music (the platform serves every page): a link from the World to
     another page this host serves leaves the frame for the top document, as a link to another host always did, never a
     second music page inside the retained World frame. The World and its own rooms stay in the frame. */
  function leavesWorld(u) {
    var S = site();
    return !!(S && u && u.origin === location.origin && !isWorldDocument(u) && !S.isWorldRoom(u.pathname) &&
      S.servingOrigin(u.pathname) === location.origin);
  }
  function musicSurface() {
    var deck = doc.getElementById("deck");
    return !!root.MCC_MUSIC || !!(deck && /^(AUDIO|VIDEO)$/.test(deck.tagName));
  }
  function selected() {
    var engine = root.MCC_MUSIC;
    /* on the album with a view over it the engine can hold a paused song while the deck owns the sound (music slice
       M5, stage 2): the transport acts on the owner */
    var shell = root.MCC_MUSIC_SHELL, owns = shell && shell.owner ? shell.owner() : "";
    if (engine && engine.current && engine.current() && owns !== "deck") {
      var track = engine.current();
      /* delivery: the trouble in a few words; playing: what the listener asked for (a song being picked up again is
         quiet, and this control's Pause stops the tries: music slice M3, review) */
      return {audio:engine.audio, title:track.title, access:engine.access(),
        delivery:function () { var d = engine.delivery ? engine.delivery() : null; return d && d.status || ""; },
        playing:function () { var d = engine.delivery ? engine.delivery() : null; return d && typeof d.playing === "boolean" ? d.playing : !engine.audio.paused && !engine.audio.ended; },
        play:function () { return engine.resume(); }, pause:function () { engine.pause(); }};
    }
    var deck = doc.getElementById("deck");
    if (deck && (deck.currentSrc || deck.getAttribute("src"))) {
      return {audio:deck, title:lastAnnouncement.title || doc.getElementById("tpTitle")?.textContent || "Your music",
        delivery:function () { var d = root.MCC_DECK_DELIVERY ? root.MCC_DECK_DELIVERY() : null; return d && typeof d === "object" ? d.status || "" : ""; },
        playing:function () { var d = root.MCC_DECK_DELIVERY ? root.MCC_DECK_DELIVERY() : null; return d && typeof d === "object" && typeof d.playing === "boolean" ? d.playing : !deck.paused && !deck.ended; },
        play:function () { audioSession(); return root.MCC_NP_PLAY ? root.MCC_NP_PLAY() : deck.play(); },
        /* the page's own Pause (this control, and the World's "pause" message when its own media starts): while a song
           is being picked up again the deck is already quiet, so deck.pause() changed nothing, fired no event, and the
           next try played the music again behind the listener (music slice M3, review PB-R2) */
        pause:function () { if (root.MCC_NP_PAUSE) root.MCC_NP_PAUSE(); else deck.pause(); }};
    }
    return null;
  }
  function player() { return selected() || theme; }
  function isPlaying(p) { return p.playing ? p.playing() : !p.audio.paused && !p.audio.ended; }
  function clusterButton() { return doc.getElementById("mnWorldPlay"); }
  function slugOf(audio) {
    var src = audio && (audio.currentSrc || audio.src) || "", m = /\/([^\/?#]+)\.[a-z0-9]+(?:[?#]|$)/i.exec(src);
    return m ? m[1].toLowerCase() : "";
  }
  /* WHICH WORDS BELONG TO A FILE is data/albums.json's to say (its track.lyrics), not a
     guess from the file name: Money or the Power's audio is money-or-the-power.mp3 and its
     words are data/lyrics/money-or-the-power.dk.json. The shelf is read once, for the
     rotation below, and lyrics wait for it: a track the shelf lists with no lyrics file has
     no words (guessing its slug's file asked for a file that does not exist, a 404 on every
     play of Heal the 3rd World); only a file the shelf does not list at all is still tried
     at its slug's own path under data/lyrics/. */
  var lyricsBySlug = null;
  function lyricsPath(slug) {
    var named = lyricsBySlug && Object.prototype.hasOwnProperty.call(lyricsBySlug, slug) ? lyricsBySlug[slug] : null;
    if (named === "") return null; // the shelf lists the track and names no words for it
    return named ? ROOT + named : ROOT + "data/lyrics/" + encodeURIComponent(slug) + ".json";
  }
  /* THE SHAPE OF A LYRICS FILE is album.html's rule (paintLyrics): the files the shelf names keep
     their lines as timed.line[] with begin/content (most committed files, the .dk.json ones among
     them); a file written as lines[] with t/text is read too. Either way the World gets a sorted
     list of {t, text}, or null when the file has no timed line to show. */
  function lyricLines(d) {
    var raw = d && d.timed && Array.isArray(d.timed.line) && d.timed.line.length ? d.timed.line
      : d && Array.isArray(d.lines) ? d.lines : [];
    var lines = [];
    raw.forEach(function (l) {
      if (!l || typeof l !== "object") return;
      var t = Number.isFinite(l.begin) ? l.begin : l.t, text = typeof l.content === "string" ? l.content : typeof l.text === "string" ? l.text : l.line;
      if (Number.isFinite(t) && typeof text === "string") lines.push({t:t, text:text});
    });
    lines.sort(function (a, b) { return a.t - b.t; });
    return lines.length ? lines : null;
  }
  function loadLyrics(slug) {
    if (!slug) return Promise.resolve(null);
    if (!lyricsBySlug) return loadRotation().then(function () { return lyricsBySlug ? loadLyrics(slug) : null; });
    var path = lyricsPath(slug); if (!path) return Promise.resolve(null);
    if (!lyricCache[slug]) lyricCache[slug] = fetch(path, {credentials:"omit"})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(lyricLines)
      .catch(function () { return null; });
    return lyricCache[slug];
  }
  function lineAt(lines, t) {
    var lo = 0, hi = lines.length - 1, hit = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (lines[mid].t <= t) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
    return hit < 0 ? "" : lines[hit].text;
  }
  function lyricTick(audio) {
    var p = player(); if (!p || p.audio !== audio) return;
    var slug = slugOf(audio); if (!slug) return;
    lyricSlug = slug;
    loadLyrics(slug).then(function (lines) {
      if (lyricSlug !== slug) return;
      var next = lines && !audio.paused && !audio.ended ? lineAt(lines, audio.currentTime) : "";
      if (next === lyricLine) return;
      lyricLine = next; paintCluster(clusterState()); sendState();
    });
  }
  function clusterState() {
    var p = player();
    if (!p) return {present:false, playing:false, loading:false, title:"", line:""};
    var playing = isPlaying(p);
    return {present:true, playing:playing, loading:p.access === "loading", title:String(p.title || "Your music").slice(0, 120), line:playing ? String(lyricLine || "").slice(0, 240) : ""};
  }
  function paintCluster(st) {
    var b = clusterButton(), box = doc.getElementById("mnNowPlaying"), h = doc.querySelector(".wt-headline");
    if (b) {
      // Attached to the Music shell the parent's transport is the one that can
      // start sound, so this button stays out of the way there.
      b.hidden = attached || !st.present; b.disabled = !!st.loading;
      b.setAttribute("aria-pressed", String(!!st.playing));
      b.setAttribute("aria-label", st.playing ? "Pause music" : "Play music");
      if (b.firstElementChild) b.firstElementChild.textContent = st.playing ? "Ⅱ" : "▶";
    }
    if (box) {
      var text = doc.getElementById("mnNowPlayingText"), echo = box.querySelector(".mn__now-track--echo");
      box.hidden = !st.present || !st.title;
      if (text && text.textContent !== st.title) { text.textContent = st.title; if (echo) echo.textContent = st.title; }
      box.classList.toggle("is-playing", !!st.playing);
    }
    if (h) {
      if (headlineBase === null) headlineBase = h.textContent;
      var want = st.line || headlineBase;
      if (h.textContent !== want) h.textContent = want;
      h.classList.toggle("is-lyric", !!st.line);
    }
  }
  function sendState() { if (!attached && open && frame && frameReady) send(Object.assign({type:"state", docked:docked()}, clusterState())); }
  function bindCluster() {
    var b = clusterButton(); if (!b || b.dataset.mccBound) return;
    b.dataset.mccBound = "1";
    b.addEventListener("click", function () { if (!attached) toggle(); });
  }
  function loadStyle() {
    if (doc.getElementById("mccWorldAudioStyle")) return;
    var link = doc.createElement("link"); link.id = "mccWorldAudioStyle"; link.rel = "stylesheet";
    link.href = ROOT + "css/world-audio-continuity.css?v=__STAMP__"; link.onload = layout; doc.head.appendChild(link);
  }
  function watch(audio) {
    if (!audio || observedAudio.has(audio)) return;
    observedAudio.add(audio);
    audio.addEventListener("timeupdate", function () {
      var now = Date.now(); if (now - lyricAt < 250) return; lyricAt = now; lyricTick(audio);
    });
    ["play", "playing", "pause", "ended", "volumechange", "loadedmetadata", "error"].forEach(function (name) {
      audio.addEventListener(name, function () {
        if (name === "play" || name === "pause" || name === "ended") lyricTick(audio);
        if (name === "play" && theme && audio !== theme.audio && !theme.audio.paused) { pauseBy = "other_music"; theme.audio.pause(); }
        /* THE WORLD'S MUTE IS THE WORLD'S (decision D-7's default, music slice M3). A mute stored here once
           silenced every later Music song, with "Pause" showing and no unmute on the page (lane 01 probe S6).
           It now governs the World's own soundtrack only; the Music engine and the album deck keep their own
           mute and say so on their own pages. */
        var own = !!(theme && audio === theme.audio);
        if (own && name === "play" && typeof preference.muted === "boolean" && audio.muted !== preference.muted) audio.muted = preference.muted;
        if (own && name === "volumechange") { preference.muted = audio.muted; savePreference(); }
        paint();
      });
    });
  }
  /* THE WORLD'S SONG IS A RANDOM ONE (owner, 2026-10-20: "randomize and select songs … see which songs get paused,
     which songs the volume gets lowered on … it needs to be all songs mixed up"). The first tap on the World plays a
     song drawn at random from every public song in data/albums.json, Heal the 3rd World among them, and another random
     one follows when it ends. What the listener does once it starts is recorded as anonymous events, and only after
     the privacy acknowledgement (js/analytics.js defines MCC_TRACK then): start, pause, resume, mute, unmute, a volume
     change, the end, the tab going to the background and leaving the page, each with the song and the seconds. A
     phone's own volume buttons are invisible to a web page, so a lowered volume is seen only when it is lowered here. */
  var FALLBACK_SONG = {title:"Heal the 3rd World", src:"assets/audio/heal-the-3rd-world.m4a", slug:"heal-the-3rd-world", album:"heal-the-3",
    albumName:"Heal the 3", artist:"McCluster", art:"assets/img/heal-the-3-cover.jpg"};
  var rotation = null, rotationLoad = null, song = null, songOrd = 0, songStarted = 0, songBegun = false, pauseBy = "", soundWas = null;
  function loadRotation() {
    if (rotationLoad) return rotationLoad;
    rotationLoad = fetch(ROOT + "data/albums.json", {credentials:"omit"}).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      var list = [], words = {};
      (d && Array.isArray(d.albums) ? d.albums : []).forEach(function (a) {
        (a && Array.isArray(a.tracks) ? a.tracks : []).forEach(function (t) {
          var src = t && typeof t.src === "string" ? t.src : "";
          // every track on the shelf, gated or not, that names a lyrics file (or names none with "") is taken at its word: same-origin data/ paths only
          var fileSlug = src.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, "").toLowerCase();
          // a track on the shelf with no lyrics key has no words: no file is guessed for it
          if (t && fileSlug) words[fileSlug] = typeof t.lyrics === "string" && /^data\/lyrics\/[a-z0-9._-]+\.json$/i.test(t.lyrics) ? t.lyrics : "";
          // public catalog files only: never a gated master, a preview or anything off the house's audio folder
          if (!t || t.gated || /preview/i.test(src) || !/^assets\/audio\/[a-z0-9._-]+\.(?:mp3|m4a)$/i.test(src)) return;
          // what the lock screen names: the song, its record's billed artist and album, and the record's cover (a same-origin file only)
          list.push({title:String(t.title || "").slice(0, 120), src:src, slug:src.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, "").toLowerCase(), album:String(a.slug || "").slice(0, 60),
            albumName:String(a.name || "").slice(0, 120), artist:String(a.artist || "McCluster").slice(0, 120),
            art:typeof a.art === "string" && /^assets\/img\/[a-z0-9._-]+$/i.test(a.art) ? a.art : ""});
        });
      });
      rotation = list.length ? list : [FALLBACK_SONG];
      // a lyric file guessed before the shelf arrived is forgotten, so the shelf's answer is the one used
      lyricsBySlug = words; lyricCache = {};
      return rotation;
    }).catch(function () { rotation = [FALLBACK_SONG]; lyricsBySlug = lyricsBySlug || {}; return rotation; });
    return rotationLoad;
  }
  function pickSong() {
    var list = rotation && rotation.length ? rotation : [FALLBACK_SONG], next = list[0];
    for (var i = 0; i < 8 && list.length > 1; i++) { next = list[Math.floor(Math.random() * list.length)]; if (!song || next.src !== song.src) break; }
    // never the same song twice in a row: when the draw keeps landing on it, the next one along the shelf
    if (song && next.src === song.src && list.length > 1) next = list[(list.indexOf(next) + 1) % list.length];
    return next;
  }
  // The theme is made when the page opens, before the catalog arrives, so its first song is the fallback. Once the
  // catalog is in, an unplayed song is drawn again from all of them (Heal the 3rd World one choice among the rest).
  function rollUnplayed() {
    if (!theme || songBegun || !theme.audio.paused || !rotation || rotation.length < 2) return;
    var next = rotation[Math.floor(Math.random() * rotation.length)];
    /* the draw can land on the song already loaded: it is the catalog's pick all the same, and says so, without reloading */
    if (next.src === song.src) { song = Object.assign({}, song, {pick:"random", pool:rotation.length}); return; }
    song = Object.assign({}, next, {pick:"random", pool:rotation.length}); theme.title = song.title; theme.audio.src = ROOT + song.src; paint();
  }
  function songEvent(name, extra) {
    if (!song || typeof root.MCC_TRACK !== "function") return;
    var a = theme && theme.audio;
    try {
      root.MCC_TRACK(name, Object.assign({page:"world", song:song.slug, album:song.album, ord:songOrd, pick:song.pick, pool:song.pool, at_s:a ? Math.round(a.currentTime || 0) : 0,
        after_s:songStarted ? Math.round((Date.now() - songStarted) / 1000) : 0}, extra || {}));
    } catch (_) {}
  }
  // how the song was chosen is kept with it, so every event about one listen says the same thing
  function loadSong(next) {
    song = Object.assign({}, next, {pick:rotation ? "random" : "fallback", pool:rotation ? rotation.length : 1}); songOrd++; songBegun = false; songStarted = 0;
    theme.title = song.title; theme.audio.src = ROOT + song.src;
  }
  function reactions(audio) {
    audio.addEventListener("play", function () {
      if (!songBegun) { songBegun = true; songStarted = Date.now(); songEvent("song_start", {trigger:songOrd === 1 ? "first_tap" : "next"}); }
      else songEvent("song_resume");
    });
    audio.addEventListener("pause", function () {
      if (audio.ended) return;
      songEvent("song_pause", {by:pauseBy || "player"}); pauseBy = "";
    });
    audio.addEventListener("ended", function () {
      songEvent("song_end");
      remember();
      loadSong(pickSong());
      try { audioSession(); var p = audio.play(); if (p && p.catch) p.catch(paint); } catch (_) {}
      paint();
    });
    audio.addEventListener("volumechange", function () {
      var was = soundWas || {muted:false, volume:1}; soundWas = {muted:audio.muted, volume:audio.volume};
      if (audio.muted !== was.muted) songEvent(audio.muted ? "song_mute" : "song_unmute");
      else if (Math.abs(audio.volume - was.volume) >= 0.05) songEvent("song_volume", {from:Math.round(was.volume * 100), to:Math.round(audio.volume * 100)});
    });
    doc.addEventListener("visibilitychange", function () {
      if (doc.visibilityState === "hidden" && songBegun && !audio.paused) songEvent("song_hidden");
    });
    root.addEventListener("pagehide", function () { if (songBegun) songEvent("song_leave", {playing:!audio.paused && !audio.ended}); });
  }
  /* THE WORLD'S SONG ON THE LOCK SCREEN (music slice M2). It wrote nothing there: no title, no artist, no cover,
     and WebKit then offers play, pause and 15-second skips with no track buttons, so the lock screen and AirPods could
     not change the song (music map 03, EXT-3). The one owner (js/now-playing.js) names the song, its record's artist and
     album and the record's cover at its true size, and previous and next move within the rotation: next draws another
     song, as the end of one does; previous goes back to the song before (or to the top of this one, a few seconds in).
     A lock-screen pause is the listener's pause, remembered like the corner button's. */
  var played = [];
  function remember() { if (song && songBegun) { played.push(song); if (played.length > 30) played.shift(); } }
  function startTheme() {
    if (!theme) return;
    var audio = theme.audio;
    preference.paused = false; savePreference();
    try { audioSession(); var p = audio.play(); if (p && p.catch) p.catch(paint); } catch (_) {}
    paint();
  }
  function nextSong() {
    if (!theme) return;
    songEvent("song_skip", {to:"next"});
    remember();
    loadSong(pickSong());
    startTheme();
  }
  function previousSong() {
    if (!theme) return;
    var audio = theme.audio;
    if (audio.currentTime > 4 || !played.length) { try { audio.currentTime = 0; } catch (_) {} return; }
    songEvent("song_skip", {to:"previous"});
    loadSong(played.pop());
    startTheme();
  }
  function ensureTheme() {
    if (theme) return theme;
    /* Nothing is read before it is needed (music slice M3, PB-12): every music page made this element and
       read the theme's file (twice, its index sat at the end) and then, once the catalog arrived, another
       song's. On a music page it waits for the Globe tap; the World prepares its drawn song once the draw is in. */
    var audio = new Audio(); audio.preload = "none"; audio.loop = false;
    audio.setAttribute("playsinline", "");
    audio.muted = preference.muted === true; soundWas = {muted:audio.muted, volume:audio.volume};
    theme = {audio:audio, title:"", access:"full",
      play:function () { audioSession(); return audio.play(); }, pause:function () { audio.pause(); }};
    // the source is set synchronously; rollUnplayed redraws it from the whole catalog once that arrives
    loadSong(pickSong());
    watch(audio); reactions(audio);
    if (root.MCC_NOW_PLAYING && root.MCC_NOW_PLAYING.bind) root.MCC_NOW_PLAYING.bind(audio, {
      surface: "world",
      track: function () { return song ? {title:song.title, artist:song.artist || "McCluster", album:song.albumName || "", art:song.art || ""} : null; },
      play: function () { if (audio.paused || audio.ended) startTheme(); },
      pause: function () { pauseBy = "lock_screen"; preference.paused = true; savePreference(); audio.pause(); paint(); },
      previous: previousSong,
      next: nextSong
    });
    return theme;
  }
  function playTheme() {
    if (selected() || preference.paused || preference.muted || attached) return;
    var p = ensureTheme();
    if (!p.audio.paused) return;
    // Synchronous with the owning document's click/touch. postMessage does not
    // transfer Safari's media activation and is never used to start this sound.
    try { audioSession(); var promise = p.play(); if (promise && promise.catch) promise.catch(paint); } catch (_) {}
    ensureControls(); paint();
  }
  function touch() {
    if (IS_WORLD && !attached && root.parent === root) playTheme();
  }
  function pause() {
    var p = player(); if (!p) return;
    if (p === theme) { preference.paused = true; savePreference(); pauseBy = "button"; }
    p.pause(); paint();
  }
  function toggle() {
    var p = player() || ensureTheme();
    if (isPlaying(p)) { pause(); return; }
    preference.paused = false; savePreference();
    try { audioSession(); var promise = p.play(); if (promise && promise.catch) promise.catch(paint); } catch (_) {}
    paint();
  }
  function mute() {
    var p = player() || ensureTheme();
    p.audio.muted = !p.audio.muted;
    if (p === theme) { preference.muted = p.audio.muted; savePreference(); }   // the World's mute is the World's (D-7)
    paint();
  }
  function ensureControls() {
    if (controls) return;
    loadStyle();
    controls = doc.createElement("aside"); controls.id = "mccWorldAudioControls";
    controls.className = "world-audio"; controls.setAttribute("aria-label", "Music controls");
    controls.innerHTML = '<button class="world-audio__title" type="button" aria-label="Return to Music"><span id="mccWorldAudioTitle"></span><small id="mccWorldAudioState"></small></button>' +
      '<button class="world-audio__play" type="button" aria-label="Play music"><span aria-hidden="true">▶</span></button>' +
      '<button class="world-audio__mute" type="button" aria-label="Mute music" aria-pressed="false">Mute</button>';
    doc.body.appendChild(controls);
    if (root.ResizeObserver) {
      var resize = new ResizeObserver(layout); resize.observe(controls);
      var dock = doc.querySelector(".appbar"); if (dock) resize.observe(dock);
    }
    controls.querySelector(".world-audio__title").addEventListener("click", function () {
      if (open) closeWorld(true);
      else if (root.MCC_BAR) root.MCC_BAR.navigation.go(musicHome());
    });
    controls.querySelector(".world-audio__play").addEventListener("click", toggle);
    controls.querySelector(".world-audio__mute").addEventListener("click", mute);
  }
  function paint() {
    var p = player();
    if (controls) {
      controls.hidden = attached || !p || !(open || IS_WORLD || p === theme) || (IS_WORLD && !attached && !!clusterButton());
      if (p) {
        doc.getElementById("mccWorldAudioTitle").textContent = p.title || "Your music";
        var error = !!p.audio.error, playing = isPlaying(p);
        /* a song in trouble on the way says so here too, in the player's own words ("Reconnecting…", "Connection lost ·
           tap play", "Loading…", "Could not load · tap play"), never "Playing" over silence (music slice M3) */
        var trouble = p.delivery ? p.delivery() : "";
        doc.getElementById("mccWorldAudioState").textContent = p.access === "loading" ? "Opening music…" : trouble ? trouble :
          error || p.access === "unavailable" ? "Unable to play · try again" : p.audio.muted ? "Muted" : playing ? (p.access === "preview" ? "Preview playing" : "Playing") : "Paused";
        var b = controls.querySelector(".world-audio__play");
        b.disabled = p.access === "loading";
        b.setAttribute("aria-label", playing ? "Pause music" : "Play music"); b.firstElementChild.textContent = playing ? "Ⅱ" : "▶";
        var m = controls.querySelector(".world-audio__mute");
        m.setAttribute("aria-label", p.audio.muted ? "Unmute music" : "Mute music");
        m.setAttribute("aria-pressed", String(p.audio.muted)); m.textContent = p.audio.muted ? "Unmute" : "Mute";
      }
    }
    if (attached) { if (remoteState) paintCluster(remoteState); } else { paintCluster(clusterState()); sendState(); }
    if (open) markWorld();
    layout();
  }
  function markWorld() {
    doc.querySelectorAll(".appbar [data-appnav]").forEach(function (tab) {
      var isWorld = tab.dataset.appnav === "world";
      tab.classList.toggle("is-here", isWorld);
      if (isWorld) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
    });
  }
  function send(data) {
    if (!frame || !frame.contentWindow || !frameOrigin) return;
    frame.contentWindow.postMessage(Object.assign({channel:CHANNEL, id:channelId}, data), frameOrigin);
  }
  function placeTransport(top, right) {
    if (attached && channelId && parentOrigin) {
      root.parent.postMessage({channel:CHANNEL, type:"controls-position", id:channelId, top:top, right:right}, parentOrigin);
    } else if (controls && top === null) { controls.style.removeProperty("top"); controls.style.removeProperty("right"); }
    else if (controls) { controls.style.top = top + "px"; controls.style.right = right + "px"; }
  }
  function alignWorldTransport() {
    if (docked() || remoteDocked) { placeTransport(null, null); return; }
    if (!IS_WORLD || (!attached && root.parent !== root)) return;
    /* The compact offset belongs to the World screen only. Off that screen
       (Missions, Tour, profile) the bar keeps its bottom geometry; an inline
       top left behind would stretch it into a full-height overlay. */
    var onWorld = doc.documentElement.classList.contains("mn-world-on");
    var expand = onWorld ? doc.querySelector(".mn__world-expand") : null;
    var rect = expand ? expand.getBoundingClientRect() : null;
    if (!rect || rect.width < 20 || rect.top < 55 || rect.top > root.innerHeight - 65) { placeTransport(null, null); return; }
    /* Sit directly above the fullscreen control, sharing its right edge. In
       landscape the globe is the left column and that edge is left of the
       feed, so the transport never lands on the directions or active turn. */
    placeTransport(Math.max(67, Math.round(rect.top - 60)), Math.max(12, Math.round(root.innerWidth - rect.right)));
  }
  function layout() {
    alignWorldTransport();
    if (attached) return;
    var dock = doc.querySelector(".appbar"), rect = dock && dock.getBoundingClientRect();
    var navClear = rect && rect.height ? Math.max(0, root.innerHeight - rect.top) : 88;
    if (controls) controls.style.setProperty("--world-audio-nav-clear", navClear + "px");
    /* The World player is no longer a bottom bar: only the app navigation
       requires vertical clearance. Keep the old calculation in Music. */
    var extra = IS_WORLD || open ? 0 : controls && !controls.hidden ? controls.getBoundingClientRect().height + 16 : 0;
    var reserve = Math.min(280, Math.ceil(navClear + extra));
    if (open && frameClearance !== reserve) { frameClearance = reserve; send({type:"layout", clearance:reserve}); }
    if (IS_WORLD && root.parent === root && controls && !controls.hidden) {
      doc.documentElement.style.setProperty("--mcc-world-audio-clear", reserve + "px");
      doc.documentElement.style.setProperty("--mn-bar-clear", reserve + "px");
      event("mcc:world-audio-layout", {clearance:reserve});
    }
  }
  function frameLayout(clearance) {
    if (!Number.isFinite(clearance) || clearance < 50 || clearance > 280) return;
    if (frameClearance === clearance) return;
    frameClearance = clearance;
    doc.documentElement.style.setProperty("--mcc-world-audio-clear", clearance + "px");
    doc.documentElement.style.setProperty("--mn-bar-clear", clearance + "px");
    root.dispatchEvent(new Event("resize")); event("mcc:world-audio-layout", {clearance:clearance});
  }
  function frameVisibility(visible) {
    if (typeof visible !== "boolean") return;
    // Persist the validated state for modules that initialize after attachment.
    doc.body.dataset.worldAudioVisible = String(visible);
    if (!visible) doc.querySelectorAll("audio,video").forEach(function (media) { media.pause(); });
    event("mcc:world-audio-visibility", {visible:visible});
  }
  function concealMusic() {
    Array.prototype.forEach.call(doc.body.children, function (node) {
      if (/^(SCRIPT|LINK|STYLE)$/.test(node.tagName) || node === shell || node === controls || node.classList.contains("appbar") || node.id === "mccDestinations") return;
      if (!hiddenNodes.has(node)) hiddenNodes.set(node, node.inert);
      node.inert = true;
    });
  }
  function createShell() {
    if (shell) return;
    loadStyle(); shell = doc.createElement("section"); shell.id = "mccWorldAudioShell";
    shell.setAttribute("aria-label", "World"); shell.hidden = true;
    frame = doc.createElement("iframe"); frame.id = "mccWorldAudioFrame"; frame.title = "Equity Uprise World";
    frame.allow = "geolocation; autoplay; fullscreen; camera; microphone";
    frame.allowFullscreen = true; frame.referrerPolicy = "strict-origin-when-cross-origin";
    status = doc.createElement("div"); status.className = "world-audio-status";
    status.innerHTML = '<p role="status">Opening World…</p><button type="button">Back to Music</button><a>Open World directly</a>';
    status.querySelector("button").onclick = function () { closeWorld(true); };
    status.querySelector("a").onclick = function (e) {
      e.preventDefault();
      var h = root.MCC_BAR?.navigation.handoff;
      (h ? h(worldHref) : Promise.resolve(worldHref)).catch(function () { return worldHref; }).then(function (url) { location.assign(url); });
    };
    shell.append(frame, status); doc.body.appendChild(shell);
    frame.addEventListener("load", function () {
      send({type:"attach", clearance:frameClearance || 152, visible:open, docked:docked()});
    });
    new MutationObserver(function () { if (open) concealMusic(); }).observe(doc.body, {childList:true});
  }
  /* THE WORLD OPENS IN ITS OWN COLOUR (owner, 2026-10-20: "other screens flash up instead of just a smooth transition").
     The frame used to show "Opening World… / Back to Music / Open World directly" on every open, on night-dark even into
     a white day World, and then a blank World. Now the frame stands in the World's colour for this moment (js/daylight.js,
     loaded for the arithmetic by js/tabbar.js) and says nothing for its first 1.5 seconds; the words come only if the
     World is genuinely slow (once its bridge has said hello it is painting, and gets a little longer), and the child says
     it is ready only once the World is painted (attachToParent, below). */
  var QUIET_MS = 1500, ALIVE_MS = 6000;
  function speakIfSlow(wait) {
    clearTimeout(quietTimer);
    quietTimer = setTimeout(function () {
      if (frameReady || !open) return;
      if (frameAlive && Date.now() - openedAt < ALIVE_MS) { speakIfSlow(250); return; }
      status.classList.remove("is-quiet");
    }, wait);
  }
  function worldPhase() {
    try { return root.MCC_DAYLIGHT_CORE ? root.MCC_DAYLIGHT_CORE.estimate(new Date()) : ""; } catch (_) { return ""; }
  }
  function openWorld(href, options) {
    options = options || {};
    var url = worldURL(href); if (!url) return false;
    root.MCC_MUSIC_JOURNEYS?.suspendForWorld();
    var clean = cleanHref(url.href);
    if (options.gesture !== false) playTheme();
    if (root.MCC_MUSIC) root.MCC_MUSIC.closeNow();
    createShell(); ensureControls();
    var wasOpen = open; open = true; shell.hidden = false;
    doc.body.dataset.worldAudioOpen = "true"; doc.documentElement.classList.add("world-audio-open");
    /* the bar's Music tab is the way back to the music now, not the player's Pause: js/tabbar.js names it again */
    if (!wasOpen) event("mcc:world-audio-open", {open:true});
    /* the address and the title the World opens over are the ones shown now: a music view's, when one is shown
       (music slice M5), and they come back when it closes */
    if (!wasOpen) titleBefore = doc.title;
    concealMusic(); doc.title = "World · Equity Uprise";
    if (!wasOpen && !options.history) {
      var address = new URL(location.href); address.searchParams.set("world", "1");
      history.pushState(Object.assign({}, history.state, {mccWorldAudio:{href:clean}}), "", address.href);
    }
    paint();
    if (worldHref !== clean || !frame.getAttribute("src")) {
      worldHref = clean; frameOrigin = url.origin; frameReady = false;
      channelId = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : String(Date.now()) + Math.random();
      status.hidden = false; status.querySelector("p").textContent = "Opening World…";
      status.querySelector("a").href = clean;
      shell.classList.toggle("is-day", worldPhase() === "day");
      status.classList.add("is-quiet"); openedAt = Date.now(); frameAlive = false;
      speakIfSlow(QUIET_MS);
      var generation = ++loadGeneration;
      var target = new URL(clean); target.searchParams.set("mcc_audio", "1");
      var handoff = root.MCC_BAR && root.MCC_BAR.navigation.handoff;
      (handoff ? handoff(target.href) : Promise.resolve(target.href)).catch(function () { return target.href; }).then(function (carried) {
        if (generation !== loadGeneration) return;
        frame.src = carried;
      });
      clearTimeout(readyTimer);
      readyTimer = setTimeout(function () {
        if (!frameReady && open) status.querySelector("p").textContent = "World is taking longer to open. Your music is still available.";
      }, 12000);
    } else { send({type:"attach", clearance:frameClearance, visible:open, docked:docked()}); send({type:"visibility", visible:open}); }
    frame.focus({preventScroll:true});
    return true;
  }
  function closeWorld(back) {
    if (!open) return;
    send({type:"visibility", visible:false});
    open = false; shell.hidden = true;
    addressSuggestionsOpen = false;
    suspendTransportForSuggestions(false);
    delete doc.body.dataset.worldAudioOpen; doc.documentElement.classList.remove("world-audio-open");
    hiddenNodes.forEach(function (wasInert, node) { node.inert = wasInert; }); hiddenNodes.clear();
    doc.title = titleBefore || baseTitle;
    // Clear the compact World offset before restoring Music. Leaving this
    // inline top together with the Music bottom makes a full-height overlay.
    if (controls) { controls.style.removeProperty("top"); controls.style.removeProperty("right"); }
    doc.querySelectorAll(".appbar [data-appnav]").forEach(function (tab) {
      var here = tab.dataset.appnav === "music";
      tab.classList.toggle("is-here", here); tab.removeAttribute("aria-current");
    });
    event("mcc:world-audio-open", {open:false});   // before the focus lands on the Music tab, so it is named for what it does
    paint();
    doc.querySelector('.appbar [data-appnav="music"]')?.focus({preventScroll:true});
    if (back && history.state && history.state.mccWorldAudio) history.back();
  }
  /* "ready" means the World is on screen: one of its screens is up (mnet.html ships the World visible) and has been
     painted. Painted already (the document's first contentful paint is behind it): at once. Otherwise after the next
     frame is drawn with it; a frame the parent has hidden paints nothing, so a timer answers for it. */
  function whenPainted(done) {
    var sent = false, finish = function () { if (!sent) { sent = true; done(); } };
    var shown = function () {
      if (!IS_WORLD) return true;
      return ["mnApp", "mnSignedOut", "mnProfileGate"].some(function (id) { var el = doc.getElementById(id); return el && !el.hidden; });
    };
    var painted = false;
    try { painted = !!(root.performance && performance.getEntriesByName && performance.getEntriesByName("first-contentful-paint").length); } catch (_) {}
    if (painted && shown()) { finish(); return; }
    var tries = 0;
    (function wait() {
      if (!shown() && ++tries < 90) { root.requestAnimationFrame(wait); return; }
      root.requestAnimationFrame(function () { root.requestAnimationFrame(finish); });
    })();
    setTimeout(finish, 2500);
  }
  function attachToParent(e) {
    if (root.parent === root || e.source !== root.parent || trustedOrigins().indexOf(e.origin) === -1 || trustedOrigins().indexOf(location.origin) === -1) return;
    var data = e.data;
    if (typeof data.id !== "string" || !data.id || data.id.length > 100) return;
    attached = true; parentOrigin = e.origin; channelId = data.id;
    receiveDocked(data.docked);
    if (theme) theme.audio.pause();
    loadStyle(); doc.body.dataset.worldAudioChild = "ready";
    var dock = doc.querySelector(".appbar"); if (dock) { dock.hidden = true; dock.inert = true; }
    frameLayout(data.clearance);
    frameVisibility(data.visible);
    whenPainted(function () {
      if (channelId !== data.id) return;
      root.parent.postMessage({channel:CHANNEL, type:"ready", id:channelId}, parentOrigin);
    });
    if (addressSuggestionsOpen) root.parent.postMessage(
      {channel:CHANNEL,type:"address-suggestions",id:channelId,active:true},parentOrigin);
    paint(); bindCluster();
    alignWorldTransport();
  }
  function navigate(href) {
    if (attached) {
      if (musicURL(href)) { root.parent.postMessage({channel:CHANNEL, type:"music", id:channelId}, parentOrigin); return true; }
      var away = urlOf(href);
      if (leavesWorld(away)) { root.top.location.href = away.href; return true; }
      return false;
    }
    if (open && musicURL(href)) { closeWorld(true); return true; }
    var world = worldURL(href);
    if (world && musicSurface() && root.parent === root) return openWorld(world.href);
    return false;
  }
  function leaveFrame(href) {
    var u = urlOf(href);
    if (!attached || !u || u.origin === location.origin || trustedOrigins().indexOf(u.origin) === -1) return false;
    // Other album/creator/Control links retain their exact destination and the
    // child's existing sign-in handoff. They leave the listening document; they
    // must not create a second music page inside the retained World frame.
    root.top.location.href = u.href;
    return true;
  }

  // The Cesium document is same-origin with its World host. Call synchronously
  // so iOS still sees the first globe touch, then let the globe handle that tap.
  if (IS_GLOBE_FRAME) {
    doc.addEventListener("pointerdown", function (e) {
      if (!e.isTrusted) return;
      try { if (root.parent.location.origin === location.origin) root.parent.MCC_WORLD_AUDIO?.touch(); } catch (_) {}
    }, {capture:true, passive:true});
    return;
  }
  root.MCC_WORLD_AUDIO = {leaveForJourney:function () { closeWorld(false); }, navigate:navigate, leaveFrame:leaveFrame, touch:touch, active:function () {return open;},
    song:function () { return song ? {slug:song.slug, title:song.title, ord:songOrd, pick:song.pick, pool:rotation ? rotation.length : 0} : null; }};
  if (musicSurface()) {
    // the frame's own styles are in place before the World is ever opened, so the frame never draws unstyled first
    loadStyle();
    ensureTheme(); loadRotation().then(rollUnplayed); // metadata only; no automatic playback on Music.
    watch(root.MCC_MUSIC && root.MCC_MUSIC.audio); watch(doc.getElementById("deck"));
  }
  if (IS_WORLD && root.parent === root) {
    ensureTheme();
    loadRotation().then(rollUnplayed).then(function () { if (theme && !attached) theme.audio.preload = "metadata"; });
    ensureControls(); bindCluster(); paint();
  }
  root.addEventListener("mcc:nowplaying", function (e) { lastAnnouncement = e.detail || {}; paint(); });
  root.addEventListener("mcc:music-selected", function () { if (theme) theme.audio.pause(); watch(root.MCC_MUSIC?.audio); paint(); });
  root.addEventListener("mcc:music-state", paint);
  root.addEventListener("mcc:appbar-admin", paint);
  root.addEventListener("mcc:installed-dock", paint);
  root.addEventListener('mcc:travel-autocomplete', function(e) {
    addressSuggestionsOpen = e.detail?.active === true;
    if (attached && channelId && parentOrigin) {
      // The parent validates exact frame source, origin and session nonce.
      root.parent.postMessage({channel:CHANNEL,type:'address-suggestions',
        id:channelId,active:addressSuggestionsOpen},parentOrigin);
    } else if (IS_WORLD) {
      suspendTransportForSuggestions(addressSuggestionsOpen);
    }
  });
  root.addEventListener("resize", layout);
  root.addEventListener("mcc:world-mode", layout);
  if (IS_WORLD && typeof MutationObserver === "function") {
    /* mnet.js toggles html.mn-world-on when the World screen opens or closes
       without an event; re-run layout so the transport leaves with it. */
    var layoutQueued = false;
    new MutationObserver(function () {
      if (layoutQueued) return; layoutQueued = true;
      requestAnimationFrame(function () { layoutQueued = false; layout(); });
    }).observe(doc.documentElement, {attributes:true, attributeFilter:["class"]});
  }
  root.addEventListener("popstate", function () {
    var state = history.state && history.state.mccWorldAudio;
    if (state && musicSurface()) openWorld(state.href, {history:true, gesture:false});
    else closeWorld(false);
  });
  root.addEventListener("message", function (e) {
    var d = e.data;
    if (!d || typeof d !== "object" || d.channel !== CHANNEL) return;
    if (d.type === "attach") { attachToParent(e); return; }
    if (attached) {
      if (e.source !== root.parent || e.origin !== parentOrigin || d.id !== channelId) return;
      if (d.type === "layout") frameLayout(d.clearance);
      if (d.type === "visibility") frameVisibility(d.visible);
      if (d.type === "state") {
        receiveDocked(d.docked);
        remoteState = {present:d.present === true, playing:d.playing === true, loading:d.loading === true,
          title:typeof d.title === "string" ? d.title.slice(0, 120) : "", line:typeof d.line === "string" ? d.line.slice(0, 240) : ""};
        paintCluster(remoteState);
      }
      return;
    }
    if (!frame || e.source !== frame.contentWindow || e.origin !== frameOrigin) return;
    if (d.type === "hello") { frameAlive = true; send({type:"attach", clearance:frameClearance || 152, visible:open, docked:docked()}); return; }
    /* the World's own head says it is alive, then that it has painted (mnet.html; no data, only the word): the frame keeps
       quiet while it is alive, and shows the World the moment it is painted, before the bridge has even loaded there */
    if (d.type === "alive") { frameAlive = true; return; }
    if (d.type === "painted") { frameAlive = true; if (!frameReady) { status.hidden = true; clearTimeout(quietTimer); } return; }
    if (d.id !== channelId) return;
    if (d.type === "ready") { frameReady = true; status.hidden = true; clearTimeout(readyTimer); clearTimeout(quietTimer); status.classList.remove("is-quiet"); send({type:"visibility", visible:open}); sendState(); }
    else if (d.type === "controls-position" && controls && open && !docked()) {
      if (d.top === null) { controls.style.removeProperty("top"); controls.style.removeProperty("right"); }
      else if (Number.isFinite(d.top) && d.top >= 65 && d.top <= root.innerHeight - 65) {
        // Translate frame-local coordinates once: the installed frame can
        // begin below the status area and end before a landscape notch.
        var frameRect = frame.getBoundingClientRect();
        var top = Math.round(d.top + frameRect.top);
        if (top > root.innerHeight - 65) return;
        controls.style.top = top + "px";
        if (Number.isFinite(d.right) && d.right >= 0 && d.right <= root.innerWidth - 52) {
          var right = Math.round(d.right + root.innerWidth - frameRect.right);
          if (right >= 0 && right <= root.innerWidth - 52) controls.style.right = right + "px";
        }
      }
    }
    else if (d.type === "music") closeWorld(true);
    else if (d.type === "pause") pause();
    else if (d.type === 'address-suggestions' && typeof d.active === 'boolean') {
      addressSuggestionsOpen = d.active;
      suspendTransportForSuggestions(d.active);
    }
  });
  doc.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a || a.target === "_blank" || a.hasAttribute("download") || a.closest(".world-audio-status,#mccAuthChip,#mccProfileMenu,#mccDestinations")) return;
    if (navigate(a.href)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  /* A TAP THAT LEAVES THE WORLD DOES NOT START ITS SONG (owner, 2026-10-20: no flashes). A bar tab (Music, the M) or the
     account chip goes to another page; starting the World's song on that tap played half a second of it on the way out. */
  var LEAVING = ".appbar,.mcc-auth-chip";
  doc.addEventListener("pointerdown", function (e) {
    if (!e.isTrusted || e.target.closest?.("#mccWorldAudioControls,#mnWorldPlay,video,audio," + LEAVING)) return;
    touch();
  }, {capture:true, passive:true});
  doc.addEventListener("keydown", function (e) { if (e.isTrusted && (e.key === "Enter" || e.key === " ") && !e.target.closest?.("#mccWorldAudioControls,#mnWorldPlay," + LEAVING)) touch(); }, true);
  doc.addEventListener("play", function (e) {
    if (!attached || e.target.muted || e.target.volume === 0) return;
    root.parent.postMessage({channel:CHANNEL, type:"pause", id:channelId}, parentOrigin);
  }, true);
  if (root.parent !== root && trustedOrigins().indexOf(location.origin) !== -1) {
    var referrer = urlOf(doc.referrer);
    if (referrer && trustedOrigins().indexOf(referrer.origin) !== -1) root.parent.postMessage({channel:CHANNEL, type:"hello"}, referrer.origin);
  }
  // Refreshing the World view keeps the destination. Browser refresh naturally
  // ends the old document/audio; the new document waits for its next gesture.
  if (musicSurface() && new URLSearchParams(location.search).get("world") === "1") {
    var initial = new URL(location.href); initial.searchParams.delete("world"); baseHref = initial.href;
    var saved = history.state && history.state.mccWorldAudio;
    openWorld(saved && saved.href || (worldHome() || "") + "?view=feed", {history:true, gesture:false});
  }
})(window);

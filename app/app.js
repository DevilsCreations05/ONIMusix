// ==========================================================================
// ONI Music app — offline-first player that syncs with the ONI hub.
//   • First open: welcome → pair with code → (approval) → download songs
//   • Songs, art and lyrics live on the device (Cache Storage + IndexedDB)
//   • When the hub is reachable, a sheet offers new songs / updates
// ==========================================================================
(function () {
  'use strict';

  var APP_VERSION = '1.29.2';
  var CHUNK = 2 * 1024 * 1024;
  var MAX_PARALLEL = 2;
  var MEDIA_CACHE = 'oni-app-media';
  var root = document.getElementById('root');
  var audio = document.getElementById('audio');
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ------------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------------
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function fmtSize(b) { if (!b) return '0 MB'; if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB'; return Math.max(1, Math.round(b / 1e6)) + ' MB'; }
  function fmtTime(s) { if (!isFinite(s) || s < 0) s = 0; var m = Math.floor(s / 60), x = Math.floor(s % 60); return m + ':' + (x < 10 ? '0' : '') + x; }
  function ago(d) {
    if (!d) return 'never';
    var s = (Date.now() - new Date(d).getTime()) / 1000;
    if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return Math.floor(s / 86400) + ' d ago';
  }
  function cmpVer(a, b) {
    var pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) { var d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }
  // Running inside the ONI Music Android app (native shell)?
  function isNativeApp() { return /ONIMusicApp\//.test(navigator.userAgent) || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  function isStandalone() { return isNativeApp() || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function isIOS() { return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function platformName() {
    var ua = navigator.userAgent;
    if (/iPhone/i.test(ua)) return 'iPhone'; if (/iPad/i.test(ua)) return 'iPad'; if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows'; if (/Mac/i.test(ua)) return 'Mac'; return 'Web';
  }
  function haptic() { if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e) {} } }

  // Inline icons (no icon font: the app must work fully offline)
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    library: '<path d="M4 4v16M9 4v16M14 4l6 16"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z"/>',
    pause: '<rect x="6" y="4" width="4.5" height="16" rx="1.2"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2"/>',
    next: '<path d="M3 5.5v13a1 1 0 0 0 1.6.8L13 13v5.5a1 1 0 0 0 1.6.8l8-6.5a1 1 0 0 0 0-1.6l-8-6.5A1 1 0 0 0 13 5.5V11L4.6 4.7A1 1 0 0 0 3 5.5z"/>',
    prev: '<path d="M21 5.5v13a1 1 0 0 1-1.6.8L11 13v5.5a1 1 0 0 1-1.6.8l-8-6.5a1 1 0 0 1 0-1.6l8-6.5A1 1 0 0 1 11 5.5V11l8.4-6.3A1 1 0 0 1 21 5.5z"/>',
    shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 0 1 0 9z"/>',
    cloudOff: '<path d="m2 2 20 20M5.8 5.8A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.4-.2M21.5 15.5A4.5 4.5 0 0 0 17.5 10h-1.8A7 7 0 0 0 10 5.1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    sync: '<path d="M21 2v6h-6M3 22v-6h6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 12a9 9 0 0 1-15 6.7L3 16"/>',
    quote: '<path d="M3 21c3 0 7-1 7-8V5c0-1.3-.8-2-2-2H4c-1.3 0-2 .7-2 2v6c0 1.3.7 2 2 2h1c0 2-1 4-2 5zM15 21c3 0 7-1 7-8V5c0-1.3-.8-2-2-2h-4c-1.3 0-2 .7-2 2v6c0 1.3.7 2 2 2h1c0 2-1 4-2 5z"/>',
    trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
    share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/>',
    rotate: '<path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L20 9.4M20 4.5v4.9h-4.9M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4 14.6M4 19.5v-4.9h4.9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h11"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.6"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.6"/>',
    speaker: '<rect x="6" y="3" width="12" height="18" rx="2.5"/><circle cx="12" cy="14.5" r="3"/><circle cx="12" cy="7.5" r=".6"/>',
    mixer: '<circle cx="7" cy="12" r="4.6"/><circle cx="17" cy="12" r="4.6"/><circle cx="7" cy="12" r="1.1"/><circle cx="17" cy="12" r="1.1"/><path d="M7 7.4 9 5M17 7.4 19 5"/>',
    eq: '<path d="M6 4v16M12 4v16M18 4v16"/><rect x="4" y="13" width="4" height="3" rx="1"/><rect x="10" y="7" width="4" height="3" rx="1"/><rect x="16" y="11" width="4" height="3" rx="1"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h4"/>',
    game: '<path d="M7.5 7h9a5 5 0 0 1 4.9 6l-.8 4a2.6 2.6 0 0 1-4.6 1.1L14.6 16H9.4L8 18.1A2.6 2.6 0 0 1 3.4 17l-.8-4A5 5 0 0 1 7.5 7z"/><path d="M8 10.5v3M6.5 12h3"/><circle cx="15.5" cy="11" r=".6"/><circle cx="17" cy="13" r=".6"/>',
    piano: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.5 4v9M12 4v9M16.5 4v9M5.3 13h4.4M9.8 13h4.4M14.3 13h4.4M7.5 13v7M12 13v7M16.5 13v7"/>',
    hotspot: '<circle cx="12" cy="12" r="2"/><path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
    storage: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    unlink: '<path d="m18.8 13.4 2.2-2.2a5 5 0 0 0-7.1-7.1l-2.2 2.2M5.2 10.6 3 12.8a5 5 0 0 0 7.1 7.1l2.2-2.2M8 2v3M2 8h3M16 22v-3M22 16h-3"/>',
    wave: '<path d="M2 12h2l3-8 4 16 4-12 3 4h4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
    dial: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/>',
    tower: '<path d="M4.9 16.1a10 10 0 0 1 0-14.2M19.1 1.9a10 10 0 0 1 0 14.2M7.8 13.2a6 6 0 0 1 0-8.4M16.2 4.8a6 6 0 0 1 0 8.4"/><circle cx="12" cy="9" r="2"/><path d="m8.5 22 3.5-11 3.5 11M9.5 18h5"/>',
  };
  function icon(name, cls) {
    var filled = name === 'play' || name === 'pause' || name === 'next' || name === 'prev';
    return '<svg class="i' + (filled ? ' fill' : '') + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  var MOOD_COLORS = {
    Romantic: ['#ff375f', '#bf5af2'], Sad: ['#5e5ce6', '#64748b'], Chill: ['#30b0c7', '#0a84ff'],
    Energetic: ['#ff9f0a', '#ff453a'], Party: ['#ff2d55', '#ff9f0a'], Devotional: ['#ffd60a', '#ff9f0a'],
    Mixed: ['#0a84ff', '#bf5af2'],
  };

  // ------------------------------------------------------------------------
  // IndexedDB
  // ------------------------------------------------------------------------
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var req = indexedDB.open('oni-app', 1);
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        if (!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks', { keyPath: 'uid' });
        if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbp;
  }
  function idb(store, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var tx = d.transaction(store, mode);
        var out = fn(tx.objectStore(store));
        tx.oncomplete = function () { resolve(out && 'result' in out ? out.result : out); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('Storage aborted')); };
      });
    });
  }
  var META = {
    get: function (k) { return idb('meta', 'readonly', function (s) { return s.get(k); }); },
    set: function (k, v) { return idb('meta', 'readwrite', function (s) { s.put(v, k); }); },
    del: function (k) { return idb('meta', 'readwrite', function (s) { s.delete(k); }); },
  };
  function saveTrack(t) { return idb('tracks', 'readwrite', function (s) { s.put(t); }); }
  function deleteTrackRow(uid) { return idb('tracks', 'readwrite', function (s) { s.delete(uid); }); }
  function allTracks() { return idb('tracks', 'readonly', function (s) { return s.getAll(); }); }
  function putChunk(key, buf) { return idb('chunks', 'readwrite', function (s) { s.put(buf, key); }); }
  function getChunk(key) { return idb('chunks', 'readonly', function (s) { return s.get(key); }); }
  function deleteChunks(uid) {
    return idb('chunks', 'readwrite', function (s) { s.delete(IDBKeyRange.bound(uid + ':', uid + ':￿')); });
  }

  // ------------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------------
  var S = {
    token: null, device: null, prefs: null, setupDone: false,
    tracks: new Map(), // uid -> track
    hubOnline: false, hubInfo: null, lastCheck: 0,
    net: 'connecting', // connecting | online | hub (hub unreachable) | none (no internet)
    tab: 'home', libFilter: 'all', libLang: 'All', libQuery: '',
    searchQuery: '', ytResults: null, ytLoading: false, ytError: '',
    extractions: [], // { youtubeId, downloadId, title, state }
    ops: [], plMap: {}, libSyncedAt: null, autoplay: true, libSort: 'recent',
    playlists: [], dialBand: 'telugu', dialFreq: 98.3, dialData: {}, dialLoading: false, dialError: '',
    radioMode: 'mine', liveLang: 'Telugu', liveStations: null, liveLoading: false, liveError: '', famous: null,
  };
  // Songs live on the hub and stream from it; a song is "saved" when its
  // file is on this phone (status 'ready'). Saved songs play offline.
  function isSaved(t) { return !!t && t.status === 'ready'; }
  // Hub off but its song copies are up (onibeats.in serves them): still streamable
  function canStream(t) { return !!t && !t.removed && !/^local-/.test(t.uid) && ((S.hubOnline && !!S.streamKey) || (S.mirror && !S.offlineMode && navigator.onLine)); }
  function canPlay(t) { return isSaved(t) || canStream(t); }
  function streamK() { return S.hubOnline ? S.streamKey : (S.streamKey || mirrorKey()); }
  function mirrorKey() { if (!S.mirrorKey) S.mirrorKey = 'm' + Array.from(crypto.getRandomValues(new Uint8Array(16))).map(function (b) { return b.toString(16).padStart(2, '0'); }).join(''); return S.mirrorKey; }
  // Hub off: the same song from the encrypted library (the service worker decrypts it)
  function libPath(uid, kind) { return (!S.hubOnline && S.mirror ? '/mirror/' : '/tracks/') + uid + '/' + kind; }
  function mediaUrl(t) { return isSaved(t) ? '/app/media/' + t.uid : '/api/v1' + libPath(t.uid, 'file') + '?k=' + encodeURIComponent(streamK()); }
  // Songs you can play right now (saved, or streamable while the hub is online)
  function readyTracks() { return Array.from(S.tracks.values()).filter(canPlay); }
  function savedTracks() { return Array.from(S.tracks.values()).filter(isSaved); }
  // What gets saved automatically: nothing ('off', default), liked songs, or everything
  function autoSave(t) { return S.saveMode === 'all' || (S.saveMode === 'liked' && !!t.fav); }
  function sortedTracks() { return Array.from(S.tracks.values()).sort(function (a, b) { return (b.addedAt || 0) - (a.addedAt || 0); }); }
  // ---- Themes ----
  function isWashi() { return document.documentElement.getAttribute('data-theme') === 'washi'; }
  // A song without a cover gets one of the theme's sketch covers (always the same one per song)
  function defaultArt(t) {
    if (!isWashi()) return '/icons/icon-192.png';
    var h = 0, k = String((t && t.uid) || 'x');
    for (var i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
    return '/app/themes/washi/cover' + (h % 5 + 1) + '.jpg';
  }
  function artUrl(t) {
    if (t && t.artReady) return '/app/art/' + t.uid + (t.artBust ? '?b=' + t.artBust : '');
    if (t && t.hasArt && (S.streamKey || S.mirror) && !/^local-/.test(t.uid)) return '/api/v1' + libPath(t.uid, 'art') + '?k=' + encodeURIComponent(streamK()) + (t.artV ? '&v=' + t.artV : '');
    return defaultArt(t);
  }
  // CSS background: the cover, with the theme's sketch cover underneath in case it fails to load
  function artCss(t) {
    var a = artUrl(t), d = defaultArt(t);
    return 'url(' + a + ')' + (isWashi() && a !== d ? ', url(' + d + ')' : '');
  }

  // ------------------------------------------------------------------------
  // Hub API
  // ------------------------------------------------------------------------
  function ApiError(message, code, status) { this.message = message; this.code = code; this.status = status; }
  ApiError.prototype = Object.create(Error.prototype);

  // Which Android build and phone this is (shows on the hub's admin page)
  function buildHeaders() {
    var d = S.deviceInfo; if (!d) return {};
    var h = {}; if (d.appVersion) h['X-Apk-Version'] = String(d.appVersion);
    var m = ((d.maker || '') + ' ' + (d.model || '')).trim(); if (m) h['X-Device-Model'] = m.replace(/[^\w .()+-]/g, '').slice(0, 80);
    return h;
  }
  async function api(path, opts) {
    opts = opts || {};
    if (S.offlineMode && !opts.evenOffline) throw new ApiError('Offline mode is on. Turn it off in Settings to use the hub.', 'offline', 0);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 12000);
    var headers = Object.assign({ 'X-App-Version': APP_VERSION }, buildHeaders(), opts.headers || {});
    if (S.token && !opts.noAuth) headers.Authorization = 'Bearer ' + S.token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    var res;
    try {
      res = await fetch('/api/v1' + path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: ctrl.signal, cache: 'no-store' });
    } catch (e) {
      throw new ApiError('Can’t reach the hub. Check your internet connection.', 'offline', 0);
    } finally {
      clearTimeout(timer);
    }
    if (opts.raw) return res;
    if (res.status === 304) return { notModified: true, headers: res.headers };
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      var err = new ApiError((data && data.error) || 'The hub returned an error (' + res.status + ').', (data && data.code) || 'http_' + res.status, res.status);
      err.data = data;
      if (err.code === 'revoked' || err.code === 'no_token') onRevoked();
      if (err.code === 'update_required') onUpdateRequired(data);
      throw err;
    }
    return { data: data, headers: res.headers };
  }

  // ------------------------------------------------------------------------
  // Toast + sheet helpers
  // ------------------------------------------------------------------------
  var toastTimer = null;
  function toast(text) {
    var el = $('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; root.appendChild(el); }
    el.textContent = text;
    requestAnimationFrame(function () { el.classList.add('show'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function openSheet(html, onMount) {
    closeSheet(true);
    var scrim = document.createElement('div'); scrim.className = 'scrim';
    var sheet = document.createElement('div'); sheet.className = 'sheet';
    sheet.innerHTML = '<div class="grabber"></div>' + html;
    root.appendChild(scrim); root.appendChild(sheet);
    // slide up next frame; the timer covers frames being held back (busy or backgrounded WebView)
    var shown = false, show = function () { if (shown || !sheet.isConnected) return; shown = true; scrim.classList.add('show'); sheet.classList.add('show'); };
    requestAnimationFrame(function () { requestAnimationFrame(show); });
    setTimeout(show, 80);
    scrim.onclick = function () { if (sheet.classList.contains('sticky')) { nudgeSheet(sheet); return; } closeSheet(); };
    enableSwipeDown(sheet, function () { closeSheet(); }, function () { return sheet.scrollTop <= 0 && !sheet.classList.contains('sticky'); });
    if (onMount) onMount(sheet);
    return sheet;
  }
  // A sticky sheet (e.g. an app update) answers a tap outside with a little shake
  function nudgeSheet(sheet) {
    haptic();
    if (sheet.animate) sheet.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-10px)' }, { transform: 'translateY(0)' }, { transform: 'translateY(-4px)' }, { transform: 'translateY(0)' }], { duration: 420, easing: 'ease-out' });
  }
  function closeSheet(instant) {
    var scrim = $('.scrim'), sheet = $('.sheet');
    if (!sheet) return;
    if (instant) { scrim && scrim.remove(); sheet.remove(); return; }
    scrim && scrim.classList.remove('show'); sheet.classList.remove('show');
    setTimeout(function () { scrim && scrim.remove(); sheet.remove(); }, 520);
  }

  // Drag-down-to-dismiss for sheets and the player
  function enableSwipeDown(el, onDismiss, canStart) {
    var startY = 0, dy = 0, dragging = false, tracking = false, lastY = 0, lastT = 0, v = 0;
    el.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1 || (canStart && !canStart(e))) { tracking = false; return; }
      if (e.target.closest('input, .scrub, .lyrics')) { tracking = false; return; }
      tracking = true; dragging = false; startY = lastY = e.touches[0].clientY; lastT = performance.now(); dy = 0; v = 0;
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (!tracking) return;
      var y = e.touches[0].clientY;
      if (!dragging) {
        if (y - startY > 8) { dragging = true; el.classList.add('dragging'); el.style.transition = 'none'; }
        else if (startY - y > 8) { tracking = false; return; } else return;
      }
      e.preventDefault();
      dy = Math.max(0, y - startY);
      var now = performance.now(); v = (y - lastY) / Math.max(1, now - lastT); lastY = y; lastT = now;
      el.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: false });
    function end() {
      if (!dragging) { tracking = false; return; }
      tracking = dragging = false;
      el.classList.remove('dragging');
      el.style.transition = '';
      el.style.transform = '';
      if (dy > el.offsetHeight * 0.25 || v > 0.6) onDismiss();
    }
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
  }

  // ------------------------------------------------------------------------
  // Setup flow
  // ------------------------------------------------------------------------
  var currentScreen = null;
  function showScreen(html, dir) {
    var wrap = $('.setup');
    if (!wrap) {
      root.innerHTML = '<div class="setup"><div class="setup-bg"><i></i><i></i><i></i></div></div>';
      wrap = $('.setup');
    }
    var el = document.createElement('div');
    el.className = 'screen ' + (reduceMotion ? '' : (dir === 'back' ? 'enter-back' : 'enter-fwd'));
    el.innerHTML = html;
    if (currentScreen && currentScreen.parentNode) {
      var old = currentScreen;
      old.classList.add(dir === 'back' ? 'leave-back' : 'leave-fwd');
      setTimeout(function () { old.remove(); }, 360);
    }
    wrap.appendChild(el);
    currentScreen = el;
    return el;
  }

  function screenWelcome() {
    var canPrompt = !!deferredInstall;
    var showInstall = !isStandalone();
    var installHtml = '';
    if (showInstall) {
      installHtml = '<div class="card install-card" id="wInstallCard">' + icon('download', 'ic') + '<div><b>Install the app</b>' +
        (canPrompt ? '<p>Add ONI Music to your home screen so it opens like a real app and works offline.</p><button class="btn gray tap" id="wInstall" style="height:38px;margin-top:10px;font-size:15px">Install</button>'
          : isIOS() ? '<p>Tap ' + icon('share') + ' <b>Share</b> in Safari, then <b>Add to Home Screen</b>. Then open ONI Music from your home screen.</p>'
          : '<p>Use your browser menu → <b>Install app</b> / <b>Add to Home screen</b>. You can also continue here.</p>') +
        '</div></div>';
    }
    var el = showScreen(
      '<div class="screen-body stagger">' +
        '<div class="hero-icon"></div>' +
        '<div class="h1">Your music,<br><span class="grad">even offline.</span></div>' +
        '<p class="lead">Songs in your languages, saved on this phone, and kept up to date whenever the hub is online.</p>' +
        '<div class="feature-list">' +
          '<div class="feature"><div class="feature-ic">' + icon('plane') + '</div><div><b>Plays without internet</b><span>Your songs live on this device</span></div></div>' +
          '<div class="feature"><div class="feature-ic">' + icon('sync') + '</div><div><b>Syncs when the hub is online</b><span>New songs and updates, on your OK</span></div></div>' +
          '<div class="feature"><div class="feature-ic">' + icon('radio') + '</div><div><b>Radio by language &amp; mood</b><span>Endless stations from your songs</span></div></div>' +
        '</div>' + installHtml +
      '</div>' +
      '<div class="screen-foot"><button class="btn block tap" id="wNext">I have a code</button><button class="btn plain block tap" id="wLocal">Start now, link my account later</button></div>'
    );
    $('#wNext', el).onclick = function () { haptic(); screenPair(); };
    $('#wLocal', el).onclick = function () { haptic(); startLocal(); };
    var ib = $('#wInstall', el);
    if (ib) ib.onclick = async function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch (e) {}
      deferredInstall = null;
      screenWelcome();
    };
  }

  // ---- Start now, link later ----
  // The phone makes its own key and a short link code. It works on its own
  // (songs found and saved on the phone, radio, games…) and registers with the
  // hub when it can; a signed-in person enters the code on the website to link
  // it to their account, then it syncs like any paired phone.
  var LINK_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function newLinkCode() {
    var b = crypto.getRandomValues(new Uint8Array(6)), c = '';
    for (var i = 0; i < 6; i++) c += LINK_ABC[b[i] % LINK_ABC.length];
    return c.slice(0, 3) + '-' + c.slice(3);
  }
  function newPhoneKey() {
    var b = crypto.getRandomValues(new Uint8Array(32)), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function startLocal() {
    S.token = newPhoneKey(); S.linkCode = newLinkCode(); S.linkRegistered = false;
    S.device = { id: null, name: 'This phone', status: 'local' };
    S.prefs = { languages: [], categories: [] };
    S.setupDone = true;
    await META.set('token', S.token); await META.set('linkCode', S.linkCode); await META.set('linkRegistered', false);
    await META.set('device', S.device); await META.set('prefs', S.prefs); await META.set('setupDone', true);
    applog('link', { op: 'start' });
    startMain();
    setTimeout(function () { toast('Ready. Find songs in Search; link your account any time'); }, 900);
  }
  // Register with the hub (once) and see whether someone has linked us yet
  async function linkCheck() {
    if (!S.linkRegistered) {
      try {
        var di = S.deviceInfo || {};
        await api('/devices/register', { method: 'POST', noAuth: true, timeout: 10000, body: { token: S.token, code: S.linkCode, platform: platformName(), appVersion: APP_VERSION, apkVersion: di.appVersion || null, model: ((di.maker || '') + ' ' + (di.model || '')).trim() || null } });
        S.linkRegistered = true; await META.set('linkRegistered', true);
      } catch (e) {
        if (e.code === 'code_taken') { S.linkCode = newLinkCode(); await META.set('linkCode', S.linkCode); if (S.tab === 'settings') renderTab(false); }
        return false;
      }
    }
    try {
      var me = await api('/me', { timeout: 8000 });
      S.device = me.data.device; S.prefs = me.data.device.prefs;
      S.linkCode = null; S.linkRegistered = false;
      await META.set('linkCode', null); await META.set('linkRegistered', false);
      await META.set('device', S.device); await META.set('prefs', S.prefs);
      applog('link', { op: 'linked', owner: S.device.owner });
      setTimeout(function () { toast('Linked to ' + (S.device.owner || 'your account') + '. Syncing…'); }, 300);
      return true;
    } catch (e) {
      if (e.code === 'revoked') { S.linkRegistered = false; await META.set('linkRegistered', false); } // the hub forgot us: register again
      return false;
    }
  }
  function linkSheet2() {
    var sh = openSheet('<div class="al-ic info">' + icon('sync') + '</div><h3 class="al-title">Link this phone to your account</h3>' +
      '<div class="link-code" id="lkCode">' + esc(S.linkCode || '') + '</div>' +
      '<ol class="link-steps"><li>On any phone or computer, open <b>onibeats.in</b> and sign in (or create an account).</li><li>Go to <b>Get the app → Link a phone</b> and enter this code.</li><li>Come back here: your songs, likes and playlists start syncing.</li></ol>' +
      '<p class="al-detail">' + (S.linkRegistered ? 'This phone is ready to be linked.' : 'The phone needs the server online once before the code works; it does that by itself.') + ' Everything you saved here stays.</p>' +
      '<button class="btn block tap" id="lkCopy">Copy code</button><button class="btn gray block tap" id="lkCheck" style="margin-top:10px">I’ve linked it: check now</button>');
    sh.classList.add('al-sheet');
    $('#lkCopy', sh).onclick = function () { if (navigator.clipboard) navigator.clipboard.writeText(S.linkCode || '').then(function () { toast('Code copied'); }).catch(function () { toast(S.linkCode); }); else toast(S.linkCode); };
    $('#lkCheck', sh).onclick = function () { closeSheet(); toast('Checking…'); S.lastCheck = 0; checkHub({ quiet: false }); };
  }

  // A pairing code in some text: just the code (ABC-DEF / ABCDEF) or a pairing
  // link (…/app/?code=ABCDEF). loose: also a code inside a short message.
  function pairCodeIn(text, loose) {
    var t = String(text || '').trim();
    if (!t || t.length > 300) return '';
    var m = /[?&]code=([A-Za-z0-9-]{6,7})\b/.exec(t);
    if (m) { var c = m[1].replace('-', '').toUpperCase(); return /^[A-HJ-NP-Z2-9]{6}$/.test(c) ? c : ''; }
    var A = '[A-HJ-NP-Za-hj-np-z2-9]';
    m = new RegExp('^' + A + '{3}[-–]?' + A + '{3}$').exec(t);
    // a plain word like PLEASE isn't a code: needs the dash or a digit (or the Paste button)
    if (m && (loose || /[-–]/.test(t) || /[2-9]/.test(t))) return t.replace(/[-–]/, '').toUpperCase();
    if (loose) { m = new RegExp('(?:^|[^A-Za-z0-9])(' + A + '{3})[-–](' + A + '{3})(?![A-Za-z0-9])').exec(t); if (m) return (m[1] + m[2]).toUpperCase(); }
    return '';
  }
  function screenPair(prefill) {
    var el = showScreen(
      '<div class="screen-body stagger">' +
        '<div class="h1">Pair with the hub</div>' +
        '<p class="lead">On the ONI Music website, open <b>Get the app</b> and enter the 6-character code shown there.</p>' +
        '<div class="code-boxes" id="codeBoxes">' +
          [0, 1, 2].map(function (i) { return '<input class="code-box" inputmode="text" autocapitalize="characters" autocomplete="' + (i ? 'off' : 'one-time-code') + '" autocorrect="off" spellcheck="false" data-i="' + i + '">'; }).join('') +
          '<span class="dash">–</span>' +
          [3, 4, 5].map(function (i) { return '<input class="code-box" inputmode="text" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" data-i="' + i + '">'; }).join('') +
        '</div>' +
        '<div class="msg" id="pairMsg"></div>' +
        '<button class="btn gray tap pair-paste" id="pairPaste" type="button">' + icon('paste') + ' Paste code</button>' +
        '<p class="hint">Copied the code on the website? It fills in by itself. Codes last 30 minutes.</p>' +
      '</div>' +
      '<div class="screen-foot"><button class="btn block tap" id="pairBtn" disabled>Pair</button><button class="btn plain tap" id="pairBack">Back</button></div>',
      'fwd'
    );
    var boxes = $$('.code-box', el);
    var btn = $('#pairBtn', el);
    function code() { return boxes.map(function (b) { return b.value; }).join(''); }
    function refresh() {
      boxes.forEach(function (b) { b.classList.toggle('filled', !!b.value); });
      btn.disabled = code().length !== 6;
    }
    function fill(str, from) {
      var clean = String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      for (var i = 0; i < clean.length && from + i < 6; i++) boxes[from + i].value = clean[i];
      var next = Math.min(5, from + clean.length);
      boxes[next].focus();
      refresh();
      if (code().length === 6) btn.click();
    }
    boxes.forEach(function (b, i) {
      b.addEventListener('input', function () {
        var v = b.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (v.length > 1) { fill(v, i); return; }
        b.value = v;
        if (v && i < 5) boxes[i + 1].focus();
        refresh();
        if (code().length === 6) btn.click();
      });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !b.value && i > 0) { boxes[i - 1].value = ''; boxes[i - 1].focus(); refresh(); }
        if (e.key === 'Enter' && !btn.disabled) btn.click();
      });
      b.addEventListener('paste', function (e) {
        e.preventDefault();
        var pasted = (e.clipboardData || window.clipboardData).getData('text');
        fill(pairCodeIn(pasted, true) || pasted, pairCodeIn(pasted, true) ? 0 : i);
      });
    });
    $('#pairBack', el).onclick = function () { stopClip(); screenWelcome(); };
    // The code copied on the website: read it from the clipboard when this
    // screen opens and whenever the app comes back to the front. Android only
    // lets the app read the clipboard once its window has focus, so retry briefly.
    var clipTimer = 0, clipDone = false;
    async function fromClip(tries) {
      if (clipDone || !el.isConnected || code().length === 6) return;
      var o = isNativeApp() && nativePlugin('OniNative');
      if (!(o && nativeHas('OniNative', 'readClipboard'))) return; // browsers need a tap: the Paste button
      var text = ''; try { text = await readClip(); } catch (e) {}
      var c = pairCodeIn(text);
      if (c) { clipDone = true; applog('pair', { from: 'clipboard' }); fill(c, 0); return; }
      if ((tries || 0) < 5) clipTimer = setTimeout(function () { fromClip((tries || 0) + 1); }, 700);
    }
    function onBack() { if (!document.hidden) { clearTimeout(clipTimer); setTimeout(function () { fromClip(0); }, 350); } }
    function stopClip() { clipDone = true; clearTimeout(clipTimer); document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack); }
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    setTimeout(function () { fromClip(0); }, 600);
    $('#pairPaste', el).onclick = async function () {
      var text = ''; try { text = await readClip(); } catch (e) {}
      var c = pairCodeIn(text, true);
      if (c) { fill(c, 0); } else toast(text ? 'That isn’t a pairing code. Copy the code on the website first' : 'Nothing to paste. Copy the code on the website first');
    };
    btn.onclick = async function () {
      if (btn.dataset.busy) return;
      btn.dataset.busy = '1';
      btn.innerHTML = '<span class="spin"></span> Pairing…';
      var msg = $('#pairMsg', el);
      msg.className = 'msg'; msg.textContent = '';
      try {
        var r = await api('/devices/claim', { method: 'POST', noAuth: true, body: { code: code(), platform: platformName(), appVersion: APP_VERSION } });
        S.token = r.data.token;
        S.device = r.data.device;
        S.prefs = r.data.device.prefs;
        S.hubInfo = r.data.hub;
        await META.set('token', S.token);
        await META.set('device', S.device);
        await META.set('prefs', S.prefs);
        try { localStorage.removeItem('oni_pending_pair'); } catch (e) {}
        stopClip();
        haptic();
        if (S.device.status === 'approved') screenSummary(); else screenWaiting();
      } catch (e) {
        msg.className = 'msg err';
        msg.textContent = e.message;
        var wrapBoxes = $('#codeBoxes', el);
        wrapBoxes.classList.remove('shake'); void wrapBoxes.offsetWidth; wrapBoxes.classList.add('shake');
        btn.textContent = 'Pair';
        delete btn.dataset.busy;
        if (e.code === 'bad_code' || e.code === 'code_expired') { boxes.forEach(function (b) { b.value = ''; }); boxes[0].focus(); refresh(); }
      }
    };
    // Same-browser installs (Android) can pick up the code from the website
    var pre = prefill || new URLSearchParams(location.search).get('code');
    if (!pre) { try { var p = JSON.parse(localStorage.getItem('oni_pending_pair') || 'null'); if (p && p.exp > Date.now()) pre = p.code; } catch (e) {} }
    setTimeout(function () { if (pre) fill(pre, 0); else boxes[0].focus(); }, 450);
  }

  function screenWaiting() {
    var el = showScreen(
      '<div class="screen-body center stagger">' +
        '<div class="pulse-orb"><i>' + icon('shield') + '</i></div>' +
        '<div class="h1" style="font-size:28px">Waiting for approval</div>' +
        '<p class="lead">The hub owner needs to approve <b>' + esc(S.device ? S.device.name : 'this app') + '</b>. This screen continues by itself once they do.</p>' +
        '<div class="msg" id="waitMsg" style="margin-top:18px"></div>' +
      '</div>' +
      '<div class="screen-foot"><button class="btn gray block tap" id="waitCheck">Check now</button></div>', 'fwd');
    var stopped = false;
    async function poll() {
      try {
        var r = await api('/me', { timeout: 8000 });
        S.device = r.data.device; S.prefs = r.data.device.prefs;
        await META.set('device', S.device); await META.set('prefs', S.prefs);
        if (S.device.status === 'approved') { stopped = true; haptic(); screenSummary(); return; }
        $('#waitMsg', el).textContent = 'Still waiting… checked ' + new Date().toLocaleTimeString();
      } catch (e) {
        $('#waitMsg', el).textContent = e.message;
      }
    }
    $('#waitCheck', el).onclick = poll;
    (async function loop() { while (!stopped && el.isConnected) { await sleep(5000); if (!stopped && el.isConnected) await poll(); } })();
  }

  async function screenSummary() {
    var el = showScreen(
      '<div class="screen-body stagger">' +
        '<div class="h1" style="font-size:30px">Your songs</div>' +
        '<p class="lead">Your songs stay on the hub and play from there. Save any song to this phone when you want it offline.</p>' +
        '<div class="big-stats"><div class="big-stat skel" style="height:86px"></div><div class="big-stat skel" style="height:86px"></div></div>' +
        '<div id="sumMore"></div>' +
      '</div>' +
      '<div class="screen-foot"><button class="btn block tap" id="sumGo" disabled>Start listening</button><button class="btn plain block tap" id="sumAll" hidden>Save all songs for offline</button></div>', 'fwd');
    var manifest;
    try {
      manifest = await fetchManifest(true);
    } catch (e) {
      $('#sumMore', el).innerHTML = '<div class="warn">' + icon('alert') + '<span>' + esc(e.message) + '</span></div>';
      $('#sumGo', el).disabled = false; $('#sumGo', el).textContent = 'Try again';
      $('#sumGo', el).onclick = function () { screenSummary(); };
      return;
    }
    var need = manifest.totalBytes;
    var est = await storageEstimate();
    var free = est.quota ? Math.max(0, est.quota - est.usage) : null;
    var langs = S.prefs.languages.length ? S.prefs.languages : ['All languages'];
    var CAT_NAMES = { anime: 'Anime', game: 'Games', movie: 'Movies', webseries: 'Web series', kpop: 'K-Pop', reels: 'Reels', other: 'Other', uncategorized: 'Uncategorized' };
    var cats = S.prefs.categories.length ? S.prefs.categories.map(function (c) { return CAT_NAMES[c] || c; }) : ['All categories'];
    $('.big-stats', el).innerHTML =
      '<div class="big-stat"><b>' + manifest.count + '</b><span>songs</span></div>' +
      '<div class="big-stat"><b>0 MB</b><span>to download now</span></div>';
    var html = '<div class="pill-row">' + langs.concat(cats).map(function (x) { return '<span class="pill">' + esc(x) + '</span>'; }).join('') + '</div>';
    if (est.quota) {
      var total = est.quota, usedPct = Math.min(100, est.usage / total * 100), needPct = Math.min(100 - usedPct, need / total * 100);
      html += '<div style="margin-top:22px"><div class="storage-bar"><i class="used" style="width:' + usedPct + '%"></i><i class="need" style="width:' + Math.max(needPct, 1) + '%"></i></div>' +
        '<div class="storage-legend"><span>Free on this phone: ' + fmtSize(free) + '</span><span>All songs: ' + fmtSize(need) + '</span></div></div>';
    }
    html += '<div class="warn">' + icon('cloud') + '<span>Streaming needs the hub to be online. Songs you save play anywhere, even with no internet.</span></div>';
    if (!manifest.count) html += '<div class="warn">' + icon('info') + '<span>No songs match your picks yet. You can still continue; new songs will sync later.</span></div>';
    $('#sumMore', el).innerHTML = html;
    var go = $('#sumGo', el);
    go.disabled = false;
    go.textContent = 'Start listening';
    var all = $('#sumAll', el);
    if (manifest.count && (free === null || need < free * 0.9)) { all.hidden = false; all.textContent = 'Save all ' + manifest.count + ' songs for offline (' + fmtSize(need) + ')'; }
    async function finish(mode) {
      haptic();
      S.saveMode = mode; await META.set('saveMode', mode);
      // Ask the browser to keep our files even when space runs low (iOS/Chrome)
      if (mode !== 'off' && navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
      await applyManifest(manifest, { removeMissing: true });
      S.setupDone = true;
      await META.set('setupDone', true);
      if (mode === 'all' && manifest.count) screenDownloading(); else startMain();
    }
    go.onclick = function () { finish('off'); };
    all.onclick = function () { finish('all'); };
  }

  function screenDownloading() {
    var C = 2 * Math.PI * 80;
    var el = showScreen(
      '<div class="screen-body center">' +
        '<div class="ring"><svg viewBox="0 0 180 180"><defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff375f"/><stop offset="1" stop-color="#bf5af2"/></linearGradient></defs>' +
        '<circle class="track" cx="90" cy="90" r="80"/><circle class="bar" id="ringBar" cx="90" cy="90" r="80" stroke-dasharray="' + C + '" stroke-dashoffset="' + C + '"/></svg>' +
        '<div class="ring-label"><b id="ringPct">0%</b><span id="ringCount"></span></div></div>' +
        '<div class="h1" style="font-size:26px">Saving your songs</div>' +
        '<p class="now-dl" id="ringNow" style="margin-top:8px">Starting…</p>' +
        '<div class="msg" id="ringMsg" style="margin-top:12px"></div>' +
      '</div>' +
      '<div class="screen-foot"><button class="btn block tap" id="ringListen" disabled>Start listening</button><p class="hint">Downloads keep going while you listen.</p></div>', 'fwd');
    function render() {
      if (!el.isConnected) { DL.off(render); return; }
      var p = DL.progress();
      var pct = p.totalBytes ? Math.floor(p.doneBytes / p.totalBytes * 100) : 100;
      $('#ringBar', el).style.strokeDashoffset = String(C * (1 - pct / 100));
      $('#ringPct', el).textContent = pct + '%';
      $('#ringCount', el).textContent = p.ready + ' of ' + p.total + ' songs';
      $('#ringNow', el).textContent = p.current ? p.current.title : (p.ready === p.total ? 'All done!' : '');
      $('#ringMsg', el).className = 'msg' + (p.error ? ' err' : '');
      $('#ringMsg', el).textContent = p.error || '';
      var btn = $('#ringListen', el);
      btn.disabled = p.ready === 0;
      if (p.ready === p.total && p.total) { btn.textContent = 'Open my music'; }
    }
    DL.on(render);
    render();
    $('#ringListen', el).onclick = function () { haptic(); DL.off(render); startMain(); };
    DL.start();
  }

  async function storageEstimate() {
    try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch (e) {}
    return { usage: 0, quota: 0 };
  }

  // ------------------------------------------------------------------------
  // Manifest + diff
  // ------------------------------------------------------------------------
  var lastManifest = null;
  async function fetchManifest(force) {
    var headers = {};
    var etag = force ? null : await META.get('manifestEtag');
    if (etag) headers['If-None-Match'] = etag;
    var r = await api('/sync/manifest', { headers: headers, timeout: 20000 });
    if (r.notModified) return null;
    r.data.etag = r.headers.get('ETag');
    lastManifest = r.data;
    return r.data;
  }

  // Lyrics changed on the hub (someone added or corrected them): refresh
  // them in the background. Never prompts, never replaces an edit made on
  // this phone that hasn't reached the hub yet.
  var lyricsRefreshing = false;
  // Small details that don't need a download (who added it, its loudness):
  // copied quietly from the hub's song list
  var LIGHT = ['mine', 'loudness', 'levelled', 'pinned'];
  async function refreshLightFields(m) {
    if (!m || !m.tracks) return;
    for (var i = 0; i < m.tracks.length; i++) {
      var inc = m.tracks[i], mine = S.tracks.get(inc.uid);
      if (!mine) continue;
      // the hub's cover changed: remember its version, and fetch it for saved songs
      if (inc.artV !== undefined && inc.artV !== mine.artV && !mine.artOwn) {
        var first = mine.artV === undefined;
        mine.artV = inc.artV; mine.hasArt = inc.hasArt; await saveTrack(mine);
        if (!first && mine.artReady) refreshArt(mine);
      }
      var diff = LIGHT.some(function (k) { return inc[k] !== undefined && inc[k] !== mine[k]; });
      if (diff) { LIGHT.forEach(function (k) { if (inc[k] !== undefined) mine[k] = inc[k]; }); await saveTrack(mine); }
    }
  }
  async function refreshChangedLyrics(m) {
    if (!m || !m.tracks || lyricsRefreshing) return;
    refreshLightFields(m);
    var stale = m.tracks.filter(function (inc) {
      var mine = S.tracks.get(inc.uid);
      if (!mine || String(inc.lyricsAt || '') === String(mine.lyricsAt || '')) return false;
      if (S.ops.some(function (o) { return o.t === 'lyrics' && o.uid === inc.uid; })) return false;
      return true;
    });
    if (!stale.length) return;
    lyricsRefreshing = true;
    try {
      for (var i = 0; i < stale.length; i++) {
        var inc = stale[i], mine = S.tracks.get(inc.uid);
        if (!mine) continue;
        try {
          var r = await api('/tracks/' + inc.uid + '/lyrics', { timeout: 15000 });
          mine.lyrics = r.data; mine.lyricsTried = true; mine.lyricsAt = inc.lyricsAt;
          await saveTrack(mine);
          Player.refreshLyrics(mine);
        } catch (e) { break; } // hub went away: try again next time
      }
    } finally { lyricsRefreshing = false; }
  }

  function diffManifest(m) {
    var incoming = new Map(m.tracks.map(function (t) { return [t.uid, t]; }));
    var added = [], changed = [], removed = [];
    incoming.forEach(function (t, uid) {
      var mine = S.tracks.get(uid);
      if (!mine) added.push(t);
      else if (String(mine.updatedAt) !== String(t.updatedAt) || (t.sha256 && mine.sha256 && t.sha256 !== mine.sha256)) changed.push(t);
    });
    S.tracks.forEach(function (t, uid) { if (!incoming.has(uid) && !t.removed && t.source !== 'local') removed.push(t); });
    // The hub merged a duplicate into another song: that's a re-link, not a removal
    var merged = m.merged || {}, relink = [];
    removed = removed.filter(function (t) {
      var into = merged[t.uid];
      if (into && incoming.has(into)) { relink.push({ from: t, into: into }); return false; }
      return true;
    });
    return { added: added, changed: changed, removed: removed, relink: relink };
  }

  // removeMissing: true → delete songs no longer in the list; 'keep' → flag them
  async function applyManifest(m, opts) {
    opts = opts || {};
    var d = diffManifest(m);
    var now = Date.now();
    for (var i = 0; i < d.added.length; i++) {
      var t = Object.assign({}, d.added[i], { progress: 0, addedAt: now - i, fav: false, plays: 0 });
      t.status = autoSave(t) ? 'pending' : 'online';
      S.tracks.set(t.uid, t); await saveTrack(t);
    }
    for (var j = 0; j < d.changed.length; j++) {
      var inc = d.changed[j], mine = S.tracks.get(inc.uid);
      var fileChanged = (inc.sha256 && mine.sha256 && inc.sha256 !== mine.sha256) || (inc.fileSize !== mine.fileSize);
      var upd = Object.assign({}, mine, inc, { removed: false });
      // A saved song whose file changed is downloaded again; a streamed one just streams the new file
      if (fileChanged && mine.status !== 'online') { upd.status = 'pending'; upd.progress = 0; upd.replacing = mine.status === 'ready'; }
      // Keep the lyrics (edits arrive through lyricsAt); songs without any get another search
      upd.lyricsAt = mine.lyricsAt;
      if (!hasLyrics(mine)) { upd.lyrics = null; upd.lyricsTried = false; }
      // a cover picked on this phone stays; otherwise a new hub cover replaces the stored one
      if (mine.artOwn) { upd.artV = mine.artV; }
      var newArt = !mine.artOwn && inc.artV && inc.artV !== mine.artV && mine.artV !== undefined;
      S.tracks.set(upd.uid, upd); await saveTrack(upd);
      if (newArt && upd.artReady) refreshArt(upd);
    }
    // Merged on the hub: hand likes/plays over, reuse the file when identical
    for (var q = 0; q < d.relink.length; q++) {
      var rl = d.relink[q], into = S.tracks.get(rl.into);
      if (!into) continue;
      if (rl.from.status === 'ready' && rl.from.sha256 && rl.from.sha256 === into.sha256) await absorbTrack(rl.from, into, true);
      else if (rl.from.status === 'ready' && into.status !== 'ready') { into.absorbs = rl.from.uid; if (into.status === 'online') into.status = 'pending'; await saveTrack(into); }
      else await absorbTrack(rl.from, into, false);
    }
    // A new hub song that's already on this phone (added from your files):
    // identical file → use it right away; same song → swap once downloaded
    var locals = Array.from(S.tracks.values()).filter(function (t) { return t.source === 'local' && t.status === 'ready'; });
    for (var a = 0; a < d.added.length && locals.length; a++) {
      var nt = S.tracks.get(d.added[a].uid);
      if (!nt || nt.status === 'ready') continue;
      var twin = locals.filter(function (l) { return l.sha256 && nt.sha256 && l.sha256 === nt.sha256; })[0];
      if (twin) { await absorbTrack(twin, nt, true); locals.splice(locals.indexOf(twin), 1); continue; }
      var near = locals.filter(function (l) { return l.duration && nt.duration && Math.abs(l.duration - nt.duration) <= 2 && dupMetaSim(l, nt) >= 0.85; })[0];
      if (near) { nt.absorbs = near.uid; if (nt.status === 'online') nt.status = 'pending'; await saveTrack(nt); locals.splice(locals.indexOf(near), 1); }
    }
    for (var k = 0; k < d.removed.length; k++) {
      var r = d.removed[k];
      var choice = opts.removeMissing === true ? 'remove' : (opts.choices && opts.choices[r.uid]) || 'keep';
      if (choice === 'remove') await removeTrack(r.uid);
      else { r.removed = true; S.tracks.set(r.uid, r); await saveTrack(r); }
    }
    await META.set('manifestEtag', m.etag);
    await META.set('lastSync', new Date().toISOString());
    refreshChangedLyrics(m);
    DL.enqueueAll();
    return d;
  }

  async function removeTrack(uid) {
    if (Player.current && Player.current.uid === uid) Player.stop();
    var cache = await caches.open(MEDIA_CACHE);
    await cache.delete('/app/media/' + uid);
    await cache.delete('/app/art/' + uid);
    await deleteChunks(uid);
    await deleteTrackRow(uid);
    S.tracks.delete(uid);
  }

  // ------------------------------------------------------------------------
  // Download manager: chunked + resumable + verified
  // ------------------------------------------------------------------------
  var DL = (function () {
    var listeners = [];
    var active = 0;
    var running = false;
    var paused = false;
    var lastError = '';
    var current = null;
    var inFlight = new Set();

    function emit() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) {} }); }
    function queue() {
      return sortedTracks().filter(function (t) { return (t.status === 'pending' || t.status === 'paused' || t.status === 'downloading') && !inFlight.has(t.uid) && !/^local-/.test(t.uid); });
    }
    function progress() {
      var all = Array.from(S.tracks.values()).filter(function (t) { return !t.removed && t.status !== 'online'; });
      var totalBytes = 0, doneBytes = 0, ready = 0;
      all.forEach(function (t) {
        totalBytes += t.fileSize || 0;
        if (t.status === 'ready') { doneBytes += t.fileSize || 0; ready++; }
        else doneBytes += (t.fileSize || 0) * (t.progress || 0);
      });
      return { total: all.length, ready: ready, totalBytes: totalBytes, doneBytes: doneBytes, current: current, error: lastError, active: active, paused: paused };
    }

    async function fetchRange(uid, start, end, attempt) {
      var hdr = end >= start ? { Range: 'bytes=' + start + '-' + end } : {};
      var res = await api(libPath(uid, 'file'), { raw: true, timeout: 60000, headers: hdr });
      if (res.status === 429) { await sleep(2000 + (attempt || 0) * 1500); return fetchRange(uid, start, end, (attempt || 0) + 1); }
      if (res.status === 401) { onRevoked(); throw new ApiError('This app was removed from the hub.', 'revoked', 401); }
      if (res.status === 426) { var d426 = await res.json().catch(function () { return {}; }); onUpdateRequired(d426); throw new ApiError('Update required', 'update_required', 426); }
      if (!res.ok) {
        var data = await res.json().catch(function () { return {}; });
        throw new ApiError(data.error || ('Download failed (' + res.status + ')'), data.code || 'http_' + res.status, res.status);
      }
      return { buf: await res.arrayBuffer(), sha: res.headers.get('X-Content-SHA256'), status: res.status, type: res.headers.get('Content-Type') };
    }

    async function sha256Hex(buf) {
      var h = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(h)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }

    async function downloadOne(t) {
      inFlight.add(t.uid);
      active++;
      current = t;
      t.status = 'downloading'; await saveTrack(t); emit();
      try {
        var size = t.fileSize;
        var count = Math.max(1, Math.ceil(size / CHUNK));
        var sha = t.sha256 || null;
        var type = null;
        // Resume: skip chunks we already have
        for (var i = 0; i < count; i++) {
          if (paused) throw new ApiError('Paused', 'paused', 0);
          var key = t.uid + ':' + String(i).padStart(5, '0');
          if (await getChunk(key)) { t.progress = (i + 1) / count; continue; }
          var start = i * CHUNK, end = Math.min(size - 1, start + CHUNK - 1);
          var got = null, tries = 0;
          while (!got) {
            try { got = await fetchRange(t.uid, start, end); }
            catch (e) {
              if (e.code === 'offline' && tries < 4) { tries++; await sleep(1500 * tries); continue; }
              throw e;
            }
          }
          if (got.sha) sha = got.sha;
          if (got.type) type = got.type;
          if (got.status === 200) {
            // Server ignored Range: we received the whole file in one go
            await putChunk(t.uid + ':' + String(0).padStart(5, '0'), got.buf);
            for (var z = 1; z < count; z++) await putChunk(t.uid + ':' + String(z).padStart(5, '0'), new ArrayBuffer(0));
            break;
          }
          await putChunk(key, got.buf);
          t.progress = (i + 1) / count;
          emit();
        }
        // Assemble, verify, store
        var parts = [];
        for (var p = 0; p < count; p++) {
          var part = await getChunk(t.uid + ':' + String(p).padStart(5, '0'));
          if (!part) throw new ApiError('A piece of the download went missing. Retrying.', 'missing_chunk', 0);
          parts.push(part);
        }
        var blob = new Blob(parts, { type: type || 'audio/mpeg' });
        if (sha) {
          var digest = await sha256Hex(await blob.arrayBuffer());
          if (digest !== sha) {
            await deleteChunks(t.uid);
            throw new ApiError('Download was corrupted. Retrying.', 'corrupt', 0);
          }
        }
        var cache = await caches.open(MEDIA_CACHE);
        await cache.put('/app/media/' + t.uid, new Response(blob, { headers: { 'Content-Type': blob.type, 'Content-Length': String(blob.size) } }));
        await deleteChunks(t.uid);
        // Art + lyrics are nice-to-have: failures don't fail the song
        if (t.hasArt) {
          try {
            var ar = await api(libPath(t.uid, 'art'), { raw: true, timeout: 15000 });
            if (ar.ok) { await cache.put('/app/art/' + t.uid, new Response(await ar.blob(), { headers: { 'Content-Type': ar.headers.get('Content-Type') || 'image/jpeg' } })); t.artReady = true; }
          } catch (e) {}
        }
        try {
          var ly = await api(libPath(t.uid, 'lyrics'), { timeout: 15000 });
          t.lyrics = ly.data; t.lyricsTried = true;
        } catch (e) {}
        t.sha256 = sha || t.sha256;
        t.status = 'ready'; t.progress = 1; t.error = null; t.replacing = false; t.retries = 0;
        await saveTrack(t);
        if (t.absorbs) { try { await absorbTrack(S.tracks.get(t.absorbs), t, false); } catch (e) {} }
        lastError = '';
      } catch (e) {
        if (e.code === 'paused') { t.status = 'paused'; }
        else if (e.name === 'QuotaExceededError' || /quota/i.test(e.message || '')) {
          paused = true; t.status = 'paused'; lastError = 'Your phone is out of storage. Free some space, then tap Resume.';
        } else if (e.code === 'offline') {
          t.status = 'paused'; lastError = 'Waiting for the internet to continue downloading.';
          paused = true;
        } else if (e.code === 'corrupt' || e.code === 'missing_chunk') {
          t.retries = (t.retries || 0) + 1;
          t.status = t.retries <= 2 ? 'pending' : 'error'; t.error = e.message;
        } else if (e.code === 'revoked' || e.code === 'update_required') {
          paused = true; t.status = 'paused';
        } else {
          t.status = 'error'; t.error = e.message; lastError = e.message;
        }
        await saveTrack(t).catch(function () {});
      } finally {
        inFlight.delete(t.uid);
        active--;
        if (current === t) current = null;
        emit();
        // Pick up anything queued meanwhile (retries, new songs from a sync)
        if (!running && !paused) pump();
      }
    }

    async function pump() {
      if (running) return;
      running = true;
      try {
        while (!paused) {
          var q = queue();
          if (!q.length) break;
          while (active < MAX_PARALLEL && q.length && !paused) {
            downloadOne(q.shift());
          }
          await new Promise(function (r) { var off = function () { if (active < MAX_PARALLEL) { DL.off(off); r(); } }; DL.on(off); });
        }
      } finally {
        running = false;
        emit();
      }
    }

    return {
      on: function (fn) { listeners.push(fn); },
      off: function (fn) { listeners = listeners.filter(function (x) { return x !== fn; }); },
      progress: progress,
      start: function () { if (!S.token) return; paused = false; lastError = ''; pump(); },
      pause: function () { paused = true; emit(); },
      isPaused: function () { return paused; },
      isRunning: function () { return running; },
      enqueueAll: function () { if (!paused) pump(); },
      retryErrors: async function () {
        for (var t of S.tracks.values()) if (t.status === 'error') { t.status = 'pending'; t.retries = 0; await saveTrack(t); }
        this.start();
      },
    };
  })();

  window.addEventListener('online', function () {
    if (DL.isPaused() && S.setupDone) { DL.start(); toast('Back online — resuming downloads'); }
    checkHub({ quiet: true });
  });

  // ------------------------------------------------------------------------
  // Hub check + sync popup
  // ------------------------------------------------------------------------
  var checking = false;
  async function checkHub(opts) {
    opts = opts || {};
    if (S.offlineMode) { setHubOnline(false); setNet('off'); return; }
    if (!S.token) { setNet(navigator.onLine ? 'hub' : 'none'); return; }
    if (checking) return;
    checking = true;
    try {
      var ping;
      if (S.net !== 'online' && !opts.quiet) setNet('connecting');
      try { ping = await api('/ping', { noAuth: true, timeout: 5000 }); }
      catch (e) {
        // laptop closed: onibeats.in answers with the owner's away message
        S.away = e.data && e.data.offline ? { title: e.data.title || '', message: e.data.message || '', backAt: e.data.backAt || null } : null;
        S.mirror = !!(e.data && e.data.mirror);
        setHubOnline(false);
        if (S.mirror) mirrorSync();
        return;
      }
      S.away = null; S.mirror = false;
      if (S.linkCode && !(await linkCheck())) { setHubOnline(false); return; }
      setHubOnline(true);
      S.hubInfo = ping.data;
      refreshStreamKey();
      setTimeout(function () { UP.pump(); }, 1500); // continue any unfinished uploads
      setTimeout(function () { fbCheck(); }, 4000); // send waiting reports, show fixed ones
      S.lastCheck = Date.now();
      var me = await api('/me', { timeout: 8000 });
      if (S.device && me.data.device && S.device.id !== me.data.device.id) { S.streamKey = null; refreshStreamKey(true); }
      S.device = me.data.device; S.prefs = me.data.device.prefs;
      await META.set('device', S.device); await META.set('prefs', S.prefs);
      if (!checkHub.loggedMe) { checkHub.loggedMe = true; applog('me', { owner: S.device.owner, admin: !!S.device.isAdmin, id: S.device.id }); }
      if (S.device.status !== 'approved') { if (!opts.quiet) toast('Waiting for the hub owner to approve this app'); return; }
      if (!S.device.nick) afterUpdateCheck(function () { whenNoAlert(function () { profileSheet(false); }); });

      // Only a newer version is an update. A waiting worker of the same
      // version (e.g. a reinstall) is identical: switch to it quietly.
      var appUpdate = cmpVer(ping.data.latestApp, APP_VERSION) > 0;
      if (appUpdate && isNativeApp()) { quietWebUpdate(); appUpdate = false; } // the Android app updates its screens by itself
      if (!appUpdate && swWaiting && !isNativeApp()) { try { swWaiting.postMessage('skip-waiting'); } catch (e) {} swWaiting = null; }
      var m = await fetchManifest(false);
      if (m) await dropMirrorExtras(m);
      var d = m ? diffManifest(m) : { added: [], changed: [], removed: [] };
      refreshChangedLyrics(m);
      var newBytes = d.added.reduce(function (n, t) { return n + (t.fileSize || 0); }, 0);
      var hasChanges = d.added.length || d.changed.length || d.removed.length;
      if (!hasChanges && m) await META.set('manifestEtag', m.etag); // nothing to do
      if (hasChanges || appUpdate) whenNoAlert(function () { showSyncSheet(m, d, newBytes, appUpdate, ping.data); });
      else if (!opts.quiet) toast('You’re up to date');
      if (!hasChanges && !DL.isPaused()) DL.enqueueAll();
      libSync({ quiet: true });
      renderTab();
      setTimeout(function () { offerPush(false); }, 2500);
    } catch (e) {
      if (!opts.quiet) toast(e.message);
    } finally {
      checking = false;
    }
  }

  // ------------------------------------------------------------------------
  // Hub offline: the song list and songs come from their copies on
  // onibeats.in. A new phone saves 5 English songs by itself and is asked
  // (once) which others to save.
  // ------------------------------------------------------------------------
  async function mirrorSync() {
    if (mirrorSync.busy || !S.token || S.offlineMode) return;
    mirrorSync.busy = true;
    try {
      var m = (await api('/mirror/manifest', { timeout: 20000 })).data;
      if (!m || !m.tracks) return;
      var fresh = !Array.from(S.tracks.values()).some(function (t) { return isHubTrack(t.uid) && !t.fromMirror; });
      var defaults = {}; (m.defaults || []).forEach(function (u) { defaults[u] = 1; });
      var picked = await META.get('mirrorPicked');
      var now = Date.now(), added = 0;
      for (var i = 0; i < m.tracks.length; i++) {
        var inc = m.tracks[i];
        if (S.tracks.has(inc.uid)) continue;
        var t = Object.assign({}, inc, { progress: 0, addedAt: now - i, fav: false, plays: 0, fromMirror: true });
        t.status = (fresh && !picked && defaults[t.uid]) || autoSave(t) ? 'pending' : 'online';
        S.tracks.set(t.uid, t); await saveTrack(t); added++;
      }
      if (added) { DL.start(); renderTab(false); }
      if (!picked) whenNoAlert(function () { mirrorPickSheet(m); });
    } catch (e) { applog('mirror', { err: String(e && e.message).slice(0, 200) }); }
    finally { mirrorSync.busy = false; }
  }
  function mirrorPickSheet(m) {
    if (!S.mirror || $('.sheet.show')) return;
    META.set('mirrorPicked', Date.now());
    var list = m.tracks.map(function (x) { return S.tracks.get(x.uid); }).filter(function (t) { return t && !t.removed; });
    var auto = list.filter(function (t) { return t.status !== 'online'; });
    var langs = []; list.forEach(function (t) { var l = t.language || 'Other'; if (langs.indexOf(l) < 0) langs.push(l); });
    var sel = {};
    var sheet = openSheet('<h3>Save songs to this phone</h3><p class="sub">' +
        (auto.length ? auto.length + ' song' + (auto.length === 1 ? ' is' : 's are') + ' already being saved for you. ' : '') +
        'Pick any others to keep. Saved songs play without internet.</p>' +
        '<div class="mp-list">' + langs.map(function (l) {
          return '<div class="group-title">' + esc(l) + '</div><div class="group">' + list.filter(function (t) { return (t.language || 'Other') === l; }).map(function (t) {
            var on = t.status !== 'online';
            return '<button class="row tap-row mp-row' + (on ? ' on' : '') + '" data-mp="' + t.uid + '"' + (on ? ' disabled' : '') + '><span class="mp-check">' + icon('check') + '</span><span class="label">' + esc(t.title) + '<small>' + esc(t.artist || '') + (t.fileSize ? ' · ' + fmtSize(t.fileSize) : '') + (on ? ' · saving' : '') + '</small></span></button>';
          }).join('') + '</div>';
        }).join('') + '</div>' +
        '<div class="mp-foot"><button class="btn block tap" id="mpGo" disabled>Pick songs to save</button><button class="btn plain block tap" id="mpLater">Not now</button></div>');
    sheet.classList.add('tall');
    function paint() {
      var n = 0, b = 0; Object.keys(sel).forEach(function (u) { var t = S.tracks.get(u); if (t) { n++; b += t.fileSize || 0; } });
      var go = $('#mpGo', sheet); go.disabled = !n; go.textContent = n ? 'Save ' + n + ' song' + (n === 1 ? '' : 's') + ' · ' + fmtSize(b) : 'Pick songs to save';
    }
    sheet.addEventListener('click', function (e) {
      var r = e.target.closest('[data-mp]'); if (!r || r.disabled) return;
      haptic(); var u = r.dataset.mp;
      if (sel[u]) delete sel[u]; else sel[u] = 1;
      r.classList.toggle('on', !!sel[u]); paint();
    });
    $('#mpLater', sheet).onclick = function () { closeSheet(); toast('You can save any song later from its menu'); };
    $('#mpGo', sheet).onclick = async function () {
      var n = 0;
      for (var u in sel) { var t = S.tracks.get(u); if (t && t.status === 'online') { t.status = 'pending'; t.progress = 0; t.error = null; await saveTrack(t); n++; } }
      closeSheet(); DL.start(); renderTab(false);
      toast('Saving ' + n + ' song' + (n === 1 ? '' : 's') + ' to this phone');
    };
  }
  // Back online: songs listed only from the copies (not saved, and not in the
  // hub's list for this phone, e.g. outside its picks) go quietly
  async function dropMirrorExtras(m) {
    var on = {}; m.tracks.forEach(function (t) { on[t.uid] = 1; });
    var gone = Array.from(S.tracks.values()).filter(function (t) { return t.fromMirror && t.status === 'online' && !on[t.uid]; });
    for (var i = 0; i < gone.length; i++) await removeTrack(gone[i].uid);
    if (gone.length) renderTab(false);
  }

  // ------------------------------------------------------------------------
  // Songs added on this phone that aren't on the hub yet: offered once when
  // the hub is online (and any time from Settings). 5 uploads a day each.
  // ------------------------------------------------------------------------
  function unpostedSongs() {
    return sortedTracks().filter(function (t) {
      if (t.source !== 'local' || t.status !== 'ready' || t.removed) return false;
      var j = UP.find(t.uid); return !j || j.state === 'error';
    });
  }
  async function offerPush(fromSettings) {
    var list = unpostedSongs();
    if (!fromSettings) {
      if (!S.hubOnline || !S.device || S.device.status !== 'approved') return;
      var asked = (await META.get('pushAsked')) || [];
      if (!list.some(function (t) { return asked.indexOf(t.uid) < 0; })) return;
      await META.set('pushAsked', asked.concat(list.map(function (t) { return t.uid; }).filter(function (u) { return asked.indexOf(u) < 0; })).slice(-500));
      return afterUpdateCheck(function () { whenNoAlert(function () { pushSheet(list); }); });
    }
    if (!list.length) { toast('All the songs on this phone are on the hub'); return; }
    pushSheet(list);
  }
  async function pushSheet(list) {
    if ($('.sheet.show') && !$('.sheet.show #pushGo')) { /* another sheet is up */ }
    // Hub offline: pick now, they upload by themselves when it's back
    var online = S.hubOnline && S.device && S.device.status === 'approved';
    var q = null;
    if (online) { try { q = (await api('/hub/uploads/quota', { timeout: 10000 })).data; } catch (e) {} }
    else q = { limit: 5, left: 5, offline: true };
    var left = q && q.left != null ? q.left : Infinity;
    var sel = {}, n0 = 0;
    list.forEach(function (t) { if (n0 < left) { sel[t.uid] = 1; n0++; } });
    var sheet = openSheet((online ? '<div class="hub-dot">Hub is online</div>' : '') + '<h3>Upload your songs?</h3><p class="sub">' + list.length + ' song' + (list.length === 1 ? '' : 's') + ' on this phone ' + (list.length === 1 ? 'isn’t' : 'aren’t') + ' on the hub yet. Uploaded songs reach your other devices and the website.</p>' +
      (q && q.offline ? '<div class="msg" id="pushQ">The hub is offline. Pick up to 5 songs (the daily limit): they upload by themselves when it’s back' + (S.linkCode ? ', once this phone is linked to your account' : '') + '.</div>'
        : q && q.limit ? '<div class="msg" id="pushQ">You can upload ' + q.limit + ' songs a day · <b>' + q.left + ' left today</b>' + (q.left ? '' : '. More from midnight') + '</div>' : '') +
      '<div class="group mp-list">' + list.map(function (t) {
        return '<button class="row tap-row mp-row' + (sel[t.uid] ? ' on' : '') + '" data-pu="' + t.uid + '"><span class="mp-check">' + icon('check') + '</span><span class="label">' + esc(t.title) + '<small>' + esc(t.artist || 'On this phone') + (t.fileSize ? ' · ' + fmtSize(t.fileSize) : '') + '</small></span></button>';
      }).join('') + '</div>' +
      '<div class="mp-foot"><button class="btn block tap" id="pushGo"></button><button class="btn plain block tap" id="pushLater">Not now</button></div>');
    sheet.classList.add('tall');
    function count() { return Object.keys(sel).length; }
    function paint() { var n = count(), go = $('#pushGo', sheet); go.disabled = !n; go.textContent = n ? 'Upload ' + n + ' song' + (n === 1 ? '' : 's') + (online ? '' : ' when the hub is back') : left === 0 ? 'Limit reached for today' : 'Pick songs to upload'; }
    paint();
    sheet.addEventListener('click', function (e) {
      var r = e.target.closest('[data-pu]'); if (!r) return;
      if (q && q.offline && !sel[r.dataset.pu] && count() >= left) { toast('You can upload 5 songs a day'); return; }
      var u = r.dataset.pu;
      if (!sel[u] && count() >= left) { toast(left === 0 ? 'You’ve reached today’s limit. More from midnight' : 'You can upload ' + left + ' more today'); return; }
      haptic(); if (sel[u]) delete sel[u]; else sel[u] = 1;
      r.classList.toggle('on', !!sel[u]); paint();
    });
    $('#pushLater', sheet).onclick = function () { closeSheet(); toast('You can upload them any time from Settings'); };
    $('#pushGo', sheet).onclick = function () {
      var n = 0;
      list.forEach(function (t) { if (sel[t.uid]) { UP.add(t); n++; } });
      closeSheet(); toast(online ? 'Uploading ' + n + ' song' + (n === 1 ? '' : 's') + '. Library shows the progress' : n + ' song' + (n === 1 ? '' : 's') + ' will upload when the hub is back');
    };
  }

  // Connection state shown on Home and in the badges
  function netLabel() { return S.net === 'online' ? 'Hub online' : S.net === 'connecting' ? 'Connecting…' : S.net === 'off' ? 'Offline mode' : S.net === 'none' ? 'No internet' : S.net === 'link' ? 'Not linked' : 'Hub offline'; }
  function netClass() { return S.net === 'online' ? 'on' : S.net === 'connecting' ? 'wait' : 'off'; }
  function setNet(state) {
    if (S.net === state) return;
    S.net = state;
    $$('.status-dot').forEach(function (el) { el.classList.remove('on', 'off', 'wait'); el.classList.add(netClass()); el.lastChild.textContent = netLabel(); });
    $$('.w-badge').forEach(function (el) { el.classList.toggle('off', state === 'hub' || state === 'none' || state === 'off'); el.classList.toggle('wait', state === 'connecting'); el.lastChild.textContent = netLabel(); });
    var strip = $('#netStrip');
    if (strip) { var tmp = document.createElement('div'); tmp.innerHTML = netStrip(); var n = tmp.firstElementChild; if (n) strip.replaceWith(n); else strip.remove(); }
  }
  window.addEventListener('offline', function () { setHubOnline(false); });
  function setHubOnline(on) {
    var changed = S.hubOnline !== on;
    S.hubOnline = on;
    setNet(on ? 'online' : S.offlineMode ? 'off' : !navigator.onLine ? 'none' : S.linkCode ? 'link' : 'hub');
    if (changed && (S.tab === 'search' || S.tab === 'radio') && $('#page') && !(document.activeElement && document.activeElement.tagName === 'INPUT')) setTimeout(function () { renderTab(false); }, 0);
  }

  function showSyncSheet(m, d, newBytes, appUpdate, ping) {
    var choices = {};
    d.removed.forEach(function (t) { choices[t.uid] = 'keep'; });
    var items = '';
    if (d.added.length) items += '<div class="sync-item"><div class="ic-box" style="background:var(--accent)">' + icon('download') + '</div><div><b>' + d.added.length + ' new song' + (d.added.length === 1 ? '' : 's') + '</b><span>' + (S.saveMode === 'all' ? fmtSize(newBytes) + ' to download' : 'Ready to stream from the hub') + '</span></div></div>';
    if (d.changed.length) items += '<div class="sync-item"><div class="ic-box" style="background:var(--blue)">' + icon('sync') + '</div><div><b>' + d.changed.length + ' updated</b><span>New details, covers or audio</span></div></div>';
    if (d.removed.length) items += '<div class="sync-item"><div class="ic-box" style="background:var(--orange)">' + icon('trash') + '</div><div><b>' + d.removed.length + ' no longer on the hub</b><span>Removed, or outside your picks</span></div>' +
      '<div class="choice"><button class="on" data-rm="keep">Keep</button><button data-rm="remove">Remove</button></div></div>';
    if (appUpdate) items += '<div class="sync-item"><div class="ic-box" style="background:var(--green)">' + icon('phone') + '</div><div><b>App update ' + esc(ping.latestApp) + '</b><span>' + esc(ping.releaseNotes || 'Improvements and fixes') + '</span></div></div>';
    openSheet(
      '<div class="hub-dot">Hub is online</div>' +
      '<h3>Sync available</h3><p class="sub">Your hub has changes for this device.</p>' +
      '<div class="sync-items">' + items + '</div>' +
      '<button class="btn block tap" id="syncGo">Sync now</button>' +
      '<button class="btn plain block tap" id="syncLater">Not now</button>',
      function (sheet) {
        $$('[data-rm]', sheet).forEach(function (b) {
          b.onclick = function () {
            $$('[data-rm]', sheet).forEach(function (x) { x.classList.toggle('on', x === b); });
            d.removed.forEach(function (t) { choices[t.uid] = b.dataset.rm; });
          };
        });
        $('#syncLater', sheet).onclick = function () { closeSheet(); };
        $('#syncGo', sheet).onclick = async function () {
          var btn = this;
          btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Syncing…';
          try {
            if (m && (d.added.length || d.changed.length || d.removed.length)) {
              await applyManifest(m, { removeMissing: false, choices: choices });
              DL.start();
            }
            closeSheet();
            if (appUpdate) { applyAppUpdate(); return; }
            toast(d.added.length ? 'Downloading ' + d.added.length + ' new songs' : 'Synced');
            renderTab();
          } catch (e) {
            btn.disabled = false; btn.textContent = 'Try again';
            toast(e.message);
          }
        };
      });
  }

  // ------------------------------------------------------------------------
  // App updates (service worker)
  // ------------------------------------------------------------------------
  var swReg = null, swWaiting = null, deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
    if (installGateOpen && screenInstall.refresh) screenInstall.refresh(false);
    // Chrome often decides the app is installable after the welcome screen is
    // already showing: swap the generic hint for a real Install button.
    var card = document.getElementById('wInstallCard');
    if (card && !document.getElementById('wInstall')) {
      card.innerHTML = icon('download', 'ic') + '<div><b>Install the app</b><p>Add ONI Music to your home screen so it opens like a real app and works offline.</p>' +
        '<button class="btn gray tap" id="wInstall" style="height:38px;margin-top:10px;font-size:15px">Install</button></div>';
      if (card.animate) card.animate([{ transform: 'scale(0.97)', opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 400, easing: 'cubic-bezier(0.34,1.56,0.64,1)' });
      document.getElementById('wInstall').onclick = async function () {
        if (!deferredInstall) return;
        deferredInstall.prompt();
        try { await deferredInstall.userChoice; } catch (x) {}
        deferredInstall = null;
        card.remove();
      };
    }
  });
  window.addEventListener('appinstalled', function () { deferredInstall = null; if (installGateOpen && screenInstall.refresh) screenInstall.refresh(true); var c = document.getElementById('wInstallCard'); if (c) c.remove(); });

  // Android app: the screens/code (a few hundred KB) update quietly, at a moment
  // that interrupts nothing: music paused, no sheet open, not typing, and the
  // app in the background or left alone for a little while
  var lastTouch = Date.now(), quietUpd = null;
  document.addEventListener('pointerdown', function () { lastTouch = Date.now(); }, true);
  function quietWebUpdate() {
    if (quietUpd) return;
    if (swReg) { try { swReg.update(); } catch (e) {} }
    quietUpd = setInterval(function () {
      var idle = document.hidden || Date.now() - lastTouch > 20000;
      var busy = !audio.paused || $('.sheet') || (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName));
      if (!idle || busy) return;
      clearInterval(quietUpd); quietUpd = null;
      applog('update', { from: APP_VERSION, to: S.hubInfo && S.hubInfo.latestApp, quiet: true });
      if (swWaiting) {
        navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload(); }, { once: true });
        swWaiting.postMessage('skip-waiting');
      } else if (swReg) {
        swReg.update().then(function () { setTimeout(function () { if (swReg.waiting) { navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload(); }, { once: true }); swReg.waiting.postMessage('skip-waiting'); } else location.reload(); }, 1500); });
      } else location.reload();
    }, 5000);
  }

  function applyAppUpdate() {
    if (swWaiting) {
      toast('Updating the app…');
      navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload(); }, { once: true });
      swWaiting.postMessage('skip-waiting');
    } else if (swReg) {
      toast('Downloading the update…');
      swReg.update().then(function () {
        setTimeout(function () { if (swReg.waiting) { swWaiting = swReg.waiting; applyAppUpdate(); } else location.reload(); }, 1500);
      });
    } else {
      location.reload();
    }
  }

  function onUpdateRequired(data) {
    if ($('.sheet.update-req')) return;
    var s = openSheet('<h3>Update needed</h3><p class="sub">This version of the app is too old to sync with the hub. Your downloaded songs still play.</p>' +
      '<button class="btn block tap" id="updNow">Update now</button><button class="btn plain block tap" id="updLater">Later</button>');
    s.classList.add('update-req', 'sticky');
    $('#updNow', s).onclick = function () { closeSheet(); applyAppUpdate(); };
    $('#updLater', s).onclick = function () { closeSheet(); };
  }

  async function onRevoked() {
    if (!S.token) return;
    DL.pause();
    S.token = null;
    await META.del('token');
    var s = openSheet('<h3>This app was disconnected</h3><p class="sub">The hub no longer recognises this device. Your downloaded songs still play. Pair again to sync.</p>' +
      '<button class="btn block tap" id="rvPair">Pair again</button><button class="btn plain block tap" id="rvLater">Keep listening offline</button>');
    $('#rvPair', s).onclick = function () { closeSheet(); Player.stop(); screenPair(); };
    $('#rvLater', s).onclick = function () { closeSheet(); };
  }

  // ------------------------------------------------------------------------
  // Main app shell
  // ------------------------------------------------------------------------
  // ------------------------------------------------------------------------
  // Android back button: close the top layer first (sheet → lyrics → player
  // → tab), and only exit from Home after a second press.
  // A spare history entry ("guard") sits on top so back fires popstate
  // instead of closing the app. Chrome may ignore entries added without a
  // tap, so the guard is also restored on the next touch.
  // ------------------------------------------------------------------------
  var back = { inited: false, needGuard: false, armedAt: 0 };
  function pushGuard() {
    try { history.pushState({ oni: 'guard' }, ''); back.needGuard = false; } catch (e) {}
  }
  function initBackButton() {
    if (back.inited) return;
    back.inited = true;
    try { history.replaceState({ oni: 'root' }, ''); } catch (e) {}
    pushGuard();
    var restore = function () { if (back.needGuard) pushGuard(); };
    document.addEventListener('pointerdown', restore, true);
    document.addEventListener('keydown', restore, true);
    window.addEventListener('popstate', function () {
      if (!$('.tabbar')) return; // not in the main app (setup screens)
      var r = handleBack();
      if (r === 'handled') { pushGuard(); back.needGuard = true; }
      else back.needGuard = true; // armed: the next back press leaves the app
    });
  }
  // Android app: the phone's back button comes straight from the app (not the
  // browser history), so Android can never close the app by surprise
  var nativeBack = false;
  function initNativeBack() {
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (!oni || !nativeHas('OniNative', 'exitApp')) return;
    nativeBack = true;
    // addListener gives a handle on Android (a promise elsewhere): don't chain on it
    try {
      var r = oni.addListener('backButton', function () { if (!$('.tabbar')) { if ($('.sheet')) closeSheet(); return; } handleBack(); });
      if (r && typeof r.catch === 'function') r.catch(function () { nativeBack = false; });
    } catch (e) { nativeBack = false; }
  }
  // Replace a damaged phone-only song with a fresh download of the same video
  async function resaveLocal(t, yid) {
    if (Player.current && Player.current.uid === t.uid) Player.stop();
    await removeTrack(t.uid);
    renderTab(false);
    extractToPhone({ url: 'https://www.youtube.com/watch?v=' + yid, key: yid, title: t.title, artist: t.artist, reel: t.category === 'reels' });
  }
  function exitSheet() {
    if ($('.exit-sheet')) { closeSheet(); return; }
    var playing = Player.current && !audio.paused;
    var sheet = openSheet('<div class="al-ic info">' + icon('music') + '</div><h3 class="al-title">Leave ONI Music?</h3>' +
      '<p class="al-msg">' + (playing ? 'Your music can keep playing in the background.' : 'See you soon.') + '</p>' +
      '<div class="al-btns">' +
        (playing ? '<button class="btn block tap" id="exBg">' + icon('music') + ' Keep playing in background</button>' : '') +
        '<button class="btn ' + (playing ? 'gray ' : '') + 'block tap" id="exQuit">' + (playing ? 'Stop music and exit' : 'Exit') + '</button>' +
        '<button class="btn plain block tap" id="exStay">Stay</button></div>');
    sheet.classList.add('al-sheet', 'exit-sheet');
    var oni = nativePlugin('OniNative');
    var bg = $('#exBg', sheet);
    if (bg) bg.onclick = function () { closeSheet(true); oni.minimizeApp().catch(function () {}); };
    $('#exQuit', sheet).onclick = function () { closeSheet(true); try { audio.pause(); } catch (e) {} flushLog(); setTimeout(function () { oni.exitApp().catch(function () {}); }, 150); };
    $('#exStay', sheet).onclick = function () { closeSheet(); };
  }
  function handleBack() {
    if ($('.sheet')) { var top = $$('.sheet').pop(); if (top && top.classList.contains('sticky')) { nudgeSheet(top); return 'handled'; } closeSheet(); return 'handled'; }
    if (Mixer.isOpen()) { Mixer.back(); return 'handled'; }
    if (Beat.isOpen()) { Beat.back(); return 'handled'; }
    if (Studio.isOpen()) { Studio.back(); return 'handled'; }
    if (Drawer.isOpen()) { Drawer.close(); return 'handled'; }
    if (S.sel) { endSelect(); return 'handled'; }
    var player = $('#player');
    if (player && player.classList.contains('open')) {
      if (Player.isLyricsOpen && Player.isLyricsOpen()) { Player.closeLyrics(); return 'handled'; }
      Player.close();
      if (S.tab !== 'home') goTab('home');
      return 'handled';
    }
    if (S.tab !== 'home') { goTab('home'); return 'handled'; }
    if (nativeBack) { exitSheet(); return 'handled'; }
    // Home: first press warns, a second one within 2s exits
    if (Date.now() - back.armedAt < 2000) return 'exit';
    back.armedAt = Date.now();
    var playing = Player.current && !audio.paused;
    toast(playing ? 'Press back again to exit. Music will stop' : 'Press back again to exit');
    setTimeout(function () { if (Date.now() - back.armedAt >= 2000 && back.needGuard) pushGuard(); }, 2100);
    return 'armed';
  }

  function startMain() {
    root.innerHTML =
      '<div class="app">' +
        '<div class="page" id="page"></div>' +
        '<div class="mini" id="mini">' +
          '<div class="mini-art" id="miniArt"></div>' +
          '<div class="mini-meta"><b id="miniTitle"></b><span id="miniArtist"></span></div>' +
          '<button class="mini-btn tap" id="miniPlay" aria-label="Play">' + icon('play') + '</button>' +
          '<button class="mini-btn tap" id="miniNext" aria-label="Next">' + icon('next') + '</button>' +
          '<div class="mini-progress"><i id="miniBar"></i></div>' +
        '</div>' +
        '<nav class="tabbar">' +
          tabBtn('home', 'Home', 'home') + tabBtn('library', 'Library', 'library') + tabBtn('search', 'Search', 'search') + tabBtn('radio', 'Radio', 'radio') + tabBtn('settings', 'Settings', 'gear') +
        '</nav>' +
        Player.markup() +
      '</div>';
    $$('.tab').forEach(function (t) { t.onclick = function () { if (S.tab === t.dataset.tab) { $('#page').scrollTo({ top: 0, behavior: 'smooth' }); return; } haptic(); goTab(t.dataset.tab); }; });
    $('#page').addEventListener('scroll', function () { this.classList.toggle('scrolled', this.scrollTop > 40); }, { passive: true });
    initPullRefresh($('#page'));
    Player.mount();
    initBackButton();
    try { initNativeBack(); } catch (e) { applog('error', { msg: 'initNativeBack: ' + ((e && e.message) || e) }); }
    try { initPeers(); } catch (e) { applog('error', { msg: 'initPeers: ' + ((e && e.message) || e) }); }
    try { NotifyStyle.init(); } catch (e) { applog('error', { msg: 'card: ' + ((e && e.message) || e) }); }
    try { Backup.init(); } catch (e) { applog('error', { msg: 'backup: ' + ((e && e.message) || e) }); }
    try { HP.init(); Sound.boot(); } catch (e) { applog('error', { msg: 'sound: ' + ((e && e.message) || e) }); }
    Drawer.mount();
    DL.on(onDlProgress);
    setTimeout(function () { nativeStartupPermissions(false); }, 500); // before the hub's sync popup
    renderTab(true);
    DL.start();
    setTimeout(function () { checkHub({ quiet: true }).then(function () { if (S.hubOnline) pollExtractions(); checkClipboard(); ytWeeklyUpdate(); }); }, 800);
    // Keep the library in step while the app is open
    setInterval(function () { if (S.hubOnline && !document.hidden) libSync({ quiet: true }); }, 5 * 60 * 1000);
  }
  function tabBtn(id, label, ic) { return '<button class="tab' + (S.tab === id ? ' on' : '') + '" data-tab="' + id + '">' + icon(ic) + '<span>' + label + '</span></button>'; }

  var dlRenderTimer = null;
  function onDlProgress() {
    // Light updates: progress rings + banner, full re-render at most every 1.2s
    $$('[data-ring]').forEach(function (r) {
      var t = S.tracks.get(r.dataset.ring); if (!t) return;
      r.querySelector('.b').style.strokeDashoffset = String(56.5 * (1 - (t.progress || 0)));
    });
    var bar = $('#dlBar');
    if (bar) { var p = DL.progress(); bar.style.width = (p.totalBytes ? p.doneBytes / p.totalBytes * 100 : 100) + '%'; var lab = $('#dlLabel'); if (lab) lab.textContent = p.ready + ' of ' + p.total + ' songs saved'; }
    clearTimeout(dlRenderTimer);
    dlRenderTimer = setTimeout(function () {
      var typing = document.activeElement && document.activeElement.tagName === 'INPUT';
      if (!$('.sheet') && !typing) renderTab(false);
    }, 1200);
  }

  // Moving between tabs: the new page slides in from the side of the tab you
  // picked (right → from the right), the old one eases away underneath
  var TAB_ORDER = ['home', 'library', 'search', 'radio', 'settings'];
  var tabScroll = {};
  function goTab(tab) {
    var pg = $('#page'); if (pg) tabScroll[S.tab] = pg.scrollTop; // come back to the same spot
    var from = TAB_ORDER.indexOf(S.tab), to = TAB_ORDER.indexOf(tab);
    S.tab = tab;
    renderTab(true, from === -1 || to === -1 || from === to ? null : to > from ? 'fwd' : 'back');
  }
  var slideSeq = 0;
  function slidePages(page, dir) {
    if (reduceMotion || !dir) return false;
    var seq = ++slideSeq;
    $$('.page-ghost').forEach(function (g) { g.remove(); });
    var ghost = page.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); }); // no duplicate ids while it animates
    ghost.className = 'page page-ghost out-' + dir;
    page.parentNode.insertBefore(ghost, page);
    ghost.scrollTop = page.scrollTop;
    var finished = false;
    var done = function () {
      if (finished) return; finished = true;
      ghost.remove();
      if (seq === slideSeq) page.classList.remove('in-fwd', 'in-back'); // a newer slide owns these now
    };
    // only the ghost's own slide counts, not animations of rows inside it
    ghost.addEventListener('animationend', function (e) { if (e.target === ghost) done(); });
    setTimeout(done, 650); // in case the animation never ends (tab hidden, low-power mode)
    return true;
  }

  // While someone is typing in a box on the page, background redraws wait:
  // rebuilding the box mid-word makes Android keyboards re-insert the word
  // (backspace "adds" text instead of erasing it)
  var renderHeld = false;
  function typingIn(page) { var ae = document.activeElement; return !!(ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && page.contains(ae)) && ae; }
  function holdRender(el) {
    if (renderHeld) return;
    renderHeld = true;
    el.addEventListener('blur', function done() {
      el.removeEventListener('blur', done);
      // let a tap on a result land before the page redraws
      setTimeout(function () { renderHeld = false; var pg = $('#page'); if (pg && !typingIn(pg)) renderTab(false); else if (pg) holdRender(typingIn(pg)); }, 450);
    });
  }
  function renderTab(animate, dir) {
    var page = $('#page');
    if (!page) return;
    var typing = !animate && typingIn(page);
    if (typing) { holdRender(typing); return; }
    var sliding = animate && slidePages(page, dir);
    $$('.tab').forEach(function (t) { t.classList.toggle('on', t.dataset.tab === S.tab); });
    var y = animate ? 0 : page.scrollTop;
    var html = S.tab === 'home' ? pageHome() : S.tab === 'library' ? pageLibrary() : S.tab === 'search' ? pageSearch() : S.tab === 'radio' ? pageRadio() : pageSettings();
    page.innerHTML = html;
    if (animate) {
      // a quiet redraw mid-slide keeps the slide going; only a new tab restarts it
      page.classList.remove('in-fwd', 'in-back', 'enter');
      if (sliding) { void page.offsetWidth; page.classList.add('in-' + dir); }
      else if (!reduceMotion) { void page.offsetWidth; page.classList.add('enter'); }
    }
    if (animate) { void page.offsetWidth; page.scrollTop = tabScroll[S.tab] || 0; } else page.scrollTop = y;
    bindPage(page);
    Player.markPlaying();
    paintStrip();
    page.classList.toggle('selecting', !!S.sel && S.tab === 'library');
    if (S.sel && S.tab !== 'library') endSelect();
  }

  // Pull down at the top of Home or Library to sync with the hub
  function initPullRefresh(page) {
    var ind = document.createElement('div');
    ind.className = 'ptr'; ind.innerHTML = '<div class="ptr-ic">' + icon('sync') + '</div>';
    page.parentNode.insertBefore(ind, page);
    var y0 = 0, dy = 0, pulling = false, armed = false, busy = false, MAX = 120, GO = 72;
    function set(d) { var p = Math.min(1, d / GO); ind.style.transform = 'translate(-50%,' + (Math.min(d, MAX) * 0.6 - 44) + 'px) rotate(' + Math.round(d * 2.4) + 'deg)'; ind.style.opacity = String(Math.min(1, p * 1.2)); ind.classList.toggle('armed', d >= GO); }
    function reset() { ind.classList.add('back'); ind.style.transform = ''; ind.style.opacity = ''; ind.classList.remove('armed'); setTimeout(function () { ind.classList.remove('back'); }, 320); }
    page.addEventListener('touchstart', function (e) {
      pulling = false; armed = false;
      if (busy || e.touches.length !== 1 || page.scrollTop > 0 || (S.tab !== 'home' && S.tab !== 'library') || $('.sheet') || document.activeElement && document.activeElement.tagName === 'INPUT') return;
      y0 = e.touches[0].clientY; dy = 0; pulling = true;
    }, { passive: true });
    page.addEventListener('touchmove', function (e) {
      if (!pulling) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0 || page.scrollTop > 0) { if (dy < -6) pulling = false; set(0); return; }
      set(dy * 0.55);
      if (dy * 0.55 >= GO && !armed) { armed = true; haptic(); } else if (dy * 0.55 < GO) armed = false;
    }, { passive: true });
    page.addEventListener('touchend', async function () {
      if (!pulling) return;
      pulling = false;
      if (!armed) { reset(); return; }
      busy = true; ind.classList.add('spin'); ind.style.transform = 'translate(-50%, 18px)'; ind.style.opacity = '1';
      try {
        await checkHub({ quiet: true });
        if (S.hubOnline) await libSync({ quiet: false }); else toast('The hub is offline. Showing what’s on this phone');
      } catch (e) {}
      ind.classList.remove('spin'); busy = false; reset();
    });
  }

  var homeCardsAt = 0;
  // Who uses this phone (one account can pair phones for friends and family).
  // Asked on every launch until filled in; "Later" skips it this time only.
  var profileAsking = false, profileSkipped = false;
  async function profileSheet(fromSettings) {
    if (profileAsking || !S.device || !S.token) return;
    // asked on every launch until it's filled in ("Later" only skips this time)
    if (!fromSettings) { if (S.device.nick || profileSkipped) return; }
    profileAsking = true;
    var d = S.device;
    var sh = openSheet('<div class="al-ic info">' + icon('user') + '</div><h3 class="al-title">Who’s listening on this phone?</h3>' +
      '<p class="al-msg">So the hub knows whose phone this is, and can help if something goes wrong.</p>' +
      '<form id="pfForm" class="pf-form" novalidate>' +
        '<label>Nickname<input id="pfNick" maxlength="40" autocomplete="nickname" placeholder="e.g. Ravi" value="' + esc(d.nick || '') + '"></label>' +
        '<label>Email<input id="pfMail" type="email" inputmode="email" maxlength="254" autocomplete="email" placeholder="you@example.com" value="' + esc(d.email || '') + '"></label>' +
        '<div class="msg" id="pfMsg" hidden></div>' +
        '<button class="btn block tap" id="pfGo" type="submit">Save</button>' +
        '<button class="btn plain block tap" id="pfLater" type="button">' + (fromSettings ? 'Cancel' : 'Later') + '</button>' +
      '</form>');
    sh.classList.add('al-sheet', 'pf-sheet');
    if (!fromSettings) sh.classList.add('sticky');
    var obs = new MutationObserver(function () { if (!document.body.contains(sh)) { profileAsking = false; obs.disconnect(); } });
    obs.observe(document.body, { childList: true, subtree: true });
    $('#pfLater', sh).onclick = function () { if (!fromSettings) profileSkipped = true; closeSheet(true); };
    $('#pfForm', sh).onsubmit = async function (e) {
      e.preventDefault();
      var nick = $('#pfNick', sh).value.trim(), mail = $('#pfMail', sh).value.trim(), msg = $('#pfMsg', sh), go = $('#pfGo', sh);
      function err(t) { msg.hidden = false; msg.className = 'msg err'; msg.textContent = t; }
      if (nick.length < 2) { err('Please enter a nickname (at least 2 letters).'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) { err('That email doesn’t look right.'); return; }
      go.disabled = true; go.innerHTML = '<span class="spin-sm"></span> Saving…';
      try {
        var r = await api('/me/profile', { method: 'PUT', body: { nick: nick, email: mail } });
        S.device.nick = r.data.nick; S.device.email = r.data.email; await META.set('device', S.device);
        closeSheet(true); toast('Thanks, ' + r.data.nick + '!'); if (S.tab === 'settings') renderTab(false);
      } catch (x) { go.disabled = false; go.textContent = 'Save'; err(x.message || 'Couldn’t save. Try again.'); }
    };
  }
  function navbar(title, right) {
    return '<div class="navbar"><span>' + esc(title) + '</span></div>' +
      '<div class="large-title"><div class="lt-left"><button class="menu-btn tap" data-act="menu" aria-label="Menu">' + icon('menu') + '</button><h1>' + esc(title) + '</h1></div>' + (right || '') + '</div>';
  }
  function hubDot() { return '<span class="lt-right"><span class="hp-slot">' + HP.pill() + '</span><span class="status-dot ' + netClass() + '"><span>' + netLabel() + '</span></span></span>'; }

  // Top of Home: connecting animation, an offline card, or song downloads
  function netStrip() {
    if (S.net === 'connecting') return '<div class="net-strip" id="netStrip"><span class="net-wave"><i></i><i></i><i></i><i></i><i></i></span><b>Connecting to your hub…</b></div>';
    if (S.net === 'off') {
      return '<div class="banner net-off" id="netStrip">' + icon('plane', 'ic') + '<div style="flex:1"><b>Offline mode</b><span>Using songs on this phone. You stay paired with the hub.</span></div><button class="btn gray tap net-retry" data-act="goonline">Go online</button></div>';
    }
    if (S.net === 'link') {
      return '<div class="banner net-off link-banner" id="netStrip">' + icon('sync', 'ic') + '<div style="flex:1"><b>Link this phone · ' + esc(S.linkCode || '') + '</b><span>Sign in on onibeats.in → Get the app → Link a phone, and enter this code to sync your account.</span></div><button class="btn gray tap net-retry" data-act="linkinfo">How</button></div>';
    }
    if (S.net === 'none' || S.net === 'hub') {
      // one quiet line, not a card: saved songs keep playing either way
      var none = S.net === 'none', back = !none && S.away && S.away.backAt && new Date(S.away.backAt) > Date.now() ? new Date(S.away.backAt) : null;
      var sub = back ? 'Back ' + back.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'Saved songs play';
      return '<div class="banner net-off net-mini" id="netStrip">' + icon(none ? 'plane' : 'cloudOff', 'ic') + '<b>' + (none ? 'No internet' : 'Hub offline') + '</b><span>· ' + esc(sub) + '</span>' +
        '<button class="net-mini-retry tap" data-act="reconnect" aria-label="Retry">' + icon('sync') + '</button></div>';
    }
    var d = dlBanner();
    return d ? d.replace('<div class="banner', '<div id="netStrip" class="banner') : '<div id="netStrip" hidden></div>';
  }

  function dlBanner() {
    var p = DL.progress();
    if (!p.total || p.ready === p.total) return '';
    if (!S.hubOnline) return '';
    if (!p.paused && !p.error && !DL.isRunning()) return '';
    var pct = p.totalBytes ? p.doneBytes / p.totalBytes * 100 : 0;
    if (p.paused || p.error) {
      return '<div class="banner">' + icon(S.hubOnline ? 'alert' : 'cloudOff', 'ic') + '<div style="flex:1"><b>Downloads paused</b><span>' + esc(p.error || (p.total - p.ready) + ' songs still to download') + '</span></div><button class="btn gray tap" style="height:34px;padding:0 12px;font-size:14px" data-act="resume">Resume</button></div>';
    }
    return '<div class="banner dl">' + icon('download', 'ic') + '<div style="flex:1"><b>Saving songs</b><span id="dlLabel">' + p.ready + ' of ' + p.total + ' songs saved</span><div class="bar"><i id="dlBar" style="width:' + pct + '%"></i></div></div></div>';
  }

  // Sketch theme: the painted scene, a brush greeting, the hub badge and a few falling petals
  function washiHero() {
    return '<div class="navbar"><span>' + esc(greeting()) + '</span></div>' +
      '<header class="w-hero"><div class="w-hero-art"></div><button class="menu-btn w-menu tap" data-act="menu" aria-label="Menu">' + icon('menu') + '</button>' +
      '<i class="w-petal"></i><i class="w-petal"></i><i class="w-petal"></i><i class="w-petal"></i><i class="w-petal"></i>' +
      '<h1 class="w-greet">' + esc(greeting()) + '</h1><i class="w-brush"></i>' +
      '<span class="hp-slot">' + HP.pill('washi') + '</span><span class="w-badge' + (S.net === 'hub' || S.net === 'none' || S.net === 'off' ? ' off' : '') + (S.net === 'connecting' ? ' wait' : '') + '"><i></i>' + netLabel() + '</span></header>';
  }
  function greeting() { var h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

  // ---- Home ----
  function pageHome() {
    var ready = readyTracks();
    var stations = radioStations().slice(0, 8);
    var recent = (Player.recent || []).map(function (u) { return S.tracks.get(u); }).filter(canPlay).slice(0, 10);
    var added = sortedTracks().filter(canPlay).slice(0, 12);
    var html = (isWashi() ? washiHero() : navbar(greeting(), hubDot())) + netStrip();
    if (!homeCardsAt) homeCardsAt = Date.now();
    html += '<div class="section-head" style="padding-top:2px"><h2>Play &amp; create</h2></div><div class="pc-row" style="--pcd:-' + Math.min(2000, Date.now() - homeCardsAt) + 'ms">' +
      '<button class="pc-card pc-beat tap" data-act="beat"><span class="pc-ic">' + icon('game') + '</span><b>ONI Beat</b><small>Your songs as a rhythm game</small><i class="bc-n n1"></i><i class="bc-n n2"></i><i class="bc-n n3"></i></button>' +
      '<button class="pc-card pc-studio tap" data-act="studio"><span class="pc-ic">' + icon('piano') + '</span><b>ONI Studio</b><small>Piano, drums, record layers</small><i class="pc-keys"><i></i><i></i><i></i><i></i><i></i></i></button>' +
      '<button class="pc-card pc-mixer tap" data-act="mixer"><span class="pc-ic">' + icon('mixer') + '</span><b>ONI Mixer</b><small>Two decks · scratch · auto-mix · record</small><i class="pc-discs"><i></i><i></i></i></button></div>';
    if (!S.tracks.size) {
      return html + '<div class="empty">' + icon('music') + '<b>No songs yet</b>' + (S.linkCode ? (ytNative() ? 'Find any song in <b>Search</b>: it downloads straight to this phone. Link your account to get your library too.' : 'Link your account to get your songs (Settings → Link to your account).') : 'When the hub is online, your songs will download here.') + '</div>';
    }
    // ---- For you ----
    var all = radioStations(), byKey = {};
    all.forEach(function (x) { byKey[x.key] = x; });
    var tz = taste(), mixes = [];
    var addMix = function (key, label) { var st = byKey[key]; if (st && st.count >= 2 && !mixes.some(function (m) { return m.key === key; })) mixes.push(Object.assign({}, st, { label: label })); };
    tz.combos.slice(0, 2).forEach(function (c) { var p = c.split('|'); addMix(c, 'Your ' + p[0] + ' ' + p[1] + ' mix'); });
    tz.langs.slice(0, 2).forEach(function (l) { addMix(l + '|all', 'Your ' + l + ' mix'); });
    tz.moods.slice(0, 1).forEach(function (m) { addMix('all|' + m, m + ' for you'); });
    if (!mixes.length) all.slice(0, 3).forEach(function (st) { addMix(st.key, st.label); });
    if (mixes.length) {
      html += '<div class="section" data-s="mix"><div class="section-head"><h2>Made for you</h2></div><div class="hscroll">' + mixes.slice(0, 5).map(function (m, mi) {
        var c = MOOD_COLORS[m.mood || 'Mixed'] || MOOD_COLORS.Mixed;
        return '<button class="station-tile mix-tile m' + (mi % 2) + ' tap" data-station="' + esc(m.key) + '" style="background:linear-gradient(135deg,' + c[0] + ',' + c[1] + ')">' + icon('wave', 'ic') +
          '<span class="mix-kicker">MIX</span><b>' + esc(m.label) + '</b><span>' + m.count + ' songs · picked for you</span></button>';
      }).join('') + '</div></div>';
    }
    var seedUid = (Player.recent || []).filter(function (u) { return canPlay(S.tracks.get(u)); })[0];
    var seedT = seedUid && S.tracks.get(seedUid);
    if (seedT) {
      var because = recommend(seedT, { count: 10, noRandom: true }).filter(function (r) { return r.score > 0; });
      if (because.length >= 2) html += '<div class="section" data-s="because"><div class="section-head"><h2 class="because">Because you listened to <em>' + esc(seedT.title.slice(0, 40)) + '</em></h2></div><div class="hscroll">' +
        because.map(function (r) { return trackTile(r.t, true, r.why); }).join('') + '</div></div>';
    }
    if (recent.length) html += '<div class="section" data-s="recent"><div class="section-head"><h2>Recently played</h2></div><div class="hscroll">' + recent.map(function (t) { return trackTile(t, true); }).join('') + '</div></div>';
    var most = ready.filter(function (t) { return (t.plays || 0) >= 2; }).sort(function (a, b) { return (b.plays || 0) - (a.plays || 0); }).slice(0, 10);
    if (most.length >= 3) html += '<div class="section" data-s="top"><div class="section-head"><h2>Your top songs</h2></div><div class="hscroll">' + most.map(function (t) { return trackTile(t, true, t.plays + ' plays'); }).join('') + '</div></div>';
    if (stations.length) {
      html += '<div class="section" data-s="stations"><div class="section-head"><h2>Stations</h2><button data-go="radio">See all</button></div><div class="hscroll">' +
        stations.map(stationTile).join('') + '</div></div>';
    }
    var reels = sortedTracks().filter(function (t) { return isReel(t) && canPlay(t); }).slice(0, 12);
    if (reels.length) html += '<div class="section" data-s="reels"><div class="section-head"><h2>Reels</h2><button data-go="reels">See all</button></div><div class="hscroll">' + reels.map(function (t) { return trackTile(t); }).join('') + '</div></div>';
    if (added.length) html += '<div class="section" data-s="added"><div class="section-head"><h2>Recently added</h2><button data-go="library">See all</button></div><div class="hscroll">' + added.map(function (t) { return trackTile(t); }).join('') + '</div></div>';
    var cutoff = Date.now() - 14 * 864e5;
    var redisc = ready.filter(function (t) { return (t.fav || (t.plays || 0) >= 3) && t.lastPlayed && t.lastPlayed < cutoff; }).slice(0, 10);
    if (redisc.length >= 2) html += '<div class="section" data-s="redisc"><div class="section-head"><h2>Rediscover</h2></div><div class="hscroll">' + redisc.map(function (t) { return trackTile(t, true, 'Last played ' + ago(t.lastPlayed)); }).join('') + '</div></div>';
    var cols = collections();
    if (cols.length) html += '<div class="section" data-s="coll"><div class="section-head"><h2>Collections</h2></div><div class="hscroll">' + cols.map(function (c) {
      return '<button class="tile tap" data-coll="' + esc(c.name) + '"><div class="tile-art" style="background-image:' + artCss(c.tracks[0]) + '"></div><b>' + esc(c.name) + '</b><span>' + c.tracks.length + ' songs</span></button>';
    }).join('') + '</div></div>';
    if (S.playlists.length) html += '<div class="section" data-s="pls"><div class="section-head"><h2>Your playlists</h2></div><div class="hscroll">' + S.playlists.map(function (pl) {
      var first = pl.uids.map(function (u) { return S.tracks.get(u); }).filter(Boolean)[0];
      return '<button class="tile tap" data-pl="' + pl.id + '"><div class="tile-art pl-art" style="background-image:url(' + (first ? artUrl(first) : defaultArt(null)) + ')"></div><b>' + esc(pl.name) + '</b><span>' + pl.uids.length + ' songs</span></button>';
    }).join('') + '</div></div>';
    if (!ready.length) html += '<div class="empty">' + icon('download') + '<b>Downloading your songs</b>They’ll appear here as they finish.</div>';
    return html;
  }
  function trackTile(t, single, why) {
    return '<button class="tile tap" ' + (single ? 'data-playone' : 'data-play') + '="' + t.uid + '"><div class="tile-art" style="background-image:' + artCss(t) + '"></div><b>' + esc(t.title) + '</b><span' + (why ? ' class="why"' : '') + '>' + esc(why || t.artist || '') + '</span></button>';
  }
  function stationTile(st) {
    var c = MOOD_COLORS[st.mood || 'Mixed'] || MOOD_COLORS.Mixed;
    return '<button class="station-tile tap" data-station="' + esc(st.key) + '" style="background:linear-gradient(135deg,' + c[0] + ',' + c[1] + ')">' + icon('radio', 'ic') +
      '<b>' + esc(st.label) + '</b><span>' + st.count + ' songs</span></button>';
  }

  function isReel(t) { return t.category === 'reels' || t.categoryName === 'Reels' || /^(ig|fb):/.test(t.youtubeId || ''); }

  // ---- Library ----
  function pageLibrary() {
    var all = sortedTracks().filter(function (t) { return !t.removed || t.status === 'ready'; });
    var langs = ['All'];
    all.forEach(function (t) { var l = t.language || 'Other'; if (langs.indexOf(l) === -1) langs.push(l); });
    if (all.some(isReel)) langs.splice(1, 0, 'Reels'); // its own section, right after All
    var q = S.libQuery.trim().toLowerCase();
    var list = all.filter(function (t) {
      if (S.libFilter === 'fav' && !t.fav) return false;
      if (S.libFilter === 'dl' && t.status === 'online') return false; // Saved: on this phone (or being saved)
      if (S.libLang === 'Reels') { if (!isReel(t)) return false; }
      else if (S.libLang !== 'All' && (t.language || 'Other') !== S.libLang) return false;
      if (q && (t.title + ' ' + (t.artist || '') + ' ' + (t.categoryName || '')).toLowerCase().indexOf(q) === -1) {
        // Remember a line but not the name? Search the lyrics too
        var plain = q.length >= 4 && t.lyrics && (t.lyrics.plain || '');
        var at = plain ? plain.toLowerCase().indexOf(q) : -1;
        if (at === -1) return false;
        var ls = plain.lastIndexOf('\n', at) + 1, le = plain.indexOf('\n', at);
        t._lyricHit = plain.slice(ls, le === -1 ? undefined : le).trim().slice(0, 80);
        return true;
      }
      t._lyricHit = null;
      return true;
    });
    var SORTS = { recent: 'Recently added', plays: 'Most played', az: 'A–Z', artist: 'Artist' };
    if (S.libSort === 'plays') list.sort(function (a, b) { return (b.plays || 0) - (a.plays || 0); });
    else if (S.libSort === 'az') list.sort(function (a, b) { return a.title.localeCompare(b.title); });
    else if (S.libSort === 'artist') list.sort(function (a, b) { return (a.artist || '').localeCompare(b.artist || '') || a.title.localeCompare(b.title); });
    var segIdx = { all: 0, pl: 1, fav: 2, dl: 3 }[S.libFilter];
    var html = navbar('Library', S.sel
        ? '<button class="nav-done tap" data-act="seldone">Done</button>'
        : '<span class="nav-btns"><button class="nav-add tap" data-act="selstart" aria-label="Select songs">' + icon('check') + '</button><button class="nav-add tap" data-act="import" aria-label="Add songs from phone">' + icon('plus') + '</button></span>') +
      '<button class="up-strip tap" id="upStrip" data-act="uploads" hidden></button>' +
      '<div class="search">' + icon('search') + '<input id="libSearch" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Songs, artists, lyrics" value="' + esc(S.libQuery) + '" enterkeyhint="search"></div>' +
      '<div class="seg" id="libSeg"><span class="seg-pill" style="width:calc((100% - 4px)/4);transform:translateX(' + (segIdx * 100) + '%)"></span>' +
        '<button data-filter="all" class="' + (segIdx === 0 ? 'on' : '') + '">Songs</button><button data-filter="pl" class="' + (segIdx === 1 ? 'on' : '') + '">Playlists</button><button data-filter="fav" class="' + (segIdx === 2 ? 'on' : '') + '">Liked</button><button data-filter="dl" class="' + (segIdx === 3 ? 'on' : '') + '">Saved</button></div>';
    if (S.libFilter === 'pl') return html + playlistsHtml();
    html += (langs.length > 2 ? '<div class="chips">' + langs.map(function (l) { return '<button class="chip' + (l === S.libLang ? ' on' : '') + '" data-lang="' + esc(l) + '">' + esc(l) + '</button>'; }).join('') + '</div>' : '');
    if (S.libFilter !== 'pl' && list.length > 1) html += '<div class="sort-row"><button class="sort-btn tap" data-act="sort">' + icon('list') + ' ' + SORTS[S.libSort] + ' ' + icon('down') + '</button><span>' + list.length + ' songs · long-press a song for more</span></div>';
    if (S.libFilter === 'all') html += '<button class="import-row tap" data-act="import"><span class="ic-box" style="background:var(--blue)">' + icon('folder') + '</span><span class="label"><b>Add songs from this phone</b><small>MP3, M4A, FLAC, WAV… play offline like any song</small></span>' + icon('right', 'chev') + '</button>';
    if (!list.length) {
      return html + '<div class="empty">' + icon(S.libFilter === 'fav' ? 'heart' : 'music') + '<b>' + (S.libFilter === 'fav' ? 'No favourites yet' : q ? 'No matches' : S.libFilter === 'dl' ? 'All songs are saved' : 'No songs yet') + '</b>' +
        (S.libFilter === 'fav' ? 'Tap the heart in the player to save songs here.' : '') + '</div>';
    }
    return html + '<div id="songList">' + list.slice(0, 400).map(function (t, i) { return songRow(t, i); }).join('') + '</div>';
  }
  function songRow(t, i) {
    var side = '';
    if (t.status === 'ready') side = t.fav ? '<span style="color:var(--accent)">' + icon('heart') + '</span>' : '';
    else if (t.status === 'online') side = '<span class="cloud-ic' + (canStream(t) ? '' : ' off') + '" title="On the hub">' + icon(canStream(t) ? 'cloud' : 'cloudOff') + '</span>';
    else if (t.status === 'downloading' || t.status === 'pending' || t.status === 'paused') {
      side = '<svg class="mini-ring" viewBox="0 0 22 22" data-ring="' + t.uid + '"><circle class="t" cx="11" cy="11" r="9"/><circle class="b" cx="11" cy="11" r="9" stroke-dasharray="56.5" stroke-dashoffset="' + (56.5 * (1 - (t.progress || 0))) + '"/></svg>';
    } else if (t.status === 'error') side = '<span style="color:var(--red)" title="' + esc(t.error || '') + '">' + icon('alert') + '</span>';
    if (t._lyricHit && S.libQuery.trim()) return songRow(Object.assign({}, t, { _lyricHit: null, artist: '“' + t._lyricHit + '”' }), i).replace('<span>', '<span class="why">');
    var uj = typeof UP !== 'undefined' && UP.find(t.uid);
    if (uj && UP.active().indexOf(uj) !== -1) side = '<svg class="mini-ring up" viewBox="0 0 22 22" data-upring="' + t.uid + '"><circle class="t" cx="11" cy="11" r="9"/><circle class="b" cx="11" cy="11" r="9" stroke-dasharray="56.5" stroke-dashoffset="' + (56.5 * (1 - (uj.size ? uj.sent / uj.size : 0))) + '"/></svg>';
    var sub = (t.artist || 'Unknown') + (t.source === 'local' ? ' · from phone' : '') + (t.removed ? ' · not on hub' : '') + (t.trimStart || t.trimEnd ? ' · trimmed' : '');
    return '<button class="song' + (!canPlay(t) && !S.sel ? ' unavailable' : '') + (S.sel && S.sel.has(t.uid) ? ' sel' : '') + '" data-play="' + t.uid + '" style="animation-delay:' + Math.min(i, 14) * 25 + 'ms">' +
      '<div class="song-art" style="background-image:' + artCss(t) + '"><div class="eq"><i></i><i></i><i></i></div></div>' +
      '<div class="song-meta"><b>' + esc(t.title) + '</b><span>' + esc(sub) + '</span></div>' +
      '<div class="song-side">' + side + '</div></button>';
  }

  // ---- Radio (local stations) ----
  function radioStations() {
    var map = new Map();
    function add(key, language, mood, label) {
      if (!map.has(key)) map.set(key, { key: key, language: language, mood: mood, label: label, count: 0 });
      map.get(key).count++;
    }
    readyTracks().forEach(function (t) {
      var l = t.language || 'Other', m = t.mood || 'Mixed';
      if (m !== 'Mixed') add(l + '|' + m, l, m, l + ' · ' + m);
      add(l + '|all', l, null, l + ' Mix');
      if (m !== 'Mixed') add('all|' + m, null, m, m);
    });
    return Array.from(map.values()).sort(function (a, b) { return (a.mood ? 0 : 1) - (b.mood ? 0 : 1) || b.count - a.count; });
  }
  function pageRadio() {
    var ri = { mine: 0, live: 1, dial: 2 }[S.radioMode];
    var seg = '<div class="seg" id="radioSeg"><span class="seg-pill" style="width:calc((100% - 4px)/3);transform:translateX(' + (ri * 100) + '%)"></span>' +
      '<button data-radio="mine" class="' + (ri === 0 ? 'on' : '') + '">My stations</button><button data-radio="live" class="' + (ri === 1 ? 'on' : '') + '">Live FM</button><button data-radio="dial" class="' + (ri === 2 ? 'on' : '') + '">FM Dial</button></div>';
    if (S.radioMode === 'live') return navbar('Radio', hubDot()) + seg + pageLive();
    if (S.radioMode === 'dial') return navbar('Radio', hubDot()) + seg + pageDial();
    
    var st = radioStations();
    var html = navbar('Radio', '<span class="sub">Offline</span>') + seg;
    if (!st.length) return html + '<div class="empty">' + icon('radio') + '<b>No stations yet</b>Stations appear once songs are saved on this device.</div>';
    var cur = Player.station;
    return html + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:0 16px">' +
      st.map(function (s) {
        var c = MOOD_COLORS[s.mood || 'Mixed'] || MOOD_COLORS.Mixed;
        var on = cur && cur.key === s.key;
        return '<button class="station-tile tap" data-station="' + esc(s.key) + '" style="flex:none;height:120px;background:linear-gradient(135deg,' + c[0] + ',' + c[1] + ');' + (on ? 'box-shadow:0 0 0 3px #fff' : '') + '">' + icon(on ? 'wave' : 'radio', 'ic') +
          '<b>' + esc(s.label) + '</b><span>' + s.count + ' songs' + (on ? ' · playing' : '') + '</span></button>';
      }).join('') + '</div>' +
      '<p class="group-foot" style="padding:14px 20px">Stations play endlessly from songs saved on this device, matched by language and mood.</p>';
  }

  // ---- Settings ----
  function pageSettings() {
    var p = DL.progress();
    var dev = S.device || {};
    var bytes = savedTracks().reduce(function (n, t) { return n + (t.fileSize || 0); }, 0);
    var picks = S.prefs ? ((S.prefs.languages.length ? S.prefs.languages.join(', ') : 'All languages') + ' · ' + (S.prefs.categories.length ? S.prefs.categories.join(', ') : 'All categories')) : '';
    function row(ic, color, label, value, act, extra) {
      return '<button class="row tap-row" ' + (act ? 'data-act="' + act + '"' : 'disabled') + '><span class="ic-box" style="background:' + color + '">' + icon(ic) + '</span><span class="label">' + label + (extra ? '<small>' + esc(extra) + '</small>' : '') + '</span>' +
        (value ? '<span class="value">' + esc(value) + '</span>' : '') + (act ? icon('right', 'chev') : '') + '</button>';
    }
    return navbar('Settings') +
      '<div class="group-title">Hub</div><div class="group">' +
        row('plane', S.offlineMode ? 'var(--orange)' : '#636366', 'Offline mode', S.offlineMode ? 'On' : 'Off', 'offlinemode', S.offlineMode ? 'Not using the hub. You stay paired; turn off to reconnect' : 'Stop using the hub for now, without unpairing') +
        row(S.hubOnline ? 'cloud' : 'cloudOff', S.hubOnline ? 'var(--green)' : 'var(--orange)', S.hubOnline ? 'Hub online' : 'Hub offline', '', 'check', 'Last sync ' + ago(lastSyncCache)) +
        row('sync', 'var(--blue)', 'Check for new songs', '', 'check') +
        row('wave', '#bf5af2', 'Autoplay similar songs', S.autoplay ? 'On' : 'Off', 'autoplay', 'When a list ends, keep playing songs like the last one') +
        row('moon', '#5e5ce6', 'Auto-stop long listening', S.autoStopH ? 'After ' + S.autoStopH + ' h' : 'Off', 'autostop', 'Pauses music after hours of non-stop playing (e.g. if you fall asleep)') +
        (function () { var n = unpostedSongs().length; return n ? row('upload', 'var(--blue)', 'Upload my phone songs', n + ' not on the hub', 'pushlocal', 'Songs added on this phone. You can upload 5 a day') : ''; })() +
        row('heart', 'var(--accent)', 'Sync likes & playlists', S.ops.length ? S.ops.length + ' pending' : 'Up to date', 'libsync', 'Last synced ' + ago(S.libSyncedAt) + ' · shared with the website') +
      '</div>' +
      '<div class="group-title">Sound</div><div class="group">' +
        row(HP.route.headphones ? 'headphones' : 'eq', '#ff9f0a', 'Sound', Sound.label(), 'sound', HP.route.headphones ? 'Now playing through ' + HP.name() + ' · remembered for them' : 'Bass boost, hip-hop, classical and more. Remembered per headphone') +
        row('mixer', '#0a84ff', 'ONI Mixer', '', 'mixer', 'Two decks: scratch, sync, auto-mix and record') +
      '</div>' +
      '<div class="group-title">Your account</div><div class="group">' +
        row('user', 'var(--blue)', 'Who uses this phone', (S.device && S.device.nick) || 'Not set', 'profile', (S.device && S.device.email) || 'Your nickname and email, for the hub') +
        row('sync', 'var(--green)', 'Backup & restore', '', 'backup', 'Settings, Studio songs and scores, kept on your account for a new phone') +
      '</div>' +
      '<div class="group-title">This device</div><div class="group">' +
        (S.linkCode ? row('sync', 'var(--accent)', 'Link to your account', S.linkCode, 'linkinfo', 'Not linked yet: enter this code on onibeats.in → Get the app → Link a phone') :
        row('phone', '#636366', esc(dev.name || 'This device'), (dev.owner || '') + (dev.isAdmin ? ' · Admin' : ''), null, dev.status === 'approved' ? 'Paired to the account ' + (dev.owner || '') + (dev.isAdmin ? ' (admin: can change any cover and remove songs)' : '') : 'Waiting for approval')) +
        row('music', 'var(--accent)', 'Your picks', '', 'picks', picks) +
      '</div>' +
      '<div class="group-title">Storage</div><div class="group">' +
        row('storage', '#5e5ce6', 'Saved on this phone', p.ready + ' · ' + fmtSize(bytes), null) +
        row('download', 'var(--accent)', 'Save songs automatically', { off: 'Off', liked: 'Liked songs', all: 'All songs' }[S.saveMode || 'off'], 'savemode', 'Everything else streams from the hub') +
        (p.total > p.ready ? row('download', 'var(--accent)', DL.isPaused() ? 'Resume downloads' : 'Downloading…', (p.total - p.ready) + ' left', 'resume') : '') +
        (Array.from(S.tracks.values()).some(function (t) { return t.status === 'error'; }) ? row('alert', 'var(--red)', 'Retry failed downloads', '', 'retry') : '') +
        row('check', 'var(--green)', 'Verify downloads', '', 'verify', 'Re-download anything missing') +
      '</div>' +
      '<div class="group-title">Look</div><div class="group">' +
        row('wave', '#c0392b', 'Theme', isWashi() ? 'Sakura sketch' : 'Midnight', 'theme') +
        (NotifyStyle.supported() ? row('image', '#8e44ad', 'Lock screen controls', NotifyStyle.label() === 'Off' ? 'Off' : 'On', 'notifystyle', 'Frosted-glass music controls when the phone is locked') : '') +
        (isNativeApp() ? row('shield', '#636366', 'Permissions', '', 'perms', 'Notifications, battery, storage') : '') +
      '</div>' +
      '<div class="group-title">Help us improve</div><div class="group">' +
        row('alert', 'var(--orange)', 'Report a bug or idea', '', 'report', 'Something broken, or something you wish it did') +
        row('list', '#5e5ce6', 'Your reports', FB.queue.length ? FB.queue.length + ' waiting to send' : FB.openCount ? FB.openCount + ' open' : '', 'reports') +
      '</div>' +
      '<div class="group-title">About</div><div class="group">' +
        (isNativeApp()
          ? row('info', '#636366', 'App version', (S.deviceInfo && S.deviceInfo.appVersion ? 'Android ' + S.deviceInfo.appVersion + ' · ' : '') + 'screens ' + APP_VERSION + (apkUpdateAvailable() ? ' → Android ' + S.hubInfo.latestApk + ' available' : ''), apkUpdateAvailable() ? 'apkupdate' : null)
          : row('info', '#636366', 'App version', APP_VERSION + (S.hubInfo && cmpVer(S.hubInfo.latestApp, APP_VERSION) > 0 ? ' → ' + S.hubInfo.latestApp + ' available' : ''), S.hubInfo && cmpVer(S.hubInfo.latestApp, APP_VERSION) > 0 ? 'update' : null)) +
      '</div>' +
      '<div class="group" style="margin-top:22px"><button class="row no-ic tap-row danger" data-act="unpair"><span class="label">Unpair this phone<small>Signs out of the hub and removes its songs from this phone</small></span></button></div>' +
      '<p class="group-foot">Disconnecting removes this device and all songs saved in the app, including ones added from this phone.</p>' +
      '<div class="group-title">Playing in the background</div><p class="group-foot" style="padding-top:0">Music keeps playing when you leave the app or lock the phone, with controls on the lock screen. If Android stops it, set Chrome’s battery usage to <b>Unrestricted</b> (Settings → Apps → Chrome → Battery).</p>';
  }
  var lastSyncCache = null;

  // ---- Page events ----
  function bindPage(page) {
    page.onclick = async function (e) {
      // A tap outside the search box ends typing, so the page can update now
      if (!e.target.closest('.search')) { var ti = typingIn(page); if (ti) { ti.blur(); renderHeld = false; } }
      if (S.sel && S.tab === 'library') {
        var srow = e.target.closest('.song[data-play]');
        if (srow) { toggleSel(srow.dataset.play, srow); return; }
      }
      var xd = e.target.closest('[data-xdismiss]');
      if (xd) { S.extractions = S.extractions.filter(function (x) { return x.youtubeId !== xd.dataset.xdismiss; }); saveExtractions(); renderTab(false); return; }
      var xr = e.target.closest('[data-xretry]');
      if (xr) {
        var fx = S.extractions.filter(function (x) { return x.youtubeId === xr.dataset.xretry; })[0];
        if (fx) {
          haptic();
          S.extractions = S.extractions.filter(function (x) { return x !== fx; });
          var furl = fx.url || (fx.reel ? null : 'https://www.youtube.com/watch?v=' + fx.youtubeId);
          if (!furl) { toast('Paste the reel link again to retry'); renderTab(false); return; }
          if (fx.job || fx.nativeJob || !S.hubOnline) extractToPhone({ url: furl, key: fx.youtubeId, title: fx.title, reel: fx.reel });
          else extractSong({ url: furl, id: fx.youtubeId, title: fx.title, reel: fx.reel }, null);
        }
        return;
      }
      var rqb = e.target.closest('[data-rq]');
      if (rqb) {
        var rqv = recentSearches()[+rqb.dataset.rq], sbox = $('#srch');
        if (rqv && sbox) { haptic(); sbox.value = rqv; sbox.dispatchEvent(new Event('input', { bubbles: true })); clearTimeout(sbox._yt); if (canFind()) searchYouTube(rqv); }
        return;
      }
      if (e.target.closest('[data-act="rqclear"]')) { try { localStorage.removeItem('oni_recent_q'); } catch (er) {} refreshSearchResults(); return; }
      var go = e.target.closest('[data-go]');
      if (go) { if (go.dataset.go === 'reels') { S.libFilter = 'all'; S.libLang = 'Reels'; goTab('library'); } else goTab(go.dataset.go); return; }
      var one = e.target.closest('[data-playone]');
      if (one) {
        var t1 = S.tracks.get(one.dataset.playone);
        if (canPlay(t1)) { haptic(); Player.playList([t1.uid], 0, true); } else if (t1) toast('Not saved on this phone. Connect to the hub to play it'); // then autoplay continues with similar songs
        return;
      }
      var play = e.target.closest('[data-play]');
      if (play) {
        var t = S.tracks.get(play.dataset.play);
        if (!t) return;
        if (!canPlay(t)) { toast(t.status === 'error' ? (t.error || 'Download failed') : !S.hubOnline ? 'Not saved on this phone. Connect to the hub to play it' : 'Getting ready to stream… try again in a moment'); if (S.hubOnline && !S.streamKey) refreshStreamKey(); return; }
        haptic();
        var list = S.tab === 'library' ? $$('#songList [data-play]').map(function (b) { return b.dataset.play; }) : readyTracks().map(function (x) { return x.uid; });
        list = list.filter(function (u) { return canPlay(S.tracks.get(u)); });
        Player.playList(list, Math.max(0, list.indexOf(t.uid)), true);
        return;
      }
      var stEl = e.target.closest('[data-station]');
      if (stEl) { haptic(); var st = radioStations().filter(function (s) { return s.key === stEl.dataset.station; })[0]; if (st) Player.startStation(st); renderTab(false); return; }
      var chip = e.target.closest('[data-lang]');
      if (chip) { S.libLang = chip.dataset.lang; renderTab(false); return; }
      var seg = e.target.closest('[data-filter]');
      if (seg) {
        S.libFilter = seg.dataset.filter;
        var idx = { all: 0, pl: 1, fav: 2, dl: 3 }[S.libFilter];
        var pill = $('.seg-pill', page); if (pill) pill.style.transform = 'translateX(' + idx * 100 + '%)';
        $$('[data-filter]', page).forEach(function (b) { b.classList.toggle('on', b === seg); });
        setTimeout(function () { renderTab(false); }, 180);
        return;
      }
      var coll = e.target.closest('[data-coll]');
      if (coll) { openCollection(coll.dataset.coll); return; }
      var plEl = e.target.closest('[data-pl]');
      if (plEl) { openPlaylist(plEl.dataset.pl); return; }
      var rm = e.target.closest('[data-radio]');
      if (rm) {
        S.radioMode = rm.dataset.radio;
        var rp = $('#radioSeg .seg-pill', page); if (rp) rp.style.transform = 'translateX(' + ({ mine: 0, live: 1, dial: 2 }[S.radioMode] * 100) + '%)';
        setTimeout(function () { renderTab(false); }, 180);
        return;
      }
      var ll = e.target.closest('[data-livelang]');
      if (ll) { S.liveLang = ll.dataset.livelang; S.liveStations = null; loadLive(); return; }
      var live = e.target.closest('[data-live]');
      if (live) {
        haptic();
        var llist = live.dataset.famous ? (S.famous || []) : (S.liveStations || []);
        var stn = llist[+live.dataset.live];
        if (stn) Player.playLive(stn, llist);
        return;
      }
      var ex = e.target.closest('[data-extract]');
      if (ex) { var yr = (S.ytResults || [])[+ex.dataset.extract]; if (yr) { if (S.hubOnline) extractSong(yr, ex); else extractToPhone({ url: yr.url, key: yr.id, title: yr.title, artist: yr.channel }); } return; }
      var act = e.target.closest('[data-act]');
      if (!act) return;
      var a = act.dataset.act;
      if (a === 'paste') { pasteLink(); return; }
      if (a === 'import') { importFromPhone(); return; }
      if (a === 'uploads') { uploadsSheet(); return; }
      if (a === 'sort') {
        var opts = [['recent', 'Recently added'], ['plays', 'Most played'], ['az', 'A–Z'], ['artist', 'Artist']];
        var sh = openSheet('<h3>Sort songs</h3><div class="group" style="margin:12px 0 0">' + opts.map(function (o) {
          return '<button class="row no-ic tap-row" data-sort="' + o[0] + '"><span class="label">' + o[1] + '</span>' + (S.libSort === o[0] ? '<span style="color:var(--accent)">' + icon('check') + '</span>' : '') + '</button>';
        }).join('') + '</div>');
        sh.onclick = function (ev) { var b = ev.target.closest('[data-sort]'); if (!b) return; S.libSort = b.dataset.sort; META.set('libSort', S.libSort); closeSheet(); renderTab(false); };
        return;
      }
      if (a === 'theme') { themeSheet(); return; }
      if (a === 'perms') { nativeStartupPermissions(true); return; }
      if (a === 'report') { reportSheet(); return; }
      if (a === 'reports') { myReportsSheet(); return; }
      if (a === 'autostop') { autoStopSheet(); return; }
      if (a === 'sound') { Sound.sheet(); return; }
      if (a === 'backup') { Backup.sheet(); return; }
      if (a === 'profile') { profileSheet(true); return; }
      if (a === 'notifystyle') { NotifyStyle.sheet(); return; }
      if (a === 'linkinfo') { linkSheet2(); return; }
      if (a === 'autoplay') { S.autoplay = !S.autoplay; META.set('autoplay', S.autoplay); toast(S.autoplay ? 'Autoplay on' : 'Autoplay off'); renderTab(false); return; }
      if (a === 'newpl') { newPlaylist(); return; }
      if (a === 'identify') { identifySheet(); return; }
      if (a === 'livereload') { S.liveStations = null; loadLive(); return; }
      if (a === 'savemode') { saveModeSheet(); return; }
      if (a === 'resume') { DL.start(); toast('Resuming downloads'); renderTab(false); }
      else if (a === 'menu') { Drawer.show(); }
      else if (a === 'beat') { Beat.open(); }
      else if (a === 'studio') { Studio.open(); }
      else if (a === 'mixer') { Mixer.open(); }
      else if (a === 'selstart') { startSelect(null); }
      else if (a === 'seldone') { endSelect(); }
      else if (a === 'reconnect') { haptic(); setNet('connecting'); S.lastCheck = 0; checkHub({ quiet: true }).then(function () { if (S.net !== 'online') toast(S.net === 'none' ? 'Still no internet' : 'The hub still isn’t answering'); }); }
      else if (a === 'retry') { DL.retryErrors(); toast('Retrying'); }
      else if (a === 'check') { toast('Checking the hub…'); checkHub({ quiet: false }); }
      else if (a === 'pushlocal') { offerPush(true); }
      else if (a === 'libsync') { if (!S.hubOnline) toast('Connect to the hub to sync'); else { toast('Syncing your library…'); libSync({ quiet: false }); } }
      else if (a === 'update') applyAppUpdate();
      else if (a === 'apkupdate') downloadApk();
      else if (a === 'verify') verifyDownloads();
      else if (a === 'picks') editPicks();
      else if (a === 'unpair') confirmUnpair();
      else if (a === 'offlinemode' || a === 'goonline') setOfflineMode(a === 'goonline' ? false : !S.offlineMode);
    };
    if (S.tab === 'radio' && S.radioMode === 'dial') bindDial(page);
    page.oncontextmenu = function (e) {
      var row = e.target.closest('[data-play], [data-playone]');
      if (!row) return;
      var t = S.tracks.get(row.dataset.play || row.dataset.playone);
      if (!t) return;
      e.preventDefault(); haptic(); moreSheet(t);
    };
    var sq = $('#srch', page);
    if (sq) {
      sq.oninput = function () {
        S.searchQuery = sq.value;
        clearTimeout(sq._t);
        sq._t = setTimeout(function () { refreshSearchResults(); }, 250);
        clearTimeout(sq._yt);
        if (canFind() && sq.value.trim().length >= 3) sq._yt = setTimeout(function () { searchYouTube(sq.value); }, 900);
      };
      sq.onkeydown = function (e) { if (e.key === 'Enter') { clearTimeout(sq._yt); sq.blur(); if (canFind()) searchYouTube(sq.value); } };
    }
    var search = $('#libSearch', page);
    if (search) {
      search.oninput = function () {
        S.libQuery = search.value;
        clearTimeout(search._t);
        search._t = setTimeout(function () { refreshLibraryBelowSearch(page); }, 220);
      };
    }
  }

  // Update the library list under the search box without rebuilding the box
  // itself, so the keyboard (and holding backspace) keeps working while typing
  function refreshLibraryBelowSearch(page) {
    var box = $('#libSearch', page);
    if (!box || S.tab !== 'library') { renderTab(false); return; }
    var oldWrap = box.closest('.search');
    var tmp = document.createElement('div');
    tmp.innerHTML = pageLibrary();
    var nb = $('#libSearch', tmp), newWrap = nb && nb.closest('.search');
    if (!newWrap || newWrap.parentNode !== tmp || oldWrap.parentNode !== page) { renderTab(false); return; }
    var y = page.scrollTop;
    while (oldWrap.nextSibling) page.removeChild(oldWrap.nextSibling);
    while (newWrap.nextSibling) page.appendChild(newWrap.nextSibling);
    page.scrollTop = y;
    bindPage(page);
    Player.markPlaying();
  }

  // ------------------------------------------------------------------------
  // App log: what went wrong on this phone, sent to the hub in small batches
  // (read on the hub with: npm run applog). Errors, native/plugin failures,
  // and in the Android app the keyboard events of text boxes.
  // ------------------------------------------------------------------------
  var LOG = { buf: [], t0: Date.now(), timer: null, sending: false };
  try { LOG.buf = JSON.parse(localStorage.getItem('oni_log_buf') || '[]').slice(-300); } catch (e) {}
  function keepLog() { try { localStorage.setItem('oni_log_buf', JSON.stringify(LOG.buf.slice(-300))); } catch (e) {} }
  function applog(kind, data) {
    try {
      LOG.buf.push({ t: new Date().toISOString(), k: kind, tab: S.tab, d: data });
      if (LOG.buf.length > 600) LOG.buf.splice(0, LOG.buf.length - 600);
      if (kind !== 'key') keepLog(); // kept until the hub has it, even offline or across restarts
      clearTimeout(LOG.timer); LOG.timer = setTimeout(flushLog, kind === 'error' ? 1500 : 4000);
    } catch (e) {}
  }
  async function flushLog() {
    if (LOG.sending || !LOG.buf.length || !S.token || !S.hubOnline) return;
    LOG.sending = true;
    var out = LOG.buf.splice(0, 300); keepLog();
    var di = S.deviceInfo;
    try {
      await api('/diag/log', { method: 'POST', timeout: 15000, body: { app: APP_VERSION, apk: di && di.appVersion, ua: navigator.userAgent, phone: di ? (di.maker + ' ' + di.model + ' · Android ' + di.release + ' · ' + di.ramMb + ' MB') : null, ev: out } });
    } catch (e) { LOG.buf = out.concat(LOG.buf).slice(-600); keepLog(); }
    LOG.sending = false;
    if (LOG.buf.length) { clearTimeout(LOG.timer); LOG.timer = setTimeout(flushLog, 5000); }
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) flushLog(); });
  (function keyLog() {
    // keyboard events only when switched on (localStorage oni_keylog=1): they include what's typed
    if (!/ONIMusicApp\//.test(navigator.userAgent)) return;
    try { if (localStorage.getItem('oni_keylog') !== '1') return; } catch (e) { return; }
    function rec(e) {
      var el = e.target; if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') || el.type === 'password') return;
      applog('key', [Date.now() - LOG.t0, e.type, el.id || el.tagName, e.inputType || '', e.data == null ? null : String(e.data).slice(0, 40), e.key || '', e.keyCode || 0, !!e.isComposing, String(el.value).slice(0, 60)]);
    }
    ['focus', 'blur', 'keydown', 'beforeinput', 'input', 'compositionstart', 'compositionend'].forEach(function (t) { document.addEventListener(t, rec, true); });
  })();

  // Android app: offer the newer APK when the hub has one (once per version)
  function apkUpdateAvailable() { var d = S.deviceInfo, h = S.hubInfo; return !!(isNativeApp() && d && d.appVersion && h && h.latestApk && cmpVer(h.latestApk, d.appVersion) > 0); }
  function downloadApk() {
    var h = S.hubInfo; if (!h || !h.latestApk) return;
    var url = new URL('/apk/ONI-Music.apk?v=' + encodeURIComponent(h.latestApk), location.href).href;
    var oni = nativePlugin('OniNative');
    toast('Downloading ONI Music ' + h.latestApk + '…');
    if (oni) oni.openExternal({ url: url }).catch(function () { location.href = url; }); else location.href = url;
  }
  // Start-up popups take turns: the app update goes first, then the rest
  // (e.g. "who's listening"). afterUpdateCheck runs fn once the update
  // question is settled: no update, or its popup has been shown.
  var updGate = { open: false, waiting: [] };
  function updateCheckDone() { if (updGate.open) return; updGate.open = true; var w = updGate.waiting; updGate.waiting = []; w.forEach(function (fn) { try { fn(); } catch (e) {} }); }
  function afterUpdateCheck(fn) { if (updGate.open) fn(); else updGate.waiting.push(fn); }
  if (!isNativeApp()) updGate.open = true; // Lite has no app to update
  setTimeout(updateCheckDone, 90000); // never hold the others back for long
  function checkApkUpdate() {
    var d = S.deviceInfo, h = S.hubInfo;
    // wait for a quiet moment: not while music plays or another sheet is open
    if (apkUpdateAvailable() && (!audio.paused || $('.sheet'))) { clearTimeout(checkApkUpdate.wait); checkApkUpdate.wait = setTimeout(checkApkUpdate, updGate.open ? 30000 : 4000); return; }
    if (!isNativeApp() || !d || !d.appVersion || !h || !h.latestApk) { if (isNativeApp() && !checkApkUpdate.tries) { checkApkUpdate.tries = 1; setTimeout(checkApkUpdate, 15000); } else updateCheckDone(); return; }
    if (cmpVer(h.latestApk, d.appVersion) <= 0) { updateCheckDone(); return; }
    // asked again on every launch until the phone is updated
    var key = 'oni_apk_offer_' + h.latestApk;
    try { if (sessionStorage.getItem(key)) { updateCheckDone(); return; } } catch (e) {}
    whenNoAlert(function () {
      if ($('.sheet')) { setTimeout(checkApkUpdate, 3000); return; }
      try { sessionStorage.setItem(key, '1'); } catch (e) {}
      setTimeout(updateCheckDone, 300); // the next popup waits for this one to close (whenNoAlert)
      var url = new URL('/apk/ONI-Music.apk?v=' + encodeURIComponent(h.latestApk), location.href).href;
      alertSheet({ sticky: true, tone: 'info', icon: 'download', title: 'ONI Music ' + h.latestApk + ' is ready', message: 'You have ' + d.appVersion + '. ' + (h.apkNotes || 'The new version has fixes and improvements.'), detail: 'About ' + (h.apkSizeMb || 35) + ' MB. Open the file when it’s done and tap Install. Your songs and settings stay. You can also do this later from Settings → App version.', action: { label: 'Download update', run: downloadApk } });
    });
  }

  // Every search box gets a clear (×) button that shows when there's text
  function addSearchClear(root) {
    $$('.search', root).forEach(function (w) {
      var input = w.querySelector('input');
      if (!input || w.querySelector('.s-clear') || input.dataset.noclear != null) return;
      if (!input.placeholder) input.placeholder = ' ';
      var b = document.createElement('button');
      b.type = 'button'; b.className = 's-clear tap'; b.setAttribute('aria-label', 'Clear');
      b.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="currentColor"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4" stroke="var(--bg, #fff)" stroke-width="1.9" stroke-linecap="round"/></svg>';
      b.addEventListener('pointerdown', function (e) { e.preventDefault(); }); // keep the keyboard open
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var inp = w.querySelector('input'); if (!inp) return;
        inp.value = '';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.focus();
      });
      w.appendChild(b);
    });
  }
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) if (muts[i].addedNodes.length) { addSearchClear(document); return; }
  }).observe(document.documentElement, { childList: true, subtree: true });

  async function verifyDownloads() {
    toast('Checking your downloads…');
    var cache = await caches.open(MEDIA_CACHE);
    var missing = 0;
    for (var t of S.tracks.values()) {
      if (t.status !== 'ready') continue;
      if (!(await cache.match('/app/media/' + t.uid))) { t.status = 'pending'; t.progress = 0; await saveTrack(t); missing++; }
    }
    toast(missing ? missing + ' songs were missing — re-downloading' : 'All downloads are intact');
    if (missing) DL.start();
    renderTab(false);
  }

  async function editPicks() {
    if (!S.hubOnline) { toast('Connect to the hub to change your picks'); return; }
    var sheet = openSheet('<h3>Your picks</h3><p class="sub">Songs in these languages and categories are kept on this device.</p><div id="pickBody"><div class="skel" style="height:120px;border-radius:12px"></div></div>');
    var cat;
    try { cat = (await api('/me/catalog')).data; } catch (e) { $('#pickBody', sheet).innerHTML = '<p class="sub">' + esc(e.message) + '</p>'; return; }
    var langs = {}, cats = {};
    cat.combos.forEach(function (c) { langs[c.language] = (langs[c.language] || 0) + c.count; cats[c.category] = (cats[c.category] || 0) + c.count; });
    var sel = { languages: S.prefs.languages.slice(), categories: S.prefs.categories.slice() };
    function chips(obj, key) {
      return Object.keys(obj).sort(function (a, b) { return obj[b] - obj[a]; }).map(function (k) {
        return '<button class="pick' + (sel[key].indexOf(k) !== -1 ? ' on' : '') + '" data-k="' + key + '" data-v="' + esc(k) + '">' + esc(k) + ' <small>' + obj[k] + '</small></button>';
      }).join('');
    }
    $('#pickBody', sheet).innerHTML =
      '<div class="group-title" style="padding-left:0">Languages</div><div class="pick-chips" style="padding:0">' + chips(langs, 'languages') + '</div>' +
      '<div class="group-title" style="padding-left:0">Categories</div><div class="pick-chips" style="padding:0">' + chips(cats, 'categories') + '</div>' +
      '<button class="btn block tap" id="pickSave" style="margin-top:22px">Save &amp; sync</button>';
    $('#pickBody', sheet).onclick = async function (e) {
      var b = e.target.closest('.pick');
      if (b) {
        var arr = sel[b.dataset.k], i = arr.indexOf(b.dataset.v);
        if (i === -1) arr.push(b.dataset.v); else arr.splice(i, 1);
        b.classList.toggle('on', i === -1);
        return;
      }
      if (e.target.closest('#pickSave')) {
        var btn = $('#pickSave', sheet);
        btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Saving…';
        try {
          var r = await api('/me/prefs', { method: 'PUT', body: { prefs: sel } });
          S.prefs = r.data.prefs; await META.set('prefs', S.prefs);
          closeSheet();
          await META.del('manifestEtag');
          checkHub({ quiet: false });
        } catch (err) { btn.disabled = false; btn.textContent = 'Save & sync'; toast(err.message); }
      }
    };
  }

  async function setOfflineMode(on) {
    S.offlineMode = !!on;
    await META.set('offlineMode', S.offlineMode);
    haptic();
    if (on) {
      DL.pause();
      setHubOnline(false); setNet('off');
      toast('Offline mode on. You’re still paired');
    } else {
      setNet('connecting');
      toast('Connecting to your hub…');
      S.lastCheck = 0;
      await checkHub({ quiet: true });
      if (S.hubOnline) { DL.start(); toast('Back online'); }
    }
    renderTab(false);
  }
  function confirmUnpair() {
    var sheet = openSheet('<h3>Unpair this phone?</h3><p class="sub">This signs out of the hub. All ' + savedTracks().length + ' saved songs will be deleted from this phone, and you’ll need a new code to pair again.</p>' +
      '<p class="hint" style="text-align:left;margin:-4px 0 14px">Just want to stop using the hub for a while? Use <b>Offline mode</b> instead: you stay paired and keep your songs.</p>' +
      '<button class="btn block tap" id="unpairOff">Use Offline mode instead</button>' +
      '<button class="btn danger block tap" id="unpairGo" style="margin-top:10px">Unpair &amp; delete songs</button><button class="btn plain block tap" id="unpairNo">Cancel</button>');
    $('#unpairNo', sheet).onclick = function () { closeSheet(); };
    $('#unpairOff', sheet).onclick = function () { closeSheet(); setOfflineMode(true); };
    $('#unpairGo', sheet).onclick = async function () {
      this.disabled = true; this.innerHTML = '<span class="spin"></span> Removing…';
      DL.pause(); Player.stop();
      if (S.token && S.hubOnline) { try { await api('/me/unpair', { method: 'POST' }); } catch (e) {} }
      await caches.delete(MEDIA_CACHE);
      indexedDB.deleteDatabase('oni-app');
      location.reload();
    };
  }

  // ------------------------------------------------------------------------
  // Search tab: your library + YouTube via the hub + identify + paste link
  // ------------------------------------------------------------------------
  function pageSearch() {
    var html = navbar('Search', hubDot()) +
      '<div class="search">' + icon('search') + '<input id="srch" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Songs, artists, YouTube" value="' + esc(S.searchQuery) + '" enterkeyhint="search" autocomplete="off"></div>';
    html += '<div class="quick">' +
      '<button class="quick-btn tap" data-act="identify"><span class="q-ic" style="background:linear-gradient(135deg,#ff375f,#bf5af2)">' + icon('mic') + '</span><b>Identify a song</b><span>Hear something? Name it</span></button>' +
      '<button class="quick-btn tap" data-act="paste"><span class="q-ic" style="background:linear-gradient(135deg,#0a84ff,#30b0c7)">' + icon('link') + '</span><b>Paste a link</b><span>Add a YouTube song</span></button>' +
    '</div>';
    if (!S.hubOnline) html += ytNative() ? '<div class="banner">' + icon('cloudOff', 'ic') + '<div><b>Hub offline</b><span>Songs you find are saved to this phone.</span></div></div>' : '<div class="banner">' + icon('cloudOff', 'ic') + '<div><b>Hub offline</b><span>Searching your phone only. Finding new songs needs the hub.</span></div></div>';
    html += extractionsHtml();
    html += '<div id="srchResults">' + searchResultsHtml() + '</div>';
    return html;
  }

  function searchResultsHtml() {
    var q = S.searchQuery.trim().toLowerCase();
    if (!q) {
      var rq = recentSearches();
      if (rq.length) return '<div class="section-head" style="padding-top:14px"><h2 style="font-size:19px">Recent searches</h2><button class="see-all tap" data-act="rqclear">Clear</button></div>' +
        '<div class="chips rq-chips">' + rq.map(function (x, i) { return '<button class="chip tap" data-rq="' + i + '" style="animation-delay:' + i * 35 + 'ms">' + icon('search') + esc(x) + '</button>'; }).join('') + '</div>';
      return '<div class="empty" style="padding-top:30px">' + icon('search') + '<b>Find any song</b>' +
        (canFind() ? 'Search your phone and YouTube. Tap Extract to add a song. It downloads here by itself.' : 'Search the songs on your phone.') + '</div>';
    }
    var mine = sortedTracks().filter(function (t) {
      return canPlay(t) && (t.title + ' ' + (t.artist || '') + ' ' + (t.categoryName || '')).toLowerCase().indexOf(q) !== -1;
    }).slice(0, 20);
    var html = '';
    if (mine.length) html += '<div class="section-head" style="padding-top:10px"><h2 style="font-size:19px">On your phone</h2></div>' + mine.map(function (t, i) { return songRow(t, i); }).join('');
    if (canFind()) {
      html += '<div class="section-head" style="padding-top:18px"><h2 style="font-size:19px">On YouTube</h2></div>';
      if (S.ytLoading) html += new Array(4).join('<div class="yt-row"><div class="yt-thumb skel"></div><div style="flex:1"><div class="skel" style="height:14px;border-radius:6px;width:80%"></div><div class="skel" style="height:11px;border-radius:6px;width:45%;margin-top:8px"></div></div></div>');
      else if (S.ytError) html += '<p class="group-foot" style="padding:4px 20px">' + esc(S.ytError) + '</p>';
      else if (S.ytResults && S.ytResults.length) html += S.ytResults.map(ytRow).join('');
      else if (S.ytResults) html += '<p class="group-foot" style="padding:4px 20px">No matches on YouTube.</p>';
      else html += '<p class="group-foot" style="padding:4px 20px">Keep typing, or press search.</p>';
    } else if (!mine.length) {
      html += '<div class="empty">' + icon('cloudOff') + '<b>Not on your phone</b>Connect to the hub to search YouTube.</div>';
    }
    return html;
  }
  function refreshSearchResults() { var box = $('#srchResults'); if (box) box.innerHTML = searchResultsHtml(); Player.markPlaying(); }

  function ytRow(r, i) {
    var pending = S.extractions.filter(function (x) { return x.youtubeId === r.id && x.state !== 'failed' && x.state !== 'done'; })[0];
    var onPhone = Array.from(S.tracks.values()).some(function (t) { return t.youtubeId === r.id && t.status === 'ready'; });
    var btn = onPhone ? '<span class="yt-state on">' + icon('check') + ' On phone</span>'
      : pending ? '<span class="yt-state">' + (pending.state === 'ready' ? icon('download') + ' Saving' : '<span class="spin-sm"></span> Getting') + '</span>'
      : '<button class="yt-btn tap" data-extract="' + i + '">' + (r.trackId ? 'Add' : S.hubOnline ? 'Extract' : 'Save') + '</button>';
    return '<div class="yt-row" style="animation-delay:' + Math.min(i, 8) * 40 + 'ms">' +
      '<div class="yt-thumb" style="background-image:url(' + esc(r.thumbnail) + ')">' + (r.duration ? '<span>' + fmtTime(r.duration) + '</span>' : '') + '</div>' +
      '<div class="yt-meta"><b>' + esc(r.title) + '</b><span>' + esc(r.channel || '') + (r.trackId ? ' · on the hub' : '') + '</span></div>' + btn + '</div>';
  }

  // ---- Language + mood from the title/artist: the same rules as the hub ----
  var TAG_SCRIPTS = [[/[ఀ-౿]/, 'Telugu'], [/[஀-௿]/, 'Tamil'], [/[ഀ-ൿ]/, 'Malayalam'], [/[ಀ-೿]/, 'Kannada'], [/[਀-੿]/, 'Punjabi'], [/[ঀ-৿]/, 'Bengali'], [/[ऀ-ॿ]/, 'Hindi'], [/[가-힯ᄀ-ᇿ]/, 'Korean'], [/[぀-ヿ]/, 'Japanese']];
  var TAG_LANG = [
    ['Telugu', /\b(telugu|tollywood|saregama telugu|aditya music|mango music|lahari telugu|sony music telugu|t-series telugu|tseries telugu)\b/i],
    ['Tamil', /\b(tamil|kollywood|think music|sony music south|saregama tamil|t-series tamil|u1 records|kadhal)\b/i],
    ['Malayalam', /\b(malayalam|mollywood|muzik247|satyam audios|goodwill entertainments)\b/i],
    ['Kannada', /\b(kannada|sandalwood|anand audio|lahari music|pvr audio)\b/i],
    ['Punjabi', /\b(punjabi|speed records|white hill music|desi melodies|geet mp3)\b/i],
    ['Bengali', /\b(bengali|bangla|svf music|amara muzik)\b/i],
    ['Marathi', /\b(marathi|everest marathi|zee music marathi)\b/i],
    ['Hindi', /\b(hindi|bollywood|t-series|tseries|zee music|sony music india|yrf|saregama music|tips official|venus|bhojpuri|arijit|atif aslam)\b/i],
    ['Korean', /\b(k-?pop|korean|hybe|smtown|jyp|yg entertainment|bts|blackpink|stray kids|twice|newjeans)\b/i],
    ['Japanese', /\b(j-?pop|japanese|anime|opening|ending|ost|lisa|yoasobi|aimer|kenshi yonezu)\b/i],
    ['Spanish', /\b(reggaeton|latino|spanish|en español)\b/i],
  ];
  var TAG_MOOD = [
    ['Devotional', /\b(bhakti|devotional|bhajan|aarti|mantra|stotram|stotra|kirtan|kirthan|god|shiva|krishna|ganesh|hanuman|allah|qawwali|gospel|worship|ayyappa|venkateswara|annamacharya)\b/i],
    ['Sad', /\b(sad|heartbreak|broken|alone|lonely|cry|crying|tears|pain|miss you|judaai|bewafa|dard|emotional|breakup)\b/i],
    ['Party', /\b(remix|dj|party|dance|club|edm|mashup|bass ?boosted|item song|kuthu|mass|dappu|bhangra|banger)\b/i],
    ['Chill', /\b(lo-?fi|chill|slowed|reverb|acoustic|unplugged|piano|relax|sleep|study|calm|instrumental|ambient|soft)\b/i],
    ['Energetic', /\b(workout|gym|motivation(al)?|epic|fight|battle|war|power|rise|anthem|rock|metal|phonk|trap|free fire|valorant|pubg|bgmi)\b/i],
    ['Romantic', /\b(love|romantic|romance|prema|prem|pyaar|pyar|ishq|dil|mohabbat|kadhal|kaadhal|sanam|jaanu|valentine|kiss|heart|darling|chedugudu)\b/i],
  ];
  function tagSong(t) {
    var text = [t.title, t.artist, t.categoryName].filter(Boolean).join(' | '), lang = null, mood = null, i;
    for (i = 0; i < TAG_SCRIPTS.length && !lang; i++) if (TAG_SCRIPTS[i][0].test(text)) lang = TAG_SCRIPTS[i][1];
    for (i = 0; i < TAG_LANG.length && !lang; i++) if (TAG_LANG[i][1].test(text)) lang = TAG_LANG[i][0];
    if (!lang) lang = /^[\x00-\x7F‘-‟–—À-ÿ]*$/.test(text) ? 'English' : 'Other';
    for (i = 0; i < TAG_MOOD.length && !mood; i++) if (TAG_MOOD[i][1].test(text)) mood = TAG_MOOD[i][0];
    t.language = lang; t.mood = mood || 'Mixed'; t.autoTagged = true;
    return t;
  }

  // ---- Loudness on the phone (Android app 1.4+): quiet songs are brought up
  // to the same level as hub songs, with the same meter and limiter ----
  var LOUD_TARGET = -10, LOUD_QUIET = -12.5;
  async function phoneLevel(o, path, force) {
    if (!nativeHas('OniNative', 'ffRun')) return { path: path };
    try {
      var m = await o.ffRun({ args: ['-hide_banner', '-nostats', '-i', path, '-map', '0:a:0', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'] });
      var out = String(m.out || ''), sum = out.slice(out.lastIndexOf('Summary:'));
      var im = /I:\s*(-?[\d.]+)\s*LUFS/.exec(sum);
      if (!im) return { path: path };
      var I = parseFloat(im[1]);
      if (!(I > -60) || I >= (force ? LOUD_TARGET - 1.5 : LOUD_QUIET)) return { path: path, lufs: I };
      var gain = Math.min(30, LOUD_TARGET - I);
      var lv = path.replace(/\.[^.\/]+$/, '') + '_lv.m4a';
      var r = await o.ffRun({ args: ['-hide_banner', '-nostats', '-y', '-i', path, '-map', '0:a:0', '-af', 'aresample=88200,volume=' + gain.toFixed(2) + 'dB,alimiter=limit=0.79:attack=3:release=60:level=disabled,aresample=44100', '-c:a', 'aac', '-b:a', '192k', lv] });
      if (r.code !== 0) { applog('native', { op: 'level', err: String(r.out || '').slice(-300) }); return { path: path, lufs: I }; }
      applog('native', { op: 'level', from: I, gain: +gain.toFixed(1) });
      return { path: lv, lufs: LOUD_TARGET, before: I, levelled: true, ext: 'm4a' };
    } catch (e) { applog('native', { op: 'level', err: String((e && e.message) || e).slice(0, 300) }); return { path: path }; }
  }

  // ---- Song finder on the phone (Android app: yt-dlp runs on the device) ----
  function nativeHas(plugin, method) {
    var hs = window.Capacitor && window.Capacitor.PluginHeaders;
    if (!hs || !hs.length) return true; // older bridge: trust the plugin object
    return hs.some(function (h) { return h.name === plugin && (h.methods || []).some(function (m) { return m.name === method; }); });
  }
  function ytNative() { var o = isNativeApp() && nativePlugin('OniNative'); return o && o.ytSearch && nativeHas('OniNative', 'ytSearch') ? o : null; }
  function canFind() { return S.hubOnline || !!ytNative(); }
  var ytPrep = null;
  function ytPrepare() {
    var o = ytNative();
    if (!o) return Promise.reject(new Error('Not available'));
    if (!ytPrep) ytPrep = o.ytPrepare().catch(function (e) { ytPrep = null; throw e; });
    return ytPrep;
  }
  // Keep yt-dlp fresh: sites change often, so update about once a week
  function ytWeeklyUpdate() {
    var o = ytNative(); if (!o || !navigator.onLine) return;
    var last = +localStorage.getItem('oni_app_yt_upd') || 0;
    if (Date.now() - last < 7 * 86400000) return;
    ytPrepare().then(function () { return o.ytUpdate(); }).then(function (r) { applog('native', { op: 'ytUpdate', status: r && r.status, version: r && r.version }); localStorage.setItem('oni_app_yt_upd', String(Date.now())); }).catch(function (e) { applog('native', { op: 'ytUpdate', err: String((e && e.message) || e).slice(0, 500) }); });
  }
  function ytFriendly(e) {
    var m = String((e && e.message) || e || '');
    if (/unable to download webpage|timed out|network|resolve host|connection/i.test(m)) return 'No internet connection. Check your data or Wi‑Fi.';
    if (/sign in|login|cookies|private|age/i.test(m)) return 'This one needs a login, so it can’t be fetched on the phone.';
    if (/unavailable|removed|not available/i.test(m)) return 'That video isn’t available.';
    return m.length > 140 ? m.slice(0, 140) + '…' : (m || 'Something went wrong');
  }
  async function nativeSearch(q) {
    await ytPrepare();
    var ts = Date.now();
    var r = await ytNative().ytSearch({ query: q, limit: 12 });
    applog('native', { op: 'ytSearch', ok: true, ms: Date.now() - ts, hub: S.hubOnline });
    var j = JSON.parse(r.json || '{}');
    return (j.entries || []).filter(function (x) { return x && x.id && !/^UC/.test(x.id); }).map(function (x) {
      return { id: x.id, url: 'https://www.youtube.com/watch?v=' + x.id, title: x.title || 'YouTube video', channel: x.channel || x.uploader || '', duration: Math.round(x.duration || 0), thumbnail: 'https://i.ytimg.com/vi/' + x.id + '/mqdefault.jpg' };
    });
  }
  // Before Android 1.3.1 the app ignored the read position, so every 1 MB piece
  // was the start of the file again (songs over 1 MB came out broken)
  function nativeReadOk() { return nativeHas('OniNative', 'readFileFixed'); }
  async function readNativeFile(o, path, size, type) {
    var CH = 1024 * 1024;
    if (size > CH && !nativeReadOk()) { var er = new Error('needs-update'); er.code = 'needs-update'; throw er; }
    var parts = [], off = 0, open = !size;
    while (open || off < size) {
      var c = await o.readFileChunk({ path: path, offset: off, length: CH });
      if (!c.bytes) break;
      if (open && c.bytes < CH) open = false;
      var bin = atob(c.data), u = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      parts.push(u); off += c.bytes;
    }
    var blob = new Blob(parts, { type: type });
    if (size && blob.size !== size) throw new Error('The song didn’t copy completely (' + blob.size + ' of ' + size + ' bytes). Try again');
    return blob;
  }
  // Fetch a song with yt-dlp on the phone and keep it as a phone-only song
  async function nativeExtractToPhone(r) {
    var o = ytNative();
    var key = r.key || r.id;
    var jobId = 'n' + Date.now().toString(36);
    var item = { youtubeId: key, nativeJob: jobId, url: r.url, title: r.title || 'Song', reel: !!r.reel, state: 'extracting', progress: 0, at: Date.now() };
    S.extractions = S.extractions.filter(function (x) { return x.youtubeId !== key; }).concat([item]);
    if (S.tab === 'search') renderTab(false);
    toast('Getting it on this phone…');
    var h = null;
    try {
      h = await o.addListener('ytProgress', function (p) {
        if (p.jobId !== jobId) return;
        item.progress = Math.max(0, Math.min(100, p.progress || 0));
        var el = document.querySelector('[data-njob="' + jobId + '"]');
        if (el) el.textContent = item.progress > 0 ? 'Downloading on this phone… ' + Math.round(item.progress) + '%' : 'Finding the song…';
      });
    } catch (e) {}
    try {
      var prep = await ytPrepare(); var td = Date.now();
      var res = await o.ytDownload({ url: r.url, jobId: jobId });
      applog('native', { op: 'ytDownload', ok: true, ms: Date.now() - td, ext: res.ext, size: res.size, ffmpeg: !!(res.ffmpeg || (prep && prep.ffmpeg)), hub: S.hubOnline });
      var info = {};
      try { info = JSON.parse(String(res.info || '').trim().split('\n')[0]); } catch (e) {}
      var ext = (res.ext || 'm4a').toLowerCase();
      var el2 = document.querySelector('[data-njob="' + jobId + '"]'); if (el2) el2.textContent = 'Checking the volume…';
      var lvl = await phoneLevel(o, res.path);
      if (lvl.levelled) ext = lvl.ext;
      var mime = ext === 'mp3' ? 'audio/mpeg' : ext === 'webm' ? 'audio/webm' : ext === 'opus' ? 'audio/ogg' : 'audio/mp4';
      var blob = await readNativeFile(o, lvl.path, lvl.levelled ? 0 : res.size, mime);
      if (lvl.levelled) o.deleteFile({ path: lvl.path }).catch(function () {});
      if (!blob.size) throw new Error('The song came out empty');
      var sha = await blobSha256(blob);
      var title = (r.reel ? (info.title || info.description || r.title) : (info.track || info.title || r.title)) || 'Song';
      title = String(title).split('\n')[0].slice(0, 120);
      var artist = info.artist || info.creator || info.channel || info.uploader || r.artist || 'Unknown';
      var dur = Math.round(info.duration || 0);
      var dup = findLibraryDuplicate({ sha256: sha, title: title, artist: artist, duration: dur, youtubeId: key });
      if (dup) toast('“' + dup.t.title + '” is already in your library');
      else {
        var uid = 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        var cache = await caches.open(MEDIA_CACHE);
        await cache.put('/app/media/' + uid, new Response(blob, { headers: { 'Content-Type': mime, 'Content-Length': String(blob.size) } }));
        var artReady = false;
        if (res.thumb) {
          try { var tb = await readNativeFile(o, res.thumb, 4 * 1024 * 1024, 'image/jpeg'); if (tb.size > 500) { await cache.put('/app/art/' + uid, new Response(tb, { headers: { 'Content-Type': 'image/jpeg' } })); artReady = true; } } catch (e) {}
        }
        var t = {
          uid: uid, source: 'local', status: 'ready', progress: 1, title: title, artist: artist, album: '',
          category: r.reel ? 'reels' : '', categoryName: r.reel ? 'Reels' : '', youtubeId: key,
          duration: dur, fileSize: blob.size, format: ext, language: 'Other', mood: 'Mixed', loudness: lvl.lufs, levelled: !!lvl.levelled,
          artReady: artReady, fav: false, plays: 0, addedAt: Date.now(), fileName: title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.' + ext, sha256: sha,
        };
        tagSong(t);
        S.tracks.set(uid, t); await saveTrack(t);
        applog('native', { op: 'ytSaved', ext: ext, size: blob.size, reported: res.size, dur: dur, fmt: info.format_id, acodec: info.acodec, container: info.container || info.ext });
        toast('“' + title + '” saved to this phone' + (r.reel ? ' (Reels)' : ''));
      }
      item.state = 'done';
      o.deleteFile({ path: res.path }).catch(function () {});
      if (res.thumb) o.deleteFile({ path: res.thumb }).catch(function () {});
    } catch (e) {
      if (e && e.code === 'needs-update') {
        S.extractions = S.extractions.filter(function (x) { return x !== item; });
        if (h) h.remove();
        applog('native', { op: 'ytDownload', err: 'old APK cannot read files over 1 MB' });
        if (S.hubOnline) { toast('Getting it through the hub…'); return hubExtractToPhone(r); }
        alertSheet({ icon: 'download', tone: 'warn', title: 'Update ONI Music first', message: 'This version of the app can’t save songs on the phone correctly. The update fixes it.', detail: 'Settings → App version → Android update. Or connect to the hub and try again.', action: apkUpdateAvailable() ? { label: 'Download update', run: downloadApk } : null });
        renderTab(false);
        return;
      }
      item.state = 'failed'; item.error = ytFriendly(e);
      applog('native', { op: 'ytDownload', url: r.url, err: String((e && e.message) || e).slice(0, 800) });
      if (S.hubOnline) { // the hub can often still get it (e.g. reels that need a login)
        S.extractions = S.extractions.filter(function (x) { return x !== item; });
        toast('Trying through the hub…');
        if (h) h.remove();
        return hubExtractToPhone(r);
      }
      alertSheet({ icon: 'alert', tone: 'err', title: 'Couldn’t get this song', message: item.error, detail: 'You can try again, or add it through the hub when it’s online.', retry: function () { extractToPhone(r); } });
    }
    if (h) h.remove();
    await saveExtractions();
    renderTab(false);
  }

  // Recent searches: shown as chips when the search box is empty
  function recentSearches() { try { return JSON.parse(localStorage.getItem('oni_recent_q') || '[]'); } catch (e) { return []; } }
  function rememberSearch(q) {
    q = String(q || '').trim(); if (q.length < 2) return;
    var list = recentSearches().filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); });
    list.unshift(q.slice(0, 60));
    try { localStorage.setItem('oni_recent_q', JSON.stringify(list.slice(0, 8))); } catch (e) {}
  }

  var ytSeq = 0;
  async function searchYouTube(q) {
    q = String(q || '').trim();
    if (q.length < 2) return;
    rememberSearch(q);
    var seq = ++ytSeq;
    S.ytLoading = true; S.ytError = ''; refreshSearchResults();
    try {
      var list = null;
      if (ytNative()) { try { list = await nativeSearch(q); } catch (e) { applog('native', { op: 'ytSearch', q: q, err: String((e && e.message) || e).slice(0, 800) }); if (!S.hubOnline) throw new Error(ytFriendly(e)); } }
      if (!list) { var r = await api('/hub/search?q=' + encodeURIComponent(q), { timeout: 40000 }); list = r.data.results || []; }
      if (seq !== ytSeq) return;
      S.ytResults = list;
      // Channel names aren't in the fast search: fill them from YouTube oEmbed
      S.ytResults.forEach(function (res) {
        if (res.channel) return;
        fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(res.url)).then(function (x) { return x.ok ? x.json() : null; })
          .then(function (o) { if (o && o.author_name && seq === ytSeq) { res.channel = o.author_name; refreshSearchResults(); } }).catch(function () {});
      });
    } catch (e) {
      if (seq !== ytSeq) return;
      S.ytResults = null; S.ytError = e.code === 'offline' ? 'Lost the hub connection.' : e.message;
    } finally {
      if (seq === ytSeq) { S.ytLoading = false; refreshSearchResults(); }
    }
  }

  function extractionsHtml() {
    var list = S.extractions.filter(function (x) { return x.state !== 'done' && !(x.state === 'failed' && Date.now() - (x.at || 0) > 86400000); });
    list.forEach(function (x) { x.stale = x.state === 'extracting' && !x.nativeJob && Date.now() - (x.at || 0) > 10 * 60000; });
    if (!list.length) return '';
    return '<div class="group-title">Getting songs</div><div class="group">' + list.map(function (x) {
      var st = x.stale ? '<button class="x-dismiss tap" data-xdismiss="' + esc(x.youtubeId) + '" aria-label="Dismiss">' + icon('x') + '</button>' : x.state === 'extracting' ? '<span class="spin-sm"></span>' : x.state === 'ready' ? icon('download') : x.state === 'failed' ? '<span style="color:var(--red)">' + icon('alert') + '</span><button class="x-dismiss tap" data-xdismiss="' + esc(x.youtubeId) + '" aria-label="Dismiss">' + icon('x') + '</button>' : '';
      var sub = x.state === 'extracting' && x.nativeJob ? '<span data-njob="' + x.nativeJob + '">' + (x.progress > 0 ? 'Downloading on this phone… ' + Math.round(x.progress) + '%' : 'Finding the song…') + '</span>' : x.state === 'extracting' ? (x.job ? 'The hub is getting it for this phone…' : 'The hub is extracting it…') : x.state === 'ready' ? (x.job ? 'Saving to this phone' : 'Adding to your library') : x.state === 'failed' ? (x.error || 'Extraction failed') : '';
      if (x.stale) sub = 'This is taking too long';
      return '<div class="row no-ic"' + (x.state === 'failed' || x.stale ? ' data-xretry="' + esc(x.youtubeId) + '"' : '') + '><span class="label">' + esc(x.title) + '<small>' + sub + (x.state === 'failed' || x.stale ? ' · tap to try again' : '') + '</small></span>' + st + '</div>';
    }).join('') + '</div>';
  }

  async function saveExtractions() { await META.set('extractions', S.extractions.slice(-30)); }

  async function extractSong(r, btn) {
    if (!S.hubOnline) { toast('Connect to the hub to add songs'); return; }
    haptic();
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin-sm"></span>'; }
    try {
      var res = await api('/hub/extract', { method: 'POST', timeout: r.reel ? 120000 : 30000, body: r.reel ? { url: r.url } : {
        url: r.url, youtubeId: r.id, title: r.title, artist: r.channel || '', thumbnail: 'https://i.ytimg.com/vi/' + r.id + '/hqdefault.jpg',
      } });
      var item = { youtubeId: r.id, title: res.data.title || r.title, downloadId: res.data.downloadId || null, state: res.data.state === 'ready' ? 'ready' : 'extracting', at: Date.now(), reel: !!r.reel };
      S.extractions = S.extractions.filter(function (x) { return x.youtubeId !== r.id; }).concat([item]);
      await saveExtractions();
      toast(res.data.already ? 'Already on the hub. Adding it to your phone' : 'Extracting “' + item.title + '”');
      if (item.state === 'ready') syncPinned();
      pollExtractions();
      if (S.tab === 'search') renderTab(false);
    } catch (e) {
      toast(e.message);
      if (btn) { btn.disabled = false; btn.textContent = 'Extract'; }
    }
  }

  // "Save to this phone only": the hub extracts into a temporary file, the
  // phone downloads it as its own song, and the hub deletes its copy
  async function extractToPhone(r) {
    if (ytNative()) { haptic(); return nativeExtractToPhone(r); }
    return hubExtractToPhone(r);
  }
  async function hubExtractToPhone(r) {
    if (!S.hubOnline) { toast('Connect to the hub to get songs'); return; }
    haptic();
    try {
      var res = await api('/hub/extract', { method: 'POST', timeout: 30000, body: { url: r.url, target: 'device' } });
      var item = { youtubeId: r.key, job: res.data.job, title: r.title || 'Song', reel: !!r.reel, state: 'extracting', at: Date.now() };
      S.extractions = S.extractions.filter(function (x) { return x.youtubeId !== r.key; }).concat([item]);
      await saveExtractions();
      toast('Getting it for this phone…');
      pollExtractions();
      if (S.tab === 'search') renderTab(false);
    } catch (e) { toast(e.message); }
  }
  async function finishPhoneJob(x, info) {
    try {
      var res = await api('/hub/extract/' + x.job + '/file', { raw: true, timeout: 120000 });
      if (!res.ok) throw new Error('Download failed');
      var blob = await res.blob();
      var sha = await blobSha256(blob);
      var title = info.title || x.title, artist = info.artist || 'Unknown';
      var dup = findLibraryDuplicate({ sha256: sha, title: title, artist: artist, duration: info.duration || 0, youtubeId: x.youtubeId });
      if (dup) { toast('“' + dup.t.title + '” is already in your library'); }
      else {
        var uid = 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        var cache = await caches.open(MEDIA_CACHE);
        await cache.put('/app/media/' + uid, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(blob.size) } }));
        var artReady = false;
        if (info.hasCover) {
          try { var cr = await api('/hub/extract/' + x.job + '/cover', { raw: true, timeout: 20000 }); if (cr.ok) { await cache.put('/app/art/' + uid, new Response(await cr.blob(), { headers: { 'Content-Type': 'image/jpeg' } })); artReady = true; } } catch (e) {}
        }
        var t = {
          uid: uid, source: 'local', status: 'ready', progress: 1, title: title, artist: artist, album: '',
          category: x.reel ? 'reels' : '', categoryName: x.reel ? 'Reels' : '', youtubeId: x.youtubeId,
          duration: Math.round(info.duration || 0), fileSize: blob.size, format: 'mp3', language: 'Other', mood: 'Mixed', levelled: true,
          artReady: artReady, fav: false, plays: 0, addedAt: Date.now(), fileName: title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.mp3', sha256: sha,
        };
        S.tracks.set(uid, t); await saveTrack(t);
        toast('“' + title + '” saved to this phone' + (x.reel ? ' (Reels)' : ''));
      }
      x.state = 'done';
    } catch (e) {
      x.state = 'failed'; x.error = 'Couldn’t save it to this phone';
    }
    api('/hub/extract/' + x.job, { method: 'DELETE', timeout: 10000 }).catch(function () {});
    await saveExtractions();
    renderTab(false);
  }

  // Watch hub-side extractions; when one finishes, pull it down
  var polling = false;
  async function pollExtractions() {
    if (polling) return;
    polling = true;
    try {
      while (S.extractions.some(function (x) { return x.state === 'extracting'; })) {
        await sleep(1500);
        if (!S.hubOnline || !S.token) continue;
        var finished = false;
        for (var x of S.extractions) {
          if (x.state !== 'extracting') continue;
          if (x.job) {
            try {
              var jr = await api('/hub/extract/' + x.job, { timeout: 10000 });
              if (jr.data.state === 'ready') { x.state = 'ready'; finished = true; finishPhoneJob(x, jr.data); }
              else if (jr.data.state === 'failed') { x.state = 'failed'; x.error = jr.data.error; finished = true; toast(jr.data.error || 'Couldn’t get that song'); }
            } catch (e) { if (e.code === 'not_found') { x.state = 'failed'; x.error = 'It expired. Try again'; finished = true; } }
            continue;
          }
          if (!x.downloadId) continue;
          try {
            var r = await api('/hub/extract/' + x.downloadId, { timeout: 10000 });
            if (r.data.state !== 'extracting') { x.state = r.data.state; finished = true; if (x.state === 'failed') toast('Couldn’t extract “' + x.title + '”'); }
          } catch (e) { if (e.code === 'not_found') { x.state = 'failed'; finished = true; } }
        }
        if (finished) { await saveExtractions(); syncPinned(); if (S.tab === 'search') renderTab(false); }
      }
    } finally { polling = false; }
  }

  // Apply the latest song list without asking (the user just requested it)
  async function syncPinned() {
    try {
      var m = await fetchManifest(false);
      if (m) {
        var d = await applyManifest(m, { removeMissing: false, choices: {} });
        DL.start();
        var coming = d.added.filter(function (t) { var x = S.tracks.get(t.uid); return x && x.status !== 'ready'; });
        if (coming.length) toast(coming.length === 1 ? '“' + coming[0].title + '” is downloading' : coming.length + ' songs downloading');
      }
      markExtractionsDone();
      if (S.tab === 'search' || S.tab === 'home') renderTab(false);
    } catch (e) {}
  }
  function markExtractionsDone() {
    var changed = false;
    S.extractions.forEach(function (x) {
      // Done once the song is in the library (it may stream rather than download)
      if (x.state === 'ready' && !x.job && (x.reel || Array.from(S.tracks.values()).some(function (t) { return t.youtubeId === x.youtubeId; }))) { x.state = 'done'; changed = true; }
    });
    if (changed) saveExtractions();
  }
  DL.on(markExtractionsDone);

  // ---- Paste a link / clipboard ----
  var YT_RE = /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?\S*?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
  // Instagram reels/posts and Facebook reels
  var REEL_RE = /https?:\/\/(?:www\.|m\.)?(?:instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)|facebook\.com\/(?:reel\/(\d+)|share\/r\/([A-Za-z0-9_-]+))|fb\.watch\/([A-Za-z0-9_-]+))[^\s]*/i;
  function matchLink(text) {
    var y = String(text || '').match(YT_RE);
    if (y) return { kind: 'yt', url: y[0], key: y[1] };
    var r = String(text || '').match(REEL_RE);
    if (r) return { kind: 'reel', url: r[0], key: r[1] ? 'ig:' + r[1] : 'fb:' + (r[2] || r[3] || r[4]), site: r[1] ? 'Instagram' : 'Facebook' };
    return null;
  }
  // A reel: no preview is available, so ask where it should go
  function reelSheet(m) {
    var sheet = openSheet('<h3>' + m.site + ' reel</h3><p class="sub">Get its song. Where should it go?</p>' +
      '<div class="yt-row" style="padding:4px 0 16px"><div class="yt-thumb reel-thumb">' + icon('music') + '</div><div class="yt-meta"><b>' + m.site + ' reel</b><span>' + esc(m.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)) + '</span></div></div>' +
      '<button class="btn block tap" id="rlHub">' + icon('cloud') + ' Add to the hub (Reels)</button>' +
      '<p class="hint" style="margin:6px 4px 12px">Everyone on the hub can play it. It streams like any song.</p>' +
      '<button class="btn gray block tap" id="rlPhone">' + icon('phone') + ' Save to this phone only</button>' +
      '<p class="hint" style="margin:6px 4px 12px">Only on this phone, under Reels. Nothing is added to the hub.</p>' +
      '<button class="btn plain block tap" id="rlNo">Cancel</button>');
    if (!S.hubOnline) { $('#rlHub', sheet).hidden = true; $('#rlHub', sheet).nextElementSibling.hidden = true; }
    $('#rlHub', sheet).onclick = function () { closeSheet(); extractSong({ url: m.url, id: m.key, title: m.site + ' reel', reel: true }, null); };
    $('#rlPhone', sheet).onclick = function () { closeSheet(); extractToPhone({ url: m.url, key: m.key, title: m.site + ' reel', reel: true }); };
    $('#rlNo', sheet).onclick = function () { closeSheet(); };
  }
  function linkSheet(link, auto) {
    var lm = matchLink(link);
    if (lm && lm.kind === 'reel') { reelSheet(lm); return; }
    var m = String(link || '').match(YT_RE);
    if (!m) { toast('That isn’t a YouTube or reel link'); return; }
    var id = m[1];
    var url = 'https://www.youtube.com/watch?v=' + id;
    var info = { id: id, url: url, title: 'YouTube video', channel: '', thumbnail: 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' };
    var sheet = openSheet(
      '<h3>' + (auto ? 'Link found in your clipboard' : 'Add this song?') + '</h3>' +
      '<div class="yt-row" style="padding:10px 0 16px"><div class="yt-thumb" style="background-image:url(' + info.thumbnail + ')"></div><div class="yt-meta"><b id="lkTitle">Loading…</b><span id="lkCh"></span></div></div>' +
      '<button class="btn block tap" id="lkGo">' + (auto ? 'Add to the hub in <span id="lkN">3</span>…' : 'Add to the hub') + '</button>' +
      '<button class="btn gray block tap" id="lkPhone" style="margin-top:10px">Save to this phone only</button>' +
      '<button class="btn plain block tap" id="lkNo">Cancel</button>');
    fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url)).then(function (x) { return x.ok ? x.json() : null; }).then(function (o) {
      if (!o) { $('#lkTitle', sheet).textContent = 'YouTube video'; return; }
      info.title = o.title; info.channel = o.author_name;
      $('#lkTitle', sheet).textContent = o.title; $('#lkCh', sheet).textContent = o.author_name;
    }).catch(function () { $('#lkTitle', sheet).textContent = 'YouTube video'; });
    var timer = null;
    var toHub = S.hubOnline;
    if (!toHub) { var gb = $('#lkGo', sheet); gb.innerHTML = auto ? 'Save to this phone in <span id="lkN">3</span>…' : 'Save to this phone'; $('#lkPhone', sheet).hidden = true; }
    function go() { clearInterval(timer); closeSheet(); if (toHub) extractSong(info, null); else extractToPhone({ url: info.url, key: id, title: info.title, artist: info.channel }); }
    $('#lkGo', sheet).onclick = go;
    $('#lkPhone', sheet).onclick = function () { clearInterval(timer); closeSheet(); extractToPhone({ url: info.url, key: id, title: info.title, artist: info.channel }); };
    $('#lkNo', sheet).onclick = function () { clearInterval(timer); closeSheet(); };
    if (auto) {
      var n = 3;
      timer = setInterval(function () { if (!sheet.isConnected) { clearInterval(timer); return; } n--; var el = $('#lkN', sheet); if (n <= 0) go(); else if (el) el.textContent = n; }, 1000);
    }
  }

  async function pasteLink() {
    if (!canFind()) { toast('Connect to the hub to add songs'); return; }
    var text = '';
    try { text = await readClip(); } catch (e) {}
    var lm0 = matchLink(text);
    if (lm0) { try { localStorage.setItem('oni_app_last_clip', lm0.key); } catch (e) {} linkSheet(lm0.url, false); return; }
    var sheet = openSheet('<h3>Paste a link</h3><p class="sub">A YouTube video, or an Instagram / Facebook reel. Long-press the box and tap Paste.</p>' +
      '<div class="search" style="margin:0 0 14px">' + icon('link') + '<input id="lkIn" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="https://youtu.be/… or instagram.com/reel/…" autocomplete="off"></div>' +
      '<button class="btn block tap" id="lkNext">Continue</button>');
    var input = $('#lkIn', sheet);
    setTimeout(function () { input.focus(); }, 400);
    $('#lkNext', sheet).onclick = function () { var v = input.value; closeSheet(); setTimeout(function () { linkSheet(v, false); }, 350); };
    input.addEventListener('paste', function () { setTimeout(function () { if (matchLink(input.value)) $('#lkNext', sheet).click(); }, 0); });
  }

  // Copied a YouTube link in another app? Offer it when the app comes back.
  async function readClip() {
    var o = isNativeApp() && nativePlugin('OniNative');
    if (o && o.readClipboard && nativeHas('OniNative', 'readClipboard')) { var r = await o.readClipboard(); return (r && r.text) || ''; }
    if (!navigator.clipboard || !navigator.clipboard.readText) return '';
    return await navigator.clipboard.readText();
  }
  var clipWait = null;
  async function checkClipboard(tries) {
    if (!canFind() || (!S.token && !ytNative()) || isIOS() || document.hidden) return;
    // A sheet is open (e.g. the first-launch permissions): look once it closes
    if ($('.sheet')) { clearTimeout(clipWait); if ((tries || 0) < 90) clipWait = setTimeout(function () { checkClipboard((tries || 0) + 1); }, 1000); return; }
    try {
      var text;
      var o = isNativeApp() && nativePlugin('OniNative');
      if (o && o.readClipboard && nativeHas('OniNative', 'readClipboard')) text = await readClip();
      else {
        if (!navigator.clipboard || !navigator.clipboard.readText || !navigator.permissions) return;
        var perm = await navigator.permissions.query({ name: 'clipboard-read' });
        if (perm.state !== 'granted') return; // never pop a permission prompt by surprise
        text = await navigator.clipboard.readText();
      }
      var lm = matchLink(text);
      if (!lm || localStorage.getItem('oni_app_last_clip') === lm.key) return;
      localStorage.setItem('oni_app_last_clip', lm.key);
      if (Array.from(S.tracks.values()).some(function (t) { return t.youtubeId === lm.key; })) return;
      linkSheet(lm.url, lm.kind === 'yt');
    } catch (e) {}
  }

  // ---- Identify a song ----
  function identifySheet() {
    var steps = isIOS()
      ? '<li><b>Fastest:</b> open Control Center → tap <b>Music Recognition</b> (Shazam, built in). Not there? Settings → Control Center → add it.</li><li>Or in the <b>Google app</b>: mic → <b>Search a song</b>.</li>'
      : '<li>In the <b>Google app</b> (or the Google search bar): tap the mic → <b>Search a song</b>, and hold the phone near the music.</li>';
    var sheet = openSheet('<h3>Identify a song</h3><p class="sub">Let your phone name it, then come back and add it.</p>' +
      '<ol class="steps">' + steps + '<li>Back here, type the name in <b>Search</b> and tap <b>Extract</b>, or copy its YouTube link and tap <b>Paste a link</b>.</li></ol>' +
      '<div class="msg" id="idMsg" style="margin:6px 0 10px"></div>' +
      (isIOS() || /Android/i.test(navigator.userAgent) ? '<button class="btn block tap" id="idOpen">Open Google app</button>' : '') +
      '<button class="btn plain block tap" id="idSearch">I know the name: search</button>');
    var open = $('#idOpen', sheet);
    if (open) open.onclick = async function () {
      var msg = $('#idMsg', sheet);
      var left = false;
      var mark = function () { left = true; };
      document.addEventListener('visibilitychange', mark); window.addEventListener('blur', mark);
      try {
        if (isIOS()) location.href = 'googleapp://';
        else location.href = 'intent://www.google.com/#Intent;scheme=https;package=com.google.android.googlequicksearchbox;end';
      } catch (e) {}
      await sleep(1600);
      document.removeEventListener('visibilitychange', mark); window.removeEventListener('blur', mark);
      msg.className = 'msg' + (left ? '' : ' err');
      msg.textContent = left ? 'Tap the mic → Search a song, then come back.' : 'Couldn’t open the Google app from here. Open it yourself, as in step 1.';
    };
    $('#idSearch', sheet).onclick = function () { closeSheet(); setTimeout(function () { var i = $('#srch'); if (i) i.focus(); }, 400); };
  }

  // ------------------------------------------------------------------------
  // Live FM (through the hub)
  // ------------------------------------------------------------------------
  var LIVE_LANGS = ['Telugu', 'Hindi', 'Tamil', 'English', 'Malayalam', 'Kannada', 'Punjabi', 'Korean', 'Japanese'];
  function pageLive() {
    if (!S.hubOnline && !navigator.onLine) return '<div class="empty">' + icon('cloudOff') + '<b>Live FM needs the internet</b>Your own stations in “My stations” play offline.</div>';
    if (!S.liveStations && !S.liveLoading && !S.liveError) setTimeout(loadLive, 0);
    var html = '<div class="chips">' + LIVE_LANGS.map(function (l) { return '<button class="chip' + (l === S.liveLang ? ' on' : '') + '" data-livelang="' + l + '">' + l + '</button>'; }).join('') + '</div>';
    if (S.famous && S.famous.length) {
      html += '<div class="section-head" style="padding-top:6px"><h2 style="font-size:19px">Famous frequencies</h2></div><div class="hscroll">' +
        S.famous.map(function (f, i) { return '<button class="fm-chip tap" data-live="' + i + '" data-famous="1"><b>' + f.freq.toFixed(1) + '</b><span>' + esc(f.name.replace(/\s*\d{2,3}[.,]\d\s*(fm|mhz)?/i, ' ').trim().slice(0, 18)) + '</span></button>'; }).join('') + '</div>';
    }
    html += '<div class="section-head" style="padding-top:18px"><h2 style="font-size:19px">' + esc(S.liveLang) + ' stations</h2>' + (S.liveStations || S.liveError ? '<button data-act="livereload">Refresh</button>' : '') + '</div>';
    if (S.liveLoading) {
      html += '<div class="scan"><div class="radar"><i></i><i></i><i></i></div><b>Finding live stations…</b><span>Each one is checked so only working stations appear</span></div>';
    } else if (S.liveError) {
      html += '<div class="empty">' + icon('alert') + '<b>Couldn’t load stations</b>' + esc(S.liveError) + '</div>';
    } else if (S.liveStations && !S.liveStations.length) {
      html += '<div class="empty">' + icon('radio') + '<b>No live stations right now</b>Try another language.</div>';
    } else if (S.liveStations) {
      var cur = Player.current && Player.current.live ? Player.current.uuid : null;
      html += S.liveStations.map(function (st, i) {
        return '<button class="live-row' + (cur === st.uuid ? ' playing' : '') + '" data-live="' + i + '" style="animation-delay:' + Math.min(i, 12) * 30 + 'ms">' +
          '<div class="live-logo">' + (st.favicon ? '<img src="' + esc(st.favicon) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + icon('tower') + '</div>' +
          '<div class="song-meta"><b>' + esc(st.name) + '</b><span>' + esc([st.country, (st.tags || [])[0], st.bitrate ? st.bitrate + 'k' : ''].filter(Boolean).join(' · ')) + '</span></div>' +
          (cur === st.uuid ? '<span class="live-badge">LIVE</span>' : '') + '</button>';
      }).join('');
    }
    return html;
  }

  var liveSeq = 0;
  // Without the hub: the station directory straight from the phone. Only https
  // streams (the app can't play plain http without the hub's relay)
  var RB = ['https://de1.api.radio-browser.info', 'https://de2.api.radio-browser.info', 'https://fi1.api.radio-browser.info'];
  async function rbDirect(lang) {
    var qs = 'hidebroken=true&order=clickcount&reverse=true&limit=150&language=' + encodeURIComponent(lang.toLowerCase());
    for (var i = 0; i < RB.length; i++) {
      try {
        var ctrl = new AbortController(); var tm = setTimeout(function () { ctrl.abort(); }, 9000);
        var r = await fetch(RB[i] + '/json/stations/search?' + qs, { signal: ctrl.signal }); clearTimeout(tm);
        if (!r.ok) continue;
        var seen = {};
        return (await r.json()).filter(function (s) {
          var u = s.url_resolved || s.url || '';
          if (!/^https:\/\//i.test(u) || s.hls || !/mp3|aac|ogg|opus|^$/i.test(s.codec || '')) return false;
          if (seen[u.toLowerCase()]) return false; seen[u.toLowerCase()] = 1; return true;
        }).slice(0, 40).map(function (s) {
          return { uuid: s.stationuuid, name: (s.name || 'Station').trim(), favicon: /^https:/i.test(s.favicon || '') ? s.favicon : '', country: s.country || '', tags: String(s.tags || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 3), bitrate: s.bitrate || 0, codec: s.codec || '', url: s.url_resolved || s.url, direct: true };
        });
      } catch (e) {}
    }
    throw new Error('Couldn’t reach the station directory');
  }
  async function loadLive() {
    if (!S.hubOnline) {
      if (!navigator.onLine) return;
      var dseq = ++liveSeq;
      S.liveLoading = true; S.liveError = '';
      if (S.tab === 'radio') renderTab(false);
      try { var ds = await rbDirect(S.liveLang); if (dseq === liveSeq) S.liveStations = ds; }
      catch (e) { if (dseq === liveSeq) { S.liveStations = null; S.liveError = e.message; } }
      finally { if (dseq === liveSeq) { S.liveLoading = false; if (S.tab === 'radio') renderTab(false); } }
      return;
    }
    var seq = ++liveSeq;
    S.liveLoading = true; S.liveError = '';
    if (S.tab === 'radio') renderTab(false);
    if (!S.famous) api('/hub/famous', { timeout: 40000 }).then(function (r) { S.famous = r.data.stations || []; if (S.tab === 'radio' && S.radioMode === 'live') renderTab(false); }).catch(function () {});
    try {
      var r = await api('/hub/live?language=' + encodeURIComponent(S.liveLang.toLowerCase()), { timeout: 45000 });
      if (seq !== liveSeq) return;
      S.liveStations = r.data.stations || [];
    } catch (e) {
      if (seq !== liveSeq) return;
      S.liveStations = null; S.liveError = e.message;
    } finally {
      if (seq === liveSeq) { S.liveLoading = false; if (S.tab === 'radio') renderTab(false); }
    }
  }

  // ------------------------------------------------------------------------
  // Library sync: likes, playlists and plays, both ways with the hub.
  // Changes are queued on the phone (works offline), pushed in order when the
  // hub is reachable, then the full library is pulled and merged.
  // ------------------------------------------------------------------------
  function isHubTrack(uid) { return !!uid && !/^local-/.test(uid); }
  function queueOp(op, delay) {
    if (op.uid && !isHubTrack(op.uid)) return; // phone-only songs stay local
    op.at = new Date().toISOString();
    S.ops.push(op);
    if (S.ops.length > 5000) S.ops = S.ops.slice(-5000);
    META.set('ops', S.ops);
    scheduleLibSync(delay || 2500);
  }
  var libSyncing = false, libSyncTimer = null;
  function scheduleLibSync(delay) {
    clearTimeout(libSyncTimer);
    libSyncTimer = setTimeout(function () { libSync(); }, delay);
  }
  async function libSync(opts) {
    opts = opts || {};
    if (libSyncing || !S.token || !S.hubOnline || !S.device || S.device.status !== 'approved') return false;
    libSyncing = true;
    try {
      while (S.ops.length) {
        var batch = S.ops.slice(0, 500).map(function (o) {
          var c = Object.assign({}, o);
          if (!c.hubId && c.lid && S.plMap[c.lid]) c.hubId = S.plMap[c.lid];
          return c;
        });
        var result;
        try {
          result = (await api('/sync/push', { method: 'POST', body: { ops: batch }, timeout: 30000 })).data;
        } catch (e) {
          // Partial success: keep what the hub applied, retry the rest later
          if (e.data && typeof e.data.processed === 'number') { applyPushResult(e.data); await saveSyncState(); }
          throw e;
        }
        applyPushResult(result);
        await saveSyncState();
      }
      var st = (await api('/sync/state', { timeout: 20000 })).data;
      mergeLibrary(st);
      S.libSyncedAt = new Date().toISOString();
      await META.set('libSyncedAt', S.libSyncedAt);
      if (!opts.quiet) toast('Library synced');
      if (S.tab === 'library' || S.tab === 'home' || S.tab === 'settings') renderTab(false);
      if (Player.current) Player.updateUI();
      return true;
    } catch (e) {
      if (!opts.quiet) toast(e.message || 'Library sync failed');
      return false;
    } finally {
      libSyncing = false;
    }
  }
  function applyPushResult(r) {
    Object.keys(r.mapped || {}).forEach(function (lid) {
      S.plMap[lid] = r.mapped[lid];
      var pl = S.playlists.filter(function (x) { return x.id === lid; })[0];
      if (pl) pl.hubId = r.mapped[lid];
    });
    S.ops = S.ops.slice(r.processed || 0);
  }
  async function saveSyncState() {
    await META.set('ops', S.ops);
    await META.set('plMap', S.plMap);
    await META.set('playlists', S.playlists);
  }
  function mergeLibrary(st) {
    if (S.ops.length) return; // never overwrite changes that haven't reached the hub
    // Likes: the hub is the truth for hub songs; phone songs keep their own
    var favs = new Set(st.favorites || []);
    S.tracks.forEach(function (t) {
      if (t.source === 'local') return;
      var f = favs.has(t.uid);
      if (!!t.fav !== f) { t.fav = f; saveTrack(t); }
    });
    // Playlists: hub ones win; unsynced local ones are kept; phone-only songs stay
    var byHub = new Map((st.playlists || []).map(function (h) { return [h.hubId, h]; }));
    var next = [];
    S.playlists.forEach(function (pl) {
      if (pl.hubId) {
        var h = byHub.get(pl.hubId);
        if (!h) return; // deleted on the website or another phone
        var phoneOnly = pl.uids.filter(function (u) { return !isHubTrack(u) && h.uids.indexOf(u) === -1; });
        next.push(Object.assign({}, pl, { name: h.name, uids: h.uids.concat(phoneOnly) }));
        byHub.delete(pl.hubId);
      } else next.push(pl);
    });
    byHub.forEach(function (h) { next.push({ id: 'h' + h.hubId, hubId: h.hubId, name: h.name, uids: h.uids, createdAt: Date.parse(h.createdAt) || Date.now() }); });
    S.playlists = next;
    META.set('playlists', S.playlists);
  }

  // ------------------------------------------------------------------------
  // Recommendations: "what should play next", computed on the phone (works
  // offline). Similarity uses the song's tags plus how you actually listen:
  // finished plays, skips, likes, and songs you play back-to-back.
  // ------------------------------------------------------------------------
  var REC = { graph: {}, log: [], saveT: null };
  var MOOD_NEAR = { Romantic: ['Chill', 'Sad'], Sad: ['Romantic', 'Chill'], Chill: ['Romantic', 'Sad', 'Devotional'], Energetic: ['Party'], Party: ['Energetic'], Devotional: ['Chill'], Mixed: [] };
  function normArtist(a) {
    return String(a || '').toLowerCase()
      .replace(/\b(official|vevo|topic|records|music|channel|tv|india|songs?|audio|label)\b/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  function skipRate(t) { var p = t.plays || 0; return p >= 2 ? Math.min(1, (t.skips || 0) / p) : 0; }
  function similarity(a, b) {
    var s = 0, why = [], la = a.language || 'Other', lb = b.language || 'Other';
    if (la === lb) s += 3; else if (la !== 'Other' && lb !== 'Other') s -= 2.5;
    var ma = a.mood || 'Mixed', mb = b.mood || 'Mixed';
    if (ma !== 'Mixed' && ma === mb) { s += 2; why.push([2, la === lb ? la + ' · ' + mb : mb + ' mood']); }
    else if ((MOOD_NEAR[ma] || []).indexOf(mb) !== -1) s += 1;
    var ca = (a.categoryName || '').trim().toLowerCase();
    if (ca && ca === (b.categoryName || '').trim().toLowerCase()) { s += 3; why.push([3, 'From ' + b.categoryName]); }
    var ra = normArtist(a.artist);
    if (ra && ra === normArtist(b.artist)) { s += 2; why.push([2.1, 'Same artist']); }
    if (a.category && a.category === b.category) s += 0.8;
    var g = ((REC.graph[a.uid] || {})[b.uid] || 0) + 0.5 * ((REC.graph[b.uid] || {})[a.uid] || 0);
    if (g) { var gw = Math.min(3, g * 1.2); s += gw; why.push([gw + 0.5, 'You often play these together']); }
    if (b.fav) { s += 1.2; why.push([1.2, 'In your liked songs']); }
    s -= 3 * skipRate(b);
    s += Math.min(1, (b.completes || 0) * 0.2);
    why.sort(function (x, y) { return y[0] - x[0]; });
    return { s: s, why: why.length ? why[0][1] : (la === lb ? la : 'Similar') };
  }
  // Best next songs for a seed song. anchor: a second song to stay near
  // (e.g. the song a radio started from), filter: station rules.
  function recommend(seed, opts) {
    opts = opts || {};
    var exclude = opts.exclude || new Set();
    var recentSet = new Set(REC.log.slice(-15)), olderSet = new Set(REC.log.slice(-45));
    var out = readyTracks().filter(function (t) {
      return t.uid !== seed.uid && !exclude.has(t.uid) && (!opts.filter || opts.filter(t));
    }).map(function (t) {
      var sim = similarity(seed, t);
      var sc = sim.s;
      if (opts.anchor && opts.anchor.uid !== seed.uid) sc += 0.5 * similarity(opts.anchor, t).s;
      if (recentSet.has(t.uid)) sc -= 6; else if (olderSet.has(t.uid)) sc -= 2;
      sc += Math.random() * (opts.noRandom ? 0 : 0.8);
      return { t: t, score: sc, why: sim.why };
    });
    out.sort(function (x, y) { return y.score - x.score; });
    return out.slice(0, opts.count || 10);
  }
  // What you listen to most (recency-weighted), for "For you" mixes
  function taste() {
    var w = { lang: {}, mood: {}, combo: {} }, now = Date.now();
    var add = function (m, k, v) { m[k] = (m[k] || 0) + v; };
    readyTracks().forEach(function (t) {
      var rec = t.lastPlayed ? Math.exp(-(now - t.lastPlayed) / (30 * 864e5)) : 0.25;
      var v = ((t.plays || 0) + (t.completes || 0) * 0.5 + (t.fav ? 3 : 0) - (t.skips || 0) * 1.2) * (0.4 + rec);
      if (v <= 0) return;
      var l = t.language || 'Other', m = t.mood || 'Mixed';
      add(w.lang, l, v);
      if (m !== 'Mixed') { add(w.mood, m, v); add(w.combo, l + '|' + m, v); }
    });
    var top = function (m) { return Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }); };
    return { langs: top(w.lang), moods: top(w.mood), combos: top(w.combo) };
  }
  function saveRec() {
    clearTimeout(REC.saveT);
    REC.saveT = setTimeout(function () { META.set('recGraph', REC.graph); META.set('listenLog', REC.log.slice(-300)); }, 1500);
  }
  // Called when one song gives way to another
  function noteTransition(prev, listened, duration, how, next) {
    if (!prev || prev.live || !S.tracks.get(prev.uid)) return;
    var d = duration || prev.duration || 0;
    var heard = d ? listened / d : 0;
    if (how === 'ended' || heard >= 0.85) prev.completes = (prev.completes || 0) + 1;
    else if (how === 'skip' && listened < Math.min(30, d * 0.25 || 30)) prev.skips = (prev.skips || 0) + 1;
    saveTrack(prev);
    // Learn pairs you enjoy back-to-back (only after a real listen)
    if (next && !next.live && (how === 'ended' || heard >= 0.5)) {
      var row = REC.graph[prev.uid] || (REC.graph[prev.uid] = {});
      row[next.uid] = (row[next.uid] || 0) + 1;
      var keys = Object.keys(row);
      if (keys.length > 25) { keys.sort(function (a, b) { return row[a] - row[b]; }); delete row[keys[0]]; }
      saveRec();
    }
  }

  // ------------------------------------------------------------------------
  // Collections (like the website's Browse shelves)
  // ------------------------------------------------------------------------
  function collections() {
    var map = new Map();
    readyTracks().forEach(function (t) {
      var name = (t.categoryName || '').trim();
      if (!name) return;
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(t);
    });
    return Array.from(map.entries()).map(function (e) { return { name: e[0], tracks: e[1] }; }).sort(function (a, b) { return b.tracks.length - a.tracks.length; });
  }
  function listSheet(title, sub, tracks, opts) {
    opts = opts || {};
    var art = tracks[0] ? artUrl(tracks[0]) : defaultArt(null);
    var sheet = openSheet(
      '<div class="ls-head"><div class="ls-art" style="background-image:url(' + art + ')"></div><div><h3>' + esc(title) + '</h3><p class="sub" style="margin:0">' + esc(sub) + '</p></div></div>' +
      '<div class="ls-actions"><button class="btn tap" data-ls="play">' + icon('play') + ' Play</button><button class="btn gray tap" data-ls="shuffle">' + icon('shuffle') + ' Shuffle</button></div>' +
      (tracks.length ? '<div class="ls-list">' + tracks.map(function (t, i) {
        return '<div class="ls-row"><button class="song" data-lsplay="' + i + '"><div class="song-art" style="background-image:' + artCss(t) + '"></div><div class="song-meta"><b>' + esc(t.title) + '</b><span>' + esc(t.artist || '') + '</span></div></button>' +
          (opts.onRemove ? '<button class="ls-rm tap" data-lsrm="' + i + '" aria-label="Remove">' + icon('x') + '</button>' : '') + '</div>';
      }).join('') + '</div>' : '<div class="empty">' + icon('music') + '<b>No songs yet</b>' + (opts.emptyHint || '') + '</div>') +
      (opts.footer || ''));
    sheet.classList.add('tall');
    sheet.onclick = function (e) {
      var uids = tracks.filter(canPlay).map(function (t) { return t.uid; });
      var a = e.target.closest('[data-ls]');
      if (a && uids.length) {
        closeSheet();
        if (a.dataset.ls === 'shuffle') { Player.shuffle = true; Player.playList(uids, Math.floor(Math.random() * uids.length), true); }
        else Player.playList(uids, 0, true);
        return;
      }
      var pl = e.target.closest('[data-lsplay]');
      if (pl) { var t = tracks[+pl.dataset.lsplay]; if (canPlay(t)) { closeSheet(); Player.playList(uids, Math.max(0, uids.indexOf(t.uid)), true); } return; }
      var rm = e.target.closest('[data-lsrm]');
      if (rm && opts.onRemove) { opts.onRemove(tracks[+rm.dataset.lsrm]); return; }
      if (opts.onAction) opts.onAction(e);
    };
    return sheet;
  }
  function openCollection(name) {
    var c = collections().filter(function (x) { return x.name === name; })[0];
    if (c) listSheet(c.name, c.tracks.length + ' songs · ' + (c.tracks[0].category || 'collection'), c.tracks);
  }

  // ------------------------------------------------------------------------
  // Playlists (stored on this device)
  // ------------------------------------------------------------------------
  async function savePlaylists() { await META.set('playlists', S.playlists); }
  function playlistsHtml() {
    var html = '<button class="import-row tap" data-act="newpl"><span class="ic-box" style="background:var(--accent)">' + icon('plus') + '</span><span class="label"><b>New playlist</b></span></button>';
    if (!S.playlists.length) return html + '<div class="empty">' + icon('list') + '<b>No playlists yet</b>Make one, then add songs from the player’s ⋯ menu.</div>';
    return html + S.playlists.map(function (pl, i) {
      var tracks = pl.uids.map(function (u) { return S.tracks.get(u); }).filter(Boolean);
      return '<button class="song" data-pl="' + pl.id + '" style="animation-delay:' + i * 30 + 'ms"><div class="song-art pl-art" style="background-image:url(' + (tracks[0] ? artUrl(tracks[0]) : defaultArt(null) || '/icons/icon-192.png') + ')"></div>' +
        '<div class="song-meta"><b>' + esc(pl.name) + '</b><span>' + tracks.length + ' songs</span></div><div class="song-side">' + icon('right', 'chev') + '</div></button>';
    }).join('');
  }
  function newPlaylist(thenAdd) {
    var sheet = openSheet('<h3>New playlist</h3><div class="search" style="margin:12px 0 14px"><input id="plName" placeholder="Playlist name" maxlength="60" autocomplete="off"></div><button class="btn block tap" id="plCreate">Create</button>');
    var input = $('#plName', sheet);
    setTimeout(function () { input.focus(); }, 400);
    function create() {
      var name = input.value.trim();
      if (!name) { input.focus(); return; }
      var pl = { id: 'pl' + Date.now().toString(36), name: name, uids: thenAdd ? [thenAdd.uid] : [], createdAt: Date.now() };
      S.playlists.unshift(pl); savePlaylists();
      queueOp({ t: 'pl_create', lid: pl.id, name: name });
      if (thenAdd) queueOp({ t: 'pl_add', lid: pl.id, uid: thenAdd.uid });
      closeSheet(); toast(thenAdd ? 'Added to “' + name + '”' : 'Playlist created');
      if (S.tab === 'library' || S.tab === 'home') renderTab(false);
    }
    $('#plCreate', sheet).onclick = create;
    input.onkeydown = function (e) { if (e.key === 'Enter') create(); };
  }
  function openPlaylist(id) {
    var pl = S.playlists.filter(function (x) { return x.id === id; })[0];
    if (!pl) return;
    var tracks = pl.uids.map(function (u) { return S.tracks.get(u); }).filter(Boolean);
    listSheet(pl.name, tracks.length + ' songs · playlist', tracks, {
      emptyHint: 'Add songs from the player’s ⋯ menu.',
      onRemove: function (t) { pl.uids = pl.uids.filter(function (u) { return u !== t.uid; }); savePlaylists(); queueOp({ t: 'pl_remove', lid: pl.id, hubId: pl.hubId, uid: t.uid }); closeSheet(true); openPlaylist(id); },
      footer: '<button class="btn danger block tap" data-pldel="1" style="margin-top:18px">Delete playlist</button>',
      onAction: function (e) {
        var d = e.target.closest('[data-pldel]');
        if (!d) return;
        if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Tap again to delete'; return; }
        S.playlists = S.playlists.filter(function (x) { return x.id !== id; }); savePlaylists();
        queueOp({ t: 'pl_delete', lid: pl.id, hubId: pl.hubId });
        closeSheet(); toast('Playlist deleted'); renderTab(false);
      },
    });
  }
  function addToPlaylistSheet(t) {
    var sheet = openSheet('<h3>Add to playlist</h3><p class="sub">' + esc(t.title) + '</p>' +
      '<div class="group" style="margin:0 0 12px">' +
        '<button class="row tap-row" data-newpl="1"><span class="ic-box" style="background:var(--accent)">' + icon('plus') + '</span><span class="label">New playlist…</span></button>' +
        S.playlists.map(function (pl) {
          var has = pl.uids.indexOf(t.uid) !== -1;
          return '<button class="row tap-row" data-addpl="' + pl.id + '"><span class="ic-box" style="background:#5e5ce6">' + icon('list') + '</span><span class="label">' + esc(pl.name) + '<small>' + pl.uids.length + ' songs</small></span>' + (has ? '<span style="color:var(--green)">' + icon('check') + '</span>' : '') + '</button>';
        }).join('') +
      '</div>');
    sheet.onclick = function (e) {
      if (e.target.closest('[data-newpl]')) { closeSheet(true); newPlaylist(t); return; }
      var b = e.target.closest('[data-addpl]');
      if (!b) return;
      var pl = S.playlists.filter(function (x) { return x.id === b.dataset.addpl; })[0];
      if (pl.uids.indexOf(t.uid) === -1) { pl.uids.push(t.uid); savePlaylists(); queueOp({ t: 'pl_add', lid: pl.id, hubId: pl.hubId, uid: t.uid }); toast('Added to “' + pl.name + '”'); }
      else toast('Already in “' + pl.name + '”');
      closeSheet();
    };
  }

  // ------------------------------------------------------------------------
  // Auto-stop long listening: after N hours of non-stop music the app fades
  // out and pauses. Touching the player, or a 5-minute pause, starts it over.
  // ------------------------------------------------------------------------
  var AS = { played: 0, last: 0, pausedAt: 0, fired: false };
  function autoStopSheet() {
    var opts = [0, 1, 2, 3, 4, 6];
    var sheet = openSheet('<h3>Auto-stop long listening</h3><p class="sub">If music plays non-stop for this long, it fades out and pauses. Touching the player starts the count again.</p><div class="group" style="margin:0">' +
      opts.map(function (h) { return '<button class="row tap-row" data-ash="' + h + '"><span class="label">' + (h ? 'After ' + h + ' hour' + (h > 1 ? 's' : '') : 'Off') + '</span>' + ((S.autoStopH || 0) === h ? '<span style="color:var(--accent)">' + icon('check') + '</span>' : '') + '</button>'; }).join('') + '</div>');
    sheet.onclick = async function (e) {
      var b = e.target.closest('[data-ash]'); if (!b) return;
      S.autoStopH = +b.dataset.ash; await META.set('autoStopH', S.autoStopH);
      autoStopReset();
      closeSheet();
      toast(S.autoStopH ? 'Music will stop after ' + S.autoStopH + ' hour' + (S.autoStopH > 1 ? 's' : '') + ' of non-stop playing' : 'Auto-stop is off');
      renderTab(false);
    };
  }
  function autoStopReset() { AS.played = 0; AS.last = 0; AS.fired = false; }
  audio.addEventListener('timeupdate', function () {
    var now = Date.now();
    if (!audio.paused && AS.last) {
      var dt = now - AS.last;
      if (dt > 0 && dt < 5000) AS.played += dt; // ignore jumps (phone asleep, seeks)
    }
    AS.last = audio.paused ? 0 : now;
    if (!S.autoStopH || AS.fired || audio.paused) return;
    if (AS.played >= S.autoStopH * 3600000) autoStopFire();
  });
  audio.addEventListener('pause', function () { AS.last = 0; AS.pausedAt = Date.now(); });
  audio.addEventListener('play', function () { if (AS.pausedAt && Date.now() - AS.pausedAt > 5 * 60000) autoStopReset(); AS.pausedAt = 0; });
  // any touch on the player or mini player counts as "still listening"
  document.addEventListener('pointerdown', function (e) { if (e.target.closest && e.target.closest('#player, #mini')) { AS.played = 0; AS.fired = false; } }, true);
  function autoStopFire() {
    AS.fired = true;
    applog('autostop', { hours: S.autoStopH });
    var start = audio.volume, steps = 20, i = 0;
    var fade = setInterval(function () {
      i++;
      audio.volume = Math.max(0, start * (1 - i / steps));
      if (i >= steps) {
        clearInterval(fade);
        audio.pause();
        audio.volume = start || 1;
        whenNoAlert(function () {
          alertSheet({ tone: 'info', icon: 'moon', title: 'Paused after ' + S.autoStopH + ' hour' + (S.autoStopH > 1 ? 's' : ''), message: 'Music played non-stop for a long time, so it was paused to save battery and data.', detail: 'Change this in Settings → Auto-stop long listening.', action: { label: 'Keep playing', run: function () { autoStopReset(); audio.play().catch(function () {}); } } });
        });
      }
    }, 500); // ~10 s fade
  }

  // ------------------------------------------------------------------------
  // Select several songs in Library: save offline, remove downloads, like,
  // add to a playlist — all at once
  // ------------------------------------------------------------------------
  function selTracks() { return S.sel ? Array.from(S.sel).map(function (u) { return S.tracks.get(u); }).filter(Boolean) : []; }
  function startSelect(uid) {
    haptic();
    S.sel = new Set(uid ? [uid] : []);
    renderTab(false);
    var app = $('.app'); if (!app) return;
    var bar = document.createElement('div');
    bar.className = 'sel-bar'; bar.id = 'selBar';
    bar.innerHTML = '<div class="sel-count"><b id="selN">0</b> selected</div>' +
      '<div class="sel-acts">' +
        '<button class="sel-act tap" data-sel="save">' + icon('download') + '<span>Save offline</span></button>' +
        '<button class="sel-act tap" data-sel="unsave">' + icon('cloud') + '<span>Remove</span></button>' +
        '<button class="sel-act tap" data-sel="like">' + icon('heart') + '<span>Like</span></button>' +
        '<button class="sel-act tap" data-sel="pl">' + icon('list') + '<span>Playlist</span></button>' +
        '<button class="sel-act tap" data-sel="all">' + icon('check') + '<span id="selAllL">All</span></button>' +
      '</div>';
    app.appendChild(bar);
    app.classList.add('selecting');
    requestAnimationFrame(function () { bar.classList.add('show'); });
    bar.onclick = function (e) { var b = e.target.closest('[data-sel]'); if (b) selAction(b.dataset.sel); };
    updateSelBar();
  }
  function endSelect() {
    if (!S.sel) return;
    S.sel = null;
    var app = $('.app'); if (app) app.classList.remove('selecting');
    var bar = $('#selBar');
    if (bar) { bar.classList.remove('show'); setTimeout(function () { bar.remove(); }, 300); }
    renderTab(false);
  }
  function toggleSel(uid, row) {
    if (!S.sel) return;
    if (S.sel.has(uid)) S.sel.delete(uid); else S.sel.add(uid);
    if (row) row.classList.toggle('sel', S.sel.has(uid));
    haptic();
    updateSelBar();
  }
  function visibleUids() { return $$('#page .song[data-play]').map(function (r) { return r.dataset.play; }); }
  function updateSelBar() {
    var n = S.sel ? S.sel.size : 0, el = $('#selN'); if (el) el.textContent = n;
    var bar = $('#selBar'); if (!bar) return;
    var list = selTracks();
    var canSave = list.some(function (t) { return isHubTrack(t.uid) && !isSaved(t); });
    var canUnsave = list.some(function (t) { return isHubTrack(t.uid) && isSaved(t); });
    var q = function (k) { return bar.querySelector('[data-sel="' + k + '"]'); };
    q('save').disabled = !canSave; q('unsave').disabled = !canUnsave; q('like').disabled = !n; q('pl').disabled = !n;
    var vis = visibleUids(), allOn = vis.length && vis.every(function (u) { return S.sel.has(u); });
    var al = $('#selAllL'); if (al) al.textContent = allOn ? 'None' : 'All';
  }
  async function selAction(k) {
    var list = selTracks();
    if (k === 'all') {
      var vis = visibleUids(), allOn = vis.length && vis.every(function (u) { return S.sel.has(u); });
      vis.forEach(function (u) { if (allOn) S.sel.delete(u); else S.sel.add(u); });
      $$('#page .song[data-play]').forEach(function (r) { r.classList.toggle('sel', S.sel.has(r.dataset.play)); });
      haptic(); updateSelBar(); return;
    }
    if (!list.length) { toast('Tap songs to select them'); return; }
    if (k === 'save') {
      var todo = list.filter(function (t) { return isHubTrack(t.uid) && !isSaved(t) && t.status !== 'downloading' && t.status !== 'pending'; });
      for (var t of todo) { t.status = 'pending'; t.progress = 0; t.error = null; await saveTrack(t); }
      if (todo.length) DL.start();
      toast(!todo.length ? 'Those songs are already on this phone' : S.hubOnline ? 'Saving ' + todo.length + ' song' + (todo.length > 1 ? 's' : '') + ' for offline' : todo.length + ' song' + (todo.length > 1 ? 's' : '') + ' will save when the hub is online');
    } else if (k === 'unsave') {
      var rm = list.filter(function (t) { return isHubTrack(t.uid) && isSaved(t) && !(Player.current && Player.current.uid === t.uid && !S.hubOnline); });
      var cache = await caches.open(MEDIA_CACHE);
      for (var r of rm) { await cache.delete('/app/media/' + r.uid); await deleteChunks(r.uid); r.status = 'online'; r.progress = 0; await saveTrack(r); }
      toast(rm.length ? 'Removed ' + rm.length + ' download' + (rm.length > 1 ? 's' : '') + '. They still stream from the hub' : 'Nothing to remove');
    } else if (k === 'like') {
      var liked = 0;
      for (var l of list) { if (l.fav || l.live) continue; l.fav = true; liked++; await saveTrack(l); queueOp({ t: 'fav', uid: l.uid, on: true }); }
      toast(liked ? 'Liked ' + liked + ' song' + (liked > 1 ? 's' : '') : 'Already liked');
    } else if (k === 'pl') {
      if (!S.playlists.length) { toast('Make a playlist first (Library → Playlists)'); return; }
      var sheet = openSheet('<h3>Add ' + list.length + ' song' + (list.length > 1 ? 's' : '') + ' to</h3><div class="group" style="margin:0 0 12px">' +
        S.playlists.map(function (pl) { return '<button class="row tap-row" data-addpl="' + pl.id + '"><span class="ic-box" style="background:#5e5ce6">' + icon('list') + '</span><span class="label">' + esc(pl.name) + '<small>' + pl.uids.length + ' songs</small></span></button>'; }).join('') + '</div>');
      sheet.onclick = function (e) {
        var b = e.target.closest('[data-addpl]'); if (!b) return;
        var pl = S.playlists.filter(function (x) { return x.id === b.dataset.addpl; })[0]; if (!pl) return;
        var added = 0;
        list.forEach(function (t) { if (pl.uids.indexOf(t.uid) === -1) { pl.uids.push(t.uid); queueOp({ t: 'pl_add', lid: pl.id, hubId: pl.hubId, uid: t.uid }); added++; } });
        savePlaylists();
        toast(added ? 'Added ' + added + ' to “' + pl.name + '”' : 'Already in “' + pl.name + '”');
        closeSheet(); endSelect();
      };
      return;
    }
    endSelect();
  }

  // ------------------------------------------------------------------------
  // Player sheets: up next, sleep timer, more
  // ------------------------------------------------------------------------
  function queueSheet() {
    var P = Player, html = '<h3>Up next</h3>';
    if (P.current && P.current.live) {
      html += '<p class="sub">Live stations in this list</p><div class="ls-list">' + P.liveList.map(function (st, i) {
        return '<button class="song" data-q="' + i + '"><div class="song-art live-logo" style="width:50px;height:50px">' + icon('tower') + '</div><div class="song-meta"><b' + (st.uuid === P.current.uuid ? ' style="color:var(--green)"' : '') + '>' + esc(st.name) + '</b><span>' + esc(st.country || '') + '</span></div></button>';
      }).join('') + '</div>';
    } else if (P.station || P.upNext.length || (!P.queue.slice(P.index + 1).length && S.autoplay)) {
      if (P.upNext.length) {
        html += '<div class="q-head">Next in your queue</div><div class="ls-list">' + P.upNext.map(function (u, i) {
          var t = S.tracks.get(u); if (!t) return '';
          return '<div class="ls-row"><button class="song" data-qu="' + i + '"><div class="song-art" style="background-image:' + artCss(t) + '"></div><div class="song-meta"><b>' + esc(t.title) + '</b><span>' + esc(t.artist || '') + '</span></div></button><button class="ls-rm tap" data-qrm="' + i + '">' + icon('x') + '</button></div>';
        }).join('') + '</div>';
      }
      var rest0 = P.station ? [] : P.queue.slice(P.index + 1);
      if (rest0.length) html += '<div class="q-head">' + rest0.length + ' more in this list</div>';
      var sug = P.suggestions(8);
      if (sug.length) {
        html += '<div class="q-head">' + (P.station ? 'Coming up on ' + esc(P.station.label) : 'Then, autoplay') + '<span>picked from what you’re playing</span></div><div class="ls-list">' + sug.map(function (r) {
          return '<button class="song" data-qs="' + r.t.uid + '"><div class="song-art" style="background-image:' + artCss(r.t) + '"></div><div class="song-meta"><b>' + esc(r.t.title) + '</b><span class="why">' + esc(r.why) + '</span></div></button>';
        }).join('') + '</div>';
      }
    } else if (P.queue.length) {
      var rest = P.queue.slice(P.index + 1).map(function (u) { return S.tracks.get(u); }).filter(Boolean);
      html += '<p class="sub">' + (rest.length ? rest.length + ' songs' : 'This is the last song') + (P.shuffle ? ' · shuffle on' : '') + '</p>' +
        '<div class="ls-list">' + rest.slice(0, 60).map(function (t, i) {
          return '<button class="song" data-qi="' + (P.index + 1 + i) + '"><div class="song-art" style="background-image:' + artCss(t) + '"></div><div class="song-meta"><b>' + esc(t.title) + '</b><span>' + esc(t.artist || '') + '</span></div></button>';
        }).join('') + '</div>';
      var inList = new Set(rest.map(function (x) { return x.uid; }));
      var after = S.autoplay && rest.length <= 60 ? P.suggestions(14).filter(function (r) { return !inList.has(r.t.uid); }).slice(0, 5) : [];
      if (after.length) {
        html += '<div class="q-head">After this list, autoplay<span>picked from what you’re playing</span></div><div class="ls-list">' + after.map(function (r) {
          return '<button class="song" data-qs="' + r.t.uid + '"><div class="song-art" style="background-image:' + artCss(r.t) + '"></div><div class="song-meta"><b>' + esc(r.t.title) + '</b><span class="why">' + esc(r.why) + '</span></div></button>';
        }).join('') + '</div>';
      }
    } else html += '<p class="sub">Nothing queued.</p>';
    var sheet = openSheet(html);
    sheet.classList.add('tall');
    sheet.onclick = function (e) {
      var q = e.target.closest('[data-q]');
      if (q) { closeSheet(); P.playLive(P.liveList[+q.dataset.q], P.liveList); return; }
      var qi = e.target.closest('[data-qi]');
      if (qi) { closeSheet(); P.index = +qi.dataset.qi; P.play(P.queue[P.index]); return; }
      var qu = e.target.closest('[data-qu]');
      if (qu) { closeSheet(); var u = P.upNext.splice(+qu.dataset.qu, 1)[0]; P.play(u); return; }
      var qrm = e.target.closest('[data-qrm]');
      if (qrm) { P.upNext.splice(+qrm.dataset.qrm, 1); closeSheet(true); queueSheet(); return; }
      var qs = e.target.closest('[data-qs]');
      if (qs) { closeSheet(); P.play(qs.dataset.qs); }
    };
  }

  function sleepSheet() {
    var P = Player;
    var opts = [[15, '15 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [-1, 'End of this song'], [0, 'Off']];
    var sheet = openSheet('<h3>Sleep timer</h3><p class="sub">' + (P.sleep.until ? 'Stopping in ' + Math.ceil((P.sleep.until - Date.now()) / 60000) + ' min' : P.sleep.endOfSong ? 'Stopping after this song' : 'Music fades out and pauses.') + '</p>' +
      '<div class="group" style="margin:0">' + opts.map(function (o) { return '<button class="row no-ic tap-row" data-sleep="' + o[0] + '"><span class="label">' + o[1] + '</span></button>'; }).join('') + '</div>');
    sheet.onclick = function (e) { var b = e.target.closest('[data-sleep]'); if (b) { closeSheet(); P.setSleep(+b.dataset.sleep); } };
  }

  function moreSheet(t) {
    if (t.live) {
      var st = t.station;
      openSheet('<h3>' + esc(st.name) + '</h3><p class="sub">Live radio</p><div class="group" style="margin:0">' +
        '<div class="row no-ic"><span class="label">Country</span><span class="value">' + esc(st.country || '—') + '</span></div>' +
        '<div class="row no-ic"><span class="label">Genre</span><span class="value">' + esc((st.tags || []).join(', ') || '—') + '</span></div>' +
        '<div class="row no-ic"><span class="label">Quality</span><span class="value">' + (st.bitrate ? st.bitrate + ' kbps ' : '') + esc(st.codec || '') + '</span></div></div>');
      return;
    }
    var rows = [
      isHubTrack(t.uid) ? (isSaved(t) ? ['unsave', 'cloud', '#636366', 'Remove from this phone (keep streaming)'] : t.status === 'online' ? ['save', 'download', 'var(--green)', 'Save to this phone'] : ['saving', 'download', '#636366', 'Saving… ' + Math.round((t.progress || 0) * 100) + '%']) : null,
      ['share', 'share', '#0a84ff', 'Share song'],
      ['todl', 'download', '#5e5ce6', 'Save to Downloads (for other apps)'],
      ['playnext', 'next', '#30b0c7', 'Play next'],
      ['queue', 'list', '#0a84ff', 'Add to queue'],
      ['radio', 'radio', 'var(--accent)', 'Start radio from this song'],
      ['similar', 'wave', '#bf5af2', 'Similar songs'],
      ['addpl', 'plus', '#5e5ce6', 'Add to playlist'],
      ['select', 'check', '#30d158', 'Select songs (save offline, like, add to playlist…)'],
      ['beat', 'game', 'var(--accent)', 'Play it in ONI Beat'],
      ['mixer', 'mixer', '#0a84ff', 'Mix it in ONI Mixer'],
      ['cover', 'image', '#30b0c7', 'Change cover (search or gallery)'],
      canRingtone() ? ['ringtone', 'bell', 'var(--accent)', 'Set as ringtone'] : null,
      ['sound', 'eq', '#ff9f0a', 'Sound: ' + Sound.label() + (HP.route.headphones ? ' · ' + HP.name() : '')],
      ['lyrics', 'quote', '#ff375f', hasLyrics(t) ? 'Lyrics: edit, search, timing' : 'Add lyrics'],
      ['volume', 'wave', '#ff9f0a', 'Fix low volume'],
      ['report', 'alert', '#8e8e93', 'Report a problem with this song'],
      ['trim', 'scissors', 'var(--orange)', t.trimStart || t.trimEnd ? 'Edit trim' : 'Trim song'],
      ['info', 'info', '#636366', 'Song info'],
    ].filter(Boolean);
    if (isHubTrack(t.uid) && (t.mine || (S.device && S.device.isAdmin))) rows.push(['hubremove', 'trash', 'var(--red)', 'Remove from the hub' + (!t.mine ? ' (admin)' : '')]);
    if (t.source === 'local') {
      rows.push(['upload', 'upload', 'var(--blue)', 'Upload to the hub']);
      rows.push(['delete', 'trash', 'var(--red)', 'Remove from this phone']);
    }
    var sheet = openSheet('<div class="ls-head"><div class="ls-art" style="background-image:' + artCss(t) + '"></div><div><h3 style="font-size:18px">' + esc(t.title) + '</h3><p class="sub" style="margin:0">' + esc(t.artist || '') + '</p></div></div>' +
      '<div class="group" style="margin:0">' + rows.map(function (r) {
        return '<button class="row tap-row" data-more="' + r[0] + '"><span class="ic-box" style="background:' + r[2] + '">' + icon(r[1]) + '</span><span class="label">' + r[3] + '</span></button>';
      }).join('') + '</div>');
    sheet.onclick = function (e) {
      var b = e.target.closest('[data-more]');
      if (!b) return;
      var a = b.dataset.more;
      if (a === 'save') { closeSheet(); saveSong(t); return; }
      if (a === 'beat') { closeSheet(); setTimeout(function () { Beat.open(t.uid); }, 250); return; }
      if (a === 'mixer') { closeSheet(); setTimeout(function () { Player.close(); Mixer.open(t); }, 250); return; }
      if (a === 'sound') { closeSheet(); setTimeout(function () { Sound.sheet(); }, 250); return; }
      if (a === 'cover') { closeSheet(); setTimeout(function () { coverSheet(t); }, 250); return; }
      if (a === 'uncover') { closeSheet(); resetCover(t); return; }
      if (a === 'ringtone') { closeSheet(); setTimeout(function () { ringtoneSheet(t); }, 250); return; }
      if (a === 'select') { closeSheet(); if (S.tab !== 'library') goTab('library'); setTimeout(function () { startSelect(t.uid); }, 360); return; }
      if (a === 'unsave') { closeSheet(); unsaveSong(t); return; }
      if (a === 'saving') return;
      if (a === 'share') { closeSheet(); shareSong(t); return; }
      if (a === 'todl') { closeSheet(); saveToDownloads(t); return; }
      if (a === 'playnext') { closeSheet(); Player.playNext(t); }
      else if (a === 'queue') { closeSheet(); Player.addToQueue(t); }
      else if (a === 'radio') { closeSheet(); Player.startSongRadio(t); }
      else if (a === 'similar') {
        closeSheet(true);
        var recs = recommend(t, { count: 25, noRandom: true });
        var sheetS = listSheet('Similar to “' + t.title.slice(0, 30) + '”', recs.length + ' songs · from your library', recs.map(function (r) { return r.t; }), { emptyHint: 'Add more songs to get suggestions.' });
        // Show why each one was picked
        $$('.ls-list .song-meta span', sheetS).forEach(function (sp, i) { if (recs[i]) { sp.textContent = recs[i].why; sp.classList.add('why'); } });
      }
      else if (a === 'addpl') { closeSheet(true); addToPlaylistSheet(t); }
      else if (a === 'lyrics') { closeSheet(true); lyricsMenu(t); }
      else if (a === 'volume') { closeSheet(true); fixVolume(t); }
      else if (a === 'report') { closeSheet(true); reportSheet(t); }
      else if (a === 'hubremove') { closeSheet(true); removeFromHub(t); }
      else if (a === 'trim') { closeSheet(true); openTrim(t); }
      else if (a === 'info') {
        closeSheet(true);
        openSheet('<h3>Song info</h3><div class="group" style="margin:12px 0 0">' + [
          ['Title', t.title], ['Artist', t.artist || '—'], ['Album / collection', t.album || t.categoryName || '—'],
          ['Language', t.language || '—'], ['Mood', t.mood || '—'], ['Length', fmtTime(t.duration || 0)],
          ['Size', fmtSize(t.fileSize)], ['Source', t.source === 'local' ? 'This phone' : isSaved(t) ? 'Hub · saved on this phone' : 'Hub · streams'], ['Plays', String(t.plays || 0)],
          ['Volume', t.loudness != null ? t.loudness.toFixed(1) + ' LUFS' + (t.levelled ? ' · fixed by the hub' : '') : '—'],
        ].map(function (r) { return '<div class="row no-ic"><span class="label">' + r[0] + '</span><span class="value" style="max-width:60%;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r[1]) + '</span></div>'; }).join('') + '</div>');
      }
      else if (a === 'upload') { closeSheet(true); uploadToHub(t); }
      else if (a === 'delete') {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.querySelector('.label').textContent = 'Tap again to remove'; return; }
        closeSheet(); removeTrack(t.uid).then(function () { toast('Removed from this phone'); renderTab(false); });
      }
    };
  }

  // ------------------------------------------------------------------------
  // Trim (saved on this device; the original file is never changed).
  // Start/end, up to 3 parts cut out of the middle, fade in/out. Drag the
  // handles, nudge them by 0.1 s / 1 s, type an exact time, zoom in, or
  // set a handle to where the preview is playing.
  // ------------------------------------------------------------------------
  function parseTime(str) {
    str = String(str || '').trim().replace(',', '.');
    if (!str) return NaN;
    var parts = str.split(':').map(Number);
    if (parts.some(function (x) { return isNaN(x); })) return NaN;
    return parts.length === 1 ? parts[0] : parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  function fmtTenth(s) { s = Math.max(0, s); var m = Math.floor(s / 60), x = s - m * 60; return m + ':' + (x < 10 ? '0' : '') + x.toFixed(1); }

  async function openTrim(t) {
    var sheet = openSheet('<h3>Trim</h3><p class="sub">Choose where it starts and ends, cut out parts you don’t want, and fade it in or out. Your song file isn’t changed.</p>' +
      '<div class="trim-top"><span id="trView">Whole song</span><button class="chipbtn tap" id="trZoom">' + icon('search') + ' Zoom</button></div>' +
      '<div class="trim-wave" id="trWave"><canvas id="trCanvas"></canvas><div class="trim-sel" id="trSel"></div><div id="trSkips"></div>' +
      '<div class="trim-h" id="trA" data-h="a"><i></i></div><div class="trim-h" id="trB" data-h="b"><i></i></div><div class="trim-play" id="trPlayhead"></div>' +
      '<div class="trim-load" id="trLoad"><span class="spin-sm"></span> Reading the song…</div></div>' +
      '<div class="trim-times"><span>Start <b id="trStart">0:00</b></span><span id="trLen"></span><span>End <b id="trEnd">0:00</b></span></div>' +
      '<div class="trim-fine"><div class="trim-which" id="trWhich">Start</div>' +
        '<div class="trim-nudge"><button class="tap" data-nudge="-1">−1s</button><button class="tap" data-nudge="-0.1">−0.1</button>' +
        '<input id="trType" inputmode="decimal" autocomplete="off" aria-label="Exact time" enterkeyhint="done">' +
        '<button class="tap" data-nudge="0.1">+0.1</button><button class="tap" data-nudge="1">+1s</button></div>' +
        '<button class="chipbtn tap" id="trHere">Set to the preview position</button></div>' +
      '<div class="trim-btns"><button class="btn gray tap" id="trPreview">' + icon('play') + ' Preview</button><button class="btn gray tap" id="trEndPrev">Hear the end</button></div>' +
      '<div class="trim-opts">' +
        '<button class="chipbtn tap" id="trCut">' + icon('scissors') + ' Cut out a part</button>' +
        '<button class="chipbtn tap tog" id="trFin">Fade in</button><button class="chipbtn tap tog" id="trFout">Fade out</button>' +
      '</div><div class="trim-cuts" id="trCuts"></div>' +
      '<div class="trim-btns" style="margin-top:12px"><button class="btn gray tap" id="trReset">Reset</button><button class="btn tap" id="trSave">Save trim</button></div>');
    sheet.classList.add('tall');
    var wasPlaying = !audio.paused;
    if (wasPlaying) audio.pause();
    var preview = new Audio(mediaUrl(t));
    var canvas = $('#trCanvas', sheet), wave = $('#trWave', sheet);
    var dur = t.duration || 0, peaks = null;
    var a = t.trimStart || 0, b = t.trimEnd || 0;
    var cuts = (t.trimSkips || []).map(function (x) { return { s: x[0], e: x[1] }; });
    var fadeIn = !!t.fadeIn, fadeOut = !!t.fadeOut;
    var sel = { k: 'a' };            // which handle the fine controls move: a, b, or { k: 'cs'|'ce', i }
    var view = null;                 // zoom window { v0, v1 } or null for the whole song
    var cleanup = function () { preview.pause(); preview.src = ''; };
    var obs = new MutationObserver(function () { if (!sheet.isConnected) { cleanup(); obs.disconnect(); } });
    obs.observe(root, { childList: true });

    try {
      Player.fxAt = Date.now();
      var buf = await (await fetch(mediaUrl(t))).arrayBuffer();
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var ctx = new Ctx();
      var decoded = await new Promise(function (res, rej) { ctx.decodeAudioData(buf, res, rej); });
      ctx.close && ctx.close();
      dur = decoded.duration;
      // Fine-grained peaks (about 10 per second) so a zoomed view still has detail
      var data = decoded.getChannelData(0), N = Math.min(6000, Math.max(300, Math.round(dur * 10))), step = Math.floor(data.length / N);
      peaks = new Float32Array(N);
      for (var i = 0; i < N; i++) { var m = 0; for (var j = i * step, je = (i + 1) * step; j < je; j += 16) { var v = Math.abs(data[j]); if (v > m) m = v; } peaks[i] = m; }
      var mx = 0; for (var q = 0; q < N; q++) if (peaks[q] > mx) mx = peaks[q];
      mx = mx || 1; for (var q2 = 0; q2 < N; q2++) peaks[q2] /= mx;
    } catch (e) {
      $('#trLoad', sheet).textContent = 'Couldn’t read this file. Trimming by time still works.';
    }
    if (!dur) dur = preview.duration || t.duration || 240;
    if (!b || b > dur) b = dur;
    var load = $('#trLoad', sheet); if (load && peaks) load.remove();

    function V() { return view || { v0: 0, v1: dur }; }
    function toX(time) { var v = V(); return (time - v.v0) / (v.v1 - v.v0) * wave.clientWidth; }
    function toT(clientX) { var r = wave.getBoundingClientRect(), v = V(); return Math.max(0, Math.min(dur, v.v0 + (clientX - r.left) / r.width * (v.v1 - v.v0))); }
    function inCut(time) { return cuts.some(function (c) { return time >= c.s && time <= c.e; }); }
    function getSel() { return sel.k === 'a' ? a : sel.k === 'b' ? b : cuts[sel.i] ? cuts[sel.i][sel.k === 'cs' ? 's' : 'e'] : a; }
    function setSel(time) {
      time = Math.max(0, Math.min(dur, Math.round(time * 10) / 10));
      if (sel.k === 'a') a = Math.min(time, b - 3);
      else if (sel.k === 'b') b = Math.max(time, a + 3);
      else {
        var c = cuts[sel.i]; if (!c) return;
        if (sel.k === 'cs') c.s = Math.max(a, Math.min(time, c.e - 1)); else c.e = Math.min(b, Math.max(time, c.s + 1));
      }
      layout();
    }
    function selName() { return sel.k === 'a' ? 'Start' : sel.k === 'b' ? 'End' : 'Cut ' + (sel.i + 1) + (sel.k === 'cs' ? ' · from' : ' · to'); }

    function draw() {
      var w = wave.clientWidth, h = wave.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = w * dpr; canvas.height = h * dpr;
      var g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
      if (!peaks) return;
      var v = V(), bars = Math.max(40, Math.floor(w / 3)), bw = w / bars;
      for (var i = 0; i < bars; i++) {
        var t0 = v.v0 + (i / bars) * (v.v1 - v.v0), t1 = v.v0 + ((i + 1) / bars) * (v.v1 - v.v0);
        var p0 = Math.floor(t0 / dur * peaks.length), p1 = Math.max(p0 + 1, Math.ceil(t1 / dur * peaks.length)), p = 0;
        for (var k = p0; k < p1 && k < peaks.length; k++) if (peaks[k] > p) p = peaks[k];
        var mid = (t0 + t1) / 2, on = mid >= a && mid <= b && !inCut(mid);
        var bh = Math.max(2, p * (h - 14));
        g.fillStyle = on ? '#ff375f' : 'rgba(255,255,255,0.22)';
        g.fillRect(i * bw + 0.5, (h - bh) / 2, Math.max(1, bw - 1), bh);
      }
    }
    function place(el, time) { var x = toX(time); el.style.left = x + 'px'; el.style.display = x < -20 || x > wave.clientWidth + 20 ? 'none' : ''; }
    function layout() {
      place($('#trA', sheet), a); place($('#trB', sheet), b);
      var s1 = $('#trSel', sheet), xa = Math.max(0, toX(a)), xb = Math.min(wave.clientWidth, toX(b));
      s1.style.left = xa + 'px'; s1.style.width = Math.max(0, xb - xa) + 'px';
      $('#trSkips', sheet).innerHTML = cuts.map(function (c, i) {
        var x1 = toX(c.s), x2 = toX(c.e);
        return '<div class="trim-cut" style="left:' + x1 + 'px;width:' + Math.max(2, x2 - x1) + 'px"></div>' +
          '<div class="trim-h small' + (sel.i === i && sel.k === 'cs' ? ' on' : '') + '" data-h="cs" data-i="' + i + '" style="left:' + x1 + 'px"><i></i></div>' +
          '<div class="trim-h small' + (sel.i === i && sel.k === 'ce' ? ' on' : '') + '" data-h="ce" data-i="' + i + '" style="left:' + x2 + 'px"><i></i></div>';
      }).join('');
      $('#trA', sheet).classList.toggle('on', sel.k === 'a'); $('#trB', sheet).classList.toggle('on', sel.k === 'b');
      var cutLen = cuts.reduce(function (n, c) { return n + (c.e - c.s); }, 0);
      $('#trStart', sheet).textContent = fmtTenth(a); $('#trEnd', sheet).textContent = fmtTenth(b);
      $('#trLen', sheet).textContent = fmtTime(b - a - cutLen) + ' long';
      $('#trWhich', sheet).textContent = selName();
      var ty = $('#trType', sheet); if (document.activeElement !== ty) ty.value = fmtTenth(getSel());
      $('#trCuts', sheet).innerHTML = cuts.map(function (c, i) {
        return '<button class="cutchip tap' + (sel.i === i && sel.k !== 'a' && sel.k !== 'b' ? ' on' : '') + '" data-cut="' + i + '">' + icon('scissors') + ' ' + fmtTenth(c.s) + ' – ' + fmtTenth(c.e) + '<span data-cutx="' + i + '" aria-label="Remove cut">' + icon('x') + '</span></button>';
      }).join('');
      $('#trCut', sheet).disabled = cuts.length >= 3;
      $('#trFin', sheet).classList.toggle('on', fadeIn); $('#trFout', sheet).classList.toggle('on', fadeOut);
      var v = V();
      $('#trView', sheet).textContent = view ? 'Zoomed: ' + fmtTime(v.v0) + ' – ' + fmtTime(v.v1) : 'Whole song · ' + fmtTime(dur);
      $('#trZoom', sheet).innerHTML = icon('search') + (view ? ' Whole song' : ' Zoom');
      draw();
    }

    // Dragging: any handle (start, end, a cut's edges). Tap on the waveform moves the preview there.
    var drag = null;
    wave.addEventListener('pointerdown', function (e) {
      var h = e.target.closest('[data-h]');
      if (h) {
        sel = { k: h.dataset.h, i: h.dataset.i != null ? +h.dataset.i : null };
        drag = { id: e.pointerId };
        try { wave.setPointerCapture(e.pointerId); } catch (x) {}
        haptic(); layout(); e.preventDefault();
        return;
      }
      var tt = toT(e.clientX);
      preview.currentTime = tt;
      var ph = $('#trPlayhead', sheet); ph.style.left = toX(tt) + 'px';
    });
    wave.addEventListener('pointermove', function (e) { if (drag && drag.id === e.pointerId) setSel(toT(e.clientX)); });
    var endDrag = function () { drag = null; };
    wave.addEventListener('pointerup', endDrag); wave.addEventListener('pointercancel', endDrag);

    sheet.addEventListener('click', function (e) {
      var n = e.target.closest('[data-nudge]');
      if (n) { setSel(getSel() + parseFloat(n.dataset.nudge)); haptic(); return; }
      var x = e.target.closest('[data-cutx]');
      if (x) { cuts.splice(+x.dataset.cutx, 1); sel = { k: 'a' }; layout(); return; }
      var c = e.target.closest('[data-cut]');
      if (c) { sel = { k: 'cs', i: +c.dataset.cut }; layout(); }
    });
    var ty = $('#trType', sheet);
    function commitType() { var v = parseTime(ty.value); if (!isNaN(v)) setSel(v); else ty.value = fmtTenth(getSel()); }
    ty.addEventListener('change', commitType);
    ty.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commitType(); ty.blur(); } });

    $('#trZoom', sheet).onclick = function () {
      if (view) view = null;
      else { var c = getSel(), half = Math.min(10, dur / 2); var v0 = Math.max(0, Math.min(dur - 2 * half, c - half)); view = { v0: v0, v1: v0 + 2 * half }; }
      layout();
    };
    $('#trHere', sheet).onclick = function () { setSel(preview.currentTime || 0); haptic(); };
    $('#trCut', sheet).onclick = function () {
      if (cuts.length >= 3) return;
      var mid = preview.currentTime > a && preview.currentTime < b - 5 ? preview.currentTime : a + (b - a) / 2;
      var len = Math.min(10, (b - a) / 4);
      var c = { s: Math.max(a, mid), e: Math.min(b, mid + len) };
      cuts.push(c); cuts.sort(function (x, y) { return x.s - y.s; });
      sel = { k: 'cs', i: cuts.indexOf(c) };
      layout();
    };
    $('#trFin', sheet).onclick = function () { fadeIn = !fadeIn; layout(); };
    $('#trFout', sheet).onclick = function () { fadeOut = !fadeOut; layout(); };

    // Preview plays the trimmed version: skips the cuts, fades like the real thing
    var raf = 0, previewEnd = null;
    function stopPreview() { preview.pause(); preview.volume = 1; cancelAnimationFrame(raf); $('#trPreview', sheet).innerHTML = icon('play') + ' Preview'; }
    function tick() {
      if (!sheet.isConnected) return;
      var c = preview.currentTime;
      cuts.forEach(function (x) { if (c >= x.s && c < x.e - 0.05) preview.currentTime = c = x.e; });
      var vol = 1;
      if (fadeIn && c < a + 2) vol = Math.min(vol, Math.max(0, (c - a) / 2));
      if (fadeOut && c > b - 3) vol = Math.min(vol, Math.max(0, (b - c) / 3));
      preview.volume = Math.max(0, Math.min(1, vol));
      if (c >= (previewEnd || b)) { stopPreview(); return; }
      var ph = $('#trPlayhead', sheet); if (ph) ph.style.left = toX(c) + 'px';
      if (!preview.paused) raf = requestAnimationFrame(tick);
    }
    function startPreview(from) {
      Player.fxAt = Date.now();
      preview.currentTime = from; preview.play().catch(function () {});
      $('#trPreview', sheet).innerHTML = icon('pause') + ' Stop';
      cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
    }
    $('#trPreview', sheet).onclick = function () { if (!preview.paused) { stopPreview(); return; } previewEnd = null; startPreview(a); };
    $('#trEndPrev', sheet).onclick = function () { previewEnd = null; startPreview(Math.max(a, b - 6)); };

    $('#trReset', sheet).onclick = function () { a = 0; b = dur; cuts = []; fadeIn = fadeOut = false; view = null; sel = { k: 'a' }; layout(); };
    $('#trSave', sheet).onclick = async function () {
      t.trimStart = a > 0.4 ? Math.round(a * 10) / 10 : 0;
      t.trimEnd = b < dur - 0.4 ? Math.round(b * 10) / 10 : 0;
      // Merge overlapping cuts and keep them inside the song
      var cs = cuts.map(function (c) { return [Math.max(a, c.s), Math.min(b, c.e)]; }).filter(function (c) { return c[1] - c[0] >= 0.5; }).sort(function (x, y) { return x[0] - y[0]; });
      var merged = [];
      cs.forEach(function (c) { var l = merged[merged.length - 1]; if (l && c[0] <= l[1]) l[1] = Math.max(l[1], c[1]); else merged.push(c.map(function (x) { return Math.round(x * 10) / 10; })); });
      t.trimSkips = merged.length ? merged : null;
      t.fadeIn = fadeIn; t.fadeOut = fadeOut;
      t.duration = t.duration || Math.round(dur);
      await saveTrack(t);
      cleanup(); closeSheet();
      var edited = t.trimStart || t.trimEnd || t.trimSkips || t.fadeIn || t.fadeOut;
      toast(edited ? 'Trim saved: plays ' + fmtTime(t.trimStart) + ' – ' + fmtTime(t.trimEnd || dur) + (t.trimSkips ? ' · ' + t.trimSkips.length + ' cut' + (t.trimSkips.length > 1 ? 's' : '') : '') : 'Trim removed');
      if (Player.current === t) { audio.currentTime = Math.max(audio.currentTime, t.trimStart || 0); }
      if (wasPlaying) audio.play().catch(function () {});
      renderTab(false);
    };
    layout();
    window.addEventListener('resize', layout, { once: true });
  }


  // ------------------------------------------------------------------------
  // Songs from this phone
  // ------------------------------------------------------------------------
  // ---- Add songs from this phone ----
  // "Choose songs" opens Android's full Files picker (accepting any file):
  // an audio-only filter makes many phones show a one-song-at-a-time picker.
  // Non-audio files are filtered out afterwards.
  var AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|amr|3gp|webm)$/i;
  function isAudioFile(f) { return /^audio\//.test(f.type) || AUDIO_EXT.test(f.name); }
  function folderPickerSupported() { var i = document.createElement('input'); return 'webkitdirectory' in i; }

  function importFromPhone() {
    var d = deviceKind();
    var sheet = openSheet('<h3>Add songs from this phone</h3><p class="sub">They’re copied into ONI Music and play offline like any other song.</p>' +
      '<div class="group" style="margin:0">' +
        '<button class="row tap-row" data-pick="files"><span class="ic-box" style="background:var(--accent)">' + icon('music') + '</span><span class="label">Choose songs<small>' +
          (d.ios ? 'Tap Select (top right) to pick several' : 'Long-press a song, then tap more to select several') + '</small></span>' + icon('right', 'chev') + '</button>' +
        (folderPickerSupported() && !d.ios ? '<button class="row tap-row" data-pick="folder"><span class="ic-box" style="background:var(--blue)">' + icon('folder') + '</span><span class="label">Add a whole folder<small>e.g. Music or Download: every song inside is added</small></span>' + icon('right', 'chev') + '</button>' : '') +
      '</div>' +
      '<p class="group-foot" style="padding:12px 4px 0">Songs already in the app are skipped automatically.</p>');
    sheet.onclick = function (e) {
      var b = e.target.closest('[data-pick]');
      if (!b) return;
      closeSheet(true);
      openPicker(b.dataset.pick === 'folder');
    };
  }

  function openPicker(folder) {
    var input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder) { input.webkitdirectory = true; input.setAttribute('webkitdirectory', ''); }
    // No audio-only filter on purpose (see above); iOS needs one to show music files
    else if (isIOS()) input.accept = 'audio/*';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = function () {
      var all = Array.prototype.slice.call(input.files || []);
      input.remove();
      if (all.length) runImport(all);
    };
    input.click();
  }

  async function runImport(all) {
    var files = all.filter(isAudioFile);
    var notAudio = all.length - files.length;
    if (!files.length) { toast(notAudio ? 'No songs in that selection' : 'Nothing selected'); return; }
    // Skip what's already here (same file name and size)
    var have = new Set(Array.from(S.tracks.values()).filter(function (t) { return t.source === 'local'; }).map(function (t) { return (t.fileName || '') + '|' + t.fileSize; }));
    var dupes = files.filter(function (f) { return have.has(f.name + '|' + f.size); }).length;
    files = files.filter(function (f) { return !have.has(f.name + '|' + f.size); });
    if (!files.length) { toast('Those songs are already in the app'); return; }
    var est = await storageEstimate();
    var need = files.reduce(function (n, f) { return n + f.size; }, 0);
    if (est.quota && need > (est.quota - est.usage) * 0.95) { toast('Not enough space: ' + fmtSize(need) + ' needed'); return; }

    var cancelled = false;
    var sheet = openSheet('<h3>Adding songs</h3><p class="sub" id="impSub">' + files.length + ' song' + (files.length === 1 ? '' : 's') + ' · ' + fmtSize(need) + '</p>' +
      '<div class="bar-wrap"><div class="bar-fill" id="impBar"></div></div>' +
      '<div class="msg" id="impNow" style="margin:10px 0 16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Starting…</div>' +
      '<button class="btn gray block tap" id="impCancel">Cancel</button>');
    $('#impCancel', sheet).onclick = function () { cancelled = true; this.disabled = true; this.textContent = 'Stopping…'; };
    var done = 0, failed = 0;
    for (var i = 0; i < files.length && !cancelled; i++) {
      var bar = $('#impBar', sheet), now = $('#impNow', sheet);
      if (now) now.textContent = 'Adding ' + (i + 1) + ' of ' + files.length + ' · ' + files[i].name;
      if (bar) bar.style.width = (i / files.length * 100) + '%';
      try { await importOne(files[i]); done++; }
      catch (e) {
        if (e && e.duplicate) { dupes++; continue; }
        failed++;
        if (e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''))) { cancelled = true; toast('Phone storage is full'); }
      }
      if (i % 5 === 4 && S.tab === 'library') renderTab(false); // let songs appear as they land
    }
    var summary = done + ' song' + (done === 1 ? '' : 's') + ' added' +
      (dupes ? ' · ' + dupes + ' already here' : '') + (failed ? ' · ' + failed + ' couldn’t be read' : '') + (cancelled && done + failed < files.length ? ' · stopped' : '');
    if (sheet.isConnected) {
      $('#impBar', sheet).style.width = '100%';
      $('#impNow', sheet).textContent = summary;
      var btn = $('#impCancel', sheet);
      btn.disabled = false; btn.className = 'btn block tap'; btn.textContent = 'Done';
      btn.onclick = function () { closeSheet(); };
    } else toast(summary);
    S.libFilter = 'all'; S.tab = 'library'; renderTab(false);
  }

  async function importOne(file, opts) {
    opts = opts || {};
    if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|flac|wav|ogg|opus|wma|webm)$/i.test(file.name)) throw new Error('not audio');
    var tags = {};
    try { tags = await readId3(file); } catch (e) {}
    if (opts.title) tags.title = opts.title; if (opts.artist) tags.artist = opts.artist; if (opts.album) tags.album = opts.album;
    var base = file.name.replace(/\.[^.]+$/, '');
    var guess = base.split(/\s+-\s+/);
    var duration = await new Promise(function (res) {
      var a = new Audio(); var url = URL.createObjectURL(file);
      a.preload = 'metadata'; a.src = url;
      a.onloadedmetadata = function () { var d = a.duration; URL.revokeObjectURL(url); res(isFinite(d) ? Math.round(d) : 0); };
      a.onerror = function () { URL.revokeObjectURL(url); res(-1); };
      setTimeout(function () { res(0); }, 8000);
    });
    if (duration === -1) throw new Error('unplayable');
    if (opts.duration) duration = opts.duration;
    var sha = null;
    try { sha = await blobSha256(file); } catch (e) {}
    var guessTitle = tags.title || (guess.length > 1 ? guess.slice(1).join(' - ') : base);
    var guessArtist = tags.artist || (guess.length > 1 ? guess[0] : 'Unknown');
    if (findLibraryDuplicate({ sha256: sha, title: guessTitle, artist: guessArtist, duration: duration })) {
      var de = new Error('duplicate'); de.duplicate = true; throw de;
    }
    var uid = 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    var cache = await caches.open(MEDIA_CACHE);
    await cache.put('/app/media/' + uid, new Response(file, { headers: { 'Content-Type': file.type || 'audio/mpeg', 'Content-Length': String(file.size) } }));
    var artReady = false;
    if (tags.picture) {
      await cache.put('/app/art/' + uid, new Response(tags.picture, { headers: { 'Content-Type': tags.picture.type || 'image/jpeg' } }));
      artReady = true;
    }
    var t = {
      uid: uid, source: 'local', status: 'ready', progress: 1,
      title: tags.title || (guess.length > 1 ? guess.slice(1).join(' - ') : base),
      artist: tags.artist || (guess.length > 1 ? guess[0] : 'Unknown'),
      album: tags.album || '', categoryName: tags.album || '',
      duration: duration, fileSize: file.size, format: (file.name.split('.').pop() || '').toLowerCase(),
      language: 'Other', mood: 'Mixed', artReady: artReady, fav: false, plays: 0, addedAt: Date.now(), fileName: file.name, sha256: sha,
    };
    S.tracks.set(uid, t);
    await saveTrack(t);
    return t;
  }

  // Minimal ID3v2.3/2.4 reader: title, artist, album, cover picture
  async function readId3(file) {
    var head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return {};
    var ver = head[3];
    if (ver < 3) return {};
    var syncsafe = function (b, o) { return (b[o] & 0x7f) << 21 | (b[o + 1] & 0x7f) << 14 | (b[o + 2] & 0x7f) << 7 | (b[o + 3] & 0x7f); };
    var u32 = function (b, o) { return (b[o] << 24 >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; };
    var size = syncsafe(head, 6);
    var buf = new Uint8Array(await file.slice(10, 10 + Math.min(size, 6 * 1024 * 1024)).arrayBuffer());
    var i = 0, out = {};
    if (head[5] & 0x40) i += ver === 4 ? syncsafe(buf, 0) : u32(buf, 0) + 4;
    function text(d) {
      var enc = d[0], bytes = d.subarray(1), str = '';
      try {
        if (enc === 0) str = new TextDecoder('latin1').decode(bytes);
        else if (enc === 1) str = new TextDecoder('utf-16').decode(bytes);
        else if (enc === 2) str = new TextDecoder('utf-16be').decode(bytes);
        else str = new TextDecoder('utf-8').decode(bytes);
      } catch (e) {}
      return str.replace(/\u0000/g, ' ').trim();
    }
    function picture(d) {
      var enc = d[0], p = 1, mime = '';
      while (p < d.length && d[p] !== 0) mime += String.fromCharCode(d[p++]);
      p++; p++; // null + picture type
      if (enc === 1 || enc === 2) { while (p + 1 < d.length && !(d[p] === 0 && d[p + 1] === 0)) p += 2; p += 2; }
      else { while (p < d.length && d[p] !== 0) p++; p++; }
      if (!/^image\//.test(mime)) mime = mime === 'JPG' || mime === 'jpg' ? 'image/jpeg' : mime === 'PNG' ? 'image/png' : 'image/jpeg';
      return new Blob([d.subarray(p)], { type: mime });
    }
    while (i + 10 <= buf.length) {
      var id = String.fromCharCode(buf[i], buf[i + 1], buf[i + 2], buf[i + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      var fsz = ver === 4 ? syncsafe(buf, i + 4) : u32(buf, i + 4);
      if (!fsz || i + 10 + fsz > buf.length) break;
      var d = buf.subarray(i + 10, i + 10 + fsz);
      i += 10 + fsz;
      if (id === 'TIT2') out.title = text(d);
      else if (id === 'TPE1') out.artist = text(d);
      else if (id === 'TALB') out.album = text(d);
      else if (id === 'APIC' && !out.picture) out.picture = picture(d);
    }
    return out;
  }

  // ------------------------------------------------------------------------
  // Duplicate guard (phone side). The hub runs the full engine (checksums +
  // audio fingerprints). Here the app never keeps two copies of one song:
  // imports skip songs already in the library, uploads ask the hub first,
  // and songs the hub merged are re-linked without downloading again.
  // ------------------------------------------------------------------------
  async function blobSha256(blob) {
    var h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(h)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  var DUP_NOISE = /\b(official|video|audio|lyrics?|lyrical|full\s+song|hd|hq|4k|8k|remaster(ed)?|visuali[sz]er|music\s+video|mv|explicit|clean|version|original|mix|song|songs|new|latest|from|movie|film|ost)\b/g;
  function dupNorm(x) {
    return String(x || '').toLowerCase()
      .replace(/\.(mp3|m4a|aac|flac|wav|ogg|opus|wma)$/i, '')
      .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
      .replace(/\s[|｜•·]\s.*$/, ' ')
      .replace(/\b(feat|ft|featuring|prod)\.?\s.*$/, ' ')
      .replace(DUP_NOISE, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  function dupTokens(x) { return new Set(x.split(' ').filter(function (w) { return w.length > 1 || /\p{N}/u.test(w); })); }
  function dupMetaSim(a, b) {
    var ta = dupTokens(dupNorm(a.title)), tb = dupTokens(dupNorm(b.title));
    var aa = dupTokens(normArtist(a.artist)), ab = dupTokens(normArtist(b.artist));
    function strip(set) { return new Set(Array.from(set).filter(function (w) { return !aa.has(w) && !ab.has(w); })); }
    var A = strip(ta), B = strip(tb);
    if (!A.size) A = ta; if (!B.size) B = tb;
    if (!A.size || !B.size) return 0;
    var inter = 0; A.forEach(function (w) { if (B.has(w)) inter++; });
    return inter / Math.max(A.size, B.size);
  }
  // c: { sha256, title, artist, duration }. Returns { t, kind } or null.
  function findLibraryDuplicate(c, exceptUid) {
    var all = Array.from(S.tracks.values()).filter(function (t) { return t.uid !== exceptUid && !t.removed && !t.live; });
    if (c.sha256) {
      var same = all.filter(function (t) { return t.sha256 && t.sha256 === c.sha256; })[0];
      if (same) return { t: same, kind: 'exact' };
    }
    if (c.youtubeId) {
      var yt = all.filter(function (t) { return t.youtubeId && t.youtubeId === c.youtubeId; })[0];
      if (yt) return { t: yt, kind: 'youtube' };
    }
    if (!c.duration) return null;
    var best = null, bs = 0;
    all.forEach(function (t) {
      if (!t.duration || Math.abs(t.duration - c.duration) > 2) return;
      var ms = dupMetaSim(c, t);
      if (ms >= 0.85 && ms > bs) { best = t; bs = ms; }
    });
    return best ? { t: best, kind: 'meta' } : null;
  }

  // Move everything about `from` (likes, plays, lyrics, playlists, what you
  // play together) onto `into`, then drop `from`. adoptFile: the two files
  // are byte-identical, so `into` takes over the audio already on the phone.
  async function absorbTrack(from, into, adoptFile) {
    if (!from || !into || from.uid === into.uid || !S.tracks.has(from.uid)) return;
    var cache = await caches.open(MEDIA_CACHE);
    var playing = Player.current && Player.current.uid === from.uid;
    if (adoptFile && into.status !== 'ready') {
      var media = await cache.match('/app/media/' + from.uid);
      if (media) {
        await cache.put('/app/media/' + into.uid, media);
        if (!into.artReady) {
          var art = await cache.match('/app/art/' + from.uid);
          if (art) { await cache.put('/app/art/' + into.uid, art); into.artReady = true; }
        }
        await deleteChunks(into.uid);
        into.status = 'ready'; into.progress = 1; into.error = null; into.replacing = false;
        into.sha256 = into.sha256 || from.sha256;
      }
    }
    if (from.fav && !into.fav) { into.fav = true; if (into.source !== 'local') queueOp({ t: 'fav', uid: into.uid, on: true }); }
    ['plays', 'skips', 'completes'].forEach(function (k) { if (from[k]) into[k] = (into[k] || 0) + from[k]; });
    if (from.lastPlayed && (!into.lastPlayed || from.lastPlayed > into.lastPlayed)) into.lastPlayed = from.lastPlayed;
    if (from.addedAt && (!into.addedAt || from.addedAt < into.addedAt)) into.addedAt = from.addedAt;
    if (from.lyricsOwn && !into.lyricsOwn) into.lyricsOwn = from.lyricsOwn;
    if (!into.lyrics && from.lyrics) into.lyrics = from.lyrics;
    into.absorbs = null;
    S.tracks.set(into.uid, into);
    await saveTrack(into);

    // References by uid
    var plChanged = false;
    S.playlists.forEach(function (pl) {
      var i = pl.uids.indexOf(from.uid);
      if (i === -1) return;
      plChanged = true;
      if (pl.uids.indexOf(into.uid) === -1) { pl.uids[i] = into.uid; queueOp({ t: 'pl_add', lid: pl.id, hubId: pl.hubId, uid: into.uid }); }
      else pl.uids.splice(i, 1);
    });
    if (plChanged) await savePlaylists();
    var g = REC.graph;
    if (g[from.uid]) {
      var row = g[into.uid] || (g[into.uid] = {});
      Object.keys(g[from.uid]).forEach(function (k) { if (k !== into.uid) row[k] = (row[k] || 0) + g[from.uid][k]; });
      delete g[from.uid];
    }
    Object.keys(g).forEach(function (k) { var r = g[k]; if (r[from.uid]) { if (k !== into.uid) r[into.uid] = (r[into.uid] || 0) + r[from.uid]; delete r[from.uid]; } });
    REC.log = REC.log.map(function (u) { return u === from.uid ? into.uid : u; });
    saveRec();
    var P = Player;
    P.queue = P.queue.map(function (u) { return u === from.uid ? into.uid : u; });
    P.upNext = P.upNext.filter(function (u) { return u !== from.uid; });

    // Drop the old copy (if it's playing right now, its audio stays until the next launch)
    if (playing) { P.current = into; var orphans = (await META.get('orphanMedia')) || []; orphans.push(from.uid); await META.set('orphanMedia', orphans); }
    else { await cache.delete('/app/media/' + from.uid); await cache.delete('/app/art/' + from.uid); }
    await deleteChunks(from.uid);
    await deleteTrackRow(from.uid);
    S.tracks.delete(from.uid);
  }

  // ------------------------------------------------------------------------
  // Uploads to the hub: a queue that keeps going after the sheet is closed.
  // Songs go up in 2 MB pieces, so progress is real, a dropped connection
  // only repeats one piece, and an interrupted upload continues where it
  // stopped the next time the app reaches the hub.
  // ------------------------------------------------------------------------
  var UP = (function () {
    var jobs = [], running = false, listeners = [];
    var ACTIVE = { queued: 1, uploading: 1, finishing: 1, waiting: 1 };
    function persist() {
      META.set('uploads', jobs.filter(function (j) { return j.state !== 'done' || Date.now() - (j.doneAt || 0) < 3600000; })
        .map(function (j) { return { uid: j.uid, title: j.title, state: j.state, sent: j.sent, size: j.size, id: j.id, sha: j.sha, msg: j.msg, doneAt: j.doneAt }; }));
    }
    function emit() {
      listeners.slice().forEach(function (fn) { try { fn(); } catch (e) {} });
      paintStrip();
      $$('[data-upring]').forEach(function (el) {
        var j = find(el.dataset.upring);
        var c = el.querySelector('.b'); if (c && j) c.style.strokeDashoffset = 56.5 * (1 - (j.size ? j.sent / j.size : 0));
      });
    }
    function find(uid) { return jobs.filter(function (j) { return j.uid === uid; })[0]; }
    function active() { return jobs.filter(function (j) { return ACTIVE[j.state]; }); }
    function add(t) {
      var j = find(t.uid);
      if (j && ACTIVE[j.state]) return j;
      if (j) jobs.splice(jobs.indexOf(j), 1);
      j = { uid: t.uid, title: t.title, state: 'queued', sent: 0, size: t.fileSize || 0, id: null, sha: t.sha256 || null, msg: '' };
      jobs.push(j); persist(); emit(); pump();
      return j;
    }
    async function load() {
      var saved = (await META.get('uploads')) || [];
      jobs = saved.map(function (j) { if (j.state === 'uploading' || j.state === 'finishing') j.state = 'waiting'; return j; });
    }
    async function pump() {
      if (running) return;
      running = true;
      try {
        var j;
        while ((j = jobs.filter(function (x) { return ACTIVE[x.state]; })[0])) {
          if (!S.hubOnline || !S.token) { if (j.state !== 'waiting') { j.state = 'waiting'; j.msg = 'Waiting for the hub'; persist(); emit(); } break; }
          await run(j);
          if (j.state === 'waiting') break; // connection trouble: try again on the next hub check
        }
      } finally { running = false; }
    }
    function authHeaders(extra) { return Object.assign({ Authorization: 'Bearer ' + S.token, 'X-App-Version': APP_VERSION }, extra || {}); }
    async function run(j) {
      var t = S.tracks.get(j.uid);
      if (!t) { j.state = 'error'; j.msg = 'The song is no longer on this phone'; persist(); emit(); return; }
      var cache = await caches.open(MEDIA_CACHE);
      var res0 = await cache.match('/app/media/' + t.uid);
      if (!res0) { j.state = 'error'; j.msg = 'The file is missing on this phone'; persist(); emit(); return; }
      var blob = await res0.blob();
      j.size = blob.size;
      try {
        if (!t.sha256) { t.sha256 = await blobSha256(blob); await saveTrack(t); }
        j.sha = t.sha256;
        // Start, or ask the hub how much of an earlier attempt it kept
        if (j.id) {
          try { var st = await api('/hub/uploads/' + j.id, { timeout: 15000 }); j.sent = st.data.received; }
          catch (e) { if (e.status === 404) { j.id = null; j.sent = 0; } else throw e; }
        }
        if (!j.id) {
          var cr = await api('/hub/uploads', { method: 'POST', timeout: 20000, body: { fileName: t.fileName || (t.title + '.' + (t.format || 'mp3')), size: blob.size, sha256: t.sha256, title: t.title, artist: t.artist || '' } });
          j.id = cr.data.id; j.sent = 0; j.chunk = cr.data.chunkSize;
        }
        j.state = 'uploading'; j.msg = ''; j.started = Date.now(); j.startSent = j.sent; persist(); emit();
        var CH = j.chunk || 2 * 1024 * 1024, fails = 0;
        while (j.sent < blob.size) {
          var piece = blob.slice(j.sent, Math.min(blob.size, j.sent + CH));
          var ctrl = new AbortController(), timer = setTimeout(function () { ctrl.abort(); }, 60000);
          var r;
          try {
            r = await fetch('/api/v1/hub/uploads/' + j.id + '?offset=' + j.sent, { method: 'PUT', headers: authHeaders({ 'Content-Type': 'application/octet-stream' }), body: piece, signal: ctrl.signal, cache: 'no-store' });
          } catch (e) {
            clearTimeout(timer);
            if (++fails > 4) throw new ApiError('Lost the hub connection', 'offline', 0);
            await sleep(1500 * fails); continue;
          }
          clearTimeout(timer);
          var data = await r.json().catch(function () { return {}; });
          if (r.status === 409 && data.received != null) { j.sent = data.received; continue; } // hub tells us where it is
          if (r.status === 404) { j.id = null; throw new ApiError('The upload expired, starting again', 'gone', 404); }
          if (!r.ok) throw new ApiError(data.error || 'Upload failed (' + r.status + ')', data.code || 'http', r.status);
          fails = 0; j.sent = data.received;
          var secs = (Date.now() - j.started) / 1000;
          j.speed = secs > 0.5 ? (j.sent - j.startSent) / secs : 0;
          persist(); emit();
        }
        j.state = 'finishing'; j.msg = 'Checking for duplicates and fixing the volume…'; persist(); emit();
        var fin = await api('/hub/uploads/' + j.id + '/finish', { method: 'POST', timeout: 240000 });
        var out = fin.data;
        // Hand this copy's likes, plays and playlists to the hub copy; reuse the
        // file if it's byte-identical, otherwise swap once the hub copy is down
        await syncPinned();
        var hubT = S.tracks.get(out.uid);
        if (hubT) {
          if (out.sha256 && out.sha256 === t.sha256) await absorbTrack(t, hubT, true);
          else { hubT.absorbs = t.uid; if (hubT.status === 'online') hubT.status = 'pending'; await saveTrack(hubT); DL.start(); }
        }
        j.state = 'done'; j.doneAt = Date.now();
        j.msg = out.status === 'duplicate' ? 'Already on the hub, linked' : out.status === 'upgraded' ? 'The hub kept your better-quality copy' :
          out.levelled ? 'Uploaded · volume fixed, the louder copy is downloading' : 'Uploaded';
        toast('“' + j.title + '”: ' + j.msg);
        renderTab(false);
      } catch (e) {
        if (e.code === 'gone') { j.state = 'queued'; }
        else if (e.code === 'offline' || e.code === 'timeout' || !e.status) { j.state = 'waiting'; j.msg = 'Connection lost. Continues when the hub is back'; }
        else { j.state = 'error'; j.msg = e.message || 'Upload failed'; }
      }
      persist(); emit();
    }
    return {
      add: add, find: find, active: active, load: load, pump: pump,
      all: function () { return jobs.slice(); },
      on: function (fn) { listeners.push(fn); }, off: function (fn) { listeners = listeners.filter(function (x) { return x !== fn; }); },
      retry: function (uid) { var j = find(uid); if (j) { j.state = 'queued'; j.msg = ''; persist(); emit(); pump(); } },
      cancel: function (uid) {
        var j = find(uid); if (!j) return;
        // The hub deletes unfinished uploads by itself after 48 hours
        jobs.splice(jobs.indexOf(j), 1); persist(); emit();
      },
      clearDone: function () { jobs = jobs.filter(function (j) { return j.state !== 'done'; }); persist(); emit(); },
    };
  })();

  function upLine(j) {
    var pct = j.size ? Math.round(j.sent / j.size * 100) : 0;
    if (j.state === 'uploading') return pct + '% · ' + fmtSize(j.sent) + ' of ' + fmtSize(j.size) + (j.speed ? ' · ' + fmtSize(j.speed) + '/s' : '');
    if (j.state === 'queued') return 'Waiting to start';
    if (j.state === 'finishing') return j.msg || 'Finishing on the hub…';
    return j.msg || '';
  }
  // A strip at the top of Library while anything is uploading
  function paintStrip() {
    var el = $('#upStrip');
    if (!el) return;
    var act = UP.active();
    if (!act.length) { el.hidden = true; return; }
    var j = act[0], pct = j.size ? j.sent / j.size * 100 : 0;
    el.hidden = false;
    el.innerHTML = '<span class="ic-box" style="background:var(--blue)">' + icon('upload') + '</span><span class="up-txt"><b>' + (act.length > 1 ? 'Uploading ' + act.length + ' songs' : 'Uploading “' + esc(j.title) + '”') + '</b><small>' + esc(upLine(j)) + '</small></span>' +
      '<span class="up-bar"><i style="width:' + pct.toFixed(1) + '%"></i></span>';
  }
  function uploadsSheet() {
    var sheet = openSheet('<h3>Uploads</h3><p class="sub">Uploads keep going while the app is open, and continue where they stopped next time.</p><div id="upList"></div>');
    function paint() {
      if (!sheet.isConnected) { UP.off(paint); return; }
      var all = UP.all().reverse();
      $('#upList', sheet).innerHTML = all.length ? all.map(function (j) {
        var pct = j.size ? j.sent / j.size * 100 : 0;
        return '<div class="up-row"><div class="up-txt"><b>' + esc(j.title) + '</b><small class="' + (j.state === 'error' ? 'err' : j.state === 'done' ? 'ok' : '') + '">' + esc(upLine(j)) + '</small>' +
          (j.state !== 'done' && j.state !== 'error' ? '<span class="up-bar"><i style="width:' + pct.toFixed(1) + '%"></i></span>' : '') + '</div>' +
          (j.state === 'error' ? '<button class="btn gray tap up-act" data-upretry="' + j.uid + '">Retry</button>' : '') +
          (j.state !== 'done' ? '<button class="ls-rm tap" data-upcancel="' + j.uid + '" aria-label="Cancel">' + icon('x') + '</button>' : '') + '</div>';
      }).join('') : '<div class="empty" style="padding:20px 0">' + icon('upload') + '<b>Nothing uploading</b></div>';
    }
    UP.on(paint); paint();
    sheet.onclick = function (e) {
      var r = e.target.closest('[data-upretry]'); if (r) { UP.retry(r.dataset.upretry); return; }
      var c = e.target.closest('[data-upcancel]'); if (c) { UP.cancel(c.dataset.upcancel); }
    };
  }

  async function uploadToHub(t) {
    if (!S.hubOnline || !S.token) { toast('Connect to the hub to upload'); return; }
    var existing = UP.find(t.uid);
    if (existing && UP.active().indexOf(existing) !== -1) { uploadsSheet(); return; }
    var sheet = openSheet('<h3>Upload to the hub</h3><p class="sub">“' + esc(t.title) + '” goes to the hub library and stays on this phone. If it’s quiet, the hub fixes its volume.</p>' +
      '<div class="bar-wrap"><div class="bar-fill" id="upBar"></div></div><div class="msg" id="upMsg" style="margin:10px 0 14px">Checking the hub library…</div>' +
      '<button class="btn block tap" id="upGo" disabled>Upload ' + fmtSize(t.fileSize) + '</button><div id="upAlt"></div>');
    var msg = function (text, cls) { var m = $('#upMsg', sheet); if (m) { m.className = 'msg' + (cls ? ' ' + cls : ''); m.textContent = text; } };
    var cache = await caches.open(MEDIA_CACHE);
    var res0 = await cache.match('/app/media/' + t.uid);
    if (!res0) { msg('The file is missing on this phone.', 'err'); return; }
    if (!t.sha256) { try { t.sha256 = await blobSha256(await res0.blob()); await saveTrack(t); } catch (e) {} }

    async function linkTo(match, sameFile) {
      msg('Linking it to your library…');
      await syncPinned();
      var hubT = S.tracks.get(match.uid);
      if (hubT) {
        if (sameFile || (match.sha256 && match.sha256 === t.sha256)) await absorbTrack(t, hubT, true);
        else { hubT.absorbs = t.uid; if (hubT.status === 'online') hubT.status = 'pending'; await saveTrack(hubT); DL.start(); }
      }
      closeSheet();
      renderTab(false);
    }
    try {
      var chk = await api('/hub/check', { method: 'POST', body: { sha256: t.sha256, title: t.title, artist: t.artist, duration: t.duration, link: true }, timeout: 20000 });
      var mt = chk.data.match;
      if (mt && chk.data.linked) { await linkTo(mt, true); toast('Already on the hub, linked. Nothing to upload'); return; }
      if (mt) {
        msg('The hub may already have this song: “' + mt.title + '”' + (mt.artist ? ' · ' + mt.artist : ''));
        $('#upAlt', sheet).innerHTML = '<button class="btn gray block tap" id="upLink" style="margin-top:10px">Use the hub’s copy</button>';
        $('#upLink', sheet).onclick = async function () {
          this.disabled = true;
          try { await api('/hub/check', { method: 'POST', body: { sha256: mt.sha256, link: true }, timeout: 20000 }); } catch (e) {}
          await linkTo(mt, false);
          toast('Linked to the hub’s copy');
        };
        $('#upGo', sheet).textContent = 'Upload mine anyway';
      } else msg('Not on the hub yet. Ready to upload');
    } catch (e) { msg('Ready'); }
    if (!sheet.isConnected) return;
    $('#upGo', sheet).disabled = false;
    $('#upGo', sheet).onclick = function () {
      this.disabled = true;
      UP.add(t);
      $('#upAlt', sheet).innerHTML = '<p class="hint" style="margin-top:10px;text-align:center">You can close this. It keeps uploading, and Library shows the progress.</p>';
      this.textContent = 'Uploading…';
      function paint() {
        if (!sheet.isConnected) { UP.off(paint); return; }
        var j = UP.find(t.uid); if (!j) return;
        $('#upBar', sheet).style.width = (j.size ? j.sent / j.size * 100 : 0) + '%';
        msg(upLine(j) || 'Starting…', j.state === 'error' ? 'err' : '');
        if (j.state === 'done') { UP.off(paint); setTimeout(function () { if (sheet.isConnected) closeSheet(); }, 900); }
        if (j.state === 'error') { var b = $('#upGo', sheet); b.disabled = false; b.textContent = 'Try again'; b.onclick = function () { this.disabled = true; UP.retry(t.uid); }; }
      }
      UP.on(paint); paint();
    };
  }

  // Remove a song you added from the hub (for everyone), and from this phone
  function removeFromHub(t) {
    if (!S.hubOnline) { toast('Connect to the hub to remove songs'); return; }
    var sheet = openSheet('<h3>Remove from the hub?</h3><p class="sub">“' + esc(t.title) + '” will be deleted from the hub for everyone, including its likes and playlist spots. Phones that already saved it keep their copy, marked “not on hub”.</p>' +
      '<button class="btn block tap danger-btn" id="rmGo">Remove from the hub</button><button class="btn plain block tap" id="rmNo">Cancel</button><div class="msg" id="rmMsg" style="text-align:center;margin-top:6px"></div>');
    $('#rmNo', sheet).onclick = function () { closeSheet(); };
    $('#rmGo', sheet).onclick = async function () {
      this.disabled = true; this.textContent = 'Removing…';
      try {
        await api('/tracks/' + t.uid, { method: 'DELETE', timeout: 20000 });
        await removeTrack(t.uid);
        closeSheet(); toast('“' + t.title + '” was removed from the hub');
        renderTab(false);
      } catch (e) {
        this.disabled = false; this.textContent = 'Remove from the hub';
        $('#rmMsg', sheet).className = 'msg err'; $('#rmMsg', sheet).textContent = e.message;
      }
    };
  }

  // ------------------------------------------------------------------------
  // Streaming key (for the audio player and covers) + saving songs
  // ------------------------------------------------------------------------
  var keyBusy = null;
  function refreshStreamKey(force) {
    if (!S.token) return Promise.resolve();
    if (!force && S.streamKey && S.streamKeyExp - Date.now() > 2 * 3600 * 1000) return Promise.resolve();
    if (keyBusy) return keyBusy;
    keyBusy = api('/stream-key', { timeout: 10000 }).then(function (r) {
      var had = !!S.streamKey;
      S.streamKey = r.data.key; S.streamKeyExp = r.data.exp;
      META.set('streamKey', { key: S.streamKey, exp: S.streamKeyExp, dev: S.device && S.device.id });
      if (!had) renderTab(false); // covers and streamable songs light up
    }).catch(function () {}).then(function () { keyBusy = null; });
    return keyBusy;
  }
  async function saveSong(t) {
    if (isSaved(t) || !isHubTrack(t.uid)) return;
    t.status = 'pending'; t.progress = 0; t.error = null;
    await saveTrack(t); DL.start();
    toast(S.hubOnline ? 'Saving “' + t.title + '” to this phone' : 'Will save “' + t.title + '” when the hub is online');
    renderTab(false);
  }
  async function unsaveSong(t) {
    if (!isHubTrack(t.uid)) return;
    if (Player.current && Player.current.uid === t.uid && isSaved(t) && !S.hubOnline) { toast('It’s playing and the hub is offline. Try again later'); return; }
    var cache = await caches.open(MEDIA_CACHE);
    await cache.delete('/app/media/' + t.uid);
    await deleteChunks(t.uid);
    t.status = 'online'; t.progress = 0;
    await saveTrack(t);
    toast('Removed from this phone. It still streams from the hub');
    renderTab(false);
  }
  function saveModeSheet() {
    var opts = [['off', 'Off', 'Songs stream from the hub. Save the ones you want.'], ['liked', 'Liked songs', 'Songs you like are saved for offline.'], ['all', 'All songs', 'Every song in your picks is saved. Uses the most space.']];
    var sheet = openSheet('<h3>Save songs automatically</h3><p class="sub">Saved songs play with no internet. Everything else streams from the hub.</p><div class="group" style="margin:0">' +
      opts.map(function (o) { return '<button class="row tap-row" data-sm="' + o[0] + '"><span class="label">' + o[1] + '<small>' + o[2] + '</small></span>' + ((S.saveMode || 'off') === o[0] ? '<span style="color:var(--accent)">' + icon('check') + '</span>' : '') + '</button>'; }).join('') + '</div>');
    sheet.onclick = async function (e) {
      var b = e.target.closest('[data-sm]'); if (!b) return;
      S.saveMode = b.dataset.sm; await META.set('saveMode', S.saveMode);
      var n = 0;
      for (var t of S.tracks.values()) { if (t.status === 'online' && !t.removed && autoSave(t)) { t.status = 'pending'; t.progress = 0; await saveTrack(t); n++; } }
      closeSheet();
      if (n) { DL.start(); toast('Saving ' + n + ' song' + (n === 1 ? '' : 's') + ' to this phone'); } else toast('Saved');
      renderTab(false);
    };
  }

  // ------------------------------------------------------------------------
  // Share a song / save it to the phone's Downloads (as a normal MP3 that
  // other apps, e.g. video editors, can use). Hub files carry title, artist
  // and cover tags.
  // ------------------------------------------------------------------------
  function songFileName(t) {
    var base = ((t.artist && !/^unknown$/i.test(t.artist) && t.title.toLowerCase().indexOf(t.artist.toLowerCase()) === -1 ? t.artist + ' - ' : '') + t.title)
      .replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'song';
    var ext = (t.format || (t.fileName || '').split('.').pop() || 'mp3').toLowerCase();
    if (!/^(mp3|m4a|aac|flac|wav|ogg|opus|webm)$/.test(ext)) ext = 'mp3';
    return base + '.' + ext;
  }
  var EXT_TYPES = { webm: 'audio/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg' };
  async function songBlob(t) {
    if (isSaved(t)) {
      var hit = await (await caches.open(MEDIA_CACHE)).match('/app/media/' + t.uid);
      if (hit) return await hit.blob();
    }
    if (!canStream(t)) throw new Error(S.hubOnline ? 'This song isn’t available right now' : 'Connect to the hub, or save the song first');
    var r = await fetch(mediaUrl(t));
    if (r.status === 401) { await refreshStreamKey(true); r = await fetch(mediaUrl(t)); } // the key expired or changed
    if (!r.ok) throw new Error('Couldn’t get the song from the hub');
    return await r.blob();
  }
  async function songFile(t) {
    var name = songFileName(t);
    var blob = await songBlob(t);
    var type = EXT_TYPES[name.split('.').pop()] || blob.type || 'audio/mpeg';
    return new File([blob], name, { type: type });
  }
  // Inside the Android app the native module writes the real file / opens the share sheet
  function nativePlugin(name) { var c = window.Capacitor; return c && c.Plugins && c.Plugins[name] ? c.Plugins[name] : null; }
  async function blobToBase64(blob) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1] || ''); }; r.onerror = function () { rej(new Error('Couldn’t read the song on this phone')); }; r.readAsDataURL(blob); });
  }
  // A card that stays up while a song is prepared for sharing / saving:
  // cover, a progress ring (real % when the Android app reports it) and size
  function busySheet(t, title) {
    var sheet = openSheet('<div class="busy">' +
      '<div class="busy-ring indet"><svg viewBox="0 0 64 64"><circle class="t" cx="32" cy="32" r="28"/><circle class="b" cx="32" cy="32" r="28" stroke-dasharray="175.9" stroke-dashoffset="132"/></svg>' +
        '<div class="busy-art" style="background-image:' + artCss(t) + '"></div></div>' +
      '<h3 class="busy-title">' + esc(title) + '</h3><p class="sub busy-sub">' + esc(t.title) + '</p><p class="busy-pct" id="busyPct">Getting the song ready…</p></div>');
    sheet.classList.add('busy-sheet');
    var ring = $('.busy-ring', sheet), bar = $('.busy-ring .b', sheet), pct = $('#busyPct', sheet);
    return {
      progress: function (done, total) {
        if (!sheet.isConnected) return;
        if (total > 0) {
          var f = Math.max(0, Math.min(1, done / total));
          ring.classList.remove('indet');
          bar.style.strokeDashoffset = String(175.9 * (1 - f));
          pct.textContent = Math.round(f * 100) + '% · ' + (done / 1048576).toFixed(1) + ' of ' + (total / 1048576).toFixed(1) + ' MB';
        } else if (done > 0) pct.textContent = (done / 1048576).toFixed(1) + ' MB…';
      },
      text: function (msg) { if (sheet.isConnected) pct.textContent = msg; },
      close: function () { if (sheet.isConnected) closeSheet(); },
    };
  }
  // Native file work with progress events (APK 1.2.2+ sends 'fileProgress')
  async function nativeFileOp(oni, method, args, busy) {
    var id = 'f' + Date.now().toString(36), h = null;
    if (nativeHas('OniNative', 'fileProgressSupported')) {
      try { h = await oni.addListener('fileProgress', function (d) { if (d && d.id === id) busy.progress(d.done || 0, d.total || 0); }); } catch (e) {}
    }
    try { return await oni[method](Object.assign({ progressId: id }, args)); }
    finally { if (h) try { h.remove(); } catch (e) {} }
  }

  async function nativeSource(t) {
    // Streamable: the app downloads it straight from the hub (no copy through the page)
    if (canStream(t) && !isSaved(t)) return { url: new URL(mediaUrl(t), location.href).href };
    return { base64: await blobToBase64(await songBlob(t)) };
  }
  async function saveToDownloads(t) {
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (oni) {
      var busy = busySheet(t, 'Saving to Downloads');
      try {
        var name = songFileName(t), src = await nativeSource(t);
        if (src.base64) busy.text('Almost ready…');
        var r = await nativeFileOp(oni, 'saveToDownloads', Object.assign({ name: name, mime: EXT_TYPES[name.split('.').pop()] || 'audio/mpeg' }, src), busy);
        busy.close();
        await sleep(350);
        alertSheet({ icon: 'check', tone: 'ok', title: 'Saved to Downloads', message: 'You’ll find it in ' + (r.path || 'Downloads/ONI Music') + ', ready for other apps.' });
      } catch (e) {
        busy.close(); await sleep(350);
        alertSheet({ icon: 'alert', tone: 'err', title: 'Couldn’t save the song', message: (e && e.message) || 'Something went wrong while saving.', detail: 'Check that your phone has free space, then try again.', retry: function () { saveToDownloads(t); } });
      }
      return;
    }
    toast('Preparing “' + t.title + '”…');
    try {
      var f = await songFile(t);
      var url = URL.createObjectURL(f);
      var a = document.createElement('a');
      a.href = url; a.download = f.name; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      toast('Saved to Downloads: ' + f.name);
    } catch (e) { toast(e.message); }
  }
  async function shareSong(t) {
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (oni) {
      var busy = busySheet(t, 'Preparing to share');
      try {
        var name = songFileName(t), src = await nativeSource(t);
        if (src.base64) busy.text('Almost ready…');
        await nativeFileOp(oni, 'shareFile', Object.assign({ name: name, mime: EXT_TYPES[name.split('.').pop()] || 'audio/mpeg', title: t.title }, src), busy);
        busy.close();
      } catch (e) {
        busy.close();
        setTimeout(function () { alertSheet({ icon: 'alert', tone: 'err', title: 'Couldn’t share the song', message: (e && e.message) || 'Something went wrong.', retry: function () { shareSong(t); } }); }, 350);
      }
      return;
    }
    var f;
    try { toast('Preparing to share…'); f = await songFile(t); }
    catch (e) { toast(e.message); return; }
    var data = { files: [f], title: t.title, text: t.title + (t.artist ? ' · ' + t.artist : '') };
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') toast('Couldn’t open sharing'); }
      return;
    }
    // This browser can't share files: save it instead, so it can be sent from Downloads
    saveToDownloads(t);
  }

  // ------------------------------------------------------------------------
  // Alerts: a designed sheet in the app's theme instead of browser pop-ups.
  // opts: { icon, tone: 'ok'|'err'|'warn'|'info', title, message, detail,
  //         retry: fn, action: { label, run }, report: errorText }
  // ------------------------------------------------------------------------
  function alertSheet(o) {
    o = o || {};
    var tone = o.tone || 'info';
    var sheet = openSheet('<div class="al-ic ' + tone + '">' + icon(o.icon || (tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert')) + '</div>' +
      '<h3 class="al-title">' + esc(o.title || 'Something went wrong') + '</h3>' +
      (o.message ? '<p class="al-msg">' + esc(o.message) + '</p>' : '') +
      (o.detail ? '<p class="al-detail">' + esc(o.detail) + '</p>' : '') +
      '<div class="al-btns">' +
        (o.action ? '<button class="btn block tap" id="alAct">' + esc(o.action.label) + '</button>' : '') +
        (o.retry ? '<button class="btn block tap" id="alRetry">Try again</button>' : '') +
        (o.report ? '<button class="btn gray block tap" id="alReport">Report this</button>' : '') +
        '<button class="btn ' + (o.action || o.retry ? 'plain' : '') + ' block tap" id="alOk">' + (o.action || o.retry ? 'Not now' : 'OK') + '</button>' +
      '</div>');
    sheet.classList.add('al-sheet');
    if (o.sticky) {
      sheet.classList.add('sticky');
      var x = document.createElement('button');
      x.className = 'sheet-x tap'; x.setAttribute('aria-label', 'Close'); x.innerHTML = icon('x');
      x.onclick = function () { closeSheet(); };
      sheet.appendChild(x);
    }
    if (tone === 'err' || tone === 'warn') haptic();
    $('#alOk', sheet).onclick = function () { closeSheet(); };
    var r = $('#alRetry', sheet); if (r) r.onclick = function () { closeSheet(); setTimeout(o.retry, 300); };
    var a = $('#alAct', sheet); if (a) a.onclick = function () { closeSheet(); setTimeout(o.action.run, 300); };
    var rp = $('#alReport', sheet); if (rp) rp.onclick = function () {
      closeSheet(true);
      setTimeout(function () { reportSheet(null); var d = $('#fbDetails'); if (d) d.value = 'What I was doing:\n\n---\nError: ' + String(o.report).slice(0, 1500); }, 350);
    };
    return sheet;
  }

  // Run fn once no alert/permission sheet is open (so popups never cover each other)
  function whenNoAlert(fn, tries) {
    tries = tries || 0;
    if (document.querySelector('.al-sheet') && tries < 120) { setTimeout(function () { whenNoAlert(fn, tries + 1); }, 700); return; }
    fn();
  }

  // Unexpected errors: tell the person once (not for every repeat) and offer a report
  var lastErrAt = 0, lastErrMsg = '';
  function onAppError(msg, stack) {
    msg = String(msg || 'Unknown error');
    if (/ResizeObserver loop|Script error\.?$|AbortError|NotAllowedError|The play\(\) request was interrupted|play\(\) failed/i.test(msg)) return; // harmless browser noise
    var now = Date.now();
    if (msg === lastErrMsg && now - lastErrAt < 60000) return;
    lastErrAt = now; lastErrMsg = msg;
    console.error('[ONI]', msg, stack || '');
    applog('error', { msg: msg.slice(0, 500), stack: String(stack || '').slice(0, 1500) });
    if (!document.querySelector('#page') || document.querySelector('.al-sheet')) return;
    alertSheet({ tone: 'err', title: 'Something went wrong', message: 'Part of the app hit a problem. Your songs and settings are safe.', detail: msg.slice(0, 160), report: msg + (stack ? '\n' + String(stack).slice(0, 1200) : '') + '\napp ' + APP_VERSION + (isNativeApp() ? ' (Android app)' : ' (Lite)') });
  }
  window.addEventListener('error', function (e) { onAppError(e.message, e.error && e.error.stack); });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; if (r instanceof ApiError) return; /* hub/network errors already have their own messages */ onAppError(r && (r.message || r), r && r.stack); });

  // Android app, first launch: ask for what keeps the music playing, with reasons
  async function nativeStartupPermissions(force) {
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (!oni) return;
    if (!force && await META.get('permsAsked')) return;
    var st = {};
    try { st = await oni.permissionStatus(); } catch (e) { return; }
    var items = [
      { k: 'notifications', ic: 'music', title: 'Notifications', why: 'Shows the player on your lock screen and in the notification bar.', need: st.sdk >= 33 },
      { k: 'battery', ic: 'moon', title: 'Keep playing with the screen off', why: 'Stops battery saving from cutting your music.', need: true },
      { k: 'storage', ic: 'download', title: 'Save to Downloads', why: 'Lets you save songs as files for other apps.', need: st.sdk && st.sdk <= 28 },
    ].filter(function (i) { return i.need; });
    var sheet = openSheet('<div class="al-ic info">' + icon('shield') + '</div><h3 class="al-title" style="text-align:center">So your music keeps playing</h3>' +
      '<p class="al-msg" style="text-align:center">ONI Music needs a few things from Android. You can change them later in Settings.</p>' +
      '<div class="perm-list">' + items.map(function (i) {
        return '<div class="perm-row" data-pk="' + i.k + '"><span class="ic-box" style="background:var(--accent)">' + icon(i.ic) + '</span><span class="perm-txt"><b>' + i.title + '</b><small>' + i.why + '</small></span><span class="perm-st"></span></div>';
      }).join('') + '</div>' +
      '<div class="al-btns"><button class="btn block tap" id="permGo">Allow</button><button class="btn plain block tap" id="permLater">Later</button></div>');
    sheet.classList.add('al-sheet');
    function paint(state) {
      st = state || st;
      $$('.perm-row', sheet).forEach(function (r) {
        var v = st[r.dataset.pk], ok = v === 'granted';
        r.classList.toggle('ok', ok);
        r.querySelector('.perm-st').innerHTML = ok ? icon('check') : '';
      });
      var all = items.every(function (i) { return st[i.k] === 'granted'; });
      var go = $('#permGo', sheet); if (go) { go.textContent = all ? 'Done' : 'Allow'; }
      return all;
    }
    paint(st);
    META.set('permsAsked', true);
    var waitingBattery = false;
    function onBack() {
      if (document.hidden || !sheet.isConnected || !waitingBattery) return;
      waitingBattery = false;
      oni.permissionStatus().then(function (s2) { paint(s2); }).catch(function () {});
    }
    document.addEventListener('visibilitychange', onBack);
    $('#permLater', sheet).onclick = function () { document.removeEventListener('visibilitychange', onBack); closeSheet(); };
    $('#permGo', sheet).onclick = async function () {
      if (paint()) { document.removeEventListener('visibilitychange', onBack); closeSheet(); toast('All set'); return; }
      var btn = this; btn.disabled = true;
      try { paint(await oni.requestStartupPermissions()); } catch (e) {}
      if (st.battery !== 'granted') {
        waitingBattery = true;
        try { await oni.requestBatteryExemption(); } catch (e) { alertSheet({ tone: 'warn', title: 'Battery setting not available', message: e.message || 'Your phone doesn’t offer this setting. Music may stop with the screen off on some phones.' }); }
        // Android's battery dialog doesn't always tell the page when it closes: re-check for a while
        var n = 0, poll = setInterval(function () {
          if (!sheet.isConnected || ++n > 40) { clearInterval(poll); return; }
          oni.permissionStatus().then(function (s2) { if (paint(s2)) clearInterval(poll); }).catch(function () {});
        }, 1000);
      }
      btn.disabled = false;
    };
  }

  // Slower phones: lighter effects (no blur, blending or petals) so it never stutters
  async function tuneEffects() {
    var low = (navigator.deviceMemory && navigator.deviceMemory <= 3) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (oni && nativeHas('OniNative', 'lastCrash')) oni.lastCrash().then(function (c) { if (c && c.text) { applog('crash', { at: c.at, text: String(c.text).slice(0, 6000) }); } }).catch(function () {});
    if (oni) { try { var d = await oni.deviceInfo(); S.deviceInfo = d; applog('start', { apk: d.appVersion, sdk: d.sdk, model: d.maker + ' ' + d.model, ram: d.ramMb, webview: navigator.userAgent.match(/Chrome\/[\d.]+/) && navigator.userAgent.match(/Chrome\/[\d.]+/)[0] }); setTimeout(checkApkUpdate, 6000); if (d.lowRam || (d.ramMb && d.ramMb < 3500)) low = true; } catch (e) {} }
    document.documentElement.classList.toggle('lowfx', !!low);
  }

  // Compatibility: what this phone/browser can do, checked once at start
  function webViewMajor() { var m = navigator.userAgent.match(/Chrome\/(\d+)/); return m ? parseInt(m[1], 10) : 0; }
  function androidVersion() { var m = navigator.userAgent.match(/Android (\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; }
  function checkCompat() {
    var issues = [];
    if (!window.indexedDB || !window.caches || !('serviceWorker' in navigator)) issues.push({ hard: true, title: 'This browser can’t run ONI Music', msg: 'It can’t store songs for offline use. Open ONI Music in Chrome, Edge or Safari, or install the ONI Music app.' });
    if (isNativeApp()) {
      var wv = webViewMajor(), av = androidVersion();
      if (av && av < 7) issues.push({ hard: false, title: 'Your Android version is old', msg: 'Android ' + av + ' may not play everything smoothly. Android 8 or newer is recommended.' });
      if (wv && wv < 90) issues.push({ hard: wv < 70, title: 'Update Android System WebView', msg: 'ONI Music runs on Android System WebView ' + wv + ', which is too old. Update it (and Chrome) from the Play Store.', action: { label: 'Open Play Store', run: function () { var oni = nativePlugin('OniNative'); var u = 'https://play.google.com/store/apps/details?id=com.google.android.webview'; if (oni) oni.openExternal({ url: u }).catch(function () {}); else location.href = u; } } });
    }
    if (!issues.length) return true;
    var i = issues[0];
    var key = 'oni_compat_seen_' + i.title;
    try { if (!i.hard && localStorage.getItem(key)) return true; localStorage.setItem(key, '1'); } catch (e) {}
    setTimeout(function () { alertSheet({ tone: i.hard ? 'err' : 'warn', icon: 'phone', title: i.title, message: i.msg, action: i.action }); }, 900);
    return !i.hard;
  }

  // ------------------------------------------------------------------------
  // Listen together: nearby people scan a QR code and hear what you play,
  // in sync, in their browser. Runs through the hub.
  // ------------------------------------------------------------------------
  var PARTY = { code: null, listeners: 0, pushT: null, beat: null, lastPush: 0, offset: 0, rtt: Infinity, clockT: null, outLat: 0, mode: 'hub', lanUrl: '', lanReady: null, lanSending: null, lanArt: {} };
  function lanAvailable() { return isNativeApp() && nativeHas('OniNative', 'lanStart'); }
  // How long this phone's speaker/earbuds take to play a sound (Bluetooth adds a lot)
  function measureOutLat() {
    try {
      var C = window.AudioContext || window.webkitAudioContext; if (!C) return 0;
      var c = new C(); var v = (c.outputLatency || 0) + (c.baseLatency || 0); c.close && c.close();
      return Math.max(0, Math.min(0.6, v));
    } catch (e) { return 0; }
  }
  // NTP-style clock sync with the hub: several quick pings, keep the one
  // with the shortest round trip (its midpoint is the most accurate)
  async function partyClock(samples) {
    var best = null;
    for (var i = 0; i < samples; i++) {
      try {
        var t0 = performance.now(), w0 = Date.now();
        var r = await fetch('/api/party/time', { cache: 'no-store' });
        var j = await r.json(), rtt = performance.now() - t0;
        var off = j.t - (w0 + rtt / 2);
        if (!best || rtt < best.rtt) best = { rtt: rtt, off: off };
      } catch (e) {}
    }
    if (best && (best.rtt <= PARTY.rtt * 1.5 || PARTY.rtt === Infinity)) { PARTY.offset = best.off; PARTY.rtt = best.rtt; }
    else if (best) { PARTY.rtt = PARTY.rtt * 1.2; } // let a stale best sample age out
  }
  function partyPush(now) {
    if (PARTY.code && PARTY.mode === 'lan') { clearTimeout(PARTY.pushT); PARTY.pushT = setTimeout(lanPush, now ? 0 : 250); return; }
    if (!PARTY.code || !S.hubOnline) return;
    clearTimeout(PARTY.pushT);
    PARTY.pushT = setTimeout(function () {
      var cur = Player.current;
      if (!cur || cur.live) return;
      PARTY.lastPush = Date.now();
      // The position and the shared-clock time are read at the same instant
      var pos = audio.currentTime || 0, at = Date.now() + PARTY.offset;
      api('/party/' + PARTY.code, { method: 'PUT', timeout: 8000, body: { uid: /^local-/.test(cur.uid) ? '' : cur.uid, title: cur.title, artist: cur.artist || '', position: pos, playing: !audio.paused, at: Math.round(at), outLat: PARTY.outLat } })
        .then(function (r) { PARTY.listeners = r.data.listeners; paintParty(); })
        .catch(function (e) { if (e.status === 404) { partyStop(true); toast('The listening session ended'); } });
    }, now ? 0 : 250);
  }
  function paintParty() {
    var b = $('#pPartyBtn'), badge = $('#pPartyBadge');
    if (b) b.classList.toggle('on', !!PARTY.code);
    if (badge) badge.textContent = PARTY.code ? String(PARTY.listeners || '') : '';
    var cnt = $('#ptCount'); if (cnt) cnt.textContent = (PARTY.listeners === 1 ? '1 person listening' : (PARTY.listeners || 0) + ' people listening') + (PARTY.rtt < Infinity ? ' · clock ±' + Math.max(1, Math.round(PARTY.rtt / 2)) + ' ms' : '');
  }
  async function partyStart() {
    var r = await api('/party', { method: 'POST', timeout: 10000 });
    PARTY.code = r.data.code; PARTY.listeners = r.data.listeners || 0;
    clearInterval(PARTY.beat);
    // A heartbeat keeps the room open and corrects listeners' clocks
    await partyClock(10);
    PARTY.outLat = measureOutLat();
    PARTY.beat = setInterval(function () { if (Date.now() - PARTY.lastPush > 2500 && !audio.paused) partyPush(true); else if (Date.now() - PARTY.lastPush > 9000) partyPush(true); }, 3000);
    clearInterval(PARTY.clockT);
    PARTY.clockT = setInterval(function () { partyClock(4); }, 15000);
    partyPush(true); paintParty();
    return r.data;
  }
  // ---- Listen together over Wi-Fi / hotspot: this phone is the server ----
  async function lanStart() {
    var oni = nativePlugin('OniNative');
    var d = await oni.lanStart({ host: (S.device && (S.device.owner || S.device.name)) || 'ONI Music' });
    if (!d.url) { oni.lanStop().catch(function () {}); throw new Error('Turn on Wi-Fi or your phone’s hotspot first, then try again.'); }
    PARTY.mode = 'lan'; PARTY.code = d.code; PARTY.lanUrl = d.url; PARTY.listeners = 0;
    PARTY.offset = 0; PARTY.rtt = 0; PARTY.lanReady = null; PARTY.lanArt = {};
    PARTY.outLat = measureOutLat();
    clearInterval(PARTY.beat); clearInterval(PARTY.clockT);
    PARTY.beat = setInterval(function () { if (Date.now() - PARTY.lastPush > 2500 && !audio.paused) lanPush(); else if (Date.now() - PARTY.lastPush > 9000) lanPush(); }, 3000);
    lanPush(); paintParty();
    applog('party', { mode: 'lan', ips: d.ips });
    return d;
  }
  function lanUid(t) { return String(t.uid).replace(/[^A-Za-z0-9_-]/g, ''); }
  function b64(blob) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1] || ''); }; r.onerror = function () { rej(new Error('Couldn’t read the song')); }; r.readAsDataURL(blob); }); }
  // Hand the current song (and cover) to the phone's server before announcing it
  async function lanSend(t) {
    var oni = nativePlugin('OniNative'), uid = lanUid(t);
    var blob = await songBlob(t);
    var has = await oni.lanHas({ uid: uid, kind: 'audio' });
    if (has.size !== blob.size) {
      var CH = 512 * 1024;
      for (var off = 0; off < blob.size; off += CH) {
        if (PARTY.mode !== 'lan' || !PARTY.code) return false;
        await oni.lanFile({ uid: uid, kind: 'audio', mime: blob.type || 'audio/mpeg', append: off > 0, data: await b64(blob.slice(off, off + CH)) });
      }
    }
    try {
      var ar = await fetch(artUrl(t)); var ab = ar.ok ? await ar.blob() : null;
      if (ab && ab.size > 300 && ab.size < 3 * 1024 * 1024) { await oni.lanFile({ uid: uid, kind: 'art', mime: ab.type || 'image/jpeg', data: await b64(ab) }); PARTY.lanArt[uid] = true; }
    } catch (e) {}
    return true;
  }
  function lanPush() {
    if (PARTY.mode !== 'lan' || !PARTY.code) return;
    var cur = Player.current, oni = nativePlugin('OniNative');
    PARTY.lastPush = Date.now();
    var st;
    if (!cur || cur.live) st = { uid: null, title: cur && cur.live ? 'Live radio isn’t shared' : '', artist: '', playing: false, position: 0, at: Date.now(), local: false };
    else {
      var uid = lanUid(cur);
      if (PARTY.lanReady !== uid) {
        // tell listeners what's coming, send the file, then announce it
        st = { uid: null, title: 'Getting “' + cur.title + '” ready…', artist: '', playing: false, position: 0, at: Date.now(), local: false };
        if (PARTY.lanSending !== uid) {
          PARTY.lanSending = uid;
          lanSend(cur).then(function (ok) { if (ok && Player.current === cur) { PARTY.lanReady = uid; lanPush(); } })
            .catch(function (e) { toast('Couldn’t share “' + cur.title + '” with listeners: ' + (e.message || 'error')); applog('party', { mode: 'lan', err: String(e.message || e).slice(0, 200) }); })
            .then(function () { if (PARTY.lanSending === uid) PARTY.lanSending = null; });
        }
      } else {
        // position and time are read at the same instant, on this phone's clock (the shared clock)
        var pos = audio.currentTime || 0;
        st = { uid: uid, title: cur.title, artist: cur.artist || '', position: pos, playing: !audio.paused, at: Date.now(), outLat: PARTY.outLat,
          duration: Math.round(cur.duration || audio.duration || 0), hasArt: !!PARTY.lanArt[uid], local: false };
      }
    }
    oni.lanState({ state: st }).then(function (r) { PARTY.listeners = r.listeners; paintParty(); })
      .catch(function (e) { if (e && e.code === 'ended') { partyStop(true); toast('Listening together stopped'); } });
  }
  function qrSvg(rows, size) {
    var r = String(rows || '').split(','), d = '';
    for (var y = 0; y < r.length; y++) for (var x = 0; x < r[y].length; x++) if (r[y][x] === '1') d += 'M' + x + ' ' + y + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges"><rect width="' + size + '" height="' + size + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  function partyStop(quiet) {
    if (PARTY.code && PARTY.mode === 'lan') { var lo = nativePlugin('OniNative'); if (lo) lo.lanStop().catch(function () {}); PARTY.mode = 'hub'; PARTY.lanReady = null; PARTY.lanUrl = ''; }
    else if (PARTY.code && !quiet) api('/party/' + PARTY.code, { method: 'DELETE', timeout: 8000 }).catch(function () {});
    PARTY.code = null; PARTY.listeners = 0; clearInterval(PARTY.beat); clearInterval(PARTY.clockT); PARTY.rtt = Infinity; paintParty();
  }
  async function partySheet(force) {
    if (PARTY.code && PARTY.mode === 'lan') return lanSheet();
    if (!force && !PARTY.code && lanAvailable()) {
      if (!S.hubOnline) return lanSheet();
      var pick = openSheet('<h3>Listen together</h3><p class="sub">Others hear what you play, in sync, in their browser. Nothing to install.</p><div class="group" style="margin:0">' +
        '<button class="row tap-row" data-pm="hub"><span class="ic-box" style="background:var(--blue)">' + icon('cloud') + '</span><span class="label">Anywhere, through the hub<small>Works over the internet · hub songs only</small></span>' + icon('right', 'chev') + '</button>' +
        '<button class="row tap-row" data-pm="lan"><span class="ic-box" style="background:var(--green)">' + icon('hotspot') + '</span><span class="label">Same Wi-Fi or your hotspot<small>No internet or hub needed · any song, even phone-only ones</small></span>' + icon('right', 'chev') + '</button></div>');
      pick.onclick = function (e) { var b = e.target.closest('[data-pm]'); if (!b) return; closeSheet(true); if (b.dataset.pm === 'lan') lanSheet(); else partySheet(true); };
      return;
    }
    if (!S.hubOnline) { toast(lanAvailable() ? 'Listening together needs the hub, or use Wi-Fi mode' : 'Listening together needs the hub (or update the Android app for Wi-Fi mode)'); return; }
    var sheet = openSheet('<h3>Listen together</h3><p class="sub">Nearby people scan this with their phone camera and hear what you play, in sync. No app needed.</p>' +
      '<div class="pt-qr" id="ptQr"><span class="spin-sm"></span></div>' +
      '<div class="pt-code" id="ptCode"></div>' +
      '<div class="pt-count" id="ptCount"></div>' +
      '<div class="trim-btns"><button class="btn gray tap" id="ptShare">' + icon('share') + ' Send link</button><button class="btn gray tap" id="ptCopy">' + icon('link') + ' Copy link</button></div>' +
      '<p class="hint" style="margin:12px 2px">Songs saved only on this phone can’t be heard by others. Hub songs can.</p>' +
      '<button class="btn block tap danger-btn" id="ptStop">Stop listening together</button>');
    try {
      var d = PARTY.code ? { code: PARTY.code } : await partyStart();
      if (!sheet.isConnected) return;
      var link = location.origin + '/listen/' + d.code;
      $('#ptQr', sheet).innerHTML = '<img src="/listen/' + d.code + '/qr.svg?' + Date.now() + '" alt="QR code to listen together">';
      $('#ptCode', sheet).innerHTML = 'or open <b>' + esc(location.host + '/listen/' + d.code) + '</b>';
      paintParty();
      $('#ptShare', sheet).onclick = function () {
        if (navigator.share) navigator.share({ title: 'Listen with me on ONI Music', url: link }).catch(function () {});
        else { navigator.clipboard && navigator.clipboard.writeText(link); toast('Link copied'); }
      };
      $('#ptCopy', sheet).onclick = function () {
        if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { toast('Link copied'); }).catch(function () { toast(link); });
        else toast(link);
      };
      $('#ptStop', sheet).onclick = function () { partyStop(); closeSheet(); toast('Stopped listening together'); };
      if (!Player.current) $('#ptCount', sheet).textContent = 'Play a song: they’ll hear it as soon as you do';
    } catch (e) {
      if (sheet.isConnected) { $('#ptQr', sheet).innerHTML = '<div class="msg err">' + esc(e.message) + '</div>'; }
    }
  }

  async function lanSheet() {
    var sheet = openSheet('<h3>Listen together · Wi-Fi</h3><p class="sub">People on the same Wi-Fi, or connected to your hotspot, scan this with their camera. No internet or hub needed.</p>' +
      '<div class="pt-qr" id="ptQr"><span class="spin-sm"></span></div>' +
      '<div class="pt-code" id="ptCode"></div>' +
      '<div class="pt-count" id="ptCount"></div>' +
      '<div class="trim-btns"><button class="btn gray tap" id="ptShare">' + icon('share') + ' Send link</button><button class="btn gray tap" id="ptCopy">' + icon('link') + ' Copy link</button></div>' +
      (nativeHas('OniNative', 'lanPeersFind') ? '<div class="section-head" style="padding:16px 2px 6px"><h2 style="font-size:17px">Nearby phones with ONI Music</h2><button id="pfAgain">Search again</button></div><div id="pfList" class="pf-list"></div>' : '') +
      '<p class="hint" style="margin:12px 2px">No Wi-Fi around? Turn on your phone’s hotspot and let friends join it. Keep this app open or playing so they keep hearing it.</p>' +
      '<button class="btn block tap danger-btn" id="ptStop">Stop listening together</button>');
    try {
      if (!PARTY.code) await lanStart();
      if (!sheet.isConnected) return;
      var link = PARTY.lanUrl;
      var q = await nativePlugin('OniNative').qr({ text: link });
      $('#ptQr', sheet).innerHTML = qrSvg(q.rows, q.size);
      $('#ptCode', sheet).innerHTML = 'or open <b>' + esc(link.replace(/^http:\/\//, '')) + '</b>';
      paintParty();
      $('#ptShare', sheet).onclick = function () {
        if (navigator.share) navigator.share({ title: 'Listen with me on ONI Music', text: 'Join my Wi-Fi or hotspot, then open', url: link }).catch(function () {});
        else { navigator.clipboard && navigator.clipboard.writeText(link); toast('Link copied'); }
      };
      $('#ptCopy', sheet).onclick = function () { if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { toast('Link copied'); }).catch(function () { toast(link); }); else toast(link); };
      $('#ptStop', sheet).onclick = function () { partyStop(); closeSheet(); toast('Stopped listening together'); };
      if (!Player.current) $('#ptCount', sheet).textContent = 'Play a song: they’ll hear it as soon as you do';
      if ($('#pfList', sheet)) { findPeers(sheet); $('#pfAgain', sheet).onclick = function () { findPeers(sheet); }; }
    } catch (e) {
      if (sheet.isConnected) $('#ptQr', sheet).innerHTML = '<div class="msg err">' + esc(e.message || 'Couldn’t start') + '</div>';
    }
  }
  // Phones on this Wi-Fi / hotspot that have ONI Music open: invite them directly
  var invited = {};
  async function findPeers(sheet) {
    var box = $('#pfList', sheet); if (!box) return;
    box.innerHTML = '<div class="pf-scan"><span class="net-wave"><i></i><i></i><i></i><i></i><i></i></span> Looking for phones nearby…</div>';
    var list = [];
    try { list = ((await nativePlugin('OniNative').lanPeersFind({ ms: 2500 })).peers) || []; } catch (e) {}
    if (!sheet.isConnected) return;
    if (!list.length) { box.innerHTML = '<p class="pf-none">No phones found. They need ONI Music open (or in the background) on the same Wi-Fi or your hotspot.</p>'; return; }
    box.innerHTML = list.map(function (p, i) {
      var done = invited[p.id];
      return '<div class="pf-row" style="animation-delay:' + i * 50 + 'ms"><span class="pf-ic">' + icon('phone') + '</span><span class="pf-meta"><b>' + esc(p.name || 'ONI Music') + '</b><small>' + esc(p.model || p.ip) + '</small></span>' +
        '<button class="btn ' + (done ? 'gray' : '') + ' tap pf-inv" data-pf="' + i + '"' + (done ? ' disabled' : '') + '>' + (done ? icon('check') + ' Invited' : 'Invite') + '</button></div>';
    }).join('');
    box.onclick = async function (e) {
      var b = e.target.closest('[data-pf]'); if (!b || b.disabled) return;
      var p = list[+b.dataset.pf]; b.disabled = true; b.innerHTML = '<span class="spin-sm"></span>';
      try {
        await nativePlugin('OniNative').lanInvite({ ip: p.ip, url: PARTY.lanUrl, host: lanHostName(), song: Player.current ? Player.current.title : '' });
        invited[p.id] = true; haptic();
        b.classList.add('gray'); b.innerHTML = icon('check') + ' Invited';
        toast('Invited ' + (p.name || 'them'));
      } catch (er) { b.disabled = false; b.textContent = 'Invite'; toast(er.message || 'The invite didn’t go through'); }
    };
  }
  function lanHostName() {
    var n = (S.device && (S.device.owner || S.device.name)) || (S.deviceInfo && (S.deviceInfo.maker + ' ' + S.deviceInfo.model)) || 'ONI Music';
    return String(n).charAt(0).toUpperCase() + String(n).slice(1);
  }

  // This phone answers "who's here?" and receives invites while the app runs
  var lastInvite = { url: '', at: 0 };
  function initPeers() {
    var oni = isNativeApp() && nativePlugin('OniNative');
    if (!oni || !nativeHas('OniNative', 'lanPeersStart')) return;
    try {
      var r = oni.addListener('lanInvite', function (d) {
        if (!d || !d.url) return;
        if (d.url === lastInvite.url && Date.now() - lastInvite.at < 15000) return; // the same invite arrives a few times
        lastInvite = { url: d.url, at: Date.now() };
        if (PARTY.code && PARTY.mode === 'lan') return; // hosting ourselves
        applog('party', { mode: 'lan', invited: true });
        haptic();
        whenNoAlert(function () {
          alertSheet({ tone: 'info', icon: 'hotspot', title: (d.host || 'Someone nearby') + ' wants you to listen together',
            message: d.song ? 'They’re playing “' + d.song + '”. Join to hear it with them, in sync.' : 'Join to hear what they play, in sync.',
            detail: 'Works on this Wi-Fi or hotspot, no internet needed.',
            action: { label: 'Join', run: function () { if (Player.current && !audio.paused) audio.pause(); oni.openListener({ url: d.url }).catch(function (e) { toast(e.message || 'Couldn’t join'); }); } } });
        });
      });
      if (r && typeof r.catch === 'function') r.catch(function () {});
    } catch (e) {}
    var start = function () { oni.lanPeersStart({ name: lanHostName() }).catch(function () {}); };
    start();
    // the name may arrive later (pairing info, phone details)
    setTimeout(start, 8000);
  }

  // On the phone (Android 1.5.1+): measure the saved copy with ffmpeg and swap
  // in a louder one. Used for phone-only songs, and for any saved song while
  // the hub is offline (the hub's own copy is then left as it is).
  function canFixOnPhone(t) { return isNativeApp() && nativeHas('OniNative', 'ytWriteChunk') && nativeHas('OniNative', 'ffRun') && isSaved(t) && (!isHubTrack(t.uid) || !S.hubOnline); }
  async function fixVolumeOnPhone(t) {
    var sheet = openSheet('<h3>Fix low volume</h3><p class="sub">“' + esc(t.title) + '”</p><div class="msg" id="fvMsg" style="margin:4px 0 16px"><span class="spin-sm"></span> Measuring the volume on this phone…</div><button class="btn block tap" id="fvOk" disabled>OK</button>');
    $('#fvOk', sheet).onclick = function () { closeSheet(); };
    var msg = function (h, err) { var m = $('#fvMsg', sheet); if (m) { m.className = 'msg' + (err ? ' err' : ''); m.innerHTML = h; } };
    var o = nativePlugin('OniNative'), name = 'fix_' + String(t.uid).replace(/[^A-Za-z0-9_-]/g, '') + '.' + (/^(mp3|m4a|webm|opus|ogg|aac|flac|wav)$/.test(t.format || '') ? t.format : 'm4a');
    var src = null, out = null;
    try {
      var blob = await songBlob(t), CH = 512 * 1024, w = null;
      for (var off = 0; off < blob.size; off += CH) w = await o.ytWriteChunk({ name: name, append: off > 0, data: await b64(blob.slice(off, off + CH)) });
      src = w.path;
      var lv = await phoneLevel(o, src, true);
      if (!lv.levelled) {
        msg(isFinite(lv.lufs) ? 'This song is already at a good level (' + lv.lufs.toFixed(1) + ' LUFS). If it still sounds quiet, check your phone’s volume.' : 'This song couldn’t be measured.');
      } else {
        out = lv.path;
        var nb = await readNativeFile(o, out, 0, 'audio/mp4');
        if (nb.size < 1024) throw new Error('The louder copy came out empty');
        var cache = await caches.open(MEDIA_CACHE);
        await cache.put('/app/media/' + t.uid, new Response(nb, { headers: { 'Content-Type': 'audio/mp4', 'Content-Length': String(nb.size) } }));
        t.format = 'm4a'; t.fileSize = nb.size; t.loudness = LOUD_TARGET; t.levelled = true; t.sha256 = await blobSha256(nb);
        if (isHubTrack(t.uid)) t.levelledOnPhone = true;
        await saveTrack(t);
        if (Player.current === t && !audio.paused) { var at = audio.currentTime; audio.src = mediaUrl(t); audio.addEventListener('loadedmetadata', function () { audio.currentTime = at; }, { once: true }); audio.play().catch(function () {}); }
        msg('<b>Fixed.</b> Raised from ' + lv.before.toFixed(1) + ' to about ' + LOUD_TARGET + ' LUFS on this phone.' + (isHubTrack(t.uid) ? ' The hub’s copy isn’t changed.' : ''));
        applog('native', { op: 'fixVolume', from: lv.before });
      }
    } catch (e) { msg(esc(e.message || 'Couldn’t fix the volume'), true); }
    [src, out].forEach(function (pth) { if (pth) o.deleteFile({ path: pth }).catch(function () {}); });
    var ok = $('#fvOk', sheet); if (ok) ok.disabled = false;
  }

  // "Fix low volume": the hub measures the song and raises it if it's quiet
  async function fixVolume(t) {
    if (canFixOnPhone(t)) return fixVolumeOnPhone(t);
    if (t.source === 'local' || !isHubTrack(t.uid)) {
      var sh = openSheet('<h3>Fix low volume</h3><p class="sub">Songs from your phone are fixed on the hub: upload it, and the hub raises its volume if it’s quiet. You’ll keep the louder copy.</p><button class="btn block tap" id="fvUp">Upload and fix</button>');
      $('#fvUp', sh).onclick = function () { closeSheet(true); uploadToHub(t); };
      return;
    }
    if (!S.hubOnline) { toast('Connect to the hub to fix the volume'); return; }
    var sheet = openSheet('<h3>Fix low volume</h3><p class="sub">“' + esc(t.title) + '”</p><div class="msg" id="fvMsg" style="margin:4px 0 16px"><span class="spin-sm"></span> Measuring the volume…</div><button class="btn block tap" id="fvOk" disabled>Done</button>');
    $('#fvOk', sheet).onclick = function () { closeSheet(); };
    try {
      var r = await api('/tracks/' + t.uid + '/level', { method: 'POST', timeout: 240000 });
      var d = r.data;
      if (!sheet.isConnected) { if (d.result === 'levelled') toast('“' + t.title + '” is louder now'); }
      else if (d.result === 'levelled') $('#fvMsg', sheet).innerHTML = '<b>Fixed.</b> Raised from ' + d.before.toFixed(1) + ' to ' + d.after.toFixed(1) + ' LUFS. The louder copy is downloading and replaces this one.';
      else if (d.result === 'ok') $('#fvMsg', sheet).innerHTML = 'This song is already at a good level (' + d.before.toFixed(1) + ' LUFS). If it still sounds quiet, check your phone’s volume.';
      else $('#fvMsg', sheet).textContent = 'This song couldn’t be measured.';
      if (d.result === 'levelled') { t.loudness = d.after; t.levelled = true; await saveTrack(t); syncPinned(); }
    } catch (e) {
      if (sheet.isConnected) { $('#fvMsg', sheet).className = 'msg err'; $('#fvMsg', sheet).textContent = e.message || 'Could not fix the volume'; }
    }
    if (sheet.isConnected) $('#fvOk', sheet).disabled = false;
  }

  // ------------------------------------------------------------------------
  // Themes: Midnight (dark, default) and Sakura sketch (washi paper + ink)
  // ------------------------------------------------------------------------
  function applyTheme(name) {
    var washi = name === 'washi';
    if (washi) document.documentElement.setAttribute('data-theme', 'washi'); else document.documentElement.removeAttribute('data-theme');
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', washi ? '#f1e7d6' : '#000000');
    try { localStorage.setItem('oni_theme', washi ? 'washi' : 'dark'); } catch (e) {}
    META.set('theme', washi ? 'washi' : 'dark');
  }
  function themeSheet() {
    var cur = isWashi() ? 'washi' : 'dark';
    var sheet = openSheet('<h3>Theme</h3><p class="sub">How ONI Music looks on this phone.</p><div class="theme-pick">' +
      '<button class="theme-card tap' + (cur === 'dark' ? ' on' : '') + '" data-th="dark"><div class="th-prev dark"></div><b>Midnight</b><span>Dark, clean, iOS style</span></button>' +
      '<button class="theme-card tap' + (cur === 'washi' ? ' on' : '') + '" data-th="washi"><div class="th-prev washi"></div><b>Sakura sketch</b><span>Washi paper, ink and brush</span></button>' +
      '</div>');
    sheet.onclick = function (e) {
      var b = e.target.closest('[data-th]'); if (!b || b.dataset.th === cur) return;
      haptic();
      var r = b.getBoundingClientRect(), next = b.dataset.th;
      // An ink wipe spreads from the card you tapped, the theme changes under it, then it fades
      var wipe = document.createElement('div');
      wipe.className = 'ink-wipe' + (next === 'dark' ? ' dark' : '');
      wipe.style.setProperty('--x', (r.left + r.width / 2) + 'px'); wipe.style.setProperty('--y', (r.top + r.height / 2) + 'px');
      document.body.appendChild(wipe);
      setTimeout(function () {
        closeSheet(true);
        applyTheme(next);
        renderTab(true);
        if (Player.current) Player.updateUI();
      }, reduceMotion ? 0 : 400);
      setTimeout(function () { wipe.remove(); }, 900);
    };
  }

  // ------------------------------------------------------------------------
  // Report a bug or suggest an idea. Reports go to the hub (or wait on the
  // phone until it's reachable). When one is fixed, the app says so once.
  // ------------------------------------------------------------------------
  var FB = { queue: [], reports: null, openCount: 0 };
  function fbContext(t) {
    var c = { screen: S.tab + (S.tab === 'radio' ? '/' + S.radioMode : ''), online: S.hubOnline ? 'yes' : 'no', ua: navigator.userAgent.replace(/\s*\([^)]*\)\s*/, ' ').slice(0, 120), app: isNativeApp() ? 'Android app' : 'Lite' };
    if (S.deviceInfo) c.phone = (S.deviceInfo.maker || '') + ' ' + (S.deviceInfo.model || '') + ' · Android ' + (S.deviceInfo.release || '') + ' · ' + (S.deviceInfo.ramMb || '?') + ' MB';
    var cur = Player.current;
    if (t) { c.song = t.title; c.songId = t.uid; c.songFrom = t.source === 'local' ? 'phone' : 'hub'; }
    else if (cur) { c.playing = cur.live ? 'Live: ' + (cur.station && cur.station.name || cur.title) : cur.title; }
    return c;
  }
  async function fbFlush() {
    if (!FB.queue.length || !S.hubOnline || !S.token) return;
    var sent = 0;
    while (FB.queue.length) {
      try { await api('/feedback', { method: 'POST', body: FB.queue[0], timeout: 15000 }); FB.queue.shift(); sent++; }
      catch (e) { if (e.status && e.status < 500 && e.status !== 429) FB.queue.shift(); else break; }
    }
    META.set('fbQueue', FB.queue);
    if (sent) toast(sent === 1 ? 'Your report was sent' : sent + ' reports were sent');
  }
  // On each hub check: tell the person about reports that were fixed
  async function fbCheck() {
    await fbFlush();
    try {
      var r = await api('/feedback', { timeout: 15000 });
      FB.reports = r.data.reports || [];
      FB.openCount = FB.reports.filter(function (x) { return x.status === 'open' || x.status === 'in_progress'; }).length;
      var unseen = r.data.unseen || [];
      if (unseen.length && !document.querySelector('.sheet.show')) fbFixedSheet(unseen);
    } catch (e) {}
  }
  function fbStatus(f) {
    return ({ open: ['Open', 'open'], in_progress: ['Working on it', 'prog'], solved: ['Fixed' + (f.solvedIn ? ' in ' + f.solvedIn : ''), 'done'], wont_fix: ['Won’t fix', 'no'] })[f.status] || [f.status, 'open'];
  }
  function fbFixedSheet(list) {
    var sheet = openSheet('<div class="fb-fixed-ic">' + icon('check') + '</div><h3 style="text-align:center">' + (list.length === 1 ? 'Your report was answered' : list.length + ' of your reports were answered') + '</h3>' +
      '<div class="fb-list">' + list.map(function (f) {
        var st = fbStatus(f);
        return '<div class="fb-item"><div class="fb-top"><b>' + esc(f.title) + '</b><span class="fb-pill ' + st[1] + '">' + esc(st[0]) + '</span></div>' + (f.resolution ? '<p>' + esc(f.resolution) + '</p>' : '') + '</div>';
      }).join('') + '</div>' +
      (cmpVer(S.hubInfo && S.hubInfo.latestApp, APP_VERSION) > 0 ? '<p class="hint" style="text-align:center;margin:0 0 12px">Update the app to get the fix: Settings → App version.</p>' : '') +
      '<button class="btn block tap" id="fbFixedOk">Thanks!</button>');
    $('#fbFixedOk', sheet).onclick = function () { closeSheet(); };
    api('/feedback/seen', { method: 'POST', body: { ids: list.map(function (f) { return f.id; }) }, timeout: 10000 }).catch(function () {});
  }

  function reportSheet(t) {
    var kind = 'bug';
    var sheet = openSheet('<h3>' + (t ? 'Report a problem with this song' : 'Report a bug or idea') + '</h3>' +
      '<p class="sub">' + (t ? '“' + esc(t.title) + '”. ' : '') + 'One problem or idea per report. You’ll see here when it’s fixed.</p>' +
      '<div class="fb-seg" id="fbKind"><button class="on" data-k="bug">' + icon('alert') + ' Something’s broken</button><button data-k="idea">' + icon('wave') + ' Improvement idea</button></div>' +
      '<input id="fbTitle" class="fb-in" maxlength="200" placeholder="' + (t ? 'e.g. The volume is too low' : 'Short title, e.g. Lyrics don’t scroll') + '" autocomplete="off">' +
      '<textarea id="fbDetails" class="fb-in fb-ta" maxlength="4000" placeholder="What did you do, what happened, and what did you expect?"></textarea>' +
      '<p class="fb-ctx">Sent with it: app ' + APP_VERSION + ' · ' + esc(S.tab) + ' screen' + (t ? ' · this song' : Player.current ? ' · what’s playing' : '') + '</p>' +
      '<button class="btn block tap" id="fbSend">Send report</button><div class="msg" id="fbMsg" style="margin-top:8px;text-align:center"></div>');
    sheet.classList.add('tall');
    $('#fbKind', sheet).onclick = function (e) {
      var b = e.target.closest('[data-k]'); if (!b) return;
      kind = b.dataset.k;
      $$('#fbKind button', sheet).forEach(function (x) { x.classList.toggle('on', x === b); });
      $('#fbTitle', sheet).placeholder = kind === 'idea' ? 'Short title, e.g. Add a sleep timer for 2 hours' : (t ? 'e.g. The volume is too low' : 'Short title, e.g. Lyrics don’t scroll');
      haptic();
    };
    setTimeout(function () { var i = $('#fbTitle', sheet); if (i) i.focus(); }, 380);
    $('#fbSend', sheet).onclick = async function () {
      var title = $('#fbTitle', sheet).value.trim();
      if (title.length < 3) { $('#fbMsg', sheet).className = 'msg err'; $('#fbMsg', sheet).textContent = 'Give it a short title first.'; $('#fbTitle', sheet).focus(); return; }
      var body = { kind: kind, title: title, details: $('#fbDetails', sheet).value.trim(), context: fbContext(t) };
      this.disabled = true;
      if (S.hubOnline) {
        try {
          await api('/feedback', { method: 'POST', body: body, timeout: 15000 });
          closeSheet(); toast('Thanks! Your report is on the list');
          fbCheck();
          return;
        } catch (e) {
          if (e.status && e.status < 500) { this.disabled = false; $('#fbMsg', sheet).className = 'msg err'; $('#fbMsg', sheet).textContent = e.message; return; }
        }
      }
      FB.queue.push(body); META.set('fbQueue', FB.queue);
      closeSheet(); toast('Saved. It will be sent when the hub is online');
    };
  }

  async function myReportsSheet() {
    var sheet = openSheet('<h3>Your reports</h3><p class="sub">Bugs and ideas you sent, and what happened to them.</p><div id="fbMine"><div class="inst-wait"><span class="spin-sm"></span> Loading…</div></div><button class="btn block tap" id="fbNew" style="margin-top:12px">Report something new</button>');
    sheet.classList.add('tall');
    $('#fbNew', sheet).onclick = function () { closeSheet(true); reportSheet(); };
    if (S.hubOnline) { try { var r = await api('/feedback', { timeout: 15000 }); FB.reports = r.data.reports || []; } catch (e) {} }
    if (!sheet.isConnected) return;
    var list = (FB.queue.map(function (q) { return { title: q.title, kind: q.kind, status: 'queued' }; })).concat(FB.reports || []);
    $('#fbMine', sheet).innerHTML = list.length ? '<div class="fb-list">' + list.map(function (f) {
      var st = f.status === 'queued' ? ['Waiting to send', 'open'] : fbStatus(f);
      return '<div class="fb-item"><div class="fb-top"><span class="fb-kind ' + (f.kind === 'idea' ? 'idea' : 'bug') + '">' + icon(f.kind === 'idea' ? 'wave' : 'alert') + '</span><b>' + esc(f.title) + '</b><span class="fb-pill ' + st[1] + '">' + esc(st[0]) + '</span></div>' +
        (f.resolution ? '<p>' + esc(f.resolution) + '</p>' : '') + (f.id ? '<small>#' + f.id + ' · ' + new Date(f.createdAt).toLocaleDateString() + '</small>' : '') + '</div>';
    }).join('') + '</div>' : '<div class="empty" style="padding:24px 0">' + icon('check') + '<b>No reports yet</b>Found a problem or have an idea? Tell us.</div>';
  }

  // ------------------------------------------------------------------------
  // Lyrics: add, correct, search, and time them to the song yourself.
  // Hub songs: the change is shared on the hub (queued if offline).
  // Phone songs: kept on this phone.
  // ------------------------------------------------------------------------
  function lrcStamp(sec) {
    sec = Math.max(0, sec);
    var m = Math.floor(sec / 60), s2 = sec - m * 60;
    return '[' + String(m).padStart(2, '0') + ':' + (s2 < 10 ? '0' : '') + s2.toFixed(2) + ']';
  }
  function lrcToPlain(lrc) {
    return String(lrc || '').split(/\r?\n/).filter(function (l) { return !/^\s*\[[a-z]+:[^\]]*\]\s*$/i.test(l); })
      .map(function (l) { return l.replace(/\[[^\]]*\]\s?/g, ''); }).join('\n').trim();
  }
  function lyricsText(t) {
    var ly = t.lyrics || {};
    return ly.synced || ly.plain || '';
  }
  function hasLyrics(t) { var ly = t.lyrics; return !!(ly && (ly.synced || ly.plain)); }

  async function saveLyrics(t, data, how) {
    // data: { text } or { synced, plain, source: 'lrclib', matchedTitle, matchedArtist }
    var ly;
    if (data.source === 'lrclib') ly = { synced: data.synced || null, plain: data.plain || (data.synced ? lrcToPlain(data.synced) : null), source: 'lrclib' };
    else {
      var text = String(data.text || '').replace(/\r\n?/g, '\n').trim();
      var isLrc = /^\s*\[\d{1,2}:\d{2}/m.test(text);
      ly = { synced: isLrc ? text : null, plain: text ? (isLrc ? lrcToPlain(text) : text) : null, source: 'manual' };
    }
    t.lyrics = ly; t.lyricsTried = true; t.lyricsOwn = true;
    S.tracks.set(t.uid, t);
    await saveTrack(t);
    if (isHubTrack(t.uid)) {
      S.ops = S.ops.filter(function (o) { return !(o.t === 'lyrics' && o.uid === t.uid); }); // only the latest edit matters
      queueOp({ t: 'lyrics', uid: t.uid, data: data.source === 'lrclib' ? data : { text: ly.synced || ly.plain || '' } }, 800);
    }
    Player.refreshLyrics(t);
    toast(how || (ly.synced || ly.plain ? 'Lyrics saved' : 'Lyrics removed'));
  }

  function lyricsMenu(t) {
    if (!t || t.live) return;
    var has = hasLyrics(t), synced = !!(t.lyrics && t.lyrics.synced);
    var rows = [
      ['search', 'search', '#0a84ff', 'Search for lyrics'],
      ['write', 'quote', '#ff375f', has ? 'Edit the words' : 'Type or paste lyrics'],
    ];
    if (has) rows.push(['tap', 'wave', '#bf5af2', synced ? 'Re-time them to the song' : 'Time them to the song (tap along)']);
    if (synced) rows.push(['shift', 'sync', '#30b0c7', 'Lyrics early or late? Adjust']);
    if (has) rows.push(['remove', 'trash', 'var(--red)', 'Remove lyrics']);
    var sheet = openSheet('<h3>Lyrics</h3><p class="sub">' + esc(t.title) + (isHubTrack(t.uid) ? ' · changes are shared on the hub' : ' · saved on this phone') + '</p>' +
      '<div class="group" style="margin:0">' + rows.map(function (r) {
        return '<button class="row tap-row" data-lym="' + r[0] + '"><span class="ic-box" style="background:' + r[2] + '">' + icon(r[1]) + '</span><span class="label">' + r[3] + '</span></button>';
      }).join('') + '</div>');
    sheet.onclick = function (e) {
      var b = e.target.closest('[data-lym]'); if (!b) return;
      var a = b.dataset.lym;
      if (a === 'search') { closeSheet(true); lyricsSearch(t); }
      else if (a === 'write') { closeSheet(true); lyricsEditor(t); }
      else if (a === 'tap') { closeSheet(true); lyricsTapSync(t); }
      else if (a === 'shift') { closeSheet(true); lyricsShift(t); }
      else if (a === 'remove') {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.querySelector('.label').textContent = 'Tap again to remove'; return; }
        closeSheet(); saveLyrics(t, { text: '' });
      }
    };
  }

  // LRCLIB (free, open lyrics database) straight from the phone when the hub isn't there
  async function lrclibSearch(q, duration) {
    var ctrl = new AbortController(); var tm = setTimeout(function () { ctrl.abort(); }, 15000);
    try {
      var r = await fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q), { signal: ctrl.signal });
      if (!r.ok) throw new Error('Lyrics search answered ' + r.status);
      var list = await r.json(), seen = {};
      return (list || []).map(function (x) { return { title: x.trackName || x.name || '', artist: x.artistName || '', duration: Math.round(x.duration || 0), synced: x.syncedLyrics || null, plain: x.plainLyrics || null }; })
        .filter(function (x) { if (!x.synced && !x.plain) return false; var k = (x.title + '|' + x.artist + '|' + x.duration).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; })
        .sort(function (a, b) {
          var da = duration && a.duration ? Math.abs(a.duration - duration) : 99, db = duration && b.duration ? Math.abs(b.duration - duration) : 99;
          return (da <= 3 ? 0 : 1) - (db <= 3 ? 0 : 1) || (b.synced ? 1 : 0) - (a.synced ? 1 : 0) || da - db;
        }).slice(0, 12);
    } finally { clearTimeout(tm); }
  }
  async function lrclibBest(t) {
    var q = (dupNorm(t.title) + ' ' + (normArtist(t.artist) === 'unknown' ? '' : normArtist(t.artist))).trim();
    var res = await lrclibSearch(q, t.duration);
    if (!res.length) res = await lrclibSearch(dupNorm(t.title), t.duration);
    var best = res.filter(function (x) { return !t.duration || !x.duration || Math.abs(x.duration - t.duration) <= 4; })[0];
    return best ? { synced: best.synced, plain: best.plain || (best.synced ? lrcToPlain(best.synced) : null), source: 'lrclib' } : null;
  }

  function lyricsSearch(t) {
    if (!S.hubOnline && !navigator.onLine) { toast('Searching needs the internet. You can still type them in'); lyricsEditor(t); return; }
    var guess = (dupNorm(t.title) + ' ' + (normArtist(t.artist) === 'unknown' ? '' : normArtist(t.artist))).trim();
    var sheet = openSheet('<h3>Search lyrics</h3><p class="sub">Change the words if the song isn’t found</p>' +
      '<form id="lsForm" class="search" style="margin:0 0 12px">' + icon('search') + '<input id="lsQ" autocorrect="off" autocapitalize="off" spellcheck="false" value="' + esc(guess) + '" placeholder="Song name and artist" autocomplete="off" enterkeyhint="search"></form>' +
      '<div id="lsRes"></div>');
    sheet.classList.add('tall');
    var results = [];
    async function run() {
      var q = $('#lsQ', sheet).value.trim();
      if (!q) return;
      $('#lsRes', sheet).innerHTML = '<div class="inst-wait"><span class="spin-sm"></span> Searching…</div>';
      try {
        if (S.hubOnline) { var r = await api('/hub/lyrics/search?q=' + encodeURIComponent(q) + '&duration=' + (t.duration || 0), { timeout: 20000 }); results = r.data.results || []; }
        else results = await lrclibSearch(q, t.duration);
        if (!sheet.isConnected) return;
        $('#lsRes', sheet).innerHTML = results.length ? '<div class="ls-list">' + results.map(function (x, i) {
          var close = t.duration && x.duration && Math.abs(x.duration - t.duration) <= 3;
          var first = (x.plain || lrcToPlain(x.synced)).split('\n').filter(Boolean).slice(0, 2).join(' / ');
          return '<button class="song ly-result" data-lr="' + i + '"><div class="song-meta"><b>' + esc(x.title) + '</b><span>' + esc(x.artist) + (x.duration ? ' · ' + fmtTime(x.duration) : '') + '</span><span class="ly-snip">' + esc(first.slice(0, 90)) + '</span></div>' +
            '<div class="ly-tags">' + (x.synced ? '<i class="ly-tag on">Synced</i>' : '<i class="ly-tag">Text</i>') + (close ? '<i class="ly-tag good">Same length</i>' : '') + '</div></button>';
        }).join('') + '</div>' : '<div class="empty" style="padding:30px 0">' + icon('quote') + '<b>Nothing found</b>Try fewer words, or <a href="#" id="lsWrite">type them in</a>.</div>';
        var w = $('#lsWrite', sheet); if (w) w.onclick = function (e) { e.preventDefault(); closeSheet(true); lyricsEditor(t); };
      } catch (e) {
        if (sheet.isConnected) $('#lsRes', sheet).innerHTML = '<div class="msg err">' + esc(e.message || 'Search failed') + '</div>';
      }
    }
    $('#lsForm', sheet).onsubmit = function (e) { e.preventDefault(); $('#lsQ', sheet).blur(); run(); };
    $('#lsRes', sheet).onclick = function (e) {
      var b = e.target.closest('[data-lr]'); if (!b) return;
      var x = results[+b.dataset.lr];
      closeSheet();
      saveLyrics(t, { source: 'lrclib', synced: x.synced, plain: x.plain, matchedTitle: x.title, matchedArtist: x.artist }, 'Lyrics added');
    };
    run();
  }

  function lyricsEditor(t) {
    var sheet = openSheet('<h3>' + (hasLyrics(t) ? 'Edit lyrics' : 'Add lyrics') + '</h3>' +
      '<p class="sub">One line per lyric line. After saving you can tap along to time them, or paste timed lyrics like <code>[01:23.45] a line</code>.</p>' +
      '<textarea id="lyText" class="ly-edit" spellcheck="false" placeholder="Paste or type the lyrics here…">' + esc(lyricsText(t)) + '</textarea>' +
      '<div class="ly-edit-foot"><span id="lyCount"></span></div>' +
      '<button class="btn block tap" id="lySave">Save</button>' +
      '<button class="btn gray block tap" id="lySaveTap" style="margin-top:10px">Save and time them to the song</button>');
    sheet.classList.add('tall');
    var ta = $('#lyText', sheet);
    function count() { var n = ta.value.split('\n').filter(function (l) { return l.trim(); }).length; $('#lyCount', sheet).textContent = n ? n + ' line' + (n === 1 ? '' : 's') : ''; }
    ta.oninput = count; count();
    setTimeout(function () { if (!ta.value) ta.focus(); }, 350);
    $('#lySave', sheet).onclick = function () { closeSheet(); saveLyrics(t, { text: ta.value }); };
    $('#lySaveTap', sheet).onclick = async function () {
      if (!ta.value.trim()) { ta.focus(); return; }
      closeSheet(true);
      await saveLyrics(t, { text: ta.value }, 'Saved. Now tap along');
      lyricsTapSync(t);
    };
  }

  // Shift every timestamp: positive = lyrics show later
  function lyricsShift(t) {
    var total = 0;
    var sheet = openSheet('<h3>Lyrics timing</h3><p class="sub">Play the song and nudge until the words land on time.</p>' +
      '<div class="ly-shift"><button class="btn gray tap" data-sh="-0.5">− 0.5 s<small>Earlier</small></button><b id="shV">0.0 s</b><button class="btn gray tap" data-sh="0.5">+ 0.5 s<small>Later</small></button></div>' +
      '<button class="btn block tap" id="shDone">Done</button>');
    var timer = null;
    sheet.onclick = function (e) {
      var b = e.target.closest('[data-sh]'); if (!b) return;
      var d = parseFloat(b.dataset.sh);
      total += d;
      $('#shV', sheet).textContent = (total > 0 ? '+' : '') + total.toFixed(1) + ' s';
      t.lyrics.synced = String(t.lyrics.synced).replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g, function (_, m, s2, f) {
        return lrcStamp(+m * 60 + +s2 + (f ? +f / Math.pow(10, f.length) : 0) + d);
      });
      Player.refreshLyrics(t);
      clearTimeout(timer);
      timer = setTimeout(function () { saveLyrics(t, { text: t.lyrics.synced }, 'Timing saved'); }, 1200);
    };
    $('#shDone', sheet).onclick = function () { closeSheet(); };
  }

  // Tap along: the song plays, you tap as each line starts
  function lyricsTapSync(t) {
    var src = t.lyrics && (t.lyrics.plain || lrcToPlain(t.lyrics.synced));
    var lines = String(src || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (!lines.length) { lyricsEditor(t); return; }
    if (!canPlay(t)) { toast('Connect to the hub, or save the song first'); return; }
    var stamps = [], idx = 0;
    var sheet = openSheet('<h3>Tap along</h3><p class="sub">Tap the big button the moment each line starts. Go at your own pace.</p>' +
      '<div class="tap-lines" id="tlList">' + lines.map(function (l, i) { return '<div class="tl" data-i="' + i + '"><span class="tl-t"></span>' + esc(l) + '</div>'; }).join('') + '</div>' +
      '<div class="tap-ctrl"><button class="btn gray tap" id="tlUndo" disabled>Undo</button><button class="tap-big tap" id="tlTap"><span>Tap</span><small id="tlTime">0:00</small></button><button class="btn gray tap" id="tlRestart">Restart</button></div>' +
      '<button class="btn block tap" id="tlSave" disabled>Save timing</button>');
    sheet.classList.add('tall');
    function paint() {
      $$('.tl', sheet).forEach(function (el, i) {
        el.classList.toggle('done', i < idx); el.classList.toggle('now', i === idx);
        el.querySelector('.tl-t').textContent = stamps[i] != null ? fmtTime(Math.floor(stamps[i])) : '';
      });
      var now = $('.tl.now', sheet) || $('.tl.done:last-child', sheet);
      if (now) { var list = $('#tlList', sheet); list.scrollTo({ top: now.offsetTop - list.clientHeight * 0.4, behavior: reduceMotion ? 'auto' : 'smooth' }); }
      $('#tlUndo', sheet).disabled = idx === 0;
      $('#tlSave', sheet).disabled = idx === 0;
      $('#tlSave', sheet).textContent = idx >= lines.length ? 'Save timing' : 'Save timing (' + idx + ' of ' + lines.length + ' lines)';
      $('#tlTap', sheet).disabled = idx >= lines.length;
    }
    function start() {
      if (!Player.current || Player.current.uid !== t.uid) Player.playList([t.uid], 0, false);
      setTimeout(function () { audio.currentTime = 0; audio.play().catch(function () {}); }, Player.current && Player.current.uid === t.uid ? 0 : 400);
    }
    var clock = setInterval(function () { if (!sheet.isConnected) { clearInterval(clock); return; } $('#tlTime', sheet).textContent = fmtTime(Math.floor(audio.currentTime || 0)); }, 250);
    $('#tlTap', sheet).onclick = function () {
      if (idx >= lines.length) return;
      haptic();
      var at = Math.max(0, (audio.currentTime || 0) - 0.15); // human reaction time
      if (idx > 0) at = Math.max(at, stamps[idx - 1] + 0.1); // always in order
      stamps[idx] = at;
      idx++; paint();
      this.classList.remove('pulse'); void this.offsetWidth; this.classList.add('pulse');
    };
    $('#tlUndo', sheet).onclick = function () {
      if (!idx) return;
      idx--; stamps.length = idx;
      // Replay from the line before, so you can catch this one again
      audio.currentTime = idx > 0 ? Math.max(0, stamps[idx - 1] - 0.5) : 0; paint();
    };
    $('#tlRestart', sheet).onclick = function () { idx = 0; stamps = []; audio.currentTime = 0; audio.play().catch(function () {}); paint(); };
    $('#tlSave', sheet).onclick = function () {
      // Lines you didn't reach get spaced out after the last tap (re-time them any time)
      var last = stamps[idx - 1] || 0;
      var out = lines.map(function (l, i) { return lrcStamp(stamps[i] != null ? stamps[i] : last + (i - idx + 1) * 3.5) + ' ' + l; });
      closeSheet();
      saveLyrics(t, { text: out.join('\n') }, idx >= lines.length ? 'Timed lyrics saved' : 'Saved. ' + (lines.length - idx) + ' lines still need timing');
    };
    paint();
    start();
  }

  // ------------------------------------------------------------------------
  // FM Dial: rotary tuning over 87.5–108 MHz (through the hub)
  // ------------------------------------------------------------------------
  var FM_MIN = 87.5, FM_MAX = 108.0, MHZ_PER_TURN = 4;
  var DIAL_BANDS = [['telugu', 'Telugu'], ['in', 'India'], ['hindi', 'Hindi'], ['tamil', 'Tamil'], ['us', 'USA'], ['uk', 'UK']];
  function pageDial() {
    if (!S.hubOnline && !navigator.onLine) return '<div class="empty">' + icon('cloudOff') + '<b>The FM dial needs the internet</b>Your own stations in “My stations” play offline.</div>';
    var band = S.dialData[S.dialBand];
    if (!band && !S.dialLoading && !S.dialError) setTimeout(function () { loadDial(S.dialBand); }, 0);
    if (!S.famous && S.hubOnline) api('/hub/famous', { timeout: 40000 }).then(function (r) { S.famous = r.data.stations || []; if (S.tab === 'radio' && S.radioMode === 'dial') renderTab(false); }).catch(function () {});
    return '<div class="chips">' + DIAL_BANDS.map(function (b) { return '<button class="chip' + (b[0] === S.dialBand ? ' on' : '') + '" data-band="' + b[0] + '">' + b[1] + '</button>'; }).join('') + '</div>' +
      '<div class="fm">' +
        '<div class="fm-lcd"><div class="fm-signal" id="dSignal" data-level="0"><i></i><i></i><i></i><i></i><i></i></div>' +
          '<div class="fm-freq"><span id="dFreq">' + S.dialFreq.toFixed(1) + '</span><small>MHz</small></div>' +
          '<div class="fm-station" id="dStation">&nbsp;</div></div>' +
        '<div class="fm-band" id="dBand"><div class="fm-ticks"></div><div class="fm-markers" id="dMarkers"></div><div class="fm-needle" id="dNeedle"></div>' +
          '<div class="fm-labels"><span style="left:2.4%">88</span><span style="left:21.9%">92</span><span style="left:41.5%">96</span><span style="left:61%">100</span><span style="left:80.5%">104</span><span style="left:100%">108</span></div></div>' +
        '<div class="knob" id="dKnob" role="slider" aria-label="Tuning dial"><div class="knob-ring" id="dRing"></div><div class="knob-cap" id="dCap"><span class="knob-ind"></span><span class="knob-grip"></span></div></div>' +
        (S.dialLoading ? '<div class="fm-scan"><div class="radar"><i></i><i></i><i></i></div><b>Scanning the band…</b><span>Checking which stations are live</span></div>' : '') +
        (S.dialError ? '<div class="fm-scan"><b>Couldn’t scan</b><span>' + esc(S.dialError) + '</span><button class="btn gray tap" data-act="dialretry" style="height:36px;margin-top:10px">Try again</button></div>' : '') +
      '</div>' +
      '<form class="fm-enter" id="dForm"><div class="search" style="margin:0;flex:1">' + icon('wave') + '<input id="dInput" inputmode="decimal" placeholder="Type a frequency, e.g. 92.7" maxlength="5" autocomplete="off"></div><button class="btn tap" style="height:38px;padding:0 16px;font-size:15px">Tune</button></form>' +
      '<div class="msg" id="dMsg" style="padding:8px 20px 0"></div>' +
      (S.famous && S.famous.length ? '<div class="section-head" style="padding-top:14px"><h2 style="font-size:19px">Famous frequencies</h2></div><div class="hscroll">' +
        S.famous.map(function (f, i) { return '<button class="fm-chip tap" data-famdial="' + i + '"><b>' + f.freq.toFixed(1) + '</b><span>' + esc(f.name.replace(/\s*\d{2,3}[.,]\d\s*(fm|mhz)?/i, ' ').trim().slice(0, 18)) + '</span></button>'; }).join('') + '</div>' : '');
  }

  // Without the hub the phone builds the dial itself, like the hub does:
  // stations named with a real frequency ("BIG 92.7 FM") sit there, popular
  // others fill free slots. Only https streams (playable without the hub).
  var DIAL_QUERY = { in: 'countrycode=IN', telugu: 'language=telugu', hindi: 'language=hindi', tamil: 'language=tamil', us: 'language=english&countrycode=US', uk: 'countrycode=GB' };
  function freqFromName(n) {
    var m = String(n || '').match(/(?:^|[^\d.])(8[7-9]|9\d|10[0-8])[.,](\d)\d?(?!\d)/);
    if (!m) return null;
    var f = parseFloat(m[1] + '.' + m[2]);
    return f >= 87.5 && f <= 108 ? f : null;
  }
  async function dialDirect(band) {
    var q = DIAL_QUERY[band] || DIAL_QUERY.in, raw = null;
    for (var i = 0; i < RB.length && !raw; i++) {
      try {
        var ctrl = new AbortController(); var tm = setTimeout(function () { ctrl.abort(); }, 10000);
        var r = await fetch(RB[i] + '/json/stations/search?hidebroken=true&order=votes&reverse=true&limit=300&' + q, { signal: ctrl.signal }); clearTimeout(tm);
        if (r.ok) raw = await r.json();
      } catch (e) {}
    }
    if (!raw) throw new Error('Couldn’t reach the station directory');
    var seen = {}, byFreq = {}, others = [];
    raw.forEach(function (s) {
      var u = s.url_resolved || s.url || '';
      if (!/^https:\/\//i.test(u) || s.hls || !/mp3|aac|ogg|opus|^$/i.test(s.codec || '') || seen[u.toLowerCase()]) return;
      seen[u.toLowerCase()] = 1;
      var st = { uuid: s.stationuuid, name: (s.name || 'Station').trim(), favicon: /^https:/i.test(s.favicon || '') ? s.favicon : '', country: s.country || '', tags: String(s.tags || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 3), bitrate: s.bitrate || 0, codec: s.codec || '', votes: s.votes || 0, url: u, direct: true };
      var f = freqFromName(s.name);
      if (f !== null) { if (!byFreq[f]) byFreq[f] = Object.assign(st, { freq: f, realFreq: true }); }
      else others.push(st);
    });
    var placed = Object.keys(byFreq).map(function (k) { return byFreq[k]; }).slice(0, 24);
    var taken = placed.map(function (s) { return s.freq; }), slots = [];
    for (var f = 87.9; f <= 107.9; f = Math.round((f + 0.4) * 10) / 10) if (taken.every(function (t) { return Math.abs(t - f) >= 0.3; })) slots.push(f);
    others.slice(0, Math.max(8, 30 - placed.length)).forEach(function (s, i) { if (i < slots.length) placed.push(Object.assign(s, { freq: slots[i], realFreq: false })); });
    placed.sort(function (a, b) { return a.freq - b.freq; });
    return placed;
  }
  async function loadDial(band, thenFreq) {
    S.dialLoading = true; S.dialError = '';
    if (S.tab === 'radio' && S.radioMode === 'dial') renderTab(false);
    try {
      if (!S.hubOnline) {
        S.dialData[band] = await dialDirect(band);
        // famous presets: the most popular real-frequency stations on this band
        if (!S.famous || !S.famous.length || S.famous.direct) { S.famous = S.dialData[band].filter(function (x) { return x.realFreq; }).sort(function (a, b) { return b.votes - a.votes; }).slice(0, 8).map(function (x) { return Object.assign({ band: band }, x); }); S.famous.direct = true; }
      } else {
        var r = await api('/hub/dial?band=' + band, { timeout: 60000 });
        S.dialData[band] = r.data.stations || [];
      }
    } catch (e) { S.dialError = e.message; }
    S.dialLoading = false;
    if (thenFreq) S.dialFreq = thenFreq;
    if (S.tab === 'radio' && S.radioMode === 'dial') { renderTab(false); if (thenFreq) setTimeout(function () { dialSettle(true); }, 300); }
  }

  var dial = { raf: 0, inertia: 0, dragging: false, lastAngle: 0, lastT: 0, vel: 0, lockI: -2, hiss: null, settleT: null };
  function dialStations() { return (S.dialData[S.dialBand] || []).filter(function (x) { return !x.offline; }); }
  function dialNearest(f) {
    var list = dialStations(), best = -1, bd = Infinity;
    list.forEach(function (st, i) { var d = Math.abs(st.freq - f); if (d < bd) { bd = d; best = i; } });
    return { i: best, d: bd, s: list[best], list: list };
  }
  function dialSet(f) {
    S.dialFreq = Math.min(FM_MAX, Math.max(FM_MIN, f));
    var el = $('#dFreq'); if (!el) return;
    el.textContent = (Math.round(S.dialFreq * 10) / 10).toFixed(1);
    var pct = (S.dialFreq - FM_MIN) / (FM_MAX - FM_MIN);
    $('#dCap').style.transform = 'rotate(' + ((S.dialFreq - FM_MIN) / MHZ_PER_TURN * 360) + 'deg)';
    $('#dRing').style.setProperty('--p', (pct * 100).toFixed(2));
    $('#dNeedle').style.left = (pct * 100) + '%';
    var n = dialNearest(S.dialFreq);
    var level = !n.s ? 0 : n.d <= 0.05 ? 5 : n.d <= 0.1 ? 4 : n.d <= 0.2 ? 3 : n.d <= 0.35 ? 2 : n.d <= 0.6 ? 1 : 0;
    $('#dSignal').dataset.level = level;
    var label = $('#dStation');
    if (n.s && n.d <= 0.15) {
      if (dial.lockI !== n.i) {
        label.innerHTML = '<b>' + esc(n.s.name) + '</b><span>' + esc((n.s.realFreq ? 'FM · ' : 'Online · ') + (n.s.country || '')) + '</span>';
        label.classList.remove('glitch'); void label.offsetWidth; label.classList.add('glitch');
        if (dial.dragging) haptic();
      }
      dial.lockI = n.i;
    } else {
      if (dial.lockI !== -1) label.innerHTML = '<span class="fm-static">— no signal —</span>';
      dial.lockI = -1;
    }
    if (dial.hiss) dial.hiss.gain.gain.setTargetAtTime((!n.s ? 1 : Math.min(1, n.d / 0.35)) * 0.045, dial.hiss.ctx.currentTime, 0.04);
  }
  function dialAnimate(target, ms, then) {
    cancelAnimationFrame(dial.raf); cancelAnimationFrame(dial.inertia);
    var from = S.dialFreq, t0 = performance.now();
    target = Math.min(FM_MAX, Math.max(FM_MIN, target));
    if (reduceMotion) { dialSet(target); if (then) then(); return; }
    (function step(now) {
      var k = Math.min(1, (now - t0) / ms), c1 = 1.2, c3 = c1 + 1;
      var e = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
      dialSet(from + (target - from) * e);
      if (k < 1) dial.raf = requestAnimationFrame(step); else { dialSet(target); if (then) then(); }
    })(t0);
  }
  function dialSettle(tune) {
    var n = dialNearest(S.dialFreq);
    stopHiss();
    META.set('dialFreq', S.dialFreq);
    if (n.s && n.d <= 0.25) {
      dialAnimate(n.s.freq, 320, function () {
        var msg = $('#dMsg'); if (msg) msg.textContent = '';
        if (tune && !(Player.current && Player.current.live && Player.current.uuid === n.s.uuid && !audio.paused)) Player.playLive(n.s, n.list);
      });
    } else if (tune) {
      var msg = $('#dMsg');
      if (msg) msg.innerHTML = n.s ? 'No signal on <b>' + S.dialFreq.toFixed(1) + '</b> · nearest is ' + n.s.freq.toFixed(1) + ' ' + esc(n.s.name) : 'No stations in this band';
    }
  }
  function startHiss() {
    if (dial.hiss || reduceMotion) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var ctx = dial.ctx || (dial.ctx = new Ctx());
      if (ctx.state === 'suspended') ctx.resume();
      Player.fxAt = Date.now();
      var len = ctx.sampleRate, buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      var src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      var band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 1800; band.Q.value = 0.6;
      var gain = ctx.createGain(); gain.gain.value = 0;
      src.connect(band); band.connect(gain); gain.connect(ctx.destination); src.start();
      dial.hiss = { src: src, gain: gain, ctx: ctx };
    } catch (e) {}
  }
  function stopHiss() {
    if (!dial.hiss) return;
    var h = dial.hiss; dial.hiss = null;
    Player.fxAt = Date.now();
    h.gain.gain.setTargetAtTime(0, h.ctx.currentTime, 0.05);
    setTimeout(function () { try { h.src.stop(); } catch (e) {} }, 300);
  }
  function bindDial(page) {
    var knob = $('#dKnob', page);
    if (!knob) return;
    dial.lockI = -2;
    dialSet(S.dialFreq);
    var markers = $('#dMarkers', page);
    if (markers) markers.innerHTML = dialStations().map(function (st, i) {
      return '<button class="fm-mark' + (st.realFreq ? ' real' : '') + (Player.current && Player.current.live && Player.current.uuid === st.uuid ? ' playing' : '') + '" style="left:' + ((st.freq - FM_MIN) / (FM_MAX - FM_MIN) * 100) + '%;animation-delay:' + i * 18 + 'ms" data-mark="' + i + '"></button>';
    }).join('');
    function angle(e) { var r = knob.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; }
    knob.onpointerdown = function (e) {
      e.preventDefault();
      cancelAnimationFrame(dial.raf); cancelAnimationFrame(dial.inertia);
      try { knob.setPointerCapture(e.pointerId); } catch (x) {}
      dial.dragging = true; knob.classList.add('drag');
      dial.lastAngle = angle(e); dial.lastT = performance.now(); dial.vel = 0;
      startHiss();
    };
    knob.onpointermove = function (e) {
      if (!dial.dragging) return;
      var a2 = angle(e), d = a2 - dial.lastAngle;
      if (d > 180) d -= 360; if (d < -180) d += 360;
      dial.lastAngle = a2;
      var now = performance.now(), dt = Math.max(1, now - dial.lastT); dial.lastT = now;
      dial.vel = dial.vel * 0.6 + (d / dt) * 0.4;
      dialSet(S.dialFreq + d / 360 * MHZ_PER_TURN);
    };
    knob.onpointerup = knob.onpointercancel = function () {
      if (!dial.dragging) return;
      dial.dragging = false; knob.classList.remove('drag');
      var v = performance.now() - dial.lastT > 80 ? 0 : dial.vel, last = performance.now();
      if (reduceMotion || Math.abs(v) < 0.05) { dialSettle(true); return; }
      (function coast(now) {
        var dt = now - last; last = now;
        dialSet(S.dialFreq + v * dt / 360 * MHZ_PER_TURN);
        v *= Math.pow(0.93, dt / 16);
        if (Math.abs(v) > 0.02 && S.dialFreq > FM_MIN && S.dialFreq < FM_MAX) dial.inertia = requestAnimationFrame(coast); else dialSettle(true);
      })(last);
    };
    $('#dBand', page).onclick = function (e) {
      var m = e.target.closest('[data-mark]');
      var target;
      if (m) target = dialStations()[+m.dataset.mark].freq;
      else { var r = this.getBoundingClientRect(); target = FM_MIN + (e.clientX - r.left) / r.width * (FM_MAX - FM_MIN); }
      dialAnimate(target, 650, function () { dialSettle(true); });
    };
    $('#dForm', page).onsubmit = function (e) {
      e.preventDefault();
      var input = $('#dInput', page), f = parseFloat(String(input.value).replace(',', '.'));
      if (isNaN(f) || f < FM_MIN || f > FM_MAX) { $('#dMsg').textContent = 'FM runs from 87.5 to 108.0 MHz'; return; }
      input.blur();
      dialAnimate(Math.round(f * 10) / 10, 800, function () { dialSettle(true); });
    };
    page.querySelectorAll('[data-band]').forEach(function (b) {
      b.onclick = function () { if (b.dataset.band === S.dialBand) return; S.dialBand = b.dataset.band; META.set('dialBand', S.dialBand); if (S.dialData[S.dialBand]) renderTab(false); else loadDial(S.dialBand); };
    });
    page.querySelectorAll('[data-famdial]').forEach(function (b) {
      b.onclick = function () {
        var f = (S.famous || [])[+b.dataset.famdial]; if (!f) return;
        if (f.band !== S.dialBand) { S.dialBand = f.band; if (S.dialData[f.band]) { S.dialFreq = f.freq; renderTab(false); setTimeout(function () { dialSettle(true); }, 300); } else loadDial(f.band, f.freq); }
        else dialAnimate(f.freq, 800, function () { dialSettle(true); });
      };
    });
    var retry = page.querySelector('[data-act="dialretry"]');
    if (retry) retry.onclick = function () { loadDial(S.dialBand); };
  }

  // ------------------------------------------------------------------------
  // Player
  // ------------------------------------------------------------------------
  var Player = (function () {
    var P = {
      queue: [], index: -1, current: null, shuffle: false, repeat: 'off', station: null, history: [], recent: [],
    };
    var lyricsLines = [], lyricsActive = -1, lyricsOpen = false;

    P.markup = function () {
      return '<div class="player paused" id="player">' +
        '<div class="player-bg" id="pBg"></div>' +
        '<div class="grabber" id="pGrab"></div><div class="p-hp" id="pHp"></div>' +
        '<div class="player-art-wrap"><div class="player-art" id="pArt"></div></div>' +
        '<div class="lyrics-panel" id="pLyricsPanel"><div class="lyr-head"><span>' + icon('quote') + ' Lyrics</span><span class="lyr-btns"><button class="lyr-close tap" id="pLyricsEdit" aria-label="Edit lyrics">' + icon('more') + '</button><button class="lyr-close tap" id="pLyricsClose" aria-label="Close lyrics">' + icon('down') + '</button></span></div><div class="lyrics" id="pLyrics"></div></div>' +
        '<div class="player-meta"><div><b id="pTitle"></b><span id="pArtist"></span></div>' +
          '<button class="icon-btn" id="pFav" aria-label="Favourite">' + icon('heart') + '</button></div>' +
        '<div class="scrub" id="pScrub"><div class="scrub-track"><div class="scrub-fill" id="pFill"></div></div>' +
          '<div class="scrub-times"><span id="pCur">0:00</span><span id="pDur">-0:00</span></div></div>' +
        '<div class="controls">' +
          '<button class="ctrl small" id="pShuffle" aria-label="Shuffle">' + icon('shuffle') + '</button>' +
          '<button class="ctrl" id="pPrev" aria-label="Previous">' + icon('prev') + '</button>' +
          '<button class="ctrl main" id="pPlay" aria-label="Play">' + icon('play') + '</button>' +
          '<button class="ctrl" id="pNext" aria-label="Next">' + icon('next') + '</button>' +
          '<button class="ctrl small" id="pRepeat" aria-label="Repeat">' + icon('repeat') + '</button>' +
        '</div>' +
        '<div class="player-extra">' +
          '<button class="icon-btn" id="pLyricsBtn" aria-label="Lyrics">' + icon('quote') + '</button>' +
          '<button class="icon-btn" id="pQueueBtn" aria-label="Up next">' + icon('list') + '</button>' +
          '<button class="icon-btn" id="pSleepBtn" aria-label="Sleep timer">' + icon('moon') + '<span class="sleep-badge" id="pSleepBadge"></span></button>' +
          '<button class="icon-btn" id="pPartyBtn" aria-label="Listen together">' + icon('hotspot') + '<span class="sleep-badge" id="pPartyBadge"></span></button>' +
          '<button class="icon-btn" id="pMoreBtn" aria-label="More">' + icon('more') + '</button>' +
        '</div>' +
      '</div>';
    };

    P.mount = function () {
      $('#mini').onclick = function (e) { if (e.target.closest('.mini-btn')) return; if (miniSwiped) { miniSwiped = false; return; } P.open(); };
      // Swipe the mini player sideways to change songs
      // ...and down to stop the music and put it away (up opens the player)
      var mini = $('#mini'), sx = 0, sy = 0, dx = 0, dy = 0, swiping = false, vswipe = false, miniSwiped = false;
      mini.addEventListener('touchstart', function (e) { var p = e.touches[0]; sx = p.clientX; sy = p.clientY; dx = 0; dy = 0; swiping = false; vswipe = false; mini.style.transition = 'none'; }, { passive: true });
      mini.addEventListener('touchmove', function (e) {
        var p = e.touches[0]; dx = p.clientX - sx; dy = p.clientY - sy;
        if (!swiping && !vswipe && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) swiping = true;
        if (!swiping && !vswipe && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.2) vswipe = true;
        if (swiping && P.current && !P.current.live) mini.style.transform = 'translateX(' + dx * 0.6 + 'px)';
        if (vswipe) {
          var d = dy > 0 ? dy : dy * 0.35;
          mini.style.transform = 'translateY(' + d + 'px)';
          mini.style.opacity = dy > 0 ? String(Math.max(0.25, 1 - dy / 160)) : '';
        }
      }, { passive: true });
      mini.addEventListener('touchend', function () {
        if (vswipe) {
          miniSwiped = true; setTimeout(function () { miniSwiped = false; }, 400);
          if (dy > 55) {
            haptic();
            mini.style.transition = 'transform 260ms var(--ease), opacity 260ms';
            mini.style.transform = 'translateY(130%)'; mini.style.opacity = '0';
            setTimeout(function () {
              P.stop(); META.set('lastPlaying', null);
              mini.style.transition = 'none'; mini.style.transform = ''; mini.style.opacity = '';
              toast('Music stopped');
            }, 260);
            return;
          }
          mini.style.transition = 'transform 380ms var(--spring), opacity 300ms';
          mini.style.transform = ''; mini.style.opacity = '';
          if (dy < -40) P.open();
          return;
        }
        mini.style.transition = 'transform 380ms var(--spring)';
        mini.style.transform = '';
        if (!swiping || !P.current || P.current.live) return;
        miniSwiped = true; setTimeout(function () { miniSwiped = false; }, 400);
        if (Math.abs(dx) < 70) return;
        haptic();
        if (dx < 0) P.next(true); else P.prev();
        mini.classList.remove('swap-l', 'swap-r'); void mini.offsetWidth; mini.classList.add(dx < 0 ? 'swap-l' : 'swap-r');
      });
      $('#miniPlay').onclick = function () { haptic(); P.toggle(); };
      $('#miniNext').onclick = function () { haptic(); P.next(true); };
      $('#pPlay').onclick = function () { haptic(); P.toggle(); };
      $('#pNext').onclick = function () { haptic(); P.next(true); };
      $('#pPrev').onclick = function () { haptic(); P.prev(); };
      $('#pGrab').onclick = function () { P.close(); };
      $('#pHp').onclick = function (e) { if (e.target.closest('[data-act="sound"]')) Sound.sheet(); };
      HP.paint();
      $('#pShuffle').onclick = function () { P.shuffle = !P.shuffle; this.classList.toggle('on', P.shuffle); toast(P.shuffle ? 'Shuffle on' : 'Shuffle off'); NotifyStyle.push(); };
      $('#pRepeat').onclick = function () { P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off'; this.classList.toggle('on', P.repeat !== 'off'); toast(P.repeat === 'off' ? 'Repeat off' : P.repeat === 'all' ? 'Repeat all' : 'Repeat one'); NotifyStyle.push(); };
      $('#pFav').onclick = async function () {
        if (!P.current || P.current.live) return;
        haptic();
        P.current.fav = !P.current.fav;
        if (P.current.fav && S.saveMode === 'liked' && P.current.status === 'online') { P.current.status = 'pending'; P.current.progress = 0; DL.start(); }
        await saveTrack(P.current);
        queueOp({ t: 'fav', uid: P.current.uid, on: P.current.fav });
        this.classList.toggle('on', P.current.fav);
        this.animate && this.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.7)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 480 });
      };
      // Double-tap the cover to like (with a heart burst)
      (function () {
        var art = $('#pArt'), last = 0;
        art.addEventListener('click', function (e) {
          var now = Date.now();
          if (now - last < 320) {
            last = 0;
            if (!P.current || P.current.live) return;
            if (!P.current.fav) $('#pFav').click(); else haptic();
            var wrap = art.parentNode, h = document.createElement('div');
            h.className = 'heart-burst'; h.innerHTML = icon('heart');
            var r = wrap.getBoundingClientRect();
            h.style.left = (e.clientX - r.left) + 'px'; h.style.top = (e.clientY - r.top) + 'px';
            wrap.appendChild(h);
            setTimeout(function () { h.remove(); }, 900);
          } else {
            last = now;
            setTimeout(function () { if (last === now && P.current && !P.current.live) { last = 0; coverSheet(P.current); } }, 340);
          }
        });
      })();
      $('#pLyricsBtn').onclick = function () { toggleLyrics(); };
      $('#pLyricsClose').onclick = function () { toggleLyrics(false); };
      $('#pLyricsEdit').onclick = function () { if (P.current && !P.current.live) lyricsMenu(P.current); };
      $('#pQueueBtn').onclick = function () { queueSheet(); };
      $('#pSleepBtn').onclick = function () { sleepSheet(); };
      $('#pMoreBtn').onclick = function () { if (P.current) moreSheet(P.current); };
      $('#pPartyBtn').onclick = function () { haptic(); partySheet(); };
      enableSwipeDown($('#player'), function () { P.close(); }, function (e) { return !e.target.closest('.lyrics'); });
      bindScrub();
      if (P.current) P.updateUI();
    };

    function toggleLyrics(force) {
      if (P.current && P.current.live) { toast('No lyrics for live radio'); return; }
      lyricsOpen = typeof force === 'boolean' ? force : !lyricsOpen;
      $('#player').classList.toggle('show-lyrics', lyricsOpen);
      $('#pLyricsBtn').classList.toggle('on', lyricsOpen);
      if (lyricsOpen) renderLyrics();
    }
    P.closeLyrics = function () { if (lyricsOpen) toggleLyrics(false); };
    P.refreshLyrics = function (t) { if (lyricsOpen && P.current && (!t || P.current.uid === t.uid)) renderLyrics(); };
    P.isLyricsOpen = function () { return lyricsOpen; };

    // ---- Sleep timer ----
    P.sleep = { until: 0, endOfSong: false };
    var sleepTick = null;
    P.setSleep = function (mins) {
      P.sleep.until = mins > 0 ? Date.now() + mins * 60000 : 0;
      P.sleep.endOfSong = mins === -1;
      clearInterval(sleepTick);
      if (P.sleep.until) sleepTick = setInterval(updateSleep, 1000);
      updateSleep();
      toast(mins === 0 ? 'Sleep timer off' : mins === -1 ? 'Stopping at the end of this song' : 'Stopping in ' + mins + ' minutes');
    };
    function updateSleep() {
      var badge = $('#pSleepBadge'), btn = $('#pSleepBtn');
      var left = P.sleep.until ? P.sleep.until - Date.now() : 0;
      if (P.sleep.until && left <= 0) {
        P.sleep.until = 0; clearInterval(sleepTick);
        fadeOutAndPause();
      }
      var on = !!(P.sleep.until || P.sleep.endOfSong);
      if (btn) btn.classList.toggle('on', on);
      if (badge) badge.textContent = P.sleep.endOfSong ? '♪' : P.sleep.until ? Math.ceil(left / 60000) + 'm' : '';
    }
    function fadeOutAndPause() {
      var start = audio.volume, steps = 20, i = 0;
      P.sleepFading = true;
      var fade = setInterval(function () {
        i++; audio.volume = Math.max(0, start * (1 - i / steps));
        if (i >= steps) { clearInterval(fade); audio.pause(); P.sleepFading = false; audio.volume = start || 1; toast('Sleep timer: paused'); updateSleep(); }
      }, 150);
    }

    P.open = function () { if (!P.current) return; $('#player').classList.add('open'); };
    P.close = function () { $('#player').classList.remove('open'); };

    // Live FM: the hub relays the stream; a short signed ticket stands in for
    // the device token because <audio> can't send headers.
    P.liveList = [];
    P.playLive = async function (st, list, isRetry) {
      if (!S.hubOnline && !st.direct) { toast('This station needs the hub'); return; }
      P.station = null;
      P.liveList = list || [st];
      P.current = { uid: 'live:' + st.uuid, uuid: st.uuid, live: true, station: st, title: st.name, artist: 'LIVE' + (st.country ? ' · ' + st.country : ''), retried: !!isRetry };
      P.updateUI();
      try {
        var r = st.direct && !S.hubOnline ? { data: { url: st.url } } : await api('/hub/stream-ticket', { method: 'POST', body: { uuid: st.uuid } });
        if (!P.current || P.current.uuid !== st.uuid) return;
        if (Sound.attached() && /^https?:/i.test(r.data.url) && r.data.url.indexOf(location.origin) !== 0) audio.crossOrigin = 'anonymous'; else audio.removeAttribute('crossorigin');
        audio.src = r.data.url;
        await audio.play().catch(function () {});
        setMediaSession(P.current);
        if (!isRetry) toast('Tuned in: ' + st.name);
      } catch (e) {
        toast(e.message);
      }
      if (S.tab === 'radio') renderTab(false);
    };
    function liveStep(dir) {
      var list = P.liveList, cur = P.current;
      if (!list.length || !cur) return;
      var i = list.findIndex(function (x) { return x.uuid === cur.uuid; });
      P.playLive(list[(i + dir + list.length) % list.length], list);
    }

    P.playList = function (uids, index, openFull) {
      P.station = null;
      P.queue = uids.slice();
      P.index = index;
      P.play(P.queue[index], openFull);
    };

    P.upNext = [];      // "Play next" / "Add to queue" (played before anything else)
    P.play = async function (uid, openFull) {
      var t = S.tracks.get(uid);
      if (!canPlay(t)) { if (t && !S.hubOnline) toast('“' + t.title + '” isn’t saved on this phone'); P.next(); return; }
      if (P.current && !P.current.live && P.current.uid !== uid) {
        noteTransition(P.current, Math.max(0, audio.currentTime - (P.current.trimStart || 0)), audio.duration, P.endReason || 'switch', t);
      }
      P.endReason = null;
      REC.log.push(uid); if (REC.log.length > 400) REC.log = REC.log.slice(-300); saveRec();
      P.current = t;
      P.endHandled = false;
      audio.volume = t.fadeIn ? 0.02 : 1;
      wantPlay = true; setBuffering(true);
      if (audio.hasAttribute('crossorigin')) audio.removeAttribute('crossorigin');
      audio.src = mediaUrl(t);
      if (t.trimStart) audio.addEventListener('loadedmetadata', function () { if (P.current === t) audio.currentTime = t.trimStart; }, { once: true });
      try { await audio.play(); t.streamRetried = false; } catch (e) { /* autoplay blocked until a tap */ if (audio.paused) setBuffering(false); }
      wantPlay = false;
      partyPush(true);
      t.plays = (t.plays || 0) + 1; t.lastPlayed = Date.now(); saveTrack(t);
      P.playCounted = false;
      P.recent = [uid].concat(P.recent.filter(function (u) { return u !== uid; })).slice(0, 30);
      META.set('recent', P.recent);
      P.history.push(uid); if (P.history.length > 50) P.history.shift();
      lyricsLines = []; lyricsActive = -1;
      P.updateUI();
      if (lyricsOpen) renderLyrics();
      if (openFull) P.open();
      try { setMediaSession(t); } catch (e) { applog('error', { msg: 'setMediaSession: ' + ((e && e.message) || e) }); }
      // Warm up the next song's cover so it appears instantly
      try { var nx = S.tracks.get(P.upNext[0] || P.queue[P.index + 1]); if (nx) { var im = new Image(); im.decoding = 'async'; im.src = artUrl(nx); } } catch (e) {}
      META.set('lastPlaying', { uid: uid, station: P.station ? P.station.key : null });
    };

    P.toggle = function () {
      if (!P.current) return;
      if (audio.paused) audio.play().catch(function () {}); else audio.pause();
    };
    P.stop = function () { audio.pause(); audio.removeAttribute('src'); audio.load(); P.current = null; var m = $('#mini'); if (m) m.classList.remove('show'); P.close(); };

    P.next = function (fromUser) {
      if (P.current && P.current.live) { liveStep(1); return; }
      if (fromUser) P.endReason = 'skip';
      // Songs you queued come first, whatever else is playing
      while (P.upNext.length) {
        var q = P.upNext.shift();
        var qt = S.tracks.get(q);
        if (canPlay(qt)) { P.play(q); return; }
      }
      if (P.station) { P.play(pickStationNext()); return; }
      if (!P.queue.length) { if (P.current && S.autoplay) startAutoplay(); return; }
      if (P.repeat === 'one' && P.current && !fromUser) { audio.currentTime = P.current.trimStart || 0; audio.play(); return; }
      var i;
      if (P.shuffle) { i = Math.floor(Math.random() * P.queue.length); if (P.queue.length > 1 && i === P.index) i = (i + 1) % P.queue.length; }
      else i = P.index + 1;
      if (i >= P.queue.length) {
        if (P.repeat === 'all') i = 0;
        else if (S.autoplay && P.current) { startAutoplay(); return; }
        else { audio.pause(); return; }
      }
      P.index = i;
      P.play(P.queue[i]);
    };
    // The list ran out: keep going with songs like the last one
    function startAutoplay() {
      var seed = P.current;
      P.station = { key: 'auto:' + seed.uid, label: 'Autoplay · like “' + seed.title.slice(0, 28) + '”', seedUid: seed.uid, auto: true };
      P.queue = []; P.index = -1;
      var nxt = pickStationNext();
      if (!nxt || nxt === seed.uid) { P.station = null; audio.pause(); return; }
      toast('Autoplay: similar songs');
      P.play(nxt);
    }
    P.startSongRadio = function (t) {
      P.station = { key: 'song:' + t.uid, label: 'Radio · ' + t.title.slice(0, 32), seedUid: t.uid };
      P.queue = []; P.index = -1; P.upNext = [];
      if (P.current && P.current.uid === t.uid) { if (audio.paused) audio.play().catch(function () {}); }
      else P.play(t.uid, false);
      toast('Radio based on “' + t.title.slice(0, 30) + '”');
    };
    P.playNext = function (t) { P.upNext = [t.uid].concat(P.upNext.filter(function (u) { return u !== t.uid; })); toast('Playing next: ' + t.title.slice(0, 30)); };
    P.addToQueue = function (t) { if (P.upNext.indexOf(t.uid) === -1) P.upNext.push(t.uid); toast('Added to queue'); };
    // Preview of what the station/autoplay would pick next (for Up next)
    P.suggestions = function (n) {
      var base = P.current && !P.current.live ? P.current : null;
      if (!base) return [];
      var ex = new Set(P.history.slice(-25).concat(P.upNext)); ex.add(base.uid);
      var st = P.station;
      var anchor = st && st.seedUid ? S.tracks.get(st.seedUid) : null;
      return recommend(base, { count: n, exclude: ex, anchor: anchor, filter: st && (st.language || st.mood) ? stationFilter(st) : null, noRandom: true });
    };
    P.prev = function () {
      if (P.current && P.current.live) { liveStep(-1); return; }
      if (audio.currentTime > 3) { audio.currentTime = 0; return; }
      if (P.station) {
        P.history.pop();
        var back = P.history.pop();
        if (back) P.play(back); else audio.currentTime = 0;
        return;
      }
      if (P.index > 0) { P.index--; P.play(P.queue[P.index]); } else audio.currentTime = 0;
    };

    // Local radio: same language/mood, avoid recent repeats, a little random
    P.startStation = function (st) {
      P.station = st;
      P.queue = []; P.index = -1;
      P.play(pickStationNext(), false);
      toast('Tuned in: ' + st.label);
    };
    function stationFilter(st) {
      return function (t) { return (!st.language || (t.language || 'Other') === st.language) && (!st.mood || (t.mood || 'Mixed') === st.mood); };
    }
    function pickStationNext() {
      var st = P.station;
      // Flow from the song that's playing (and stay near a radio's seed song)
      var base = P.current && !P.current.live ? P.current : (st.seedUid ? S.tracks.get(st.seedUid) : null);
      if (base) {
        var anchor = st.seedUid ? S.tracks.get(st.seedUid) : null;
        var filt = st.language || st.mood ? stationFilter(st) : null;
        var ex = new Set(P.history.slice(-25)); ex.add(base.uid);
        var recs = recommend(base, { count: 1, exclude: ex, anchor: anchor, filter: filt });
        if (!recs.length) recs = recommend(base, { count: 1, exclude: new Set([base.uid]), anchor: anchor, filter: filt });
        if (recs.length) return recs[0].t.uid;
      }
      var pool = readyTracks().filter(stationFilter(st));
      if (!pool.length) pool = readyTracks();
      var recent = new Set(P.history.slice(-Math.min(20, Math.max(0, pool.length - 1))));
      var fresh = pool.filter(function (t) { return !recent.has(t.uid) && (!P.current || t.uid !== P.current.uid); });
      if (!fresh.length) fresh = pool.filter(function (t) { return !P.current || t.uid !== P.current.uid; });
      if (!fresh.length) fresh = pool;
      var scored = fresh.map(function (t) { return { t: t, s: Math.random() * 2 + (t.fav ? 1 : 0) + (P.current && t.artist === P.current.artist ? 0.6 : 0) }; });
      scored.sort(function (a, b) { return b.s - a.s; });
      return scored[0].t.uid;
    }

    P.updateUI = function () {
      var t = P.current;
      var mini = $('#mini');
      if (!mini) return;
      if (!t) { mini.classList.remove('show'); return; }
      mini.classList.add('show');
      var isLive = !!t.live;
      mini.classList.toggle('live', isLive);
      $('#player').classList.toggle('live', isLive);
      if (isLive) {
        var fav = t.station.favicon ? 'url(' + JSON.stringify(t.station.favicon) + '), ' : '';
        var grad = 'linear-gradient(135deg,#30d158,#0a84ff)';
        $('#miniArt').style.backgroundImage = fav + grad;
        $('#pArt').style.backgroundImage = fav + grad;
        $('#pBg').style.backgroundImage = grad;
        $('#miniTitle').textContent = t.title;
        $('#miniArtist').textContent = t.artist;
        $('#pTitle').textContent = t.title;
        $('#pArtist').textContent = t.artist;
        syncPlayState(); P.markPlaying();
        return;
      }
      $('#miniArt').style.backgroundImage = '' + artCss(t) + '';
      $('#miniTitle').textContent = t.title;
      $('#miniArtist').textContent = P.station ? P.station.label : (t.artist || '');
      $('#pArt').style.backgroundImage = '' + artCss(t) + '';
      $('#pBg').style.backgroundImage = '' + artCss(t) + '';
      $('#pTitle').textContent = t.title;
      $('#pArtist').textContent = t.artist || '';
      $('#pFav').classList.toggle('on', !!t.fav);
      syncPlayState();
      P.markPlaying();
    };

    P.markPlaying = function () {
      var uid = P.current && P.current.uid;
      $$('.song').forEach(function (s) { var me = s.dataset.play === uid; s.classList.toggle('playing', me); s.classList.toggle('paused', audio.paused); s.classList.toggle('loading', me && buffering); });
    };

    // Loading state: from the moment a song is asked for until sound comes out
    // (and whenever playback stalls), the song's row, the mini player and the
    // player show a spinner. A short delay keeps saved songs from flickering.
    var buffering = false, bufTimer = null, wantPlay = false;
    function setBuffering(on) {
      clearTimeout(bufTimer);
      if (on) { bufTimer = setTimeout(function () { applyBuffering(true); }, 180); }
      else applyBuffering(false);
    }
    function applyBuffering(on) {
      if (buffering === on) return;
      buffering = on;
      var mini = $('#mini'), player = $('#player');
      if (mini) mini.classList.toggle('loading', on);
      if (player) player.classList.toggle('loading', on);
      P.markPlaying();
    }
    P.isBuffering = function () { return buffering; };
    audio.addEventListener('loadstart', function () { if (audio.getAttribute('src')) setBuffering(true); });
    audio.addEventListener('waiting', function () { setBuffering(true); });
    audio.addEventListener('seeking', function () { if (!audio.paused) setBuffering(true); });
    ['playing', 'pause', 'error', 'emptied', 'ended'].forEach(function (ev) { audio.addEventListener(ev, function () { setBuffering(false); }); });
    audio.addEventListener('canplay', function () { if (audio.paused && !wantPlay) setBuffering(false); });
    audio.addEventListener('seeked', function () { if (audio.readyState >= 3) setBuffering(false); });

    function syncPlayState() {
      var paused = audio.paused;
      var mini = $('#mini'), player = $('#player');
      if (!mini) return;
      mini.classList.toggle('paused', paused);
      player.classList.toggle('paused', paused);
      $('#miniPlay').innerHTML = icon(paused ? 'play' : 'pause');
      $('#pPlay').innerHTML = icon(paused ? 'play' : 'pause');
      $$('.song.playing').forEach(function (s) { s.classList.toggle('paused', paused); });
    }

    var scrubbing = false;
    function bindScrub() {
      var el = $('#pScrub');
      function seekFrom(x) {
        var r = el.querySelector('.scrub-track').getBoundingClientRect();
        var pct = Math.max(0, Math.min(1, (x - r.left) / r.width));
        if (audio.duration) {
          $('#pFill').style.width = pct * 100 + '%';
          $('#pCur').textContent = fmtTime(pct * audio.duration);
          return pct * audio.duration;
        }
        return null;
      }
      var target = null;
      el.addEventListener('pointerdown', function (e) { scrubbing = true; el.classList.add('active'); try { el.setPointerCapture(e.pointerId); } catch (x) {} target = seekFrom(e.clientX); });
      el.addEventListener('pointermove', function (e) { if (scrubbing) target = seekFrom(e.clientX); });
      function end() { if (!scrubbing) return; scrubbing = false; el.classList.remove('active'); if (target !== null) audio.currentTime = target; }
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }

    audio.addEventListener('timeupdate', function () {
      var d = audio.duration || 0, c = audio.currentTime || 0;
      var bar = $('#miniBar'); if (bar) bar.style.width = (d ? c / d * 100 : 0) + '%';
      if (!scrubbing && $('#pFill')) {
        $('#pFill').style.width = (d ? c / d * 100 : 0) + '%';
        $('#pCur').textContent = fmtTime(c);
        $('#pDur').textContent = '-' + fmtTime(d - c);
      }
      if (lyricsOpen) tickLyrics();
      var cur = P.current;
      if (cur && !cur.live && !P.playCounted && d && c > Math.min(30, d / 3)) { P.playCounted = true; queueOp({ t: 'play', uid: cur.uid }, 20000); }
      // Trimmed song: its custom end counts as the end; cut parts are jumped over
      if (cur && !cur.live && cur.trimEnd && c >= cur.trimEnd && !P.endHandled) { P.endHandled = true; onTrackEnd(); }
      if (cur && !cur.live && cur.trimSkips) cur.trimSkips.forEach(function (x) { if (c >= x[0] && c < x[1] - 0.2) audio.currentTime = x[1]; });
      applyFades();
      updatePositionState();
    });
    ['play', 'pause', 'playing'].forEach(function (ev) { audio.addEventListener(ev, syncPlayState); });
    ['play', 'pause', 'seeked'].forEach(function (ev) { audio.addEventListener(ev, function () { partyPush(); }); });
    // Fade in/out from the trim settings. timeupdate is ~4/s; a short timer
    // smooths it while a fade is running.
    var fadeTimer = 0;
    function fadeLevel(cur, c) {
      if (!cur || cur.live || !(cur.fadeIn || cur.fadeOut)) return 1;
      var start = cur.trimStart || 0, end = cur.trimEnd || audio.duration || cur.duration || 0, v = 1;
      if (cur.fadeIn && c < start + 2) v = Math.min(v, Math.max(0.02, (c - start) / 2));
      if (cur.fadeOut && end && c > end - 3) v = Math.min(v, Math.max(0, (end - c) / 3));
      return v;
    }
    function applyFades() {
      var cur = P.current;
      if (P.sleepFading) return; // the sleep timer is fading out: leave it alone
      var v = fadeLevel(cur, audio.currentTime);
      if (Math.abs(audio.volume - v) > 0.01) audio.volume = v;
      if (v < 1 && !audio.paused && !fadeTimer) fadeTimer = setInterval(function () { applyFades(); if (fadeLevel(P.current, audio.currentTime) >= 1 || audio.paused) { clearInterval(fadeTimer); fadeTimer = 0; } }, 80);
    }
    audio.addEventListener('ended', function () { if (!P.endHandled) { P.endHandled = true; onTrackEnd(); } });
    function onTrackEnd() {
      if (P.current && P.current.live) { P.playLive(P.current.station, P.liveList, true); return; }
      if (P.sleep.endOfSong) { P.sleep.endOfSong = false; audio.pause(); updateSleep(); toast('Sleep timer: paused'); return; }
      if (P.repeat === 'one' && P.current) { P.endHandled = false; audio.currentTime = P.current.trimStart || 0; audio.play(); return; }
      P.endReason = 'ended';
      P.next();
    }
    audio.addEventListener('error', function () {
      if (!P.current || !audio.getAttribute('src')) return;
      if (P.current.live) {
        // One quiet reconnect, then move on to the next station
        if (!P.current.retried) { P.playLive(P.current.station, P.liveList, true); return; }
        toast(P.current.title + ' is off air. Trying the next station');
        setTimeout(function () { liveStep(1); }, 600);
        return;
      }
      var bad = P.current;
      if (!isSaved(bad)) {
        // Streaming failed: maybe the stream key expired, or the hub went away
        if (!bad.streamRetried && S.hubOnline) { bad.streamRetried = true; refreshStreamKey(true).then(function () { if (P.current === bad) P.play(bad.uid); }); return; }
        bad.streamRetried = false;
        toast('Couldn’t stream “' + bad.title + '”. Check the hub connection');
        setTimeout(function () { P.next(); }, 600);
        return;
      }
      var at = audio.currentTime || 0, me = audio.error;
      applog('playerr', { uid: bad.uid, title: String(bad.title).slice(0, 60), local: /^local-/.test(bad.uid), format: bad.format, size: bad.fileSize, at: +at.toFixed(1), dur: bad.duration, code: me && me.code, msg: me && String(me.message || '').slice(0, 200), retried: !!bad.playRetried });
      if (!bad.playRetried) {
        // decoders sometimes trip on one spot: reload the file and continue just past it
        bad.playRetried = true;
        var resumeAt = at + 0.5;
        audio.addEventListener('loadedmetadata', function () { if (P.current === bad) { try { audio.currentTime = Math.min(resumeAt, (audio.duration || resumeAt) - 1); } catch (e) {} } }, { once: true });
        audio.src = mediaUrl(bad);
        audio.play().catch(function () {});
        setTimeout(function () { bad.playRetried = false; }, 30000);
        return;
      }
      bad.playRetried = false;
      if (/^local-/.test(bad.uid)) {
        // saved only on this phone: there's no other copy, but it can be fetched again
        var yid = /^[A-Za-z0-9_-]{11}$/.test(bad.youtubeId || '') ? bad.youtubeId : null;
        audio.pause();
        whenNoAlert(function () {
          alertSheet({ icon: 'alert', tone: 'warn', title: '“' + String(bad.title).slice(0, 50) + '” didn’t save correctly', message: 'Part of the file is damaged, so it stops partway.', detail: yid ? 'Save it again to replace it with a good copy.' : 'Remove it and add it again.',
            action: yid ? { label: 'Save it again', run: function () { resaveLocal(bad, yid); } } : null });
        });
        return;
      }
      toast('Couldn’t play “' + bad.title + '”. It will be re-downloaded.');
      bad.status = 'pending'; bad.progress = 0; saveTrack(bad);
      DL.start();
      setTimeout(function () { P.next(); }, 400);
    });

    // ---- Lyrics ----
    function parseLrc(lrc) {
      var out = [];
      String(lrc || '').split(/\r?\n/).forEach(function (line) {
        var stamps = [];
        var text = line.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g, function (_, m, s, f) {
          stamps.push(+m * 60 + +s + (f ? +f / Math.pow(10, f.length) : 0)); return '';
        }).trim();
        stamps.forEach(function (t) { out.push({ t: t, text: text }); });
      });
      return out.sort(function (a, b) { return a.t - b.t; });
    }
    function renderLyrics() {
      var box = $('#pLyrics');
      if (!box || !P.current) return;
      var ly = P.current.lyrics, cur = P.current;
      // Not fetched yet (or changed on the hub): get them now
      if (!ly && !cur.live && !cur.lyricsTried && navigator.onLine && (!isHubTrack(cur.uid) || !S.hubOnline)) {
        cur.lyricsTried = true;
        box.innerHTML = '<div class="inst-wait" style="justify-content:center;padding-top:14vh"><span class="spin-sm"></span> Finding lyrics…</div>';
        lrclibBest(cur).then(function (found) { if (found) { cur.lyrics = found; saveTrack(cur); } }).catch(function () {})
          .then(function () { if (P.current === cur && lyricsOpen) renderLyrics(); });
        return;
      }
      if (!ly && !cur.live && isHubTrack(cur.uid) && S.hubOnline && !cur.lyricsTried) {
        cur.lyricsTried = true;
        box.innerHTML = '<div class="inst-wait" style="justify-content:center;padding-top:14vh"><span class="spin-sm"></span> Finding lyrics…</div>';
        api('/tracks/' + cur.uid + '/lyrics', { timeout: 20000 }).then(function (r) { cur.lyrics = r.data; saveTrack(cur); }).catch(function () {})
          .then(function () { if (P.current === cur && lyricsOpen) renderLyrics(); });
        return;
      }
      lyricsLines = ly && ly.synced ? parseLrc(ly.synced) : [];
      lyricsActive = -1;
      if (lyricsLines.length) {
        box.innerHTML = '<div class="ly-pad"></div>' + lyricsLines.map(function (l, i) { return '<div class="ly" data-i="' + i + '">' + (esc(l.text) || '♪') + '</div>'; }).join('') + '<div class="ly-pad"></div>';
        tickLyrics();
      } else if (ly && ly.plain) {
        box.innerHTML = ly.plain.split(/\r?\n/).map(function (t) { return '<div class="ly plain">' + (esc(t) || '&nbsp;') + '</div>'; }).join('');
      } else {
        box.innerHTML = '<div class="empty" style="padding-top:9vh">' + icon('quote') + '<b>No lyrics yet</b>' + (S.hubOnline || navigator.onLine ? 'Search for them, or add them yourself.' : 'Add them yourself, or search when you’re online.') +
          '<div class="ly-actions">' + (S.hubOnline || navigator.onLine ? '<button class="btn tap" data-ly="search">' + icon('search') + ' Search</button>' : '') + '<button class="btn gray tap" data-ly="write">' + icon('plus') + ' Add lyrics</button></div></div>';
      }
      box.onclick = function (e) {
        var act = e.target.closest('[data-ly]');
        if (act) { if (act.dataset.ly === 'search') lyricsSearch(P.current); else lyricsEditor(P.current); return; }
        var l = e.target.closest('.ly[data-i]');
        if (l && lyricsLines[+l.dataset.i]) audio.currentTime = lyricsLines[+l.dataset.i].t;
      };
    }
    function tickLyrics() {
      if (!lyricsLines.length) return;
      var t = audio.currentTime + 0.2, i = -1;
      for (var k = 0; k < lyricsLines.length; k++) { if (lyricsLines[k].t <= t) i = k; else break; }
      if (i === lyricsActive) return;
      var box = $('#pLyrics');
      var prev = box.querySelector('.ly.on'); if (prev) prev.classList.remove('on');
      var el = box.querySelector('.ly[data-i="' + i + '"]');
      if (el) { el.classList.add('on'); box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.35, behavior: reduceMotion ? 'auto' : 'smooth' }); }
      lyricsActive = i;
    }

    // ---- Lock screen ----
    // Android app: the native media service shows the notification + lock-screen
    // controls and keeps the music playing with the screen off
    var NMS = null;
    // The plugin's methods don't all return promises (setActionHandler gives a
    // callback id), so never chain .catch on them directly
    function nmCall(name, a, b) {
      try {
        var r = NMS && NMS[name] ? NMS[name](a, b) : null;
        if (r && typeof r.catch === 'function') r.catch(function (e) { applog('native', { op: 'media.' + name, err: String((e && e.message) || e).slice(0, 300) }); });
      } catch (e) { applog('native', { op: 'media.' + name, err: String((e && e.message) || e).slice(0, 300) }); }
    }
    function nativeMedia() {
      if (NMS !== null) return NMS;
      NMS = (isNativeApp() && nativePlugin('MediaSession')) || false;
      if (NMS) {
        var h = function (action, fn) { nmCall('setActionHandler', { action: action }, fn); };
        h('play', function () { audio.play().catch(function () {}); });
        h('pause', function () { audio.pause(); });
        h('nexttrack', function () { P.next(true); });
        h('previoustrack', function () { P.prev(); });
        h('seekto', function (d) { if (P.current && !P.current.live && d && isFinite(d.seekTime)) audio.currentTime = d.seekTime; });
        h('stop', function () { audio.pause(); });
        audio.addEventListener('play', function () { nmCall('setPlaybackState', { playbackState: 'playing' }); });
        audio.addEventListener('pause', function () { nmCall('setPlaybackState', { playbackState: 'paused' }); });
        audio.addEventListener('timeupdate', function () {
          if (!P.current || P.current.live || !isFinite(audio.duration) || !audio.duration) return;
          var now = Date.now(); if (now - (NMS.lastPos || 0) < 2000) return; NMS.lastPos = now;
          nmCall('setPositionState', { duration: audio.duration, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, audio.duration) });
        });
      }
      return NMS;
    }
    // Android app: pause when headphones/Bluetooth disconnect, pause for calls
    // and other apps, duck under navigation prompts, resume after a call
    var focusInit = false, focusResume = false, focusDucked = false;
    function initAudioFocus() {
      if (focusInit) return; focusInit = true;
      var oni = isNativeApp() && nativePlugin('OniNative');
      if (!oni || !oni.addListener) return;
      try {
        oni.addListener('audioNoisy', function () { if (!audio.paused) { audio.pause(); toast('Paused: headphones disconnected'); applog('native', { op: 'noisy' }); } });
        oni.addListener('focusLoss', function (d) {
          if (d && d.duck) { if (!audio.paused) { focusDucked = true; audio.volume = Math.min(audio.volume, 0.25); } return; }
          if (audio.paused) return;
          focusResume = !!(d && d.transient); // a call or a short prompt: come back afterwards
          audio.pause();
        });
        oni.addListener('focusGain', function () {
          if (focusDucked) { focusDucked = false; audio.volume = 1; }
          if (focusResume) { focusResume = false; audio.play().catch(function () {}); }
        });
      } catch (e) {}
      audio.addEventListener('play', function () {
        focusResume = false;
        // Requesting focus ourselves can make the WebView pause its own playback; opt-in only for now
        var useFocus = false; try { useFocus = localStorage.getItem('oni_focus') === '1'; } catch (e) {}
        if (useFocus && nativeHas('OniNative', 'audioFocus')) oni.audioFocus({ on: true }).catch(function () {});
      });
    }
    // The lock-screen plugin downloads artwork itself (blocking every other
    // plugin call) and hands the full bitmap to Android: big hub covers went over
    // Android's ~1 MB limit and crashed the app. Give it a small JPEG instead.
    var smallArtCache = {};
    function smallArt(src) {
      if (smallArtCache[src]) return Promise.resolve(smallArtCache[src]);
      return new Promise(function (resolve) {
        var img = new Image(), done = false;
        var fin = function (v) { if (done) return; done = true; resolve(v); };
        img.onload = function () {
          try {
            var c = document.createElement('canvas'), N = 256;
            c.width = N; c.height = N;
            var g = c.getContext('2d'), w = img.naturalWidth, h = img.naturalHeight, sd = Math.min(w, h);
            g.drawImage(img, (w - sd) / 2, (h - sd) / 2, sd, sd, 0, 0, N, N);
            var d = c.toDataURL('image/jpeg', 0.82);
            if (d.length > 300000) d = c.toDataURL('image/jpeg', 0.6);
            var keys = Object.keys(smallArtCache); if (keys.length > 30) delete smallArtCache[keys[0]];
            smallArtCache[src] = d; fin(d);
          } catch (e) { fin(null); } // e.g. a radio logo from another site
        };
        img.onerror = function () { fin(null); };
        setTimeout(function () { fin(null); }, 6000);
        img.src = src;
      });
    }
    var metaSeq = 0;
    function setMediaSession(t) {
      initAudioFocus();
      var nm = nativeMedia();
      if (nm) {
        var seqM = ++metaSeq;
        var a = new URL(t.live ? (t.station.favicon || '/icons/icon-192.png') : artUrl(t), location.href).href;
        var meta = { title: t.title, artist: t.artist || '', album: t.live ? 'Live FM' : P.station ? P.station.label : 'ONI Music' };
        smallArt(a).then(function (d) { return d || smallArt(new URL('/icons/icon-192.png', location.href).href); }).then(function (d) {
          if (seqM !== metaSeq) return; // a newer song took over
          meta.artwork = d ? [{ src: d, sizes: '256x256', type: 'image/jpeg' }] : [];
          nmCall('setMetadata', meta);
        });
        if (!audio.paused) nmCall('setPlaybackState', { playbackState: 'playing' });
      }
      if (!('mediaSession' in navigator)) return;
      try {
        var artSrc = t.live ? (t.station.favicon || '/icons/icon-512.png') : artUrl(t);
        navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: t.live ? 'Live FM' : P.station ? P.station.label : 'ONI Music', artwork: [{ src: new URL(artSrc, location.href).href, sizes: '512x512' }] });
      } catch (e) {}
    }
    // Registered once. These make Android show the media notification and
    // lock-screen controls, which is what keeps playback alive in the background.
    P.fxAt = 0; // our own sound effects can trigger a spurious "pause" from the OS
    if ('mediaSession' in navigator) {
      var msSet = function (a, f) { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) {} };
      msSet('play', function () { audio.play().catch(function () {}); });
      msSet('pause', function () { if (Date.now() - P.fxAt < 2500) return; audio.pause(); });
      msSet('nexttrack', function () { P.next(true); });
      msSet('previoustrack', function () { P.prev(); });
      msSet('seekto', function (d) { if (P.current && !P.current.live && d && isFinite(d.seekTime)) audio.currentTime = d.seekTime; });
      msSet('seekbackward', function (d) { if (P.current && !P.current.live) audio.currentTime = Math.max(0, audio.currentTime - ((d && d.seekOffset) || 10)); });
      msSet('seekforward', function (d) { if (P.current && !P.current.live) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + ((d && d.seekOffset) || 10)); });
      audio.addEventListener('play', function () { try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {} });
      audio.addEventListener('pause', function () { try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {} });
    }
    var lastPos = 0;
    function updatePositionState() {
      if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
      if (!P.current || P.current.live || !isFinite(audio.duration) || !audio.duration) return;
      var now = Date.now(); if (now - lastPos < 1000) return; lastPos = now;
      try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, audio.duration) }); } catch (e) {}
    }

    return P;
  })();

  // ------------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------------
  function waitFor(promise, ms) { return Promise.race([promise, new Promise(function (r) { setTimeout(function () { r('timeout'); }, ms); })]); }
  async function freshStart(swReady) {
    try {
      if (!('serviceWorker' in navigator)) return false;
      var guard = +sessionStorage.getItem('oni_fresh_at') || 0;
      if (Date.now() - guard < 60000) return false; // just reloaded for an update: never loop
      await waitFor(swReady, 3000);
      var reg = swReg || await navigator.serviceWorker.getRegistration('/app/');
      if (!reg || !navigator.serviceWorker.controller) return false; // first install: nothing to switch
      if (!reg.waiting && navigator.onLine) {
        await waitFor(reg.update().catch(function () {}), 2000);
        if (reg.installing) {
          var boot = document.querySelector('.boot');
          if (boot && !boot.querySelector('.boot-upd')) { var u = document.createElement('div'); u.className = 'boot-slow boot-upd'; u.textContent = 'Updating…'; boot.appendChild(u); }
          var inst = reg.installing;
          await waitFor(new Promise(function (res) { inst.addEventListener('statechange', function () { if (inst.state === 'installed' || inst.state === 'redundant') res(); }); }), 12000);
        }
      }
      if (!reg.waiting) return false;
      sessionStorage.setItem('oni_fresh_at', String(Date.now()));
      applog('update', { from: APP_VERSION, at: 'start' });
      navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload(); }, { once: true });
      reg.waiting.postMessage('skip-waiting');
      setTimeout(function () { location.reload(); }, 4000); // in case controllerchange never comes
      return true;
    } catch (e) { return false; }
  }

  async function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    try {
      swReg = await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' });
      // Only a replacement of *our* worker is an app update. On first visit the
      // page may still be controlled by the website's worker — that's not one.
      var ours = function () { var c = navigator.serviceWorker.controller; return !!(c && c.scriptURL.indexOf('/app/sw.js') !== -1); };
      if (swReg.waiting && ours()) swWaiting = swReg.waiting;
      swReg.addEventListener('updatefound', function () {
        var nw = swReg.installing;
        nw && nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && ours()) { swWaiting = nw; }
        });
      });
    } catch (e) { console.warn('Service worker failed:', e); }
  }

  // ------------------------------------------------------------------------
  // Install gate: on a phone, ONI Music is used as an installed app — opening
  // /app in a normal browser tab shows how to install it instead.
  // ------------------------------------------------------------------------
  var installGateOpen = false;
  function deviceKind() {
    var ua = navigator.userAgent;
    var ios = isIOS(), android = /Android/i.test(ua);
    return {
      ios: ios, android: android, desktop: !ios && !android,
      // Link previews inside other apps can't install web apps
      inApp: /FBAN|FBAV|FB_IAB|Instagram|Line\/|WhatsApp|Snapchat|Twitter|LinkedInApp|; wv\)/i.test(ua),
      iosSafari: ios && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//i.test(ua),
    };
  }
  async function isAlreadyInstalled() {
    try {
      if (navigator.getInstalledRelatedApps) {
        var apps = await navigator.getInstalledRelatedApps();
        return apps.some(function (a) { return a.platform === 'webapp'; });
      }
    } catch (e) {}
    return false;
  }

  function screenInstall(code, opts) {
    opts = opts || {};
    installGateOpen = true;
    var d = deviceKind();
    var pretty = code ? String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(...)(...)$/, '$1-$2') : '';
    var el = showScreen(
      '<div class="screen-body stagger">' +
        '<div class="hero-icon"></div>' +
        '<div class="h1">Install<br><span class="grad">ONI Music' + (d.android ? '' : ' Lite') + '</span></div>' +
        '<p class="lead">' + (d.android ? 'Get the ONI Music app for Android: full features, plays in the background and saves songs to your phone.' : 'ONI Music Lite runs from your home screen: it keeps your songs on the device and plays them even without internet.') + '</p>' +
        (d.android && !d.inApp ? '<a class="btn block tap inst-btn" id="instApk" href="/apk/ONI-Music.apk?v=' + esc((S.hubInfo && S.hubInfo.latestApk) || APP_VERSION) + '" download>' + icon('download') + ' Download the app (APK)</a>' +
          '<p class="hint" style="margin:8px 0 14px">Open the downloaded file and tap <b>Install</b>. If Android asks, allow installing from your browser.</p>' +
          '<div class="or-line"><span>or use ONI Music Lite</span></div>' : '') +
        '<div id="instBody"></div>' +
        (pretty ? '<div class="code-pill">Your pairing code <b>' + esc(pretty) + '</b><span>You’ll enter it in the app' + (d.ios ? '. Note it down' : '') + '</span></div>' : '') +
      '</div>' +
      '<div class="screen-foot" id="instFoot"></div>' +
      (d.iosSafari && !opts.installed ? '<div class="share-arrow" aria-hidden="true">' + icon('down') + '</div>' : ''));

    var started = Date.now();
    function foot(showEscape) {
      $('#instFoot', el).innerHTML = showEscape
        ? '<button class="btn plain tap" id="instBrowser" style="font-size:15px">' + (d.desktop ? 'Continue in the browser' : 'Can’t install? Continue in the browser') + '</button>'
        : '';
      var b = $('#instBrowser', el);
      if (b) b.onclick = function () { sessionStorage.setItem('oni_browser_ok', '1'); installGateOpen = false; boot(); };
    }
    function steps(list) { return '<ol class="inst-steps">' + list.map(function (s, i) { return '<li style="animation-delay:' + (120 + i * 90) + 'ms"><span class="n">' + (i + 1) + '</span><span>' + s + '</span></li>'; }).join('') + '</ol>'; }

    function render() {
      if (!el.isConnected) return;
      var body = $('#instBody', el);
      if (opts.installed) {
        body.innerHTML = '<div class="inst-done">' + icon('check') + '<div><b>ONI Music is installed</b><span>Open it from your home screen' + (d.desktop ? ' or your app list' : '') + ' to continue.</span></div></div>';
        foot(d.desktop);
        return;
      }
      if (d.inApp) {
        body.innerHTML = d.android
          ? '<button class="btn block tap" id="instChrome">Open in Chrome</button><p class="hint" style="margin-top:10px">You’re in another app’s browser, which can’t install apps.</p>'
          : steps(['Tap <b>•••</b> (or the share icon) in this screen', 'Choose <b>Open in Safari</b>', 'Then tap Share → <b>Add to Home Screen</b>']);
        var c = $('#instChrome', el);
        if (c) c.onclick = function () { location.href = 'intent://' + location.host + location.pathname + location.search + '#Intent;scheme=https;package=com.android.chrome;end'; };
        foot(false);
        return;
      }
      if (deferredInstall) {
        body.innerHTML = '<button class="btn block tap inst-btn" id="instGo">' + icon('download') + ' Install ONI Music Lite</button>' +
          '<p class="hint" style="margin-top:10px">Free · about 1 MB · your songs download after you pair</p>';
        $('#instGo', el).onclick = async function () {
          var p = deferredInstall;
          if (!p) return;
          p.prompt();
          var choice = null;
          try { choice = await p.userChoice; } catch (e) {}
          deferredInstall = null;
          if (choice && choice.outcome === 'accepted') { opts.installed = true; }
          render();
        };
        foot(d.desktop);
        return;
      }
      if (d.ios) {
        body.innerHTML = steps([
          'Tap the <b>Share</b> button ' + icon('share') + (d.iosSafari ? ' at the bottom of Safari' : ''),
          'Scroll and tap <b>Add to Home Screen</b>',
          'Open <b>ONI Music Lite</b> from your home screen',
        ]);
        foot(Date.now() - started > 20000);
        return;
      }
      // Android/desktop while Chrome gets ready (or doesn't support the prompt)
      if (Date.now() - started < 5000) {
        body.innerHTML = '<div class="inst-wait"><span class="spin-sm"></span> Getting the install ready…</div>';
        setTimeout(render, 5000 - (Date.now() - started) + 50);
        foot(false);
        return;
      }
      body.innerHTML = steps(d.android
        ? ['Tap <b>⋮</b> (top right in Chrome)', 'Tap <b>Install app</b> or <b>Add to Home screen</b>', 'Open <b>ONI Music Lite</b> from your home screen']
        : ['Click the <b>install</b> icon at the right of the address bar', 'Or open the browser menu → <b>Install ONI Music Lite</b>']);
      foot(d.desktop || Date.now() - started > 15000);
      if (!d.desktop && Date.now() - started <= 15000) setTimeout(render, 15500 - (Date.now() - started));
    }
    render();
    isAlreadyInstalled().then(function (yes) { if (yes && !opts.installed) { opts.installed = true; render(); } });
    screenInstall.refresh = function (installedNow) { if (installedNow) opts.installed = true; render(); };
  }

  // iOS Safari ignores user-scalable=no: block its pinch gestures directly
  ['gesturestart', 'gesturechange'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false }); });
  document.addEventListener('touchmove', function (e) { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });

  // ========================================================================
  // Side menu: slides in from the left (☰ button or a swipe from the edge)
  // ========================================================================
  // ---------- Lock screen player (Android app) ----------
  // When the screen turns off during music, ONI shows a full-screen player in
  // the chosen design over the lock screen (unlocking closes it). Notifications
  // keep Android's own player.
  var NotifyStyle = (function () {
    var THEMES = [
      ['glass', 'Glass controls', 'Frosted-glass music controls on your lock screen'],
      ['system', 'Off', 'Android’s own player only'],
    ];
    var cur = 'system';
    function oni() { return nativePlugin('OniNative'); }
    function supported() { return isNativeApp() && nativeHas('OniNative', 'lockStatus'); }
    function label() { var t = THEMES.filter(function (x) { return x[0] === cur; })[0]; return t ? t[1] : 'Off'; }
    function push() { if (isNativeApp() && nativeHas('OniNative', 'notifyModes')) oni().notifyModes({ shuffle: !!Player.shuffle, repeat: Player.repeat || 'off' }).catch(function () {}); }
    function init() {
      if (!isNativeApp() || !nativeHas('OniNative', 'getNotifyTheme')) return;
      oni().getNotifyTheme().then(function (r) { cur = r.theme || 'system'; }).catch(function () {});
      try {
        oni().addListener('notifyAction', function (d) {
          var a = d && d.action;
          if (a === 'shuffle') { var b = $('#pShuffle'); if (b) b.click(); }
          else if (a === 'repeat') { var r = $('#pRepeat'); if (r) r.click(); }
          else if (a === 'party') setTimeout(function () { partySheet(); }, 600);
          applog('lockplayer', { action: a });
        });
      } catch (e) {}
      push();
    }
    // What's still needed: draw over apps, and Xiaomi's two lock screen switches
    async function missing() {
      var st = await oni().lockStatus(), out = [];
      if (!st.overlay) out.push(['overlay', 'Display over other apps', 'Lets ONI open its player when the screen turns off']);
      if (st.xiaomi && st.lockscreen !== 0) out.push(['xiaomi', 'Show on lock screen', 'In Xiaomi’s permissions for ONI Music' + (st.lockscreen === -1 ? ' (please check it’s on)' : '')]);
      if (st.xiaomi && st.background !== 0) out.push(['xiaomi', 'Open new windows while running in the background', 'Same Xiaomi permissions page' + (st.background === -1 ? ' (please check it’s on)' : '')]);
      return out;
    }
    async function permsSheet(after) {
      var need = await missing();
      if (!need.length) { if (after) after(); return; }
      var sh = openSheet('<h3>Allow the lock screen controls</h3><p class="sub">Android needs ' + (need.length === 1 ? 'one permission' : 'these permissions') + ' so ONI can show its player over the lock screen.</p>' +
        '<div class="group" style="margin:0 0 12px">' + need.map(function (n, i) { return '<div class="row no-ic"><span class="label">' + (i + 1) + '. ' + esc(n[1]) + '<small>' + esc(n[2]) + '</small></span></div>'; }).join('') + '</div>' +
        need.map(function (n) { return n[0]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).map(function (k) {
          return '<button class="btn block tap" data-perm="' + k + '" style="margin-bottom:10px">' + (k === 'overlay' ? 'Allow “Display over other apps”' : 'Open Xiaomi permissions') + '</button>';
        }).join('') + '<button class="btn plain block tap" id="lpLater">Later</button>');
      $('#lpLater', sh).onclick = function () { closeSheet(); };
      sh.addEventListener('click', function (e) {
        var b = e.target.closest('[data-perm]'); if (!b) return;
        (b.dataset.perm === 'overlay' ? oni().openOverlaySettings() : oni().openXiaomiPerms()).catch(function () {});
        var back = function () {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', back);
          setTimeout(function () { closeSheet(true); permsSheet(after); }, 300);
        };
        document.addEventListener('visibilitychange', back);
      });
    }
    function sheet() {
      if (!supported()) { alertSheet({ title: 'Lock screen controls', message: 'Update the Android app to use lock screen controls (Settings → App version).' }); return; }
      var sh = openSheet('<h3>Lock screen controls</h3><p class="sub">When you lock the phone during music, frosted-glass controls float on your lock screen. Your wallpaper, clock and unlock stay as they are.</p><div class="ns-list">' +
        THEMES.map(function (t) {
          var pv = t[0] === 'system' ? '<div class="ns-sys"><i></i><b></b><s></s><span><u></u><u></u><u></u></span></div>' : '<div class="ns-glass"><div><i></i><b></b><s></s></div><p></p><span><u></u><u></u><em></em><u></u><u></u></span></div>';
          return '<button class="ns-card tap' + (t[0] === cur ? ' on' : '') + '" data-ns="' + t[0] + '"><div class="ns-prev">' + pv + '</div><div class="ns-meta"><b>' + t[1] + '</b><small>' + t[2] + '</small></div>' + icon('check', 'ns-tick') + '</button>';
        }).join('') + '</div><button class="btn gray block tap" id="nsPrev" style="margin-top:12px"' + (cur === 'system' ? ' hidden' : '') + '>Preview</button>');
      sh.classList.add('ns-sheet');
      $('#nsPrev', sh).onclick = function () { oni().previewLock().catch(function (x) { toast(x.message || 'Play a song first'); }); };
      sh.addEventListener('click', function (e) {
        var b = e.target.closest('[data-ns]'); if (!b || b.dataset.ns === cur) return;
        haptic();
        oni().setNotifyTheme({ theme: b.dataset.ns }).then(function (r) {
          cur = r.theme; push();
          $$('[data-ns]', sh).forEach(function (x) { x.classList.toggle('on', x.dataset.ns === cur); });
          $('#nsPrev', sh).hidden = cur === 'system';
          if (S.tab === 'settings') renderTab(false);
          if (cur !== 'system') permsSheet(function () { toast('Lock screen controls on. Lock the phone while music plays'); });
          else toast('Lock screen controls off');
        }).catch(function (x) { toast(x.message || 'Couldn’t change it'); });
      });
    }
    return { init: init, sheet: sheet, supported: supported, label: label, push: push };
  })();

  // ---------- Covers: pick your own picture for a song ----------
  // Your own songs and songs you added to the hub change for everyone;
  // anyone else's song gets the picture on this phone only.
  function canCoverHub(t) { return isHubTrack(t.uid) && (t.mine || (S.device && S.device.isAdmin)); }
  function pickImage() {
    return new Promise(function (res) {
      var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = function () { res(inp.files && inp.files[0] || null); };
      inp.click();
    });
  }
  // Square-crop from the middle and shrink, so every cover is a light JPEG
  function squareJpeg(file, size) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var s = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(size, s);
        var c = document.createElement('canvas'); c.width = c.height = out;
        c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, out, out);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('Couldn’t read that picture')); }, 'image/jpeg', 0.88);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('That file isn’t a picture this phone can open')); };
      img.src = url;
    });
  }
  async function putCoverLocal(t, blob, own) {
    var cache = await caches.open(MEDIA_CACHE);
    await cache.put('/app/art/' + t.uid, new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } }));
    t.artReady = true; t.artBust = Date.now(); if (own) t.artOwn = true;
    await saveTrack(t);
    repaintArt(t);
  }
  function repaintArt(t) {
    if (S.tab) renderTab(false);
    if (Player.current && Player.current.uid === t.uid) Player.updateUI();
  }
  // Tap the cover: pick from the gallery or search online (like lyrics)
  function coverSheet(t) {
    if (!t || t.live) return;
    var hub = canCoverHub(t);
    var sh = openSheet('<div class="ls-head"><div class="ls-art" style="background-image:' + artCss(t) + '"></div><div><h3 style="font-size:18px">Change cover</h3><p class="sub" style="margin:2px 0 0">' +
        (hub ? 'Changes it for everyone on the hub' + (!t.mine ? ' (admin)' : '') : isHubTrack(t.uid) ? 'Changes it on this phone only (only the person who added it or an admin can change it for everyone)' : 'Your song on this phone') + '</p></div></div>' +
      '<div class="group" style="margin:0">' +
        '<button class="row tap-row" data-cv="search"><span class="ic-box" style="background:#30b0c7">' + icon('search') + '</span><span class="label">Search online<small>Album covers from Apple Music and Deezer</small></span>' + icon('right', 'chev') + '</button>' +
        '<button class="row tap-row" data-cv="gallery"><span class="ic-box" style="background:#5e5ce6">' + icon('image') + '</span><span class="label">Choose from your gallery<small>Any picture on this phone</small></span>' + icon('right', 'chev') + '</button>' +
        (t.artOwn ? '<button class="row tap-row" data-cv="reset"><span class="ic-box" style="background:#636366">' + icon('sync') + '</span><span class="label">Use the hub’s cover again</span></button>' : '') +
      '</div>');
    sh.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cv]'); if (!b) return;
      var k = b.dataset.cv;
      if (k === 'gallery') { closeSheet(true); changeCover(t); }
      else if (k === 'search') { closeSheet(true); coverSearch(t); }
      else if (k === 'reset') { closeSheet(); resetCover(t); }
    });
  }
  // Without the hub: the same search, straight from the phone (both allow it)
  async function coversDirect(q, yt) {
    var out = [], seen = {};
    function add(r) { if (r.full && !seen[r.full]) { seen[r.full] = 1; out.push(r); } }
    if (yt && /^[A-Za-z0-9_-]{11}$/.test(yt)) add({ src: 'YouTube', title: 'Video picture', thumb: 'https://i.ytimg.com/vi/' + yt + '/mqdefault.jpg', full: 'https://i.ytimg.com/vi/' + yt + '/maxresdefault.jpg' });
    async function get(u) { var c = new AbortController(), tm = setTimeout(function () { c.abort(); }, 15000); try { var r = await fetch(u, { signal: c.signal }); return r.ok ? await r.json() : null; } catch (e) { return null; } finally { clearTimeout(tm); } }
    async function look(term) { return Promise.all([get('https://itunes.apple.com/search?media=music&entity=song&limit=20&term=' + encodeURIComponent(term)), get('https://api.deezer.com/search?limit=20&q=' + encodeURIComponent(term))]); }
    var res = await look(q);
    var none = function (x) { return !((x[0] && (x[0].results || []).length) || (x[1] && (x[1].data || []).length)); };
    var words = q.split(' ');
    if (none(res) && words.length > 3) res = await look(words.slice(0, 3).join(' '));
    if (none(res) && !out.length && !res[0] && !res[1]) throw new Error('Couldn’t reach the cover search. Check your internet');
    ((res[0] && res[0].results) || []).forEach(function (r) { if (r.artworkUrl100) add({ src: 'Apple Music', title: r.trackName || '', album: r.collectionName || '', thumb: r.artworkUrl100.replace('100x100bb', '300x300bb'), full: r.artworkUrl100.replace('100x100bb', '1000x1000bb') }); });
    ((res[1] && res[1].data) || []).forEach(function (r) { var al = r.album || {}; if (al.cover_xl) add({ src: 'Deezer', title: r.title || '', album: al.title || '', thumb: al.cover_medium || al.cover_xl, full: al.cover_xl }); });
    return out.slice(0, 36);
  }
  function coverSearch(t) {
    if (S.offlineMode || !navigator.onLine) { toast('Searching covers needs the internet. You can still pick one from your gallery'); return; }
    // video words don't help find an album cover
    var NOISE = /\b(full|video|videos|song|songs|lyrical|lyrics?|official|audio|music|hd|4k|8k|1080p|720p|remastered|version|telugu|hindi|tamil|movie|film|from|ft|feat)\b/gi;
    var guess = (dupNorm(t.title).replace(NOISE, ' ') + ' ' + (normArtist(t.artist) === 'unknown' ? '' : normArtist(t.artist).replace(/\b(official|music|records|productions?|series|vevo)\b/gi, ' '))).replace(/\s+/g, ' ').trim();
    var sh = openSheet('<h3>Search covers</h3><p class="sub">Change the words if the right cover isn’t there</p>' +
      '<form id="cvForm" class="search" style="margin:0 0 12px">' + icon('search') + '<input id="cvQ" autocorrect="off" autocapitalize="off" spellcheck="false" value="' + esc(guess) + '" placeholder="Song, album or artist" autocomplete="off" enterkeyhint="search"></form>' +
      '<div id="cvRes"></div><div class="cv-foot" id="cvFoot" hidden><button class="btn block tap" id="cvUse">Use this cover</button></div>');
    sh.classList.add('tall', 'cv-sheet');
    var results = [], pick = -1;
    async function run() {
      var q = $('#cvQ', sh).value.trim(); if (!q) return;
      pick = -1; $('#cvFoot', sh).hidden = true;
      $('#cvRes', sh).innerHTML = '<div class="inst-wait"><span class="spin-sm"></span> Searching…</div>';
      try {
        if (S.hubOnline) {
          var r = await api('/hub/covers/search?q=' + encodeURIComponent(q) + (t.youtubeId ? '&yt=' + encodeURIComponent(t.youtubeId) : ''), { timeout: 20000 });
          results = r.data.results || [];
        } else results = await coversDirect(q, t.youtubeId);
        if (!sh.isConnected) return;
        $('#cvRes', sh).innerHTML = results.length ? '<div class="cv-grid">' + results.map(function (x, i) {
          return '<button class="cv-item tap" data-cv="' + i + '"><span class="cv-img" style="background-image:url(\'' + esc(x.thumb).replace(/'/g, '%27') + '\')"></span><span class="cv-cap"><b>' + esc(x.album || x.title || '') + '</b><small>' + esc(x.src) + '</small></span></button>';
        }).join('') + '</div>' : '<div class="empty" style="padding:30px 0">' + icon('image') + '<b>Nothing found</b>Try the album or artist name, or choose from your gallery.</div>';
      } catch (e) { if (sh.isConnected) $('#cvRes', sh).innerHTML = '<div class="msg err">' + esc(e.message || 'Search failed') + '</div>'; }
    }
    $('#cvForm', sh).onsubmit = function (e) { e.preventDefault(); $('#cvQ', sh).blur(); run(); };
    $('#cvRes', sh).onclick = function (e) {
      var b = e.target.closest('[data-cv]'); if (!b) return;
      pick = +b.dataset.cv; haptic();
      $$('.cv-item', sh).forEach(function (x) { x.classList.toggle('on', x === b); });
      $('#cvFoot', sh).hidden = false;
    };
    $('#cvUse', sh).onclick = async function () {
      var x = results[pick]; if (!x) return;
      var btn = this; btn.disabled = true; btn.innerHTML = '<span class="spin-sm"></span> Getting the cover…';
      try {
        var r = S.hubOnline ? await api('/hub/covers/image?u=' + encodeURIComponent(x.full), { raw: true, timeout: 25000 }) : await fetch(x.full, { cache: 'no-store' }).catch(function () { return null; });
        if ((!r || !r.ok) && !S.hubOnline && /ytimg/.test(x.full)) r = await fetch(x.full.replace('maxresdefault', 'hqdefault')).catch(function () { return null; });
        if (!r || !r.ok) throw new Error('Couldn’t get that picture. Try another one');
        var blob = await r.blob();
        if (!/^image\//.test(blob.type || 'image/')) throw new Error('Couldn’t get that picture. Try another one');
        closeSheet(true);
        applyCover(t, blob);
      } catch (e) { btn.disabled = false; btn.textContent = 'Use this cover'; toast(e.message || 'Couldn’t get that picture'); }
    };
    run();
  }
  async function changeCover(t) {
    var file = await pickImage(); if (!file) return;
    applyCover(t, file);
  }
  async function applyCover(t, file) {
    var blob;
    try { blob = await squareJpeg(file, 800); } catch (e) { toast(e.message); return; }
    var hub = canCoverHub(t);
    if (hub && S.hubOnline && !S.offlineMode) {
      var sh = busySheet2('Saving the cover…');
      try {
        var r = await fetch('/api/v1/tracks/' + t.uid + '/cover', { method: 'PUT', body: blob, headers: { Authorization: 'Bearer ' + S.token, 'X-App-Version': APP_VERSION, 'Content-Type': 'image/jpeg' } });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error((j.error && j.error.message) || j.message || 'The hub couldn’t save the cover');
        t.hasArt = true; t.artV = j.artV || t.artV; t.artOwn = false;
        await putCoverLocal(t, blob, false);
        sh.done('Cover changed for everyone on the hub');
      } catch (e) { sh.fail(e.message || 'Couldn’t save the cover'); }
      return;
    }
    await putCoverLocal(t, blob, isHubTrack(t.uid));
    toast(isHubTrack(t.uid) ? (hub ? 'Cover saved on this phone. It reaches the hub next time you’re online' : 'Cover changed on this phone') : 'Cover changed');
    if (hub) { t.coverPending = true; saveTrack(t); }
  }
  async function resetCover(t) {
    var cache = await caches.open(MEDIA_CACHE);
    await cache.delete('/app/art/' + t.uid);
    t.artOwn = false; t.artReady = false; t.artBust = Date.now();
    await saveTrack(t);
    if (isSaved(t) && t.hasArt) refreshArt(t);
    repaintArt(t);
    toast('Back to the hub’s cover');
  }
  // The hub's cover changed (someone replaced it): fetch the new one for saved songs
  async function refreshArt(t) {
    if (!t.hasArt || t.artOwn || !S.hubOnline) return;
    try {
      var ar = await api('/tracks/' + t.uid + '/art', { raw: true, timeout: 15000 });
      if (!ar.ok) return;
      var cache = await caches.open(MEDIA_CACHE);
      await cache.put('/app/art/' + t.uid, new Response(await ar.blob(), { headers: { 'Content-Type': ar.headers.get('Content-Type') || 'image/jpeg' } }));
      t.artReady = true; t.artBust = Date.now(); await saveTrack(t);
      repaintArt(t);
    } catch (e) {}
  }
  // Covers changed while offline go up once the hub is back
  async function flushCovers() {
    if (!S.hubOnline || S.offlineMode) return;
    var list = Array.from(S.tracks.values()).filter(function (t) { return t.coverPending && t.artReady; });
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      try {
        var hit = await (await caches.open(MEDIA_CACHE)).match('/app/art/' + t.uid); if (!hit) { t.coverPending = false; continue; }
        var r = await fetch('/api/v1/tracks/' + t.uid + '/cover', { method: 'PUT', body: await hit.blob(), headers: { Authorization: 'Bearer ' + S.token, 'X-App-Version': APP_VERSION, 'Content-Type': 'image/jpeg' } });
        if (r.ok) { var j = await r.json(); t.artV = j.artV; t.hasArt = true; t.artOwn = false; }
        if (r.ok || r.status === 403 || r.status === 404) { t.coverPending = false; if (!r.ok) t.artOwn = true; await saveTrack(t); }
      } catch (e) { return; }
    }
  }
  // A small "working on it" sheet that turns into the result
  function busySheet2(text) {
    var sh = openSheet('<div class="msg" id="bsMsg" style="margin:6px 0 14px"><span class="spin-sm"></span> ' + esc(text) + '</div><button class="btn block tap" id="bsOk" disabled>OK</button>');
    $('#bsOk', sh).onclick = function () { closeSheet(); };
    function end(m, err) { var e = $('#bsMsg', sh); if (e) { e.className = 'msg' + (err ? ' err' : ''); e.textContent = m; } var b = $('#bsOk', sh); if (b) b.disabled = false; }
    return { done: function (m) { end(m); setTimeout(function () { if ($('#bsMsg') && !$('#bsOk').disabled) closeSheet(); }, 1600); }, fail: function (m) { end(m, true); } };
  }

  // ---------- Ringtone: cut the best part of a song and set it (Android app) ----------
  function canRingtone() { return isNativeApp() && nativeHas('OniNative', 'setRingtone') && nativeHas('OniNative', 'ffRun') && nativeHas('OniNative', 'ytWriteChunk'); }
  async function ringtoneSheet(t) {
    if (!canRingtone()) { alertSheet({ title: 'Set as ringtone', message: 'Update the Android app to set ringtones (Settings → App version).' }); return; }
    if (!isSaved(t) && !canStream(t)) { toast('Save the song first, or connect to the hub'); return; }
    var st = { start: 0, len: 30, kind: 'ringtone', dur: t.duration || 0, peaks: null, blob: null, prev: null };
    var KINDS = [['ringtone', 'Ringtone'], ['notification', 'Notification'], ['alarm', 'Alarm']];
    var sh = openSheet('<h3>Set as ringtone</h3><p class="sub">“' + esc(t.title) + '”</p>' +
      '<div class="rt-wave" id="rtWave"><canvas></canvas><div class="rt-sel" id="rtSel"><i></i><i></i></div><div class="rt-load" id="rtLoad"><span class="spin-sm"></span> Finding the best part…</div></div>' +
      '<div class="rt-times"><span id="rtFrom">0:00</span><span class="rt-hint">Drag the box to choose</span><span id="rtTo">0:30</span></div>' +
      '<div class="rt-row"><span>Length</span><div class="rt-chips" id="rtLen">' + [15, 20, 30, 40].map(function (n) { return '<button class="tap' + (n === 30 ? ' on' : '') + '" data-len="' + n + '">' + n + ' s</button>'; }).join('') + '</div></div>' +
      '<div class="rt-row"><span>Use as</span><div class="rt-chips" id="rtKind">' + KINDS.map(function (k) { return '<button class="tap' + (k[0] === 'ringtone' ? ' on' : '') + '" data-kind="' + k[0] + '">' + k[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="rt-btns"><button class="btn gray tap" id="rtPrev">' + icon('play') + ' Preview</button><button class="btn tap" id="rtGo" disabled>Set as ringtone</button></div>' +
      '<div class="msg" id="rtMsg" hidden></div>');
    sh.classList.add('rt-sheet');
    var wave = $('#rtWave', sh), sel = $('#rtSel', sh), cv = $('canvas', wave);
    function fmtS(s) { return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
    function paint() {
      var d = st.dur || 1, len = Math.min(st.len, d);
      st.start = Math.max(0, Math.min(st.start, d - len));
      sel.style.left = (st.start / d * 100) + '%'; sel.style.width = (len / d * 100) + '%';
      $('#rtFrom', sh).textContent = fmtS(st.start); $('#rtTo', sh).textContent = fmtS(st.start + len);
      var go = $('#rtGo', sh); go.textContent = 'Set as ' + KINDS.filter(function (k) { return k[0] === st.kind; })[0][1].toLowerCase();
      if (st.peaks) {
        var w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
        cv.width = w * dpr; cv.height = h * dpr; var g = cv.getContext('2d'); g.scale(dpr, dpr);
        var n = st.peaks.length, bw = w / n;
        for (var i = 0; i < n; i++) { var x = i * bw, inSel = (i / n) * d >= st.start && (i / n) * d <= st.start + len, v = Math.max(0.05, st.peaks[i]) * h * 0.92; g.fillStyle = inSel ? '#ff375f' : 'rgba(255,255,255,.28)'; g.fillRect(x, (h - v) / 2, Math.max(1, bw - 1), v); }
      }
    }
    // drag the selection
    wave.addEventListener('pointerdown', function (e) {
      if (!st.dur) return;
      e.preventDefault(); wave.setPointerCapture(e.pointerId);
      var r = wave.getBoundingClientRect(), d = st.dur, x0 = e.clientX, s0 = st.start;
      var inside = e.clientX >= sel.getBoundingClientRect().left && e.clientX <= sel.getBoundingClientRect().right;
      if (!inside) { st.start = (e.clientX - r.left) / r.width * d - st.len / 2; s0 = st.start; paint(); }
      function mv(ev) { st.start = s0 + (ev.clientX - x0) / r.width * d; paint(); }
      function up() { wave.removeEventListener('pointermove', mv); wave.removeEventListener('pointerup', up); if (st.prev) preview(true); }
      wave.addEventListener('pointermove', mv); wave.addEventListener('pointerup', up);
    });
    $('#rtLen', sh).onclick = function (e) { var b = e.target.closest('[data-len]'); if (!b) return; st.len = +b.dataset.len; $$('[data-len]', sh).forEach(function (x) { x.classList.toggle('on', x === b); }); paint(); };
    $('#rtKind', sh).onclick = function (e) { var b = e.target.closest('[data-kind]'); if (!b) return; st.kind = b.dataset.kind; $$('[data-kind]', sh).forEach(function (x) { x.classList.toggle('on', x === b); }); paint(); };
    function stopPrev() { if (st.prev) { st.prev.pause(); URL.revokeObjectURL(st.prev.src); st.prev = null; } var p = $('#rtPrev', sh); if (p) p.innerHTML = icon('play') + ' Preview'; }
    function preview(restart) {
      if (st.prev && !restart) { stopPrev(); return; }
      if (!st.blob) return;
      stopPrev();
      if (Player.current && !audio.paused) audio.pause();
      var a = new Audio(URL.createObjectURL(st.blob)); st.prev = a;
      a.currentTime = st.start; a.play().catch(function () {});
      a.ontimeupdate = function () { if (a.currentTime >= st.start + st.len) stopPrev(); };
      $('#rtPrev', sh).innerHTML = icon('pause') + ' Stop';
    }
    $('#rtPrev', sh).onclick = function () { preview(false); };
    var obs = new MutationObserver(function () { if (!document.body.contains(sh)) { stopPrev(); obs.disconnect(); } });
    obs.observe(document.body, { childList: true, subtree: true });
    $('#rtGo', sh).onclick = function () { stopPrev(); makeRingtone(t, st, sh); };
    paint();
    // load the song, draw it, and start on its loudest stretch (usually the chorus)
    try {
      st.blob = await songBlob(t);
      var C = window.AudioContext || window.webkitAudioContext, ctx = new C();
      var buf = await ctx.decodeAudioData(await st.blob.arrayBuffer()); ctx.close && ctx.close();
      st.dur = buf.duration;
      var ch = buf.getChannelData(0), bins = 220, step = Math.floor(ch.length / bins), peaks = new Float32Array(bins), sec = Math.floor(buf.duration), rms = new Float32Array(sec);
      for (var b = 0; b < bins; b++) { var m = 0; for (var i = b * step; i < (b + 1) * step; i += 8) { var v = Math.abs(ch[i]); if (v > m) m = v; } peaks[b] = m; }
      for (var s = 0; s < sec; s++) { var acc = 0, o = s * buf.sampleRate; for (var k = 0; k < buf.sampleRate; k += 16) { var y = ch[o + k] || 0; acc += y * y; } rms[s] = acc; }
      var best = 0, bestAt = 0, win = 30, run = 0;
      for (var q = 0; q < sec; q++) { run += rms[q]; if (q >= win) run -= rms[q - win]; if (q >= win - 1 && q > 8 && q - win + 1 <= sec * 0.72 && run > best) { best = run; bestAt = q - win + 1; } }
      st.peaks = peaks; st.start = bestAt || Math.min(30, sec * 0.25);
      buf = null;
    } catch (e) {
      if (!st.blob) { var mm = $('#rtMsg', sh); if (mm) { mm.hidden = false; mm.className = 'msg err'; mm.textContent = e.message || 'Couldn’t open the song'; } }
      st.start = Math.min(30, (st.dur || 60) * 0.25);
    }
    var ld = $('#rtLoad', sh); if (ld) ld.remove();
    var go = $('#rtGo', sh); if (go && st.blob) go.disabled = false;
    paint();
  }
  async function makeRingtone(t, st, sh) {
    var o = nativePlugin('OniNative'), go = $('#rtGo', sh), msg = $('#rtMsg', sh);
    function say(h, err) { if (!msg) return; msg.hidden = false; msg.className = 'msg' + (err ? ' err' : ''); msg.innerHTML = h; }
    go.disabled = true; go.innerHTML = '<span class="spin-sm"></span> Making it…';
    var base = 'rt_' + String(t.uid).replace(/[^A-Za-z0-9_-]/g, '').slice(-24), src = null, out = null;
    try {
      var CH = 512 * 1024, w = null, ext = (/^(mp3|m4a|webm|opus|ogg|aac|flac|wav)$/.test(t.format || '') ? t.format : 'm4a');
      for (var off = 0; off < st.blob.size; off += CH) w = await o.ytWriteChunk({ name: base + '_src.' + ext, append: off > 0, data: await b64(st.blob.slice(off, off + CH)) });
      src = w.path; out = src.replace(/_src\.[^.\/]+$/, '.m4a');
      var len = Math.min(st.len, Math.max(5, st.dur - st.start)), fadeOut = Math.max(0, len - 1.5);
      var r = await o.ffRun({ args: ['-hide_banner', '-nostats', '-y', '-ss', st.start.toFixed(2), '-t', len.toFixed(2), '-i', src, '-map', '0:a:0', '-af', 'afade=t=in:d=0.4,afade=t=out:st=' + fadeOut.toFixed(2) + ':d=1.5', '-c:a', 'aac', '-b:a', '192k', out] });
      if (r.code !== 0) throw new Error('Couldn’t cut the song');
      var title = (t.title || 'ONI ringtone').replace(/\s*[\(\[\|].*$/, '').slice(0, 60) || 'ONI ringtone';
      var res = await o.setRingtone({ path: out, title: title, kind: st.kind });
      applog('ringtone', { uid: t.uid, kind: st.kind, set: res.set, start: Math.round(st.start), len: len });
      if (res.set) { go.innerHTML = icon('check') + ' Done'; say('<b>' + esc(title) + '</b> is now your ' + st.kind + '.'); haptic(); }
      else ringtonePermission(res.uri, st.kind, title, sh, say, go);
    } catch (e) { say(esc(e.message || 'Couldn’t set the ringtone'), true); go.disabled = false; go.textContent = 'Try again'; }
    [src, out].forEach(function (pth) { if (pth) o.deleteFile({ path: pth }).catch(function () {}); });
  }
  // Android asks once: "Allow ONI Music to modify system settings"
  function ringtonePermission(uri, kind, title, sh, say, go) {
    say('Saved to your phone’s ' + kind + 's. One more step: Android needs you to <b>allow ONI Music to change system settings</b>, then come back here.');
    go.disabled = false; go.textContent = 'Allow and set';
    var o = nativePlugin('OniNative');
    go.onclick = function () {
      o.openWriteSettings().catch(function () {});
      var back = function () {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', back);
        o.applyRingtone({ uri: uri, kind: kind }).then(function (r) {
          if (r.set) { go.innerHTML = icon('check') + ' Done'; go.disabled = true; say('<b>' + esc(title) + '</b> is now your ' + kind + '.'); haptic(); }
          else say('It wasn’t allowed, so the ' + kind + ' didn’t change. You can still pick “' + esc(title) + '” in your phone’s sound settings.', true);
        }).catch(function (e) { say(esc(e.message || 'Couldn’t set it'), true); });
      };
      document.addEventListener('visibilitychange', back);
    };
  }

  // ---------- Backup: your settings, Studio songs and scores on your account ----------
  // Likes and playlists already live on the hub; this covers what only the
  // phone knew, so a lost or reinstalled phone can pick up where it left off.
  var Backup = (function () {
    var LS = ['oni_theme', 'oni_beat_best', 'oni_beat_level', 'oni_beat_offset', 'oni_beat_orient', 'oni_recent_q', 'oni_focus'];
    var running = false;
    function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0; return String(h >>> 0) + ':' + s.length; }
    async function snapshot() {
      var locals = Array.from(S.tracks.values()).filter(function (t) { return t.source === 'local' && !t.removed; });
      var local = {}; LS.forEach(function (k) { var v = ls(k); if (v != null) local[k] = v; });
      var studio = (await META.get('studio:projects')) || [];
      var best = {}; try { best = JSON.parse(local.oni_beat_best || '{}'); } catch (e) {}
      var d = {
        v: 1, app: APP_VERSION,
        settings: { autoplay: S.autoplay, autoStopH: S.autoStopH, saveMode: S.saveMode, dialBand: S.dialBand, dialFreq: S.dialFreq, libSort: S.libSort, theme: await META.get('theme'), sound: await META.get('sound') },
        local: local, studio: studio,
        taste: { recGraph: REC.graph || {}, listenLog: (REC.log || []).slice(-600) },
        phoneSongs: locals.slice(0, 2000).map(function (t) { return { title: t.title, artist: t.artist || '', duration: t.duration || 0 }; }),
      };
      var parts = [];
      if (studio.length) parts.push(studio.length + ' Studio song' + (studio.length === 1 ? '' : 's'));
      var nb = Object.keys(best).length; if (nb) parts.push(nb + ' ONI Beat score' + (nb === 1 ? '' : 's'));
      parts.push('settings');
      if (locals.length) parts.push(locals.length + ' phone-only song name' + (locals.length === 1 ? '' : 's'));
      d.summary = parts.join(', ');
      return d;
    }
    function ok() { return S.token && S.hubOnline && !S.offlineMode && S.device && S.device.status === 'approved'; }
    async function run(force) {
      if (running || !ok()) return false;
      running = true;
      try {
        var d = await snapshot(), body = JSON.stringify(d), h = hash(body);
        if (!force && h === (await META.get('backupHash'))) return true;
        var r = await fetch('/api/v1/me/backup', { method: 'PUT', body: body, headers: { Authorization: 'Bearer ' + S.token, 'X-App-Version': APP_VERSION, 'Content-Type': 'text/plain' } });
        if (!r.ok) throw new Error('The hub couldn’t save the backup (' + r.status + ')');
        await META.set('backupHash', h); await META.set('backupAt', Date.now());
        applog('backup', { size: body.length });
        return true;
      } catch (e) { if (force) throw e; return false; }
      finally { running = false; }
    }
    async function restore(d) {
      var s = d.settings || {};
      if (s.autoplay != null) { S.autoplay = !!s.autoplay; await META.set('autoplay', S.autoplay); }
      if (s.autoStopH != null) { S.autoStopH = +s.autoStopH || 0; await META.set('autoStopH', S.autoStopH); }
      if (s.saveMode) { S.saveMode = s.saveMode; await META.set('saveMode', S.saveMode); }
      if (s.dialBand) { S.dialBand = s.dialBand; await META.set('dialBand', S.dialBand); }
      if (s.dialFreq) { S.dialFreq = s.dialFreq; await META.set('dialFreq', S.dialFreq); }
      if (s.libSort) { S.libSort = s.libSort; await META.set('libSort', S.libSort); }
      if (s.sound) { await META.set('sound', s.sound); await Sound.load(); }
      Object.keys(d.local || {}).forEach(function (k) { if (LS.indexOf(k) !== -1) { try { localStorage.setItem(k, d.local[k]); } catch (e) {} } });
      // Studio: keep songs made on this phone too; the newer copy of each wins
      var mine = (await META.get('studio:projects')) || [], byId = {};
      mine.concat(d.studio || []).forEach(function (p) { if (p && p.id && (!byId[p.id] || (p.updated || 0) > (byId[p.id].updated || 0))) byId[p.id] = p; });
      await META.set('studio:projects', Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); }));
      if (d.taste) {
        if (d.taste.recGraph && !Object.keys(REC.graph || {}).length) { REC.graph = d.taste.recGraph; await META.set('recGraph', REC.graph); }
        if (d.taste.listenLog && !(REC.log || []).length) { REC.log = d.taste.listenLog; await META.set('listenLog', REC.log); }
      }
      var th = s.theme || (d.local && d.local.oni_theme);
      if (th && (th === 'washi') !== isWashi()) applyTheme(th);
      await META.set('backupHash', ''); // this phone now has it: back up as itself next time
      renderTab(false);
    }
    async function fetchBackup(meta) {
      var r = await api('/me/backup' + (meta ? '?meta=1' : ''), { timeout: 20000 });
      return r.data && r.data.backup;
    }
    function ago(t) { var s = (Date.now() - new Date(t)) / 1000; return s < 120 ? 'just now' : s < 7200 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; }
    // After pairing a new or reinstalled phone: offer what the last phone backed up
    async function offer() {
      if (!ok()) return;
      var key = 'restoreAsked:' + (S.device && S.device.id);
      if (await META.get(key)) return;
      var b; try { b = await fetchBackup(true); } catch (e) { return; }
      await META.set(key, 1);
      if (!b || b.fromThisPhone) return;
      var sh = openSheet('<div class="al-ic ok">' + icon('sync') + '</div><h3 class="al-title">Pick up where you left off?</h3>' +
        '<p class="al-msg">Your account has a backup from <b>' + esc(b.deviceName || 'your last phone') + '</b>, ' + esc(ago(b.updatedAt)) + ': ' + esc(b.summary || 'settings') + '.</p>' +
        '<p class="al-detail">Likes, playlists and hub songs come back by themselves. Songs that were only on the old phone need to be added again.</p>' +
        '<button class="btn block tap" id="bkGo">Restore</button><button class="btn plain block tap" id="bkNo">Start fresh</button>');
      sh.classList.add('al-sheet');
      $('#bkNo', sh).onclick = function () { closeSheet(); };
      $('#bkGo', sh).onclick = async function () {
        this.disabled = true; this.innerHTML = '<span class="spin-sm"></span> Restoring…';
        try { var full = await fetchBackup(false); await restore(JSON.parse(full.data)); closeSheet(); toast('Restored from ' + (b.deviceName || 'your backup')); }
        catch (e) { this.disabled = false; this.textContent = 'Try again'; toast(e.message || 'Couldn’t restore'); }
      };
    }
    async function sheet() {
      var sh = openSheet('<h3>Backup &amp; restore</h3><p class="sub">Settings, Studio songs, ONI Beat scores and what you like to hear are kept on your account, so a new or reinstalled phone can pick up where this one left off.</p>' +
        '<div class="group" style="margin:0 0 12px" id="bkInfo"><div class="row no-ic"><span class="label"><span class="spin-sm"></span> Checking your account…</span></div></div>' +
        '<button class="btn block tap" id="bkNow">Back up now</button><button class="btn gray block tap" id="bkRest" style="margin-top:10px" disabled>Restore from backup</button>' +
        '<div id="bkLocal"></div>');
      var locals = Array.from(S.tracks.values()).filter(function (t) { return t.source === 'local' && !t.removed && t.status === 'ready'; });
      if (locals.length) {
        $('#bkLocal', sh).innerHTML = '<p class="sub" style="margin:16px 0 8px">' + locals.length + ' song' + (locals.length === 1 ? ' is' : 's are') + ' only on this phone. A backup keeps their names, not the music: upload them to the hub so a new phone gets them too.</p><button class="btn gray block tap" id="bkUp">Upload ' + locals.length + ' song' + (locals.length === 1 ? '' : 's') + ' to the hub</button>';
        $('#bkUp', sh).onclick = function () { closeSheet(); locals.forEach(function (t) { uploadToHub(t); }); };
      }
      async function info() {
        var box = $('#bkInfo', sh); if (!box) return;
        if (!ok()) { box.innerHTML = '<div class="row no-ic"><span class="label">Connect to the hub to back up or restore</span></div>'; $('#bkNow', sh).disabled = true; return; }
        try {
          var b = await fetchBackup(true);
          box.innerHTML = b ? '<div class="row no-ic"><span class="label">Last backup<small>' + esc(b.summary || '') + '</small></span><span class="value">' + esc(ago(b.updatedAt)) + (b.fromThisPhone ? '' : ' · ' + esc(b.deviceName || 'another phone')) + '</span></div>'
            : '<div class="row no-ic"><span class="label">No backup yet</span></div>';
          $('#bkRest', sh).disabled = !b; sh._b = b;
        } catch (e) { box.innerHTML = '<div class="row no-ic"><span class="label">' + esc(e.message) + '</span></div>'; }
      }
      $('#bkNow', sh).onclick = async function () {
        this.disabled = true; this.innerHTML = '<span class="spin-sm"></span> Backing up…';
        try { await run(true); toast('Backed up to your account'); info(); } catch (e) { toast(e.message); }
        this.disabled = false; this.textContent = 'Back up now';
      };
      $('#bkRest', sh).onclick = async function () {
        var btn = this; if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Replace this phone’s settings?'; return; }
        btn.disabled = true; btn.innerHTML = '<span class="spin-sm"></span> Restoring…';
        try { var full = await fetchBackup(false); await restore(JSON.parse(full.data)); closeSheet(); toast('Restored'); }
        catch (e) { btn.disabled = false; btn.textContent = 'Restore from backup'; toast(e.message || 'Couldn’t restore'); }
      };
      info();
    }
    // quietly: shortly after start, when leaving the app, and every half hour
    function init() {
      setTimeout(function () { offer().then(function () { run(); }); flushCovers(); }, 15000);
      setInterval(function () { run(); flushCovers(); }, 30 * 60000);
      document.addEventListener('visibilitychange', function () { if (document.hidden) run(); });
    }
    return { init: init, run: run, sheet: sheet, offer: offer };
  })();

  // ---------- Sound: equalizer presets for the player, remembered per headphone ----------
  // The player's <audio> is only routed through Web Audio once someone picks a
  // preset (Off never touches it). iPhones suspend Web Audio in the background,
  // which would stop the music, so presets are Android/desktop only.
  var Sound = (function () {
    var BANDS = [60, 170, 400, 1000, 3500, 10000];
    var PRESETS = [
      { id: 'off', label: 'Off', sub: 'The song as it is', g: [0, 0, 0, 0, 0, 0] },
      { id: 'bass', label: 'Bass boost', sub: 'Deep, punchy low end', g: [7, 5, 2, 0, 0, 0] },
      { id: 'hiphop', label: 'Hip-hop', sub: 'Heavy kick, crisp vocals', g: [6, 4, 0, -1, 2, 3] },
      { id: 'classical', label: 'Classical', sub: 'Open, airy, natural', g: [3, 2, -1, 0, 2, 4] },
      { id: 'pop', label: 'Pop', sub: 'Bright voices up front', g: [-1, 2, 4, 3, 0, -1] },
      { id: 'rock', label: 'Rock', sub: 'Big drums and guitars', g: [4, 2, -2, 0, 3, 4] },
      { id: 'edm', label: 'Electronic', sub: 'Sub bass and sparkle', g: [6, 3, 0, 1, 3, 5] },
      { id: 'vocal', label: 'Vocal', sub: 'Clear singing and speech', g: [-2, -1, 3, 4, 2, 0] },
      { id: 'jazz', label: 'Jazz', sub: 'Warm and smooth', g: [3, 1, -1, 1, 2, 3] },
      { id: 'treble', label: 'Treble boost', sub: 'More detail and shine', g: [0, 0, 0, 2, 5, 7] },
      { id: 'custom', label: 'Custom', sub: 'Your own sliders', g: null },
    ];
    var st = { preset: 'off', custom: [0, 0, 0, 0, 0, 0], byRoute: {} };
    var g = { ctx: null, src: null, filters: [], pre: null, lim: null, attaching: null };
    function supported() { return !isIOS() && !!(window.AudioContext || window.webkitAudioContext); }
    function find(id) { return PRESETS.find(function (p) { return p.id === id; }) || PRESETS[0]; }
    function gains(id) { return id === 'custom' ? st.custom : find(id).g; }
    function label(id) { return find(id || st.preset).label; }
    async function load() { try { var s = await META.get('sound'); if (s) st = Object.assign(st, s); } catch (e) {} }
    function persist() { META.set('sound', st).catch(function () {}); }
    // Route the player through the equalizer. The context must be running first:
    // an element wired into a suspended context plays silence.
    async function attach() {
      if (g.src) return true;
      if (!supported()) return false;
      if (g.attaching) return g.attaching;
      g.attaching = (async function () {
        try {
          var Ctx = window.AudioContext || window.webkitAudioContext;
          var ctx = g.ctx || (g.ctx = new Ctx({ latencyHint: 'playback' }));
          if (ctx.state !== 'running') { try { await Promise.race([ctx.resume(), new Promise(function (r) { setTimeout(r, 600); })]); } catch (e) {} }
          if (ctx.state !== 'running') return false;
          var src = ctx.createMediaElementSource(audio);
          g.pre = ctx.createGain();
          g.filters = BANDS.map(function (f, i) {
            var b = ctx.createBiquadFilter();
            b.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
            b.frequency.value = f; if (b.type === 'peaking') b.Q.value = 1.05;
            return b;
          });
          g.lim = ctx.createDynamicsCompressor();
          g.lim.threshold.value = -2; g.lim.knee.value = 2; g.lim.ratio.value = 14; g.lim.attack.value = 0.003; g.lim.release.value = 0.2;
          var chain = [src, g.pre].concat(g.filters, [g.lim, ctx.destination]);
          for (var i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
          g.src = src;
          // phone calls and other apps can suspend it: wake it with the music
          ctx.onstatechange = function () { if (ctx.state !== 'running' && !audio.paused) ctx.resume().catch(function () {}); };
          audio.addEventListener('play', function () { if (ctx.state !== 'running') ctx.resume().catch(function () {}); });
          applog('sound', { op: 'attach' });
          return true;
        } catch (e) { applog('sound', { op: 'attach-fail', err: String(e && e.message || e) }); return false; }
        finally { g.attaching = null; }
      })();
      return g.attaching;
    }
    function applyGains(arr) {
      if (!g.src) return;
      var t = g.ctx.currentTime, peak = Math.max(0, Math.max.apply(null, arr));
      g.filters.forEach(function (b, i) { b.gain.setTargetAtTime(arr[i] || 0, t, 0.06); });
      // headroom so boosts don't clip (the limiter catches the rest)
      g.pre.gain.setTargetAtTime(Math.pow(10, -peak * 0.55 / 20), t, 0.06);
    }
    async function set(id, opts) {
      st.preset = id;
      if (!opts || !opts.noRemember) st.byRoute[HP.key()] = id;
      persist();
      if (id !== 'off') { var ok = await attach(); if (!ok && supported()) { toast('Tap play once, then pick the sound again'); } }
      applyGains(gains(id));
      paint();
    }
    function setCustom(i, v) { st.custom[i] = v; if (st.preset !== 'custom') st.preset = 'custom'; st.byRoute[HP.key()] = 'custom'; persist(); applyGains(st.custom); }
    // A remembered preset follows the headphones (or the speaker) it was picked for
    function forRoute() {
      var want = st.byRoute[HP.key()];
      // back on the speaker: a sound picked for headphones doesn't follow
      if (!want && !HP.route.headphones && st.preset !== 'off') want = 'off';
      if (want && want !== st.preset) set(want, { noRemember: true });
    }
    // At start-up a saved preset waits for the first tap (browsers need one to start audio)
    function boot() {
      if (st.preset === 'off' || !supported()) return;
      var go = function () { document.removeEventListener('pointerdown', go, true); attach().then(function (ok) { if (ok) applyGains(gains(st.preset)); }); };
      document.addEventListener('pointerdown', go, true);
      audio.addEventListener('playing', function once() { audio.removeEventListener('playing', once); if (!g.src) go(); });
    }
    function paint() {
      $$('[data-snd]').forEach(function (b) { b.classList.toggle('on', b.dataset.snd === st.preset); });
      HP.paint();
    }
    function sheet() {
      if (!supported()) { alertSheet({ title: 'Sound presets', message: isIOS() ? 'iPhone stops this kind of sound processing when the screen locks, which would stop your music. Sound presets work in the Android app.' : 'This browser can’t change the sound.' }); return; }
      var r = HP.route;
      var head = r.headphones ? '<div class="snd-dev">' + icon('headphones') + '<div><b>' + esc(HP.name()) + '</b><small>Your pick is remembered for these headphones</small></div></div>'
        : '<div class="snd-dev spk">' + icon('speaker') + '<div><b>Phone speaker</b><small>Plug in or connect headphones to set a sound just for them</small></div></div>';
      var sh = openSheet('<h3>Sound</h3>' + head +
        '<div class="snd-grid">' + PRESETS.map(function (p) {
          return '<button class="snd-p tap' + (p.id === st.preset ? ' on' : '') + '" data-snd="' + p.id + '"><span class="snd-bars">' + bars(p.id === 'custom' ? st.custom : p.g) + '</span><b>' + p.label + '</b><small>' + p.sub + '</small></button>';
        }).join('') + '</div>' +
        '<div class="snd-eq" id="sndEq">' + BANDS.map(function (f, i) {
          return '<label><input type="range" min="-12" max="12" step="1" value="' + gains(st.preset)[i] + '" data-band="' + i + '" aria-label="' + (f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz') + '"><span>' + (f >= 1000 ? f / 1000 + 'k' : f) + '</span></label>';
        }).join('') + '</div><p class="sub" style="margin:6px 0 0;font-size:12px">Drag a slider to make your own (Custom).</p>');
      sh.classList.add('snd-sheet');
      sh.addEventListener('click', function (e) {
        var b = e.target.closest('[data-snd]'); if (!b) return;
        haptic(); set(b.dataset.snd).then(function () { $$('#sndEq input', sh).forEach(function (inp, i) { inp.value = gains(st.preset)[i]; }); });
      });
      $$('#sndEq input', sh).forEach(function (inp) {
        inp.addEventListener('input', function () {
          if (st.preset !== 'custom') { st.custom = gains(st.preset).slice(); }
          setCustom(+inp.dataset.band, +inp.value);
          if (!g.src) attach().then(function () { applyGains(st.custom); });
          paint();
          var c = $('[data-snd="custom"] .snd-bars', sh); if (c) c.innerHTML = bars(st.custom);
        });
      });
    }
    function bars(arr) { return arr.map(function (v) { return '<i style="height:' + Math.round(30 + v * 5.5) + '%"></i>'; }).join(''); }
    return { load: load, boot: boot, set: set, sheet: sheet, label: label, forRoute: forRoute, supported: supported, current: function () { return st.preset; }, attached: function () { return !!g.src; }, presets: PRESETS };
  })();

  // ---------- Headphones: what the music is playing through ----------
  var HP = (function () {
    var route = { type: 'speaker', name: '', headphones: false }, ready = false, card = null;
    function name(r) { r = r || route; return r.name || (r.type === 'bluetooth' ? 'Bluetooth headphones' : r.type === 'usb' ? 'USB headphones' : r.type === 'hearing' ? 'Hearing aid' : 'Wired headphones'); }
    function key() { return route.headphones ? route.type + ':' + (route.name || '') : 'speaker'; }
    function pill(cls) {
      if (!route.headphones) return '';
      var p = Sound.current();
      return '<button class="hp-pill tap ' + (cls || '') + '" data-act="sound" aria-label="Headphones: ' + esc(name()) + '. Sound settings">' + icon(route.type === 'bluetooth' ? 'headphones' : 'headphones') + '<span>' + esc(name()) + '</span>' + (p !== 'off' ? '<em>' + esc(Sound.label(p)) + '</em>' : '') + '</button>';
    }
    function paint() {
      $$('.hp-slot').forEach(function (s) { s.innerHTML = pill(); });
      var ph = $('#pHp'); if (ph) { ph.innerHTML = pill('in-player'); }
    }
    function set(r) {
      var prev = route;
      route = { type: r.type || 'speaker', name: String(r.name || '').slice(0, 40), headphones: !!r.headphones };
      paint();
      Sound.forRoute();
      if (typeof Mixer !== 'undefined' && Mixer.isOpen()) Mixer.paint();
      if (ready && route.headphones && (!prev.headphones || prev.name !== route.name)) connected();
      applog('route', { type: route.type, name: route.name });
    }
    // A small card: the headphones' name and one-tap sounds
    function connected() {
      if ((typeof Mixer !== 'undefined' && Mixer.isOpen()) || Beat.isOpen() || Studio.isOpen()) { toast(name() + ' connected'); return; }
      if (card) card.remove();
      card = document.createElement('div'); card.className = 'hp-card';
      var quick = ['off', 'bass', 'hiphop', 'classical'];
      card.innerHTML = '<div class="hp-c-top">' + icon('headphones') + '<div><b>' + esc(name()) + '</b><small>Connected · pick a sound</small></div><button class="hp-c-x tap" aria-label="Close">' + icon('x') + '</button></div>' +
        '<div class="hp-c-row">' + quick.map(function (id) { return '<button class="tap' + (Sound.current() === id ? ' on' : '') + '" data-snd="' + id + '">' + esc(Sound.label(id)) + '</button>'; }).join('') + '<button class="tap" data-more="1">More…</button></div>';
      root.appendChild(card);
      // the card may already be gone (headphones reconnected, or closed) by the next frame
      var me = card; requestAnimationFrame(function () { if (me.isConnected) me.classList.add('show'); });
      var kill = setTimeout(hide, 8000);
      function hide() { clearTimeout(kill); if (!card) return; var c = card; card = null; c.classList.remove('show'); setTimeout(function () { c.remove(); }, 400); }
      card.addEventListener('click', function (e) {
        if (e.target.closest('.hp-c-x')) { hide(); return; }
        var b = e.target.closest('[data-snd]');
        if (b) { haptic(); Sound.set(b.dataset.snd); $$('[data-snd]', card).forEach(function (x) { x.classList.toggle('on', x === b); }); clearTimeout(kill); kill = setTimeout(hide, 2500); return; }
        if (e.target.closest('[data-more]')) { hide(); Sound.sheet(); }
      });
    }
    function init() {
      var oni = isNativeApp() && nativePlugin('OniNative');
      if (!oni || !nativeHas('OniNative', 'audioRoute')) { ready = true; return; }
      oni.audioRoute().then(function (r) { set(r); }).catch(function () {}).then(function () { setTimeout(function () { ready = true; }, 1500); });
      try { oni.addListener('audioRoute', function (r) { set(r); }); } catch (e) {}
    }
    return { init: init, paint: paint, pill: pill, key: key, name: function () { return name(); }, get route() { return route; } };
  })();

  // ---------- ONI Mixer: two decks, scratch, sync, auto-mix, record ----------
  // Each deck is an AudioWorklet that reads the decoded song at any speed,
  // forwards or backwards, so the platter can be scratched like vinyl.
  var Mixer = (function () {
    var WORKLET = [
      'class OniDeck extends AudioWorkletProcessor {',
      ' constructor(){super();this.L=null;this.R=null;this.n=0;this.pos=0;this.rate=0;this.playing=false;this.tempo=1;this.bend=1;this.rev=false;this.mode="norm";this.sv=0;this.la=-1;this.lb=-1;this.roll=null;this.slip=-1;this.startAt=-1;this.tick=0;this.port.onmessage=e=>this.msg(e.data);}',
      ' msg(m){const t=m.t;',
      '  if(t==="load"){this.L=new Int16Array(m.L);this.R=m.R?new Int16Array(m.R):this.L;this.n=this.L.length;this.pos=0;this.rate=0;this.playing=false;this.mode="norm";this.la=this.lb=-1;this.roll=null;this.slip=-1;this.startAt=-1;}',
      '  else if(t==="unload"){this.L=this.R=null;this.n=0;this.playing=false;}',
      '  else if(t==="play"){if(m.at){this.startAt=m.at;}else{this.playing=true;}if(this.mode!=="scratch")this.mode="norm";}',
      '  else if(t==="pause"){this.playing=false;this.startAt=-1;}',
      '  else if(t==="seek"){this.pos=Math.max(0,Math.min(this.n-2,m.pos));if(this.slip>=0)this.slip=this.pos;}',
      '  else if(t==="tempo"){this.tempo=m.v;}else if(t==="bend"){this.bend=m.v;}else if(t==="rev"){this.rev=!!m.on;}',
      '  else if(t==="scratch"){if(m.on){this.mode="scratch";this.sv=0;this.slip=m.slip?this.pos:-1;}else{this.mode="norm";if(this.slip>=0){this.pos=this.slip;this.slip=-1;}}}',
      '  else if(t==="sv"){this.sv=m.v;}',
      '  else if(t==="brake"){this.mode="brake";}else if(t==="spin"){this.mode="spin";this.rate=-4;}',
      '  else if(t==="loop"){this.la=m.a;this.lb=m.b;}',
      '  else if(t==="roll"){if(m.on){this.roll={a:this.pos,b:this.pos+m.len};this.slip=this.pos;}else{this.roll=null;if(this.slip>=0)this.pos=this.slip;this.slip=-1;}}',
      ' }',
      ' process(i,o){const oL=o[0][0],oR=o[0][1]||oL,N=oL.length;',
      '  if(!this.n){oL.fill(0);if(oR!==oL)oR.fill(0);return true;}',
      '  if(this.startAt>0&&currentTime>=this.startAt){this.playing=true;this.startAt=-1;}',
      '  const L=this.L,R=this.R,n=this.n;let target,k;',
      '  if(this.mode==="scratch"){target=this.sv;k=0.006;}else if(this.mode==="brake"){target=0;k=0.00009;}else if(this.mode==="spin"){target=0;k=0.00007;}',
      '  else{target=this.playing?this.tempo*this.bend*(this.rev?-1:1):0;k=0.004;}',
      '  const nominal=this.playing?this.tempo*this.bend:0;',
      '  for(let s=0;s<N;s++){this.rate+=(target-this.rate)*k;let p=this.pos;',
      '   if(p>=0&&p<n-1){const j=p|0,f=p-j,a=Math.min(1,Math.abs(this.rate)*12)/32768;oL[s]=(L[j]+(L[j+1]-L[j])*f)*a;oR[s]=(R[j]+(R[j+1]-R[j])*f)*a;}else{oL[s]=0;oR[s]=0;}',
      '   p+=this.rate;',
      '   if(this.roll&&this.rate>0&&p>=this.roll.b)p-=this.roll.b-this.roll.a;',
      '   else if(this.lb>this.la&&this.la>=0&&this.rate>0&&p>=this.lb)p-=this.lb-this.la;',
      '   if(p<0)p=0;',
      '   if(p>=n-1){p=n-1;if(this.playing&&this.mode==="norm"&&!this.rev){this.playing=false;this.port.postMessage({end:true});}}',
      '   this.pos=p;if(this.slip>=0)this.slip=Math.min(n-1,this.slip+nominal);}',
      '  if((this.mode==="brake"||this.mode==="spin")&&Math.abs(this.rate)<0.004){this.mode="norm";this.playing=false;this.rate=0;this.port.postMessage({stopped:true});}',
      '  this.tick+=N;if(this.tick>=1024){this.tick=0;this.port.postMessage({pos:this.pos,rate:this.rate,playing:this.playing});}',
      '  return true;}',
      '}',
      'registerProcessor("oni-deck",OniDeck);',
    ].join('\n');
    var COLORS = ['#ff375f', '#0a84ff'];
    var BANKS = [['cue', 'Cues'], ['loop', 'Loop'], ['fx', 'FX'], ['spin', 'Moves']];
    var M = { el: null, ctx: null, decks: [], xf: 0.5, panel: false, tab: 'songs', q: '', queue: [], auto: false, trans: null, mixBeats: 16,
      split: false, rec: null, raf: 0, timer: 0, starting: null, lastPaint: 0 };
    function muted() { return !!window.__oniMuteGames; }
    function fmt(s) { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function playable() {
      return Array.from(S.tracks.values()).filter(function (t) { return !t.removed && t.status !== 'error' && (isSaved(t) || canStream(t)); })
        .sort(function (a, b) { return (b.addedAt || 0) - (a.addedAt || 0); });
    }

    // ---------- audio engine ----------
    async function engine() {
      if (M.ctx) { if (M.ctx.state !== 'running') { try { await M.ctx.resume(); } catch (e) {} } return; }
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || !window.AudioWorkletNode) throw new Error('This phone’s browser can’t run the mixer');
      var ctx = M.ctx = new Ctx({ latencyHint: 'interactive' });
      var url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      M.master = ctx.createGain(); M.master.gain.value = muted() ? 0 : 0.9;
      M.lim = ctx.createDynamicsCompressor();
      M.lim.threshold.value = -3; M.lim.knee.value = 3; M.lim.ratio.value = 12; M.lim.attack.value = 0.002; M.lim.release.value = 0.15;
      M.master.connect(M.lim); M.lim.connect(ctx.destination);
      M.recDest = ctx.createMediaStreamDestination(); M.lim.connect(M.recDest);
      // Split cue (headphones): left ear previews the cued deck, right ear plays the mix
      M.merger = ctx.createChannelMerger(2);
      M.mixMono = mono(ctx); M.cueMono = mono(ctx);
      M.mixMono.connect(M.merger, 0, 1); M.cueMono.connect(M.merger, 0, 0);
      // one shared reverb
      M.verb = ctx.createConvolver(); M.verb.buffer = impulse(ctx, 2.4);
      M.verbOut = ctx.createGain(); M.verbOut.gain.value = 0.8;
      M.verb.connect(M.verbOut); M.verbOut.connect(M.master);
      M.decks = [deck(0), deck(1)];
      ctx.onstatechange = function () { if (M.el && ctx.state === 'suspended' && M.decks.some(function (d) { return d.playing; })) ctx.resume().catch(function () {}); };
    }
    function mono(ctx) { var g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; return g; }
    function impulse(ctx, secs) {
      var len = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
      for (var c = 0; c < 2; c++) { var d = b.getChannelData(c); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
      return b;
    }
    function deck(i) {
      var ctx = M.ctx, d = { i: i, t: null, dur: 0, pos: 0, at: 0, rate: 0, playing: false, tempo: 1, bpm: 0, beat: 0, phase: 0, cue: 0,
        hot: [null, null, null, null], loop: null, sync: false, cmdAt: 0, startAt: 0, peaks: null, ov: null, angle: 0, hold: false, loading: 0, bank: 'cue',
        eq: { h: 0, m: 0, l: 0, f: 0 }, vol: 0.85, fx: { echo: false, verb: false }, cueOn: i === 1 };
      d.node = new AudioWorkletNode(ctx, 'oni-deck', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      d.low = ctx.createBiquadFilter(); d.low.type = 'lowshelf'; d.low.frequency.value = 220;
      d.mid = ctx.createBiquadFilter(); d.mid.type = 'peaking'; d.mid.frequency.value = 1000; d.mid.Q.value = 0.7;
      d.high = ctx.createBiquadFilter(); d.high.type = 'highshelf'; d.high.frequency.value = 3200;
      d.lp = ctx.createBiquadFilter(); d.lp.type = 'lowpass'; d.lp.frequency.value = 22000; d.lp.Q.value = 0.9;
      d.hp = ctx.createBiquadFilter(); d.hp.type = 'highpass'; d.hp.frequency.value = 10; d.hp.Q.value = 0.9;
      d.fader = ctx.createGain(); d.fader.gain.value = d.vol;
      d.xg = ctx.createGain(); d.an = ctx.createAnalyser(); d.an.fftSize = 512; d.anBuf = new Uint8Array(512);
      [d.node, d.low, d.mid, d.high, d.lp, d.hp, d.fader, d.xg, M.master].reduce(function (a, b) { a.connect(b); return b; });
      d.fader.connect(d.an);
      // echo (beat-synced, its tail keeps going after the deck stops) and reverb sends
      d.echoIn = ctx.createGain(); d.echoIn.gain.value = 0;
      d.delay = ctx.createDelay(4); d.fb = ctx.createGain(); d.fb.gain.value = 0.48;
      d.hp.connect(d.echoIn); d.echoIn.connect(d.delay); d.delay.connect(d.fb); d.fb.connect(d.delay); d.delay.connect(d.xg);
      d.verbIn = ctx.createGain(); d.verbIn.gain.value = 0; d.hp.connect(d.verbIn); d.verbIn.connect(M.verb);
      d.cueG = ctx.createGain(); d.cueG.gain.value = 0; d.hp.connect(d.cueG); d.cueG.connect(M.cueMono);
      d.node.port.onmessage = function (e) {
        var m = e.data;
        if (m.pos != null) { d.pos = m.pos / ctx.sampleRate; d.rate = m.rate; d.at = ctx.currentTime; if (m.playing !== d.playing && !d.hold && !d.startAt && performance.now() - d.cmdAt > 400) { d.playing = m.playing; paintDeck(d); } }
        if (m.end || m.stopped) { d.playing = false; paintDeck(d); if (m.end) onEnd(d); }
      };
      return d;
    }
    function send(d, m, tr) { d.node.port.postMessage(m, tr || []); }
    function now(d) { if (!M.ctx) return 0; return clamp(d.pos + d.rate * (M.ctx.currentTime - d.at), 0, d.dur || 0); }
    function frames(sec) { return sec * M.ctx.sampleRate; }
    function seek(d, sec) { d.pos = clamp(sec, 0, Math.max(0, d.dur - 0.05)); d.at = M.ctx.currentTime; send(d, { t: 'seek', pos: frames(d.pos) }); }
    function bpmNow(d) { return d.bpm * d.tempo; }
    function beatLen(d) { return d.beat || 0.5; } // seconds of song per beat
    function snap(d, sec) { if (!d.beat) return sec; return d.phase + Math.round((sec - d.phase) / d.beat) * d.beat; }
    function setTempo(d, v) { d.tempo = clamp(v, 0.84, 1.16); send(d, { t: 'tempo', v: d.tempo }); retimeEcho(d); paintDeck(d); }
    function retimeEcho(d) { if (d.delay) d.delay.delayTime.setTargetAtTime(clamp(beatLen(d) * 0.75 / d.tempo, 0.05, 3.9), M.ctx.currentTime, 0.05); }
    function toI16(f) { var o = new Int16Array(f.length); for (var i = 0; i < f.length; i++) { var v = f[i]; o[i] = v < -1 ? -32768 : v > 1 ? 32767 : v * 32767; } return o; }
    function peaksOf(buf, perSec) {
      var ch = buf.getChannelData(0), n = Math.max(1, Math.floor(buf.duration * perSec)), step = ch.length / n, out = new Float32Array(n);
      for (var b = 0; b < n; b++) { var s = Math.floor(b * step), e = Math.min(ch.length, Math.floor((b + 1) * step)), m = 0; for (var i = s; i < e; i += 4) { var v = ch[i]; if (v < 0) v = -v; if (v > m) m = v; } out[b] = m; }
      return out;
    }

    async function load(d, t, opts) {
      if (!t) return;
      var seq = ++d.loading;
      if (d.playing) { send(d, { t: 'pause' }); d.playing = false; }
      d.t = t; d.dur = 0; d.bpm = 0; d.beat = 0; d.phase = 0; d.cue = 0; d.hot = [null, null, null, null]; d.loop = null; d.sync = false; d.peaks = null; d.ov = null;
      d.prog = 0.02; paintDeck(d);
      try {
        await engine();
        if (t.duration && t.duration > 12 * 60) throw new Error('Songs over 12 minutes are too long for the mixer');
        var blob = await songBlob(t); if (seq !== d.loading) return;
        d.prog = 0.3; paintDeck(d);
        var buf = await M.ctx.decodeAudioData(await blob.arrayBuffer()); if (seq !== d.loading) return;
        d.dur = buf.duration;
        d.peaks = peaksOf(buf, 60); d.ovPeaks = peaksOf(buf, 400 / Math.max(1, buf.duration));
        var L = toI16(buf.getChannelData(0)), R = buf.numberOfChannels > 1 ? toI16(buf.getChannelData(1)) : null;
        send(d, { t: 'load', L: L.buffer, R: R ? R.buffer : null }, R ? [L.buffer, R.buffer] : [L.buffer]);
        send(d, { t: 'tempo', v: d.tempo });
        d.pos = 0; d.at = M.ctx.currentTime; d.prog = 0; paintDeck(d);
        applog('mixer', { op: 'load', deck: d.i, uid: t.uid, dur: Math.round(buf.duration) });
        // beat grid: cached from ONI Beat, or found now (the deck plays meanwhile)
        var an = null;
        try { an = await META.get('beatmap:' + t.uid); } catch (e) {}
        if (!an || an.v !== 2 || Math.abs(an.duration - buf.duration) > 1) {
          d.finding = 0.01; paintDeck(d);
          an = await Beat._analyze(buf, function (p) { if (seq === d.loading) { d.finding = p; paintBpm(d); } });
          META.set('beatmap:' + t.uid, an).catch(function () {});
        }
        buf = null;
        if (seq !== d.loading) return;
        d.finding = 0; d.bpm = an.bpm; d.beat = an.beat; d.phase = an.phase;
        d.cue = d.phase; if (!d.playing && now(d) < 0.05) seek(d, d.cue);
        retimeEcho(d);
        if (opts && opts.then) opts.then();
      } catch (e) {
        if (seq !== d.loading) return;
        toast(e.message || 'Couldn’t load that song'); d.t = null; d.dur = 0;
      } finally { if (seq === d.loading) { d.prog = 0; d.finding = 0; paintDeck(d); renderList(); } }
    }

    function play(d, at) {
      if (!d.t || !d.dur || d.prog) return;
      engine().then(function () {
        if (now(d) >= d.dur - 0.1) seek(d, d.cue || 0);
        d.playing = true; d.cmdAt = performance.now(); d.startAt = at || 0; if (at) setTimeout(function () { d.startAt = 0; }, Math.max(0, (at - M.ctx.currentTime) * 1000) + 200);
        send(d, at ? { t: 'play', at: at } : { t: 'play' }); paintDeck(d);
      });
    }
    function pause(d) { d.playing = false; d.startAt = 0; d.cmdAt = performance.now(); send(d, { t: 'pause' }); paintDeck(d); }
    function other(d) { return M.decks[1 - d.i]; }
    // Match tempo to the other deck (half/double time if that's closer), then line the beats up
    function sync(d) {
      var o = other(d);
      if (!d.bpm || !o.bpm || !o.t) { toast(d.bpm ? 'Load a song on the other deck first' : 'Still finding the beat…'); return false; }
      var target = bpmNow(o), best = null;
      [1, 2, 0.5].forEach(function (m) { var v = target * m / d.bpm; if (Math.abs(v - 1) <= 0.16 && (!best || Math.abs(v - 1) < Math.abs(best - 1))) best = v; });
      if (!best) { toast('Tempos are too far apart to sync (' + Math.round(d.bpm) + ' vs ' + Math.round(target) + ' BPM)'); return false; }
      setTempo(d, best);
      if (o.playing && d.playing) align(d, o);
      return true;
    }
    function align(d, o) {
      var fo = ((now(o) - o.phase) / o.beat) % 1, fd = ((now(d) - d.phase) / d.beat) % 1;
      if (fo < 0) fo += 1; if (fd < 0) fd += 1;
      var diff = fo - fd; if (diff > 0.5) diff -= 1; if (diff < -0.5) diff += 1;
      seek(d, now(d) + diff * d.beat);
    }
    function setEq(d, k, v) {
      d.eq[k] = v; var t = M.ctx.currentTime;
      var db = function (x) { return x < 0 ? x * 26 : x * 6; };
      if (k === 'l') d.low.gain.setTargetAtTime(db(v), t, 0.03);
      if (k === 'm') d.mid.gain.setTargetAtTime(db(v), t, 0.03);
      if (k === 'h') d.high.gain.setTargetAtTime(db(v), t, 0.03);
      if (k === 'f') {
        // left: low-pass sweep down, right: high-pass sweep up, middle: open
        var lp = v < -0.02 ? 22000 * Math.pow(180 / 22000, -v) : 22000, hp = v > 0.02 ? 10 * Math.pow(7000 / 10, v) : 10;
        d.lp.frequency.setTargetAtTime(lp, t, 0.03); d.hp.frequency.setTargetAtTime(hp, t, 0.03);
        d.lp.Q.value = d.hp.Q.value = Math.abs(v) > 0.02 ? 4 : 0.9;
      }
      var kn = M.el && $('[data-knob="' + d.i + k + '"]', M.el); if (kn) kn.style.setProperty('--v', v);
    }
    function setVol(d, v) { d.vol = v; d.fader.gain.setTargetAtTime(v, M.ctx.currentTime, 0.02); var f = M.el && $('[data-fd="v' + d.i + '"]', M.el); if (f) f.style.setProperty('--v', v); }
    function setXf(v) {
      M.xf = clamp(v, 0, 1);
      if (M.ctx) { var t = M.ctx.currentTime; M.decks[0].xg.gain.setTargetAtTime(Math.cos(M.xf * Math.PI / 2), t, 0.015); M.decks[1].xg.gain.setTargetAtTime(Math.sin(M.xf * Math.PI / 2), t, 0.015); }
      var x = M.el && $('[data-fd="xf"]', M.el); if (x) x.style.setProperty('--v', M.xf);
    }
    function setSplit(on) {
      M.split = on;
      if (!M.ctx) return;
      try { M.lim.disconnect(M.ctx.destination); } catch (e) {} try { M.lim.disconnect(M.mixMono); } catch (e) {} try { M.merger.disconnect(); } catch (e) {}
      if (on) { M.lim.connect(M.mixMono); M.merger.connect(M.ctx.destination); } else M.lim.connect(M.ctx.destination);
      M.decks.forEach(function (d) { d.cueG.gain.value = on && d.cueOn ? 1 : 0; });
      paintTop();
    }
    function toggleFx(d, k) {
      d.fx[k] = !d.fx[k]; var t = M.ctx.currentTime;
      if (k === 'echo') { retimeEcho(d); d.echoIn.gain.setTargetAtTime(d.fx.echo ? 0.7 : 0, t, 0.02); }
      if (k === 'verb') d.verbIn.gain.setTargetAtTime(d.fx.verb ? 0.9 : 0, t, 0.05);
      paintPads(d);
    }
    function setLoop(d, beats) {
      if (d.loop && d.loop.beats === beats) { d.loop = null; send(d, { t: 'loop', a: -1, b: -1 }); paintPads(d); return; }
      var len = d.beat ? d.beat * beats : beats * 0.5;
      var a = d.beat ? d.phase + Math.floor((now(d) - d.phase) / d.beat) * d.beat : now(d);
      d.loop = { beats: beats, a: a, b: a + len };
      send(d, { t: 'loop', a: frames(a), b: frames(a + len) }); paintPads(d);
    }
    function hotCue(d, n, clear) {
      if (clear) { d.hot[n] = null; paintPads(d); return; }
      if (d.hot[n] == null) { d.hot[n] = snap(d, now(d)); haptic(); paintPads(d); return; }
      seek(d, d.hot[n]); if (!d.playing) play(d);
    }
    // Moves: vinyl brake, backspin, a beat-timed baby scratch, echo out
    function move(d, k) {
      if (!d.t) return;
      if (k === 'brake') { if (!d.playing) return; send(d, { t: 'brake' }); }
      else if (k === 'spin') { send(d, { t: 'spin' }); }
      else if (k === 'scratch') {
        var b = beatLen(d) / d.tempo, seg = b / 4, rate = 1.6;
        send(d, { t: 'scratch', on: true, slip: true });
        [rate, -rate, rate * 1.4, -rate * 1.4, rate, -rate, 0].forEach(function (v, j) { setTimeout(function () { send(d, { t: 'sv', v: v }); }, j * seg * 1000); });
        setTimeout(function () { send(d, { t: 'scratch', on: false }); }, 6.4 * seg * 1000);
        animSpin(d, 6.4 * seg);
      } else if (k === 'echoout') {
        if (!d.playing) return;
        d.fb.gain.value = 0.62; if (!d.fx.echo) toggleFx(d, 'echo');
        setTimeout(function () { pause(d); setTimeout(function () { if (d.fx.echo) toggleFx(d, 'echo'); d.fb.gain.value = 0.48; }, 4500); }, beatLen(d) / d.tempo * 1000);
      }
    }
    function animSpin(d, secs) { d.wiggle = M.ctx.currentTime + secs; }

    // ---------- auto-mix ----------
    function live() {
      var p = M.decks.filter(function (d) { return d.playing; });
      if (p.length < 2) return p[0] || null;
      return M.xf < 0.5 ? M.decks[0] : M.decks[1];
    }
    function mixSecs(d) { return d.bpm ? clamp(M.mixBeats * 60 / bpmNow(d), 5, 26) : 10; }
    // Bring the other deck in: synced, started on the beat, bass swapped halfway
    function transition(a, b) {
      if (!b.t || b.prog || !b.dur || M.trans) return;
      if (a.bpm && b.bpm) { var keep = b.tempo; if (!sync(b)) setTempo(b, keep); }
      var startAt = M.ctx.currentTime + 0.12;
      if (a.bpm && a.playing) {
        var fa = ((now(a) - a.phase) / a.beat) % 1; if (fa < 0) fa += 1;
        startAt = M.ctx.currentTime + (1 - fa) * a.beat / a.tempo;
      }
      if (now(b) < 0.05 || now(b) > b.dur - 20) seek(b, b.cue || b.phase || 0);
      setEq(b, 'l', -1);
      play(b, startAt);
      M.trans = { a: a, b: b, t0: startAt, dur: mixSecs(a), from: M.xf, to: b.i === 0 ? 0 : 1, swapped: false };
      paintTop();
    }
    function tickTrans() {
      var tr = M.trans; if (!tr) return;
      var p = (M.ctx.currentTime - tr.t0) / tr.dur;
      if (p < 0) return;
      var e = p >= 1 ? 1 : p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      setXf(tr.from + (tr.to - tr.from) * e);
      if (!tr.swapped && p >= 0.5) { tr.swapped = true; setEq(tr.a, 'l', -1); setEq(tr.b, 'l', 0); }
      if (p >= 1) {
        M.trans = null; pause(tr.a); setEq(tr.a, 'l', 0);
        if (M.auto) { tr.a.t = null; tr.a.dur = 0; send(tr.a, { t: 'unload' }); paintDeck(tr.a); }
        paintTop();
      }
    }
    function autoTick() {
      if (!M.el || !M.ctx) return;
      tickTrans();
      if (!M.auto || M.trans) return;
      var a = live();
      if (!a) {
        var first = M.decks.find(function (d) { return d.t && d.dur && !d.prog; });
        if (first) { setXf(first.i === 0 ? 0 : 1); play(first); return; }
        if (M.queue.length && !M.decks[0].loading) load(M.decks[0], M.queue.shift(), { then: function () { setXf(0); play(M.decks[0]); } });
        renderList(); return;
      }
      var b = other(a);
      if (!b.t && M.queue.length && !b.prog) { load(b, M.queue.shift()); renderList(); return; }
      if (b.t && b.dur && !b.prog && !b.finding && a.dur - now(a) <= mixSecs(a) + 0.4) transition(a, b);
    }
    function onEnd(d) { if (M.auto && !M.trans) autoTick(); }
    function setAuto(on) {
      M.auto = on;
      if (on && !M.queue.length && !M.decks.some(function (d) { return d.t; })) {
        var pool = playable().sort(function () { return Math.random() - 0.5; }).slice(0, 8);
        M.queue = pool; if (pool.length) toast('Auto-mix: added ' + pool.length + ' songs to the queue');
      }
      if (on) { toast('Auto-mix on: songs blend into each other on the beat'); autoTick(); }
      paintTop(); renderList();
    }

    // ---------- recording the mix ----------
    function recStart() {
      if (!window.MediaRecorder) { toast('This phone can’t record here'); return; }
      engine().then(function () {
        var type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); }) || '';
        var r = new MediaRecorder(M.recDest.stream, type ? { mimeType: type, audioBitsPerSecond: 192000 } : undefined), chunks = [];
        r.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        r.onstop = function () { recDone(new Blob(chunks, { type: (r.mimeType || type || 'audio/webm').split(';')[0] }), (Date.now() - M.rec.t0) / 1000); };
        r.start(1000);
        M.rec = { r: r, t0: Date.now() }; paintTop(); haptic();
      });
    }
    function recStop() { if (M.rec && M.rec.r.state !== 'inactive') M.rec.r.stop(); }
    async function recDone(blob, secs) {
      M.rec = null; paintTop();
      if (secs < 2 || !blob.size) { toast('Recording was too short'); return; }
      var webm = /webm/.test(blob.type);
      if (webm) blob = new Blob([webmDuration(new Uint8Array(await blob.arrayBuffer()), secs * 1000)], { type: 'audio/webm' });
      var d = new Date(), stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
      var name = 'ONI Mix ' + stamp, file = new File([blob], name + (webm ? '.webm' : '.m4a'), { type: blob.type });
      var sh = openSheet('<h3>Your mix</h3><p class="sub">' + esc(name) + ' · ' + fmt(secs) + ' · ' + fmtSize(file.size) + '</p>' +
        '<button class="btn block tap" id="mxSave">Save to my library</button><button class="btn gray block tap" id="mxShare" style="margin-top:10px">Share</button><button class="btn plain block tap" id="mxDrop">Discard</button>');
      $('#mxSave', sh).onclick = async function () {
        this.disabled = true; this.textContent = 'Saving…';
        try { await importOne(file, { title: name, artist: 'ONI Mixer', album: 'My mixes', duration: Math.round(secs) }); closeSheet(); toast('Saved to your library: ' + name); }
        catch (e) { this.disabled = false; this.textContent = 'Save to my library'; toast('Couldn’t save the mix: ' + (e.message || e)); }
      };
      $('#mxShare', sh).onclick = async function () {
        this.disabled = true;
        try { var t = await importOne(file, { title: name, artist: 'ONI Mixer', album: 'My mixes', duration: Math.round(secs) }); closeSheet(); shareSong(t); }
        catch (e) { this.disabled = false; toast('Couldn’t share the mix: ' + (e.message || e)); }
      };
      $('#mxDrop', sh).onclick = function () { closeSheet(); };
    }
    // MediaRecorder's WebM has no length in it, so players show 0:00 and can't seek: write one in
    function webmDuration(buf, ms) {
      var find = function (id, from, to) { for (var i = from; i < to - id.length; i++) { var ok = true; for (var j = 0; j < id.length; j++) if (buf[i + j] !== id[j]) { ok = false; break; } if (ok) return i; } return -1; };
      var at = find([0x15, 0x49, 0xA9, 0x66], 0, Math.min(buf.length, 4096)); if (at < 0) return buf;
      var p = at + 4, first = buf[p], len = 1; while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
      if (len > 8) return buf;
      var size = first & (0xFF >> len); for (var k = 1; k < len; k++) size = size * 256 + buf[p + k];
      var body = p + len, end = body + size;
      if (find([0x44, 0x89], body, end) >= 0) return buf;
      var dur = new Uint8Array(11); dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88; new DataView(dur.buffer).setFloat64(3, ms);
      var ns = size + 11, hdr = new Uint8Array(12); hdr.set([0x15, 0x49, 0xA9, 0x66, 0x01]);
      for (var b = 0; b < 7; b++) hdr[11 - b] = Math.floor(ns / Math.pow(256, b)) % 256;
      var out = new Uint8Array(at + 12 + size + 11 + (buf.length - end));
      out.set(buf.subarray(0, at), 0); out.set(hdr, at); out.set(buf.subarray(body, end), at + 12); out.set(dur, at + 12 + size); out.set(buf.subarray(end), at + 23 + size);
      return out;
    }

    // ---------- screen ----------
    function knob(id, label, v) { return '<div class="mx-knob tap" data-knob="' + id + '" style="--v:' + v + '" role="slider" aria-label="' + label + '"><i></i><span>' + label + '</span></div>'; }
    function deckHtml(i) {
      var c = COLORS[i];
      return '<section class="mx-deck d' + i + '" data-deck="' + i + '" style="--dc:' + c + '">' +
        '<div class="mx-dh"><div class="mx-ttl"><b data-f="title">Empty deck</b><small data-f="artist">Tap Songs to load one</small></div><div class="mx-bpm"><b data-f="bpm">--</b><small data-f="time">0:00</small></div></div>' +
        '<canvas class="mx-ov" data-ov="' + i + '" height="16"></canvas>' +
        '<div class="mx-mid">' +
          '<div class="mx-disc" data-disc="' + i + '"><div class="mx-vinyl"><div class="mx-label"></div><i class="mx-mark"></i></div><div class="mx-ring"></div><button class="mx-loadbtn tap" data-load-open="' + i + '">' + icon('plus') + '<span>Load a song</span></button></div>' +
          '<div class="mx-tempo"><span data-f="tempo">0.0%</span><div class="mx-fd v tempo" data-fd="t' + i + '" style="--v:.5"><i></i></div><div class="mx-nudge"><button class="tap" data-nudge="' + i + ':-1" aria-label="Slow down a little">−</button><button class="tap" data-nudge="' + i + ':1" aria-label="Speed up a little">+</button></div></div>' +
        '</div>' +
        '<div class="mx-tr"><button class="mx-btn cue tap" data-cue="' + i + '">CUE</button><button class="mx-btn play tap" data-play="' + i + '" aria-label="Play">' + icon('play') + '</button><button class="mx-btn sync tap" data-sync="' + i + '">SYNC</button>' +
          '<div class="mx-banks">' + BANKS.map(function (b) { return '<button class="tap' + (b[0] === 'cue' ? ' on' : '') + '" data-bank="' + i + ':' + b[0] + '">' + b[1] + '</button>'; }).join('') + '</div></div>' +
        '<div class="mx-pads" data-pads="' + i + '"></div>' +
      '</section>';
    }
    function mixerHtml() {
      return '<section class="mx-center">' +
        '<div class="mx-strip">' +
          '<div class="mx-col">' + knob('0h', 'HI', 0) + knob('0m', 'MID', 0) + knob('0l', 'LOW', 0) + knob('0f', 'FILTER', 0) + '</div>' +
          '<div class="mx-faders"><div class="mx-fd v vol" data-fd="v0" style="--v:.85;--dc:' + COLORS[0] + '"><i></i></div><div class="mx-vu"><i data-vu="0"></i><i data-vu="1"></i></div><div class="mx-fd v vol" data-fd="v1" style="--v:.85;--dc:' + COLORS[1] + '"><i></i></div></div>' +
          '<div class="mx-col">' + knob('1h', 'HI', 0) + knob('1m', 'MID', 0) + knob('1l', 'LOW', 0) + knob('1f', 'FILTER', 0) + '</div>' +
        '</div>' +
        '<div class="mx-xrow"><b style="color:' + COLORS[0] + '">A</b><div class="mx-fd h xf" data-fd="xf" style="--v:.5"><i></i></div><b style="color:' + COLORS[1] + '">B</b></div>' +
        '<button class="mx-mixnow tap" data-act-mx="mixnow">' + icon('mixer') + ' Mix to the other deck</button>' +
      '</section>';
    }
    function render() {
      var el = M.el;
      el.innerHTML = '<div class="mx-top">' +
          '<button class="bt-x tap" data-act-mx="close" aria-label="Close">' + icon('x') + '</button>' +
          '<div class="mx-logo">' + icon('mixer') + '<b>ONI Mixer</b></div>' +
          '<div class="mx-tbtns">' +
            '<button class="mx-chip tap" data-act-mx="auto" id="mxAuto">' + icon('sync') + '<span>Auto-mix</span></button>' +
            '<button class="mx-chip tap" data-act-mx="split" id="mxSplit" hidden>' + icon('headphones') + '<span>Split cue</span></button>' +
            '<button class="mx-chip rec tap" data-act-mx="rec" id="mxRec"><i class="mx-dot"></i><span>Record</span></button>' +
            '<button class="mx-chip tap" data-act-mx="rotate" aria-label="Rotate the screen">' + icon('rotate') + '</button>' +
            '<button class="mx-chip songs tap" data-act-mx="panel" id="mxSongs">' + icon('list') + '<span>Songs</span></button>' +
          '</div></div>' +
        '<canvas class="mx-zoom" id="mxZoom"></canvas>' +
        '<div class="mx-body">' + deckHtml(0) + mixerHtml() + deckHtml(1) + '</div>' +
        '<aside class="mx-side" id="mxSide"><div class="mx-side-h"><div class="mx-tabs"><button class="tap on" data-tab-mx="songs">Songs</button><button class="tap" data-tab-mx="queue">Queue <em id="mxQn"></em></button></div><button class="bt-x tap" data-act-mx="panel" aria-label="Close songs">' + icon('x') + '</button></div>' +
          '<div class="mx-search"><input id="mxQ" type="search" placeholder="Search your songs" autocomplete="off"></div><div class="mx-list" id="mxList"></div></aside>';
      M.decks.forEach(function (d) { paintDeck(d); });
      paintTop(); renderList(); bind();
    }
    function paintTop() {
      if (!M.el) return;
      var a = $('#mxAuto', M.el); if (a) { a.classList.toggle('on', M.auto); var nx = M.trans ? 'Mixing…' : M.auto && M.queue[0] ? 'Next: ' + M.queue[0].title : 'Auto-mix'; a.querySelector('span').textContent = nx; }
      var s = $('#mxSplit', M.el); if (s) { s.hidden = !HP.route.headphones; s.classList.toggle('on', M.split); s.title = HP.route.headphones ? 'Left ear: the cued deck. Right ear: the mix' : ''; }
      var r = $('#mxRec', M.el); if (r) { r.classList.toggle('on', !!M.rec); r.querySelector('span').textContent = M.rec ? fmt((Date.now() - M.rec.t0) / 1000) : 'Record'; }
      var q = $('#mxQn', M.el); if (q) q.textContent = M.queue.length ? M.queue.length : '';
      var mn = $('[data-act-mx="mixnow"]', M.el); if (mn) mn.classList.toggle('busy', !!M.trans);
    }
    function paintBpm(d) {
      var el = M.el && $('[data-deck="' + d.i + '"]', M.el); if (!el) return;
      $('[data-f="bpm"]', el).textContent = d.finding ? 'BPM ' + Math.round(d.finding * 100) + '%' : d.bpm ? bpmNow(d).toFixed(1) : '--';
    }
    function paintDeck(d) {
      var el = M.el && $('[data-deck="' + d.i + '"]', M.el); if (!el) return;
      var t = d.t;
      $('[data-f="title"]', el).textContent = t ? t.title : 'Empty deck';
      $('[data-f="artist"]', el).textContent = t ? (t.artist || '') : 'Tap Songs to load one';
      paintBpm(d);
      $('[data-f="tempo"]', el).textContent = (d.tempo >= 1 ? '+' : '') + ((d.tempo - 1) * 100).toFixed(1) + '%';
      var tf = $('[data-fd="t' + d.i + '"]', el); if (tf) tf.style.setProperty('--v', (d.tempo - 0.84) / 0.32);
      el.classList.toggle('empty', !t); el.classList.toggle('playing', d.playing); el.classList.toggle('loading', !!d.prog);
      el.style.setProperty('--prog', d.prog || 0);
      var lab = $('.mx-label', el); lab.style.backgroundImage = t ? artCss(t) : '';
      var pb = $('[data-play="' + d.i + '"]', el); pb.innerHTML = icon(d.playing ? 'pause' : 'play'); pb.classList.toggle('on', d.playing);
      $('[data-sync="' + d.i + '"]', el).classList.toggle('on', d.sync);
      $$('[data-bank^="' + d.i + ':"]', el).forEach(function (b) { b.classList.toggle('on', b.dataset.bank === d.i + ':' + d.bank); });
      d.ov = null; paintPads(d);
    }
    function paintPads(d) {
      var p = M.el && $('[data-pads="' + d.i + '"]', M.el); if (!p) return;
      var html = '';
      if (d.bank === 'cue') html = d.hot.map(function (h, n) { return '<button class="mx-pad tap' + (h != null ? ' set' : '') + '" data-hot="' + d.i + ':' + n + '"><b>' + (n + 1) + '</b><small>' + (h != null ? fmt(h) : 'Set') + '</small></button>'; }).join('');
      else if (d.bank === 'loop') html = [1, 2, 4, 8].map(function (b) { return '<button class="mx-pad tap' + (d.loop && d.loop.beats === b ? ' set' : '') + '" data-loop="' + d.i + ':' + b + '"><b>' + b + '</b><small>beat' + (b > 1 ? 's' : '') + '</small></button>'; }).join('');
      else if (d.bank === 'fx') html = [['echo', 'Echo', 'tap'], ['verb', 'Reverb', 'tap'], ['roll', 'Roll', 'hold'], ['rev', 'Reverse', 'hold']].map(function (f) { return '<button class="mx-pad tap' + (d.fx[f[0]] ? ' set' : '') + '" data-fx="' + d.i + ':' + f[0] + '"><b>' + f[1] + '</b><small>' + f[2] + '</small></button>'; }).join('');
      else html = [['brake', 'Brake', 'vinyl stop'], ['spin', 'Backspin', 'rewind out'], ['scratch', 'Scratch', 'on the beat'], ['echoout', 'Echo out', 'fade away']].map(function (f) { return '<button class="mx-pad tap" data-move="' + d.i + ':' + f[0] + '"><b>' + f[1] + '</b><small>' + f[2] + '</small></button>'; }).join('');
      p.innerHTML = html;
    }
    function renderList() {
      var box = M.el && $('#mxList', M.el); if (!box) return;
      $$('[data-tab-mx]', M.el).forEach(function (b) { b.classList.toggle('on', b.dataset.tabMx === M.tab); });
      var s = $('.mx-search', M.el); if (s) s.hidden = M.tab !== 'songs';
      var rows;
      if (M.tab === 'queue') {
        rows = (M.auto ? '' : '<p class="mx-hint">Songs here play one after another. Turn on <b>Auto-mix</b> and they blend into each other on the beat.</p>') +
          '<div class="mx-len">Mix length <span>' + [8, 16, 32].map(function (b) { return '<button class="tap' + (M.mixBeats === b ? ' on' : '') + '" data-len="' + b + '">' + b + ' beats</button>'; }).join('') + '</span></div>' +
          (M.queue.length ? M.queue.map(function (t, n) { return row(t, '<button class="mx-rb tap" data-unq="' + n + '" aria-label="Remove">' + icon('x') + '</button>', n + 1); }).join('') : '<p class="mx-hint">The queue is empty. Add songs with <b>+</b> on the Songs tab.</p>');
      } else {
        var q = M.q.trim().toLowerCase();
        var list = playable().filter(function (t) { return !q || (t.title + ' ' + (t.artist || '')).toLowerCase().indexOf(q) !== -1; }).slice(0, 150);
        rows = list.length ? list.map(function (t) {
          return row(t, '<button class="mx-rb a tap" data-to="0" data-uid="' + t.uid + '">A</button><button class="mx-rb b tap" data-to="1" data-uid="' + t.uid + '">B</button><button class="mx-rb tap" data-enq="' + t.uid + '" aria-label="Add to queue">' + icon('plus') + '</button>');
        }).join('') : '<p class="mx-hint">' + (q ? 'No songs match.' : 'No songs to mix yet. Save some songs, or connect to the hub.') + '</p>';
      }
      box.innerHTML = rows;
      paintTop();
    }
    function row(t, btns, num) {
      var an = bpmCache[t.uid];
      return '<div class="mx-row">' + (num ? '<span class="mx-n">' + num + '</span>' : '') + '<span class="mx-art" style="background-image:' + artCss(t) + '"></span><span class="mx-meta"><b>' + esc(t.title) + '</b><small>' + esc(t.artist || '') + (an ? ' · ' + Math.round(an) + ' BPM' : '') + (!isSaved(t) ? ' · streams' : '') + '</small></span>' + btns + '</div>';
    }
    var bpmCache = {};
    async function warmBpm() { try { var l = playable().slice(0, 150); for (var i = 0; i < l.length; i++) { var a = await META.get('beatmap:' + l[i].uid); if (a && a.bpm) bpmCache[l[i].uid] = a.bpm; } renderList(); } catch (e) {} }
    function panel(on, target) {
      M.panel = on == null ? !M.panel : on; M.target = target;
      M.el.classList.toggle('side', M.panel);
      if (M.panel) { renderList(); }
      else { var i = $('#mxQ', M.el); if (i) i.blur(); }
    }

    // ---------- touch ----------
    function bindSlider(el, o) {
      var last = 0;
      el.addEventListener('pointerdown', function (e) {
        e.preventDefault(); el.setPointerCapture(e.pointerId);
        if (Date.now() - last < 300 && o.reset != null) { o.set(o.reset); last = 0; return; }
        last = Date.now();
        var r = el.getBoundingClientRect(), y0 = e.clientY, v0 = o.get();
        function at(ev) {
          if (o.knob) return clamp(v0 + (y0 - ev.clientY) / 110 * 2, -1, 1);
          return o.axis === 'x' ? clamp((ev.clientX - r.left - 9) / (r.width - 18), 0, 1) : clamp(1 - (ev.clientY - r.top - 9) / (r.height - 18), 0, 1);
        }
        if (!o.knob) o.set(at(e));
        function mv(ev) { o.set(at(ev)); }
        function up() { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); }
        el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      });
    }
    // Platter: drag it round to scratch, forwards or backwards
    function bindDisc(d) {
      var el = $('[data-disc="' + d.i + '"]', M.el), last = null, idle = 0;
      el.addEventListener('pointerdown', function (e) {
        if (!d.t || !d.dur || e.target.closest('.mx-loadbtn')) return;
        e.preventDefault(); el.setPointerCapture(e.pointerId);
        engine();
        var r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        last = { a: Math.atan2(e.clientY - cy, e.clientX - cx), t: performance.now(), cx: cx, cy: cy };
        d.hold = true; el.classList.add('held'); send(d, { t: 'scratch', on: true }); haptic();
        function mv(ev) {
          var a = Math.atan2(ev.clientY - last.cy, ev.clientX - last.cx), tm = performance.now(), da = a - last.a;
          if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
          var dt = Math.max(0.008, (tm - last.t) / 1000);
          d.angle += da * 180 / Math.PI;
          // 33⅓ rpm: one turn = 1.8 s of music at normal speed
          send(d, { t: 'sv', v: clamp((da / (2 * Math.PI)) / dt / 0.5556, -8, 8) });
          last.a = a; last.t = tm;
          clearTimeout(idle); idle = setTimeout(function () { send(d, { t: 'sv', v: 0 }); }, 45);
        }
        function up() {
          clearTimeout(idle); d.hold = false; el.classList.remove('held'); send(d, { t: 'scratch', on: false });
          el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        }
        el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      });
    }
    function bindHold(sel, down, up) {
      M.el.addEventListener('pointerdown', function (e) {
        var b = e.target.closest(sel); if (!b) return;
        var arg = b.getAttribute(sel.slice(1, -1)); down(b, arg, e);
        var end = function () { document.removeEventListener('pointerup', end, true); document.removeEventListener('pointercancel', end, true); up(b, arg); };
        document.addEventListener('pointerup', end, true); document.addEventListener('pointercancel', end, true);
      });
    }
    function bind() {
      var el = M.el;
      M.decks.forEach(function (d) {
        bindDisc(d);
        bindSlider($('[data-fd="t' + d.i + '"]', el), { axis: 'y', get: function () { return (d.tempo - 0.84) / 0.32; }, set: function (v) { d.sync = false; setTempo(d, 0.84 + v * 0.32); }, reset: 0.5 });
        bindSlider($('[data-fd="v' + d.i + '"]', el), { axis: 'y', get: function () { return d.vol; }, set: function (v) { setVol(d, v); }, reset: 0.85 });
        ['h', 'm', 'l', 'f'].forEach(function (k) { bindSlider($('[data-knob="' + d.i + k + '"]', el), { knob: true, get: function () { return d.eq[k]; }, set: function (v) { engine().then(function () { setEq(d, k, Math.abs(v) < 0.04 ? 0 : v); }); }, reset: 0 }); });
      });
      bindSlider($('[data-fd="xf"]', el), { axis: 'x', get: function () { return M.xf; }, set: function (v) { M.trans = null; setXf(v); }, reset: 0.5 });
      // hold-to-act buttons: cue (CDJ style), nudge, roll, reverse
      bindHold('[data-cue]', function (b, i) {
        var d = M.decks[+i]; if (!d.t || !d.dur) return;
        if (d.playing) { pause(d); seek(d, d.cue); d.cueHeld = false; }
        else if (Math.abs(now(d) - d.cue) < 0.05) { d.cueHeld = true; play(d); }
        else { d.cue = snap(d, now(d)); seek(d, d.cue); toast('Cue point set'); d.cueHeld = false; }
      }, function (b, i) { var d = M.decks[+i]; if (d.cueHeld) { d.cueHeld = false; pause(d); seek(d, d.cue); } });
      bindHold('[data-nudge]', function (b, a) { var p = a.split(':'), d = M.decks[+p[0]]; send(d, { t: 'bend', v: 1 + 0.04 * +p[1] }); }, function (b, a) { send(M.decks[+a.split(':')[0]], { t: 'bend', v: 1 }); });
      bindHold('[data-fx]', function (b, a) {
        var p = a.split(':'), d = M.decks[+p[0]]; if (!d.t) return;
        if (p[1] === 'roll') { send(d, { t: 'roll', on: true, len: frames(beatLen(d) / 4) }); b.classList.add('set'); }
        else if (p[1] === 'rev') { send(d, { t: 'rev', on: true }); b.classList.add('set'); }
        else engine().then(function () { toggleFx(d, p[1]); });
      }, function (b, a) {
        var p = a.split(':'), d = M.decks[+p[0]];
        if (p[1] === 'roll') { send(d, { t: 'roll', on: false }); b.classList.remove('set'); }
        if (p[1] === 'rev') { send(d, { t: 'rev', on: false }); b.classList.remove('set'); }
      });
      var press = 0;
      bindHold('[data-hot]', function (b, a) { press = Date.now(); b._lp = setTimeout(function () { var p = a.split(':'); hotCue(M.decks[+p[0]], +p[1], true); b._lp = 0; haptic(); }, 600); },
        function (b, a) { if (!b._lp) return; clearTimeout(b._lp); b._lp = 0; var p = a.split(':'); hotCue(M.decks[+p[0]], +p[1]); });
      el.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var ds = b.dataset;
        if (ds.actMx === 'close') { close(); return; }
        if (ds.actMx === 'panel') { panel(); return; }
        if (ds.actMx === 'auto') { setAuto(!M.auto); return; }
        if (ds.actMx === 'split') { engine().then(function () { setSplit(!M.split); toast(M.split ? 'Split cue: left ear previews deck ' + (M.decks[0].cueOn ? 'A' : 'B') + ', right ear plays the mix' : 'Split cue off'); }); return; }
        if (ds.actMx === 'rec') { if (M.rec) recStop(); else recStart(); return; }
        if (ds.actMx === 'rotate') { Rotate.toggle(); return; }
        if (ds.actMx === 'mixnow') { var a = live(); if (!a) { toast('Play a song first'); return; } var o = other(a); if (!o.t) { toast('Load a song on the other deck'); return; } transition(a, o); return; }
        if (ds.loadOpen != null) { panel(true, +ds.loadOpen); return; }
        if (ds.play != null) { var d = M.decks[+ds.play]; if (!d.t) { panel(true, d.i); return; } if (d.playing) pause(d); else { play(d); if (d.sync) setTimeout(function () { var o = other(d); if (o.playing) align(d, o); }, 120); } haptic(); return; }
        if (ds.sync != null) { var sd = M.decks[+ds.sync]; if (sd.sync) { sd.sync = false; paintDeck(sd); return; } if (sync(sd)) { sd.sync = true; paintDeck(sd); haptic(); } return; }
        if (ds.bank) { var pb = ds.bank.split(':'); M.decks[+pb[0]].bank = pb[1]; paintDeck(M.decks[+pb[0]]); return; }
        if (ds.loop) { var pl = ds.loop.split(':'); setLoop(M.decks[+pl[0]], +pl[1]); return; }
        if (ds.move) { var pm = ds.move.split(':'); move(M.decks[+pm[0]], pm[1]); haptic(); return; }
        if (ds.to != null) { var t = S.tracks.get(ds.uid); load(M.decks[+ds.to], t); haptic(); if (innerWidth < 900) panel(false); return; }
        if (ds.enq) { var tq = S.tracks.get(ds.enq); if (tq) { M.queue.push(tq); toast('Queued: ' + tq.title); renderList(); if (M.auto) autoTick(); } return; }
        if (ds.unq != null) { M.queue.splice(+ds.unq, 1); renderList(); return; }
        if (ds.tabMx) { M.tab = ds.tabMx; renderList(); return; }
        if (ds.len) { M.mixBeats = +ds.len; renderList(); return; }
      });
      // tap the overview to jump; tap a deck's title to pick which deck the left ear previews (split cue)
      el.addEventListener('pointerdown', function (e) {
        var ov = e.target.closest('[data-ov]'); if (!ov) return;
        var d = M.decks[+ov.dataset.ov]; if (!d.dur) return;
        var r = ov.getBoundingClientRect(); seek(d, (e.clientX - r.left) / r.width * d.dur);
      });
      el.addEventListener('dblclick', function (e) {
        var h = e.target.closest('.mx-dh'); if (!h || !M.split) return;
        var i = +h.closest('[data-deck]').dataset.deck; M.decks.forEach(function (d) { d.cueOn = d.i === i; }); setSplit(true); toast('Left ear now previews deck ' + (i ? 'B' : 'A'));
      });
      var q = $('#mxQ', el); q.addEventListener('input', function () { M.q = q.value; renderList(); });
    }

    // ---------- drawing ----------
    function frame() {
      M.raf = requestAnimationFrame(frame);
      if (!M.el || !M.ctx) return;
      var lowfx = document.documentElement.classList.contains('lowfx');
      var tnow = performance.now();
      if (lowfx && tnow - M.lastPaint < 33) return;
      var dt = Math.min(0.1, (tnow - (M.lastPaint || tnow)) / 1000); M.lastPaint = tnow;
      M.decks.forEach(function (d, i) {
        var el = $('[data-deck="' + i + '"]', M.el); if (!el) return;
        if (!d.hold) d.angle += d.rate * 200 * dt; // 33⅓ rpm = 200°/s
        var vin = $('.mx-vinyl', el); vin.style.transform = 'rotate(' + (d.angle % 360) + 'deg)';
        if (d.t && d.dur) {
          var p = now(d);
          $('[data-f="time"]', el).textContent = '-' + fmt((d.dur - p) / Math.max(0.5, d.tempo));
          drawOverview(d, $('[data-ov="' + i + '"]', el), p);
        }
        var vu = $('[data-vu="' + i + '"]', M.el);
        if (vu) { d.an.getByteTimeDomainData(d.anBuf); var m = 0; for (var k = 0; k < d.anBuf.length; k += 4) { var v = Math.abs(d.anBuf[k] - 128); if (v > m) m = v; } vu.style.setProperty('--l', Math.min(1, m / 100).toFixed(2)); }
      });
      drawZoom();
      if (M.rec && Math.floor(tnow / 1000) !== M.recSec) { M.recSec = Math.floor(tnow / 1000); paintTop(); }
    }
    function drawOverview(d, cv, p) {
      if (!cv || !d.ovPeaks) return;
      var w = cv.clientWidth, h = 16, dpr = Math.min(2, devicePixelRatio || 1);
      if (!d.ov || d.ov.w !== w) {
        var off = document.createElement('canvas'); off.width = w * dpr; off.height = h * dpr; var g = off.getContext('2d'); g.scale(dpr, dpr);
        var n = d.ovPeaks.length, bw = w / n; g.fillStyle = COLORS[d.i];
        for (var i = 0; i < n; i++) { var v = Math.max(0.06, d.ovPeaks[i]) * h; g.fillRect(i * bw, (h - v) / 2, Math.max(1, bw - 0.3), v); }
        d.ov = { w: w, img: off };
        cv.width = w * dpr; cv.height = h * dpr;
      }
      var c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
      c.globalAlpha = 0.35; c.drawImage(d.ov.img, 0, 0, w, h); c.globalAlpha = 1;
      var x = p / d.dur * w;
      c.save(); c.beginPath(); c.rect(0, 0, x, h); c.clip(); c.drawImage(d.ov.img, 0, 0, w, h); c.restore();
      if (d.loop) { c.fillStyle = 'rgba(255,214,10,.35)'; c.fillRect(d.loop.a / d.dur * w, 0, Math.max(2, (d.loop.b - d.loop.a) / d.dur * w), h); }
      c.fillStyle = '#fff'; c.fillRect(x - 1, 0, 2, h);
    }
    // Both songs scrolling past a centre line, beat lines on each: lining up the
    // lines is how a DJ sees the songs are in time
    function drawZoom() {
      var cv = $('#mxZoom', M.el); if (!cv) return;
      var w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      var rowH = h / 2, span = 6; // seconds of music shown
      M.decks.forEach(function (d, r) {
        var y0 = r * rowH, mid = y0 + rowH / 2;
        g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(0, y0 + 1, w, rowH - 2);
        if (!d.peaks || !d.dur) return;
        var p = now(d), secSpan = span * d.tempo, from = p - secSpan / 2, perSec = 60, pxPer = w / secSpan;
        g.fillStyle = COLORS[r];
        var step = Math.max(1, Math.floor(perSec / pxPer * 1.5));
        for (var b = Math.max(0, Math.floor(from * perSec)); b < Math.min(d.peaks.length, (from + secSpan) * perSec); b += step) {
          var x = (b / perSec - from) * pxPer, v = Math.max(0.04, d.peaks[b]) * (rowH - 4);
          g.globalAlpha = b / perSec < p ? 0.55 : 1; g.fillRect(x, mid - v / 2, Math.max(1, pxPer / perSec * step - 0.5), v);
        }
        g.globalAlpha = 1;
        if (d.beat) {
          var k0 = Math.ceil((from - d.phase) / d.beat);
          for (var k = k0; d.phase + k * d.beat < from + secSpan; k++) {
            var bx = (d.phase + k * d.beat - from) * pxPer, bar = ((k % 4) + 4) % 4 === 0;
            g.fillStyle = bar ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.35)'; g.fillRect(bx, y0 + (bar ? 1 : rowH * 0.25), bar ? 2 : 1, bar ? rowH - 2 : rowH * 0.5);
          }
        }
        d.hot.forEach(function (c, n) { if (c == null) return; var cx = (c - from) * pxPer; if (cx < -4 || cx > w + 4) return; g.fillStyle = '#ffd60a'; g.beginPath(); g.moveTo(cx - 4, y0 + 1); g.lineTo(cx + 4, y0 + 1); g.lineTo(cx, y0 + 7); g.fill(); });
      });
      g.fillStyle = '#fff'; g.fillRect(w / 2 - 1, 0, 2, h);
    }

    // ---------- open / close ----------
    function open(t) {
      if (M.el) { if (t) loadFree(t); return; }
      if (Player.current && !audio.paused) audio.pause();
      M.el = document.createElement('div'); M.el.className = 'mixer';
      root.appendChild(M.el);
      requestAnimationFrame(function () { M.el && M.el.classList.add('show'); });
      Rotate.set('landscape');
      M.el.innerHTML = '<div class="mx-boot"><span class="spin"></span> Starting the mixer…</div>';
      engine().then(function () {
        if (!M.el) return;
        render(); setXf(M.xf);
        M.raf = requestAnimationFrame(frame);
        M.timer = setInterval(autoTick, 200);
        warmBpm();
        if (t) loadFree(t);
        applog('mixer', { op: 'open' });
      }).catch(function (e) { toast(e.message || 'The mixer couldn’t start'); close(); });
    }
    function loadFree(t) { var d = M.decks.find(function (x) { return !x.t; }) || M.decks.find(function (x) { return !x.playing; }) || M.decks[1]; load(d, t); }
    function close() {
      if (!M.el) return;
      if (M.rec) recStop();
      cancelAnimationFrame(M.raf); clearInterval(M.timer);
      M.decks.forEach(function (d) { send(d, { t: 'unload' }); d.playing = false; d.t = null; d.dur = 0; d.peaks = d.ovPeaks = d.ov = null; d.loading++; });
      M.queue = [];
      M.auto = false; M.trans = null;
      if (M.ctx) setTimeout(function () { if (!M.el && M.ctx) M.ctx.suspend().catch(function () {}); }, 400);
      Rotate.set('auto');
      var el = M.el; M.el = null; M.panel = false;
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 320);
    }
    function back() { if (M.panel) { panel(false); return; } close(); }
    return { open: open, close: close, back: back, isOpen: function () { return !!M.el; }, paint: paintTop };
  })();

  // Turn the screen sideways (full screen) or back. The Android app (1.5.2+)
  // does it natively; a browser needs full screen, which must come from a tap.
  var Rotate = (function () {
    var wantSide = false;
    function native() { var o = isNativeApp() && nativePlugin('OniNative'); return o && nativeHas('OniNative', 'setOrientation') ? o : null; }
    function set(mode) {
      wantSide = mode === 'landscape';
      var o = native();
      if (o) { o.setOrientation({ mode: mode }).catch(function () {}); return true; }
      if (isNativeApp()) { if (wantSide) toast('Update the app to rotate (Settings → App version), or use your phone’s rotation'); return false; }
      try {
        if (wantSide) {
          var root = document.documentElement;
          var fs = document.fullscreenElement ? Promise.resolve() : root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : Promise.reject();
          fs.then(function () { if (screen.orientation && screen.orientation.lock) return screen.orientation.lock('landscape'); throw new Error('no lock'); })
            .catch(function () { if (innerHeight > innerWidth) toast('Turn your phone sideways (this browser can’t rotate by itself)'); });
        } else {
          if (screen.orientation && screen.orientation.unlock) { try { screen.orientation.unlock(); } catch (e) {} }
          if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
        }
      } catch (e) {}
      return true;
    }
    function toggle() { haptic(); set(isSide() ? 'auto' : 'landscape'); }
    function isSide() { return wantSide || innerWidth > innerHeight; }
    return { set: set, toggle: toggle, isSide: isSide };
  })();

  var Drawer = (function () {
    var el = null, scrim = null, open = false;
    var ITEMS = [
      { group: 'Listen' },
      { id: 'home', icon: 'home', label: 'Home' },
      { id: 'library', icon: 'library', label: 'Library' },
      { id: 'search', icon: 'search', label: 'Search' },
      { id: 'radio', icon: 'radio', label: 'Radio' },
      { group: 'Play & create' },
      { id: 'beat', icon: 'game', label: 'ONI Beat', sub: 'Tap to the beat of your songs', tint: 'var(--accent)' },
      { id: 'studio', icon: 'piano', label: 'ONI Studio', sub: 'Piano, drums, record layers', tint: 'var(--accent2)' },
      { id: 'mixer', icon: 'mixer', label: 'ONI Mixer', sub: 'Two decks, scratch and auto-mix', tint: '#0a84ff' },
      { group: 'More' },
      { id: 'party', icon: 'hotspot', label: 'Listen together' },
      { id: 'offline', icon: 'plane', label: 'Offline mode', toggle: true },
      { id: 'report', icon: 'alert', label: 'Report a problem or idea' },
      { id: 'settings', icon: 'gear', label: 'Settings' },
    ];
    function html() {
      var i = 0;
      return '<div class="dr-head" style="--i:0"><div class="dr-logo"></div><div class="dr-who"><b>ONI Music</b><span><i class="dr-dot ' + netClass() + '"></i>' + esc(netLabel()) + '</span></div></div>' +
        '<div class="dr-scroll"><i class="dr-glow top"></i><div class="dr-items">' + ITEMS.map(function (it) {
          if (it.group) return '<div class="dr-group" style="--i:' + (++i) + '">' + esc(it.group) + '</div>';
          var on = (it.id === S.tab && !Beat.isOpen() && !Studio.isOpen() && !Mixer.isOpen()) || (it.id === 'beat' && Beat.isOpen()) || (it.id === 'studio' && Studio.isOpen()) || (it.id === 'mixer' && Mixer.isOpen());
          var right = it.soon ? '<em class="dr-soon">Soon</em>' : it.toggle ? '<span class="dr-switch' + (S.offlineMode ? ' on' : '') + '"><i></i></span>' : '';
          return '<button class="dr-item tap' + (on ? ' on' : '') + '" data-dr="' + it.id + '" style="--i:' + (++i) + (it.tint ? ';--tint:' + it.tint : '') + '">' +
            '<span class="dr-ic">' + icon(it.icon) + '</span><span class="dr-lbl">' + esc(it.label) + (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') + '</span>' + right + '</button>';
        }).join('') + '</div>' +
        '<div class="dr-foot" style="--i:' + (++i) + '">ONI Music ' + esc(APP_VERSION) + (S.deviceInfo && S.deviceInfo.appVersion ? ' · Android ' + esc(S.deviceInfo.appVersion) : '') + '</div><i class="dr-glow bot"></i></div>';
    }
    function mount() {
      var app = $('.app'); if (!app || $('.drawer')) return;
      scrim = document.createElement('div'); scrim.className = 'dr-scrim';
      el = document.createElement('nav'); el.className = 'drawer'; el.setAttribute('aria-label', 'Menu');
      app.appendChild(scrim); app.appendChild(el);
      scrim.onclick = function () { close(); };
      el.onclick = function (e) {
        var b = e.target.closest('[data-dr]'); if (!b) return;
        var id = b.dataset.dr; haptic();
        if (id === 'offline') { setOfflineMode(!S.offlineMode).then(function () { if (open) el.innerHTML = html(); }); return; }
        close();
        setTimeout(function () {
          if (TAB_ORDER.indexOf(id) !== -1) { if (Beat.isOpen()) Beat.close(); if (Studio.isOpen()) Studio.close(); if (Mixer.isOpen()) Mixer.close(); if (S.tab !== id) goTab(id); }
          else if (id === 'beat') { if (Studio.isOpen()) Studio.close(); if (Mixer.isOpen()) Mixer.close(); Beat.open(); }
          else if (id === 'studio') { if (Beat.isOpen()) Beat.close(); if (Mixer.isOpen()) Mixer.close(); Studio.open(); }
          else if (id === 'mixer') { if (Beat.isOpen()) Beat.close(); if (Studio.isOpen()) Studio.close(); Mixer.open(); }
          else if (id === 'party') partySheet();
          else if (id === 'report') reportSheet(null);
        }, 180);
      };
      // drag the menu back to close it
      var sx = 0, sy = 0, dx = 0, mode = null; // mode: 'x' = closing drag, 'y' = scrolling, null = undecided
      el.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = null; }, { passive: true });
      el.addEventListener('touchmove', function (e) {
        var mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy;
        if (!mode) { if (Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.3) { mode = 'x'; el.style.transition = 'none'; } else if (Math.abs(my) > 8) mode = 'y'; }
        if (mode !== 'x') return;
        dx = Math.min(0, mx);
        el.style.transform = 'translate3d(' + dx + 'px,0,0)';
        scrim.style.opacity = String(Math.max(0, 1 + dx / 300));
      }, { passive: true });
      el.addEventListener('touchend', function () {
        if (mode === 'x') { el.style.transition = ''; el.style.transform = ''; scrim.style.opacity = ''; if (dx < -70) close(); }
        mode = null;
      });
      // swipe in from the left edge to open
      var ex = -1, ey = 0;
      app.addEventListener('touchstart', function (e) { var t = e.touches[0]; ex = (!open && t.clientX < 22 && !$('.sheet') && !($('#player') && $('#player').classList.contains('open')) && !Beat.isOpen() && !Studio.isOpen()) ? t.clientX : -1; ey = t.clientY; }, { passive: true });
      app.addEventListener('touchmove', function (e) { if (ex < 0) return; var t = e.touches[0]; if (t.clientX - ex > 50 && Math.abs(t.clientY - ey) < 40) { ex = -1; show(); } }, { passive: true });
    }
    function rubber(sc) {
      var items = sc.querySelector('.dr-items'), top = sc.querySelector('.dr-glow.top'), bot = sc.querySelector('.dr-glow.bot');
      var y0 = 0, pull = 0, edge = 0, lowfx = document.documentElement.classList.contains('lowfx');
      sc.addEventListener('touchstart', function (e) { y0 = e.touches[0].clientY; pull = 0; edge = 0; items.style.transition = 'none'; }, { passive: true });
      sc.addEventListener('touchmove', function (e) {
        var dy = e.touches[0].clientY - y0, atTop = sc.scrollTop <= 0, atBot = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1;
        if ((atTop && dy > 0) || (atBot && dy < 0)) {
          edge = dy > 0 ? 1 : -1;
          pull = Math.max(-90, Math.min(90, dy * 0.32)); // resistance
          items.style.transform = 'translate3d(0,' + pull + 'px,0)';
          if (!lowfx) { var g = edge > 0 ? top : bot; g.style.opacity = String(Math.min(1, Math.abs(pull) / 60)); g.style.transform = 'scaleX(' + (0.4 + Math.min(1, Math.abs(pull) / 70) * 0.6) + ')'; }
        } else if (pull) { pull = 0; items.style.transform = ''; }
      }, { passive: true });
      sc.addEventListener('touchend', function () {
        if (!edge && !pull) return;
        items.style.transition = 'transform 520ms var(--spring)'; items.style.transform = '';
        [top, bot].forEach(function (g) { g.style.opacity = ''; g.style.transform = ''; });
        if (Math.abs(pull) > 45 && !lowfx) { var g = edge > 0 ? top : bot; g.classList.remove('burst'); void g.offsetWidth; g.classList.add('burst'); haptic(); }
        pull = 0; edge = 0;
      });
    }
    function show() {
      mount(); if (!el) return;
      el.innerHTML = html();
      rubber(el.querySelector('.dr-scroll'));
      open = true; haptic();
      $('.app').classList.add('dr-open');
      requestAnimationFrame(function () { el.classList.add('open'); scrim.classList.add('open'); });
    }
    function close() {
      if (!open || !el) return;
      open = false;
      el.classList.remove('open'); scrim.classList.remove('open');
      $('.app').classList.remove('dr-open');
    }
    return { show: show, close: close, isOpen: function () { return open; }, mount: mount };
  })();

  // ========================================================================
  // ONI Beat: a rhythm game made from your own songs. The song is analysed on
  // the device (onsets in four frequency bands + tempo), notes fall in four
  // lanes on the beat, and hitting them keeps the song clear: misses muffle it.
  // ========================================================================
  var Beat = (function () {
    var G = { el: null, mode: null, level: localStorage.getItem('oni_beat_level') || 'normal', uid: null };
    var LEVELS = { easy: { label: 'Easy', approach: 1.7, cap: 2.4, gap: 0.32 }, normal: { label: 'Normal', approach: 1.4, cap: 3.0, gap: 0.24 }, hard: { label: 'Hard', approach: 1.05, cap: 7.5, gap: 0.12 } };
    var WIN = { perfect: 0.05, great: 0.095, good: 0.145 };
    var POINTS = { perfect: 300, great: 200, good: 100 };
    function bests() { try { return JSON.parse(localStorage.getItem('oni_beat_best') || '{}'); } catch (e) { return {}; } }
    // Sideways play: the Android app turns the screen itself; a browser needs full screen (from a tap)
    function sideways() { return (localStorage.getItem('oni_beat_orient') || 'landscape') === 'landscape'; }
    function orient(mode) { Rotate.set(mode); }
    function offsetMs() { var v = parseFloat(localStorage.getItem('oni_beat_offset')); return isFinite(v) ? v : 0; }
    function muted() { return !!window.__oniMuteGames; } // tests only

    // ---------- analysis ----------
    function fft(re, im) {
      var n = re.length, i, j, k, l, m, t, a, wr, wi, cr, ci, tr, ti;
      for (i = 1, j = 0; i < n; i++) { var bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (l = 2; l <= n; l <<= 1) {
        a = -2 * Math.PI / l; wr = Math.cos(a); wi = Math.sin(a); m = l >> 1;
        for (i = 0; i < n; i += l) {
          cr = 1; ci = 0;
          for (k = 0; k < m; k++) {
            var u = i + k, v = u + m;
            tr = re[v] * cr - im[v] * ci; ti = re[v] * ci + im[v] * cr;
            re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti;
            t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
          }
        }
      }
    }
    async function analyze(buf, onProgress) {
      var sr = buf.sampleRate, step = sr >= 40000 ? 2 : 1, rate = sr / step;
      var chs = buf.numberOfChannels, len = Math.floor(buf.length / step), mono = new Float32Array(len);
      for (var c = 0; c < chs; c++) { var d = buf.getChannelData(c); for (var i = 0; i < len; i++) mono[i] += d[i * step] / chs; }
      var N = 1024, H = 256, fps = rate / H, frames = Math.max(0, Math.floor((len - N) / H));
      var hz = rate / N, edges = [30, 150, 600, 3000, Math.min(11000, rate / 2 - hz)].map(function (f) { return Math.max(1, Math.round(f / hz)); });
      var win = new Float32Array(N); for (i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
      var flux = [new Float32Array(frames), new Float32Array(frames), new Float32Array(frames), new Float32Array(frames)];
      var prev = new Float32Array(N / 2), cur = new Float32Array(N / 2), re = new Float32Array(N), im = new Float32Array(N);
      for (var f = 0; f < frames; f++) {
        var o = f * H;
        for (i = 0; i < N; i++) { re[i] = mono[o + i] * win[i]; im[i] = 0; }
        fft(re, im);
        for (i = 1; i < N / 2; i++) cur[i] = Math.log(1 + 60 * Math.sqrt(re[i] * re[i] + im[i] * im[i]));
        for (var b = 0; b < 4; b++) { var s = 0; for (i = edges[b]; i < edges[b + 1]; i++) { var dd = cur[i] - prev[i]; if (dd > 0) s += dd; } flux[b][f] = s / (edges[b + 1] - edges[b]); }
        var tmp = prev; prev = cur; cur = tmp;
        if (f % 600 === 0) { onProgress && onProgress(f / frames); await new Promise(function (r) { setTimeout(r, 0); }); }
      }
      // normalise each band, then pick peaks above a moving threshold
      var onsets = [], strength = new Float32Array(frames);
      for (b = 0; b < 4; b++) {
        var arr = flux[b], sorted = Array.prototype.slice.call(arr).sort(function (x, y) { return x - y; }), p95 = sorted[Math.floor(sorted.length * 0.95)] || 1, W = Math.round(fps * 0.25);
        for (f = 0; f < frames; f++) { arr[f] = Math.min(2, arr[f] / p95); strength[f] += arr[f] / 4; }
        var csum = new Float64Array(frames + 1); for (f = 0; f < frames; f++) csum[f + 1] = csum[f] + arr[f];
        var lastT = -1;
        for (f = 3; f < frames - 3; f++) {
          var lo = Math.max(0, f - W), hi = Math.min(frames, f + W), mean = (csum[hi] - csum[lo]) / (hi - lo);
          var v = arr[f];
          if (v > mean * 1.45 + 0.1 && v >= arr[f - 1] && v >= arr[f + 1] && v >= arr[f - 2] && v >= arr[f + 2]) {
            var t = f / fps;
            if (t - lastT < 0.09) continue;
            lastT = t; onsets.push({ t: +t.toFixed(3), b: b, s: +Math.min(1, v / 1.4).toFixed(2) });
          }
        }
      }
      onsets.sort(function (x, y) { return x.t - y.t; });
      // tempo: autocorrelation of onset strength, preferring 90-150 BPM
      var best = { score: -1, lag: fps * 0.5 };
      for (var bpm = 70; bpm <= 180; bpm += 0.5) {
        var lag = fps * 60 / bpm, li = Math.floor(lag), fr = lag - li, sc = 0;
        for (f = 0; f + li + 1 < frames; f += 2) sc += strength[f] * (strength[f + li] * (1 - fr) + strength[f + li + 1] * fr);
        sc *= Math.exp(-Math.pow(Math.log2(bpm / 120), 2) / 0.5);
        if (sc > best.score) best = { score: sc, lag: lag, bpm: bpm };
      }
      var phaseBest = { s: -1, p: 0 };
      for (var ph = 0; ph < best.lag; ph += 1) { var s2 = 0; for (var x = ph; x < frames; x += best.lag) s2 += strength[Math.round(x)] || 0; if (s2 > phaseBest.s) phaseBest = { s: s2, p: ph }; }
      onProgress && onProgress(1);
      return { v: 2, duration: buf.duration, bpm: +best.bpm.toFixed(1), beat: +(60 / best.bpm).toFixed(4), phase: +(phaseBest.p / fps).toFixed(3), onsets: onsets };
    }

    // ---------- note charts ----------
    function chart(an, level) {
      var L = LEVELS[level], beat = an.beat, sub = level === 'easy' ? (an.bpm > 135 ? 2 : 1) : level === 'normal' ? 0.5 : 0.25;
      var grid = beat * sub, notes = [], laneLast = [-9, -9, -9, -9], recent = [];
      var minS = level === 'easy' ? 0.35 : level === 'normal' ? 0.3 : 0.18;
      var cand = an.onsets.filter(function (o) { return o.s >= minS && o.t > 1.5 && o.t < an.duration - 1; });
      // keep onsets close to the grid (musical), strongest first within a slot
      var slots = {};
      cand.forEach(function (o) {
        var k = Math.round((o.t - an.phase) / grid), gt = an.phase + k * grid;
        if (Math.abs(o.t - gt) > Math.min(0.07, grid * 0.3)) return;
        var cur = slots[k];
        if (!cur || o.s > cur[0].s) slots[k] = [o].concat(cur ? cur.filter(function (c) { return c.b !== o.b; }) : []);
        else if (cur.every(function (c) { return c.b !== o.b; })) cur.push(o);
      });
      Object.keys(slots).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) {
        var group = slots[k].sort(function (a, b) { return b.s - a.s; });
        var take = level === 'hard' && group.length > 1 && group[1].s > 0.6 ? 2 : 1;
        for (var g = 0; g < take; g++) {
          var o = group[g], lane = o.b;
          // variety: don't keep hammering one lane
          if (recent.length >= 2 && recent[recent.length - 1] === lane && recent[recent.length - 2] === lane) lane = (lane + (k % 2 ? 1 : 3)) % 4;
          if (o.t - laneLast[lane] < L.gap) { var alt = [0, 1, 2, 3].filter(function (x) { return o.t - laneLast[x] >= L.gap && !(g && notes.length && notes[notes.length - 1].t === o.t && notes[notes.length - 1].lane === x); }); if (!alt.length) continue; lane = alt.sort(function (a, b) { return Math.abs(a - o.b) - Math.abs(b - o.b); })[0]; }
          notes.push({ t: o.t, lane: lane, s: o.s });
          laneLast[lane] = o.t; recent.push(lane); if (recent.length > 4) recent.shift();
        }
      });
      // cap the density (drop the weakest in busy seconds)
      var out = [], i = 0;
      while (i < notes.length) {
        var j = i; while (j < notes.length && notes[j].t < notes[i].t + 1) j++;
        var sec = notes.slice(i, j);
        if (sec.length > L.cap) { var keep = sec.slice().sort(function (a, b) { return b.s - a.s; }).slice(0, Math.round(L.cap)); sec = sec.filter(function (n) { return keep.indexOf(n) !== -1; }); }
        out = out.concat(sec); i = j;
      }
      // a very sparse song: fall back to plain beats
      if (out.length < an.duration * 0.35) {
        out = []; var l = 0;
        for (var t = an.phase; t < an.duration - 1; t += beat * (level === 'easy' ? 2 : 1)) if (t > 1.5) { out.push({ t: +t.toFixed(3), lane: [0, 2, 1, 3][l++ % 4], s: 0.5 }); }
      }
      return out.map(function (n) { return { t: n.t, lane: n.lane, j: null }; });
    }

    // ---------- screens ----------
    function overlay(cls) {
      if (!G.el) {
        G.el = document.createElement('div');
        G.el.className = 'beat';
        root.appendChild(G.el);
        requestAnimationFrame(function () { G.el.classList.add('show'); });
      }
      G.el.setAttribute('data-screen', cls);
      return G.el;
    }
    function songs() { return sortedTracks().filter(canPlay); }
    function lobby(preUid) {
      stopGame();
      if (!preUid) orient('auto');
      G.mode = 'lobby';
      var el = overlay('lobby'), b = bests(), list = songs(), q = '';
      if (Player.current && !audio.paused && !Player.current.live) audio.pause();
      function rows() {
        var ql = q.toLowerCase();
        var l = list.filter(function (t) { return !ql || (t.title + ' ' + (t.artist || '')).toLowerCase().indexOf(ql) !== -1; }).slice(0, 80);
        if (!l.length) return '<div class="bt-empty">' + (list.length ? 'No matches' : 'Add some songs first. Any song you can play works.') + '</div>';
        return l.map(function (t, i) {
          var sc = b[t.uid] && b[t.uid][G.level];
          return '<button class="bt-song tap" data-bsong="' + t.uid + '" style="--i:' + Math.min(i, 12) + '"><span class="bt-art" style="background-image:' + artCss(t) + '"></span><span class="bt-meta"><b>' + esc(t.title) + '</b><small>' + esc(t.artist || '') + '</small></span>' +
            (sc ? '<span class="bt-best"><em>' + sc.grade + '</em>' + sc.score.toLocaleString() + '</span>' : '<span class="bt-play">' + icon('play') + '</span>') + '</button>';
        }).join('');
      }
      el.innerHTML = '<div class="bt-top"><button class="bt-x tap" data-bact="close" aria-label="Close">' + icon('x') + '</button><button class="bt-x bt-rot tap" data-bact="rotate" aria-label="Rotate the screen">' + icon('rotate') + '</button><div class="bt-logo"><span class="bt-glyph">' + icon('game') + '</span><div><b>ONI Beat</b><small>Tap to the beat of your own songs</small></div></div></div>' +
        '<div class="bt-levels" role="tablist">' + Object.keys(LEVELS).map(function (k) { return '<button class="tap' + (k === G.level ? ' on' : '') + '" data-blevel="' + k + '">' + LEVELS[k].label + '</button>'; }).join('') + '</div>' +
        '<div class="bt-orient"><span>Screen</span><div class="bt-levels"><button class="tap' + (sideways() ? ' on' : '') + '" data-borient="landscape">Sideways</button><button class="tap' + (!sideways() ? ' on' : '') + '" data-borient="portrait">Upright</button></div></div>' +
        '<div class="bt-how"><span>' + icon('info') + '</span><p>Notes fall to the line. Tap the lane as each one lands. Hit them and the song plays clear; miss and it goes muffled.</p></div>' +
        '<div class="search bt-search">' + icon('search') + '<input id="btQ" placeholder="Pick a song" autocomplete="off" autocorrect="off" spellcheck="false"></div>' +
        '<div class="bt-list" id="btList">' + rows() + '</div>' +
        '<button class="bt-cal tap" data-bact="calibrate">' + icon('wave') + ' Timing feels off? Calibrate <small>(' + (offsetMs() >= 0 ? '+' : '') + Math.round(offsetMs()) + ' ms)</small></button>';
      el.onclick = function (e) {
        var a = e.target.closest('[data-bact]'), lv = e.target.closest('[data-blevel]'), s = e.target.closest('[data-bsong]');
        if (a && a.dataset.bact === 'close') { close(); return; }
        if (a && a.dataset.bact === 'calibrate') { calibrate(); return; }
        if (a && a.dataset.bact === 'rotate') { Rotate.toggle(); return; }
        if (lv) { G.level = lv.dataset.blevel; localStorage.setItem('oni_beat_level', G.level); haptic(); $$('[data-blevel]', el).forEach(function (x) { x.classList.toggle('on', x === lv); }); $('#btList', el).innerHTML = rows(); return; }
        var ob = e.target.closest('[data-borient]');
        if (ob) { localStorage.setItem('oni_beat_orient', ob.dataset.borient); haptic(); $$('[data-borient]', el).forEach(function (x) { x.classList.toggle('on', x === ob); }); return; }
        if (s) { haptic(); if (sideways()) orient('landscape'); start(s.dataset.bsong); }
      };
      $('#btQ', el).oninput = function () { q = this.value; $('#btList', el).innerHTML = rows(); };
      if (preUid) { if (sideways()) orient('landscape'); start(preUid); }
    }

    function loading(t, msg, pct) {
      var el = overlay('loading');
      if (!$('.bt-load', el)) el.innerHTML = '<div class="bt-load"><div class="bt-disc" style="background-image:' + artCss(t) + '"><i></i></div><b class="bt-ltitle"></b><span class="bt-lmsg"></span><div class="bt-lbar"><i></i></div><button class="btn plain tap" data-bact="back">Cancel</button></div>';
      $('.bt-ltitle', el).textContent = t.title;
      $('.bt-lmsg', el).textContent = msg;
      $('.bt-lbar i', el).style.width = Math.round((pct || 0) * 100) + '%';
      el.onclick = function (e) { if (e.target.closest('[data-bact="back"]')) { G.cancel = true; lobby(); } };
    }

    async function start(uid) {
      var t = S.tracks.get(uid); if (!t) return;
      G.uid = uid; G.cancel = false;
      try {
        loading(t, 'Getting the song…', 0.02);
        if (t.duration && t.duration > 15 * 60) throw new Error('songs over 15 minutes are too long for ONI Beat');
        var blob = await songBlob(t); if (G.cancel) return;
        var ctx = G.ctx || (G.ctx = new (window.AudioContext || window.webkitAudioContext)());
        loading(t, 'Opening the audio…', 0.08);
        var buf = await ctx.decodeAudioData(await blob.arrayBuffer()); if (G.cancel) return;
        var key = 'beatmap:' + uid, an = await META.get(key);
        if (!an || an.v !== 2 || Math.abs(an.duration - buf.duration) > 1) {
          an = await analyze(buf, function (p) { if (!G.cancel) loading(t, 'Finding the beats… ' + Math.round(p * 100) + '%', 0.1 + p * 0.85); });
          if (G.cancel) return;
          META.set(key, an).catch(function () {});
        }
        var notes = chart(an, G.level);
        applog('beat', { uid: uid, level: G.level, bpm: an.bpm, notes: notes.length, dur: Math.round(buf.duration) });
        play(t, buf, notes, an);
      } catch (e) {
        if (G.cancel) return;
        lobby();
        toast(e && e.message ? 'Couldn’t start: ' + e.message : 'Couldn’t start this song');
      }
    }

    // ---------- the game ----------
    function play(t, buf, notes, an) {
      var el = overlay('play'), L = LEVELS[G.level];
      el.innerHTML = '<canvas class="bt-canvas"></canvas>' +
        '<div class="bt-hud"><div class="bt-score"><b id="btScore">0</b><small id="btAcc">100%</small></div><div class="bt-combo" id="btCombo"></div><span class="bt-hbtns"><button class="bt-pause tap" data-bact="rotate" aria-label="Rotate the screen">' + icon('rotate') + '</button><button class="bt-pause tap" data-bact="pause" aria-label="Pause">' + icon('pause') + '</button></span></div>' +
        '<div class="bt-prog"><i id="btProg"></i></div><div class="bt-count" id="btCount"></div>';
      var lowfx = document.documentElement.classList.contains('lowfx') || reduceMotion;
      var cv = $('.bt-canvas', el), g = cv.getContext('2d', { alpha: true }), dpr = Math.min(lowfx ? 1.25 : 2, window.devicePixelRatio || 1);
      var W = 0, Hh = 0, hitY = 0, laneW = 0;
      function size() { W = el.clientWidth; Hh = el.clientHeight; cv.width = W * dpr; cv.height = Hh * dpr; cv.style.width = W + 'px'; cv.style.height = Hh + 'px'; g.setTransform(dpr, 0, 0, dpr, 0, 0); var wide = W > Hh; hitY = Hh - (wide ? Math.max(64, Hh * 0.18) : Math.max(110, Hh * 0.17)); laneW = W / 4; grads = []; }
      size(); window.addEventListener('resize', size);
      var css = getComputedStyle(document.documentElement), C = { accent: css.getPropertyValue('--accent').trim() || '#ff375f', accent2: css.getPropertyValue('--accent2').trim() || '#bf5af2', text: css.getPropertyValue('--text').trim() || '#fff', bg: css.getPropertyValue('--bg').trim() || '#000' };
      var LANE_COL = [C.accent, '#ff9f0a', '#30d158', '#0a84ff'];
      var washi = isWashi();
      if (washi) LANE_COL = ['#b5452f', '#c8862b', '#5f8a4c', '#3c6e8f'];

      // audio graph: song -> low-pass (misses muffle) -> gain -> out
      var ctx = G.ctx, src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), gain = ctx.createGain(), master = ctx.createGain();
      src.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 20000; gain.gain.value = 1; master.gain.value = muted() ? 0 : 1;
      src.connect(lp); lp.connect(gain); gain.connect(master); master.connect(ctx.destination);
      var lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
      var lead = 2.2, t0 = ctx.currentTime + lead;
      if (ctx.state === 'suspended') ctx.resume();
      src.start(t0);
      var off = offsetMs() / 1000;
      function songTime() { return ctx.currentTime - t0 - lat - off; }

      var st = { score: 0, combo: 0, maxCombo: 0, counts: { perfect: 0, great: 0, good: 0, miss: 0 }, judged: 0, pts: 0, fx: [], pops: [], flash: [0, 0, 0, 0], muffled: false, ended: false, paused: false };
      G.game = { src: src, ctx: ctx, st: st, stop: function () { try { src.stop(); } catch (e) {} try { master.disconnect(); } catch (e) {} window.removeEventListener('resize', size); cancelAnimationFrame(raf); } };
      var lastNote = notes.length ? notes[notes.length - 1].t : buf.duration;

      function clear() { if (!st.muffled) return; st.muffled = false; var now = ctx.currentTime; lp.frequency.cancelScheduledValues(now); lp.frequency.setTargetAtTime(20000, now, 0.06); gain.gain.setTargetAtTime(1, now, 0.06); }
      function muffle() { st.muffled = true; var now = ctx.currentTime; lp.frequency.cancelScheduledValues(now); lp.frequency.setTargetAtTime(650, now, 0.04); gain.gain.setTargetAtTime(0.5, now, 0.05); }
      function chime(lane) {
        if (muted()) return;
        var o = ctx.createOscillator(), gg = ctx.createGain(), now = ctx.currentTime;
        o.type = 'sine'; o.frequency.value = [1046.5, 1174.7, 1318.5, 1568][lane];
        gg.gain.setValueAtTime(0.0001, now); gg.gain.exponentialRampToValueAtTime(0.06, now + 0.008); gg.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
        o.connect(gg); gg.connect(ctx.destination); o.start(now); o.stop(now + 0.14);
      }
      function judge(n, kind, lane) {
        n.j = kind; st.judged++;
        if (kind === 'miss') { st.counts.miss++; st.combo = 0; muffle(); st.pops.push({ text: 'Miss', lane: lane, at: performance.now(), col: '#8e8e93' }); }
        else {
          st.counts[kind]++; st.combo++; st.maxCombo = Math.max(st.maxCombo, st.combo);
          st.pts += kind === 'perfect' ? 1 : kind === 'great' ? 0.7 : 0.4;
          st.score += Math.round(POINTS[kind] * (1 + Math.min(1, st.combo / 50)));
          clear(); if (kind === 'perfect') chime(lane);
          st.pops.push({ text: kind === 'perfect' ? 'Perfect' : kind === 'great' ? 'Great' : 'Good', lane: lane, at: performance.now(), col: kind === 'perfect' ? C.accent : kind === 'great' ? '#30d158' : '#0a84ff' });
          for (var p = 0; p < (lowfx ? 0 : kind === 'perfect' ? 10 : 6); p++) st.fx.push({ x: lane * laneW + laneW / 2, y: hitY, vx: (Math.random() - 0.5) * 5, vy: -Math.random() * 5 - 1.5, life: 1, col: LANE_COL[lane] });
          if (navigator.vibrate && kind === 'perfect') { try { navigator.vibrate(6); } catch (e) {} }
        }
        $('#btScore', el).textContent = st.score.toLocaleString();
        $('#btAcc', el).textContent = Math.round(st.pts / Math.max(1, st.judged) * 100) + '%';
        var cb = $('#btCombo', el);
        if (st.combo >= 5) { cb.textContent = st.combo + ' combo'; cb.classList.remove('bump'); void cb.offsetWidth; cb.classList.add('bump'); } else cb.textContent = '';
      }
      function tap(lane) {
        if (st.paused || st.ended) return;
        st.flash[lane] = 1;
        var now = songTime(), best = null, bd = 9;
        for (var i = 0; i < notes.length; i++) { var n = notes[i]; if (n.j || n.lane !== lane) continue; var d = Math.abs(n.t - now); if (d < bd) { bd = d; best = n; } if (n.t - now > WIN.good) break; }
        if (best && bd <= WIN.good) judge(best, bd <= WIN.perfect ? 'perfect' : bd <= WIN.great ? 'great' : 'good', lane);
      }
      cv.addEventListener('pointerdown', function (e) { e.preventDefault(); if (e.clientY < 70) return; tap(Math.max(0, Math.min(3, Math.floor(e.clientX / laneW)))); }, { passive: false });
      el.onclick = function (e) { var a = e.target.closest('[data-bact]'); if (!a) return; if (a.dataset.bact === 'pause') pause(); else if (a.dataset.bact === 'rotate') Rotate.toggle(); };

      var raf = 0, grads = [], lineCol = hexA(washi ? '#2a211a' : '#fff', 0.08);
      function laneGrad(l) {
        if (!grads[l] || grads[l].h !== Hh) { var gr = g.createLinearGradient(0, 0, 0, Hh); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, hexA(LANE_COL[l], washi ? 0.12 : 0.16)); grads[l] = { h: Hh, g: gr }; }
        return grads[l].g;
      }
      function frame() {
        raf = requestAnimationFrame(frame);
        var now = songTime(), ap = L.approach, ink = washi ? '#2a211a' : '#fff';
        g.clearRect(0, 0, W, Hh);
        // lanes
        for (var l = 0; l < 4; l++) {
          var x = l * laneW;
          g.fillStyle = laneGrad(l); g.fillRect(x + 1, 0, laneW - 2, Hh);
          if (st.flash[l] > 0.05) { g.globalAlpha = st.flash[l] * 0.35; g.fillStyle = LANE_COL[l]; g.fillRect(x + 1, hitY - 80, laneW - 2, Hh - hitY + 80); g.globalAlpha = 1; }
          st.flash[l] *= 0.86;
          g.fillStyle = lineCol; g.fillRect(x, 0, 1, Hh);
        }
        // hit line + targets
        g.fillStyle = hexA(ink, 0.5); g.fillRect(0, hitY - 1, W, 2);
        for (l = 0; l < 4; l++) {
          g.beginPath(); g.arc(l * laneW + laneW / 2, hitY, Math.min(laneW * 0.34, 30) * (1 + st.flash[l] * 0.18), 0, Math.PI * 2);
          g.strokeStyle = hexA(LANE_COL[l], 0.55 + st.flash[l] * 0.45); g.lineWidth = 3; g.stroke();
        }
        // notes
        for (var i = 0; i < notes.length; i++) {
          var n = notes[i];
          if (n.j && n.j !== 'miss') continue;
          var dt = n.t - now;
          if (dt > ap) break;
          if (!n.j && dt < -WIN.good) { judge(n, 'miss', n.lane); continue; }
          if (dt < -0.35) continue;
          var y = hitY - (dt / ap) * (hitY + 40), cx = n.lane * laneW + laneW / 2, r = Math.min(laneW * 0.3, 26);
          g.globalAlpha = n.j === 'miss' ? 0.25 : 1;
          g.beginPath(); g.arc(cx, y, r, 0, Math.PI * 2);
          if (lowfx) { g.fillStyle = LANE_COL[n.lane]; g.fill(); }
          else {
            var ng = g.createRadialGradient(cx - r * 0.3, y - r * 0.3, 2, cx, y, r);
            ng.addColorStop(0, '#fff'); ng.addColorStop(0.35, LANE_COL[n.lane]); ng.addColorStop(1, hexA(LANE_COL[n.lane], 0.85));
            g.fillStyle = ng; g.fill();
            if (!washi) { g.shadowColor = LANE_COL[n.lane]; g.shadowBlur = 14; g.fill(); g.shadowBlur = 0; }
          }
          g.globalAlpha = 1;
        }
        // sparks
        st.fx = st.fx.filter(function (p) { p.x += p.vx; p.y += p.vy; p.vy += 0.18; p.life -= 0.035; if (p.life <= 0) return false; g.globalAlpha = p.life; g.fillStyle = p.col; g.fillRect(p.x, p.y, 3, 3); g.globalAlpha = 1; return true; });
        // judgement words
        var tn = performance.now();
        st.pops = st.pops.filter(function (p) { var a = (tn - p.at) / 600; if (a >= 1) return false; g.globalAlpha = 1 - a; g.fillStyle = p.col; g.font = '700 ' + (15 + (1 - a) * 4) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(p.text, p.lane * laneW + laneW / 2, hitY - 48 - a * 26); g.globalAlpha = 1; return true; });
        // countdown + progress
        var cd = $('#btCount', el);
        if (now < 0) { var c = Math.ceil(-now); cd.textContent = c > 0 && c <= 3 ? String(c) : ''; cd.classList.toggle('on', c > 0 && c <= 3); } else if (cd.textContent) { cd.textContent = ''; cd.classList.remove('on'); }
        $('#btProg', el).style.width = Math.max(0, Math.min(100, now / Math.max(1, lastNote) * 100)) + '%';
        if (!st.ended && (now > lastNote + 1.8 || now > buf.duration)) { st.ended = true; setTimeout(function () { results(t, st, notes.length); }, 600); }
      }
      raf = requestAnimationFrame(frame);
      G.mode = 'play';
    }
    function hexA(c, a) {
      c = String(c).trim();
      if (c[0] === '#') { var h = c.length === 4 ? c.slice(1).split('').map(function (x) { return x + x; }).join('') : c.slice(1, 7); var n = parseInt(h, 16); return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
      return c;
    }
    function pause() {
      var gm = G.game; if (!gm || gm.st.ended) return;
      gm.st.paused = true; gm.ctx.suspend();
      var el = G.el, p = document.createElement('div');
      p.className = 'bt-paused';
      p.innerHTML = '<div class="bt-pbox"><b>Paused</b><button class="btn block tap" data-bp="resume">' + icon('play') + ' Resume</button><button class="btn gray block tap" data-bp="restart">Restart</button><button class="btn plain block tap" data-bp="quit">Choose another song</button></div>';
      el.appendChild(p);
      p.onclick = function (e) {
        var b = e.target.closest('[data-bp]'); if (!b) return;
        p.remove();
        if (b.dataset.bp === 'resume') { gm.st.paused = false; gm.ctx.resume(); }
        else if (b.dataset.bp === 'restart') { stopGame(); if (sideways()) orient('landscape'); start(G.uid); }
        else lobby();
      };
    }
    function stopGame() { if (G.game) { G.game.stop(); G.game = null; } if (G.ctx && G.ctx.state === 'suspended') G.ctx.resume(); }

    function results(t, st, total) {
      stopGame();
      orient('auto');
      var acc = Math.round(st.pts / Math.max(1, total) * 1000) / 10;
      var grade = acc >= 95 ? 'S' : acc >= 88 ? 'A' : acc >= 75 ? 'B' : acc >= 60 ? 'C' : 'D';
      var b = bests(), prev = b[t.uid] && b[t.uid][G.level], isBest = st.score > 0 && (!prev || st.score > prev.score);
      if (isBest) { b[t.uid] = b[t.uid] || {}; b[t.uid][G.level] = { score: st.score, grade: grade, acc: acc, at: Date.now() }; try { localStorage.setItem('oni_beat_best', JSON.stringify(b)); } catch (e) {} }
      applog('beat', { uid: t.uid, level: G.level, score: st.score, acc: acc, combo: st.maxCombo });
      var el = overlay('results');
      el.innerHTML = '<div class="bt-res"><div class="bt-grade g-' + grade + '">' + grade + '</div>' +
        (isBest && prev ? '<div class="bt-new">New best!</div>' : '') +
        '<b class="bt-rtitle">' + esc(t.title) + '</b><span class="bt-rlevel">' + LEVELS[G.level].label + '</span>' +
        '<div class="bt-rscore" data-to="' + st.score + '">0</div>' +
        '<div class="bt-stats"><div><b>' + acc + '%</b><span>Accuracy</span></div><div><b>' + st.maxCombo + '</b><span>Best combo</span></div></div>' +
        '<div class="bt-counts"><span class="c-p">Perfect <b>' + st.counts.perfect + '</b></span><span class="c-g">Great <b>' + st.counts.great + '</b></span><span class="c-o">Good <b>' + st.counts.good + '</b></span><span class="c-m">Miss <b>' + st.counts.miss + '</b></span></div>' +
        '<button class="btn block tap" data-br="again">Play again</button><button class="btn gray block tap" data-br="lobby">Choose another song</button><button class="btn plain block tap" data-br="close">Close</button></div>';
      // count the score up
      var sEl = $('.bt-rscore', el), to = st.score, t0 = performance.now();
      (function up() { var a = Math.min(1, (performance.now() - t0) / 900); sEl.textContent = Math.round(to * (1 - Math.pow(1 - a, 3))).toLocaleString(); if (a < 1 && sEl.isConnected) requestAnimationFrame(up); })();
      if (grade === 'S' || grade === 'A') haptic();
      el.onclick = function (e) { var b2 = e.target.closest('[data-br]'); if (!b2) return; if (b2.dataset.br === 'again') { if (sideways()) orient('landscape'); start(t.uid); } else if (b2.dataset.br === 'lobby') lobby(); else close(); };
    }

    // ---------- timing calibration: tap along with 8 clicks ----------
    function calibrate() {
      stopGame();
      var el = overlay('cal'), ctx = G.ctx || (G.ctx = new (window.AudioContext || window.webkitAudioContext)());
      if (ctx.state === 'suspended') ctx.resume();
      el.innerHTML = '<div class="bt-calbox"><b>Tap with the clicks</b><p>Tap the circle every time you hear a click. Use the earphones or speaker you play with.</p><button class="bt-calpad tap" id="calPad"><span id="calN">8</span></button><span class="bt-calres" id="calRes"></span><button class="btn plain tap" data-bact="back">Back</button></div>';
      var interval = 0.6, n = 8, t0 = ctx.currentTime + 1.2, clicks = [], taps = [];
      for (var i = 0; i < n; i++) {
        var at = t0 + i * interval; clicks.push(at);
        if (!muted()) { var o = ctx.createOscillator(), gg = ctx.createGain(); o.frequency.value = i % 4 ? 880 : 1320; gg.gain.setValueAtTime(0.0001, at); gg.gain.exponentialRampToValueAtTime(0.3, at + 0.005); gg.gain.exponentialRampToValueAtTime(0.0001, at + 0.08); o.connect(gg); gg.connect(ctx.destination); o.start(at); o.stop(at + 0.1); }
      }
      var lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
      var pad = $('#calPad', el), left = n;
      pad.addEventListener('pointerdown', function (e) {
        e.preventDefault(); if (left <= 0) return;
        var now = ctx.currentTime - lat;
        var near = clicks.reduce(function (a, c) { return Math.abs(c - now) < Math.abs(a - now) ? c : a; }, clicks[0]);
        if (Math.abs(near - now) < 0.3) taps.push((now - near) * 1000);
        left--; $('#calN', el).textContent = left; pad.classList.remove('hit'); void pad.offsetWidth; pad.classList.add('hit');
        if (left <= 0) {
          var s = taps.slice().sort(function (a, b) { return a - b; }), med = s.length ? s[Math.floor(s.length / 2)] : 0;
          var val = Math.max(-250, Math.min(350, Math.round(med)));
          if (s.length >= 5) { localStorage.setItem('oni_beat_offset', String(val)); $('#calRes', el).textContent = 'Saved: ' + (val >= 0 ? '+' : '') + val + ' ms. Your taps will be timed with this.'; }
          else $('#calRes', el).textContent = 'Not enough taps landed near the clicks. Try again.';
        }
      });
      el.onclick = function (e) { if (e.target.closest('[data-bact="back"]')) lobby(); };
    }

    function open(uid) { lobby(uid); }
    function close() {
      stopGame(); G.cancel = true;
      if (!G.el) return;
      orient('auto');
      var el = G.el; G.el = null; G.mode = null;
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 320);
    }
    function back() {
      if (G.mode === 'play' && G.game && !G.game.st.ended) { if (!G.game.st.paused) pause(); return; }
      if (G.mode === 'lobby' || !G.mode) close(); else lobby();
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden && G.game && !G.game.st.paused && !G.game.st.ended) pause(); });
    return { open: open, close: close, back: back, isOpen: function () { return !!G.el; }, _analyze: analyze, _chart: chart };
  })();

  // ========================================================================
  // ONI Studio: play a real sampled grand piano and drums, record takes on
  // top of each other (the others play while you record), and keep songs on
  // the phone. Recordings are notes, not audio, so they stay perfect quality.
  // ========================================================================
  var Studio = (function () {
    var SAMPLE_CACHE = 'oni-app-studio';
    var PIANO_FILES = (function () { var a = []; for (var o = 0; o <= 7; o++) ['A', 'C', 'Ds', 'Fs'].forEach(function (s) { var n = s + o; if (!/^(C0|Ds0|Fs0)$/.test(n)) a.push(n); }); a.push('C8'); return a; })();
    var PC = { C: 0, Ds: 3, Fs: 6, A: 9 };
    function fileMidi(f) { var m = /^([A-Z]s?)(\d)$/.exec(f); return 12 * (+m[2] + 1) + PC[m[1]]; }
    var NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    var DRUMS = [
      { id: 'kick', label: 'Kick', col: '#ff375f' }, { id: 'snare', label: 'Snare', col: '#ff9f0a' }, { id: 'hat', label: 'Hi-hat', col: '#30d158' }, { id: 'open', label: 'Open hat', col: '#64d2ff' },
      { id: 'clap', label: 'Clap', col: '#bf5af2' }, { id: 'tomlo', label: 'Low tom', col: '#5e5ce6' }, { id: 'tomhi', label: 'High tom', col: '#0a84ff' }, { id: 'crash', label: 'Crash', col: '#ffd60a' },
    ];
    var X = { el: null, ctx: null, master: null, piano: {}, pianoReady: false, loading: null, noise: null,
      proj: null, inst: 'piano', octave: 4, sustain: false, held: {}, sustained: [], metro: true,
      rec: null, play: null, voices: [] };
    function muted() { return !!window.__oniMuteGames; }

    // ---------- audio ----------
    function audioCtx() {
      if (!X.ctx) {
        X.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
        X.master = X.ctx.createGain(); X.master.gain.value = muted() ? 0 : 0.9;
        var comp = X.ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4;
        X.master.connect(comp); comp.connect(X.ctx.destination);
      }
      if (X.ctx.state === 'suspended') X.ctx.resume();
      return X.ctx;
    }
    async function loadPiano(onProgress) {
      if (X.pianoReady) return;
      if (X.loading) return X.loading;
      X.loading = (async function () {
        var ctx = audioCtx(), cache = null, done = 0;
        try { cache = await caches.open(SAMPLE_CACHE); } catch (e) {}
        await Promise.all(PIANO_FILES.map(async function (f) {
          var url = '/app/studio/piano/' + f + '.mp3', res = cache && await cache.match(url);
          if (!res) { res = await fetch(url); if (!res.ok) throw new Error('Couldn’t load the piano (' + res.status + ')'); if (cache) cache.put(url, res.clone()).catch(function () {}); }
          X.piano[fileMidi(f)] = await ctx.decodeAudioData(await res.arrayBuffer());
          done++; onProgress && onProgress(done / PIANO_FILES.length);
        }));
        X.pianoReady = true;
      })();
      try { await X.loading; } finally { X.loading = null; }
    }
    function nearestSample(midi) {
      var best = null, bd = 99;
      Object.keys(X.piano).forEach(function (k) { var d = Math.abs(+k - midi); if (d < bd) { bd = d; best = +k; } });
      return best;
    }
    function pianoOn(midi, vel, when, dest) {
      var ctx = audioCtx(), s = nearestSample(midi); if (s === null) return null;
      var src = ctx.createBufferSource(), g = ctx.createGain(), t = when || ctx.currentTime;
      src.buffer = X.piano[s]; src.playbackRate.value = Math.pow(2, (midi - s) / 12);
      var v = 0.25 + 0.75 * (vel || 0.8);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004);
      src.connect(g); g.connect(dest || X.master); src.start(t);
      return { src: src, g: g, v: v };
    }
    function pianoOff(voice, when) {
      if (!voice) return;
      var t = Math.max(when || 0, X.ctx.currentTime);
      try { voice.g.gain.cancelScheduledValues(t); voice.g.gain.setValueAtTime(voice.g.gain.value || voice.v, t); voice.g.gain.setTargetAtTime(0, t, 0.12); voice.src.stop(t + 1); } catch (e) {}
    }
    function noiseBuf() {
      if (X.noise) return X.noise;
      var ctx = audioCtx(), b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return (X.noise = b);
    }
    // Drum kit synthesised in the app (no samples)
    function drum(id, vel, when, dest) {
      var ctx = audioCtx(), t = when || ctx.currentTime, out = dest || X.master, v = 0.35 + 0.65 * (vel || 0.9);
      function env(node, peak, attack, decay) { var g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak * v, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay); node.connect(g); g.connect(out); return g; }
      function noise(dur, type, freq, q) { var n = ctx.createBufferSource(); n.buffer = noiseBuf(); var f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; n.connect(f); n.start(t); n.stop(t + dur); return f; }
      function tone(type, f0, f1, dur) { var o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); o.start(t); o.stop(t + dur + 0.05); return o; }
      if (id === 'kick') { env(tone('sine', 150, 42, 0.45), 1.2, 0.003, 0.45); env(noise(0.02, 'lowpass', 3000), 0.3, 0.001, 0.02); }
      else if (id === 'snare') { env(noise(0.25, 'highpass', 1400), 0.8, 0.002, 0.2); env(tone('triangle', 240, 160, 0.12), 0.6, 0.002, 0.12); }
      else if (id === 'hat') env(noise(0.06, 'highpass', 7000), 0.45, 0.001, 0.05);
      else if (id === 'open') env(noise(0.4, 'highpass', 6500), 0.4, 0.002, 0.38);
      else if (id === 'clap') { [0, 0.012, 0.024].forEach(function (d) { var tt = t + d, n = ctx.createBufferSource(); n.buffer = noiseBuf(); var f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 0.8; var g = ctx.createGain(); g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(0.7 * v, tt + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, tt + (d === 0.024 ? 0.18 : 0.02)); n.connect(f); f.connect(g); g.connect(out); n.start(tt); n.stop(tt + 0.2); }); }
      else if (id === 'tomlo') env(tone('sine', 140, 80, 0.4), 0.9, 0.003, 0.38);
      else if (id === 'tomhi') env(tone('sine', 230, 140, 0.3), 0.85, 0.003, 0.28);
      else if (id === 'crash') { env(noise(1.6, 'highpass', 4500), 0.5, 0.002, 1.5); env(noise(1.2, 'bandpass', 9000, 0.6), 0.25, 0.002, 1.1); }
    }
    function click(when, accent) {
      var ctx = audioCtx(), o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = accent ? 1500 : 1000;
      g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, when + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      o.connect(g); g.connect(X.master); o.start(when); o.stop(when + 0.06);
    }

    // ---------- projects (kept on the phone) ----------
    async function projects() { return (await META.get('studio:projects')) || []; }
    async function saveProject(p) {
      p.updated = Date.now();
      var all = await projects(), i = all.findIndex(function (x) { return x.id === p.id; });
      if (i >= 0) all[i] = p; else all.unshift(p);
      await META.set('studio:projects', all);
    }
    async function deleteProject(id) { await META.set('studio:projects', (await projects()).filter(function (x) { return x.id !== id; })); }
    function trackLen(tr) { return tr.notes.reduce(function (m, n) { return Math.max(m, n.t + (n.d || 0.3)); }, 0); }
    function projLen(p) { return p.tracks.filter(function (t) { return !t.mute; }).reduce(function (m, t) { return Math.max(m, trackLen(t)); }, 0); }
    function fmtT(s) { s = Math.max(0, s); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }

    // ---------- screens ----------
    function overlay(screen) {
      if (!X.el) { X.el = document.createElement('div'); X.el.className = 'studio'; root.appendChild(X.el); requestAnimationFrame(function () { X.el.classList.add('show'); }); }
      X.el.setAttribute('data-screen', screen);
      return X.el;
    }
    async function home() {
      stopAll();
      if (X.el && X.el.getAttribute('data-screen') === 'editor') Rotate.set('auto');
      var el = overlay('home'), list = await projects();
      if (Player.current && !audio.paused) audio.pause();
      el.innerHTML = '<div class="st-top"><button class="bt-x tap" data-sa="close" aria-label="Close">' + icon('x') + '</button><div class="bt-logo"><span class="bt-glyph st-glyph">' + icon('piano') + '</span><div><b>ONI Studio</b><small>Play, record and layer your own music</small></div></div></div>' +
        '<button class="st-new tap" data-sa="new"><span>' + icon('plus') + '</span><b>New song</b><small>Piano and drums, recorded in layers</small></button>' +
        (list.length ? '<div class="st-h">Your songs</div>' : '') +
        '<div class="st-projects">' + list.map(function (p, i) {
          return '<button class="st-proj tap" data-sp="' + p.id + '" style="--i:' + Math.min(i, 12) + '"><span class="st-pic">' + icon('music') + '</span><span class="bt-meta"><b>' + esc(p.name) + '</b><small>' + p.tracks.length + ' track' + (p.tracks.length === 1 ? '' : 's') + ' · ' + fmtT(projLen(p)) + ' · ' + p.bpm + ' BPM</small></span>' + icon('right', 'chev') + '</button>';
        }).join('') + '</div>' +
        '<p class="st-credit">Piano: Salamander Grand Piano by Alexander Holm (CC-BY 3.0)</p>';
      el.onclick = async function (e) {
        var a = e.target.closest('[data-sa]'), pr = e.target.closest('[data-sp]');
        if (a && a.dataset.sa === 'close') { close(); return; }
        if (a && a.dataset.sa === 'new') { haptic(); var n = (await projects()).length + 1; editor({ id: 'p' + Date.now().toString(36), name: 'My song ' + n, bpm: 100, tracks: [], created: Date.now() }); return; }
        if (pr) { haptic(); var p = (await projects()).filter(function (x) { return x.id === pr.dataset.sp; })[0]; if (p) editor(p); }
      };
    }

    function editor(p) {
      stopAll();
      X.proj = p;
      var el = overlay('editor');
      el.innerHTML =
        '<div class="st-bar"><button class="bt-x tap" data-ea="back" aria-label="Back">' + icon('down') + '</button>' +
          '<button class="st-name tap" data-ea="rename"><b id="stName">' + esc(p.name) + '</b><small>tap to rename</small></button>' +
          '<button class="st-more tap" data-ea="rotate" aria-label="Rotate the screen">' + icon('rotate') + '</button>' +
          '<button class="st-more tap" data-ea="more" aria-label="More">' + icon('more') + '</button></div>' +
        '<div class="st-transport">' +
          '<div class="st-tempo"><button class="tap" data-ea="bpm-">−</button><span><b id="stBpm">' + p.bpm + '</b><small>BPM</small></span><button class="tap" data-ea="bpm+">+</button></div>' +
          '<button class="st-metro tap' + (X.metro ? ' on' : '') + '" data-ea="metro" aria-label="Metronome">' + icon('wave') + '</button>' +
          '<span class="st-time" id="stTime">0:00</span>' +
          '<button class="st-play tap" data-ea="play" aria-label="Play">' + icon('play') + '</button>' +
          '<button class="st-rec tap" data-ea="rec" aria-label="Record"><i></i></button>' +
        '</div>' +
        '<div class="st-tracks" id="stTracks"></div>' +
        '<div class="st-inst-tabs"><button class="tap' + (X.inst === 'piano' ? ' on' : '') + '" data-inst="piano">' + icon('piano') + ' Piano</button><button class="tap' + (X.inst === 'drums' ? ' on' : '') + '" data-inst="drums">' + icon('game') + ' Drums</button></div>' +
        '<div class="st-inst" id="stInst"></div>' +
        '<div class="st-count" id="stCount"></div>';
      paintTracks(); paintInst();
      el.onclick = function (e) {
        var a = e.target.closest('[data-ea]'), it = e.target.closest('[data-inst]'), tr = e.target.closest('[data-tr]');
        if (it) { if (X.rec) return; X.inst = it.dataset.inst; $$('[data-inst]', el).forEach(function (b) { b.classList.toggle('on', b === it); }); paintInst(); return; }
        if (tr) { trackAction(tr.dataset.tr, tr.dataset.tid); return; }
        if (!a) return;
        var k = a.dataset.ea;
        if (k === 'back') { if (X.rec) stopRec(); home(); }
        else if (k === 'rename') renameSheet();
        else if (k === 'more') moreSheet();
        else if (k === 'rotate') Rotate.toggle();
        else if (k === 'bpm-' || k === 'bpm+') { if (X.rec || X.play) return; p.bpm = Math.max(50, Math.min(200, p.bpm + (k === 'bpm+' ? 5 : -5))); $('#stBpm', el).textContent = p.bpm; saveProject(p); }
        else if (k === 'metro') { X.metro = !X.metro; a.classList.toggle('on', X.metro); toast(X.metro ? 'Metronome on while recording' : 'Metronome off'); }
        else if (k === 'play') { if (X.play || X.rec) stopAll(); else playAll(); }
        else if (k === 'rec') { if (X.rec) stopRec(); else startRec(); }
      };
    }
    function paintTracks() {
      var p = X.proj, box = $('#stTracks'); if (!box) return;
      if (!p.tracks.length) { box.innerHTML = '<div class="st-empty">' + icon('mic') + '<b>No tracks yet</b>Pick an instrument below and press <i class="st-dot"></i> to record. Each recording becomes a layer; record more on top while the others play.</div>'; return; }
      box.innerHTML = p.tracks.map(function (t, i) {
        return '<div class="st-track' + (t.mute ? ' muted' : '') + '" style="--i:' + i + '"><span class="st-ticon ' + t.inst + '">' + icon(t.inst === 'drums' ? 'game' : 'piano') + '</span>' +
          '<span class="bt-meta"><b>' + esc(t.name) + '</b><small>' + t.notes.length + ' notes · ' + fmtT(trackLen(t)) + '</small></span>' +
          '<input type="range" class="st-vol" min="0" max="100" value="' + Math.round((t.vol == null ? 1 : t.vol) * 100) + '" data-vol="' + t.id + '" aria-label="Volume">' +
          '<button class="st-mute tap" data-tr="mute" data-tid="' + t.id + '" aria-label="Mute">' + (t.mute ? 'M' : icon('wave')) + '</button>' +
          '<button class="st-del tap" data-tr="del" data-tid="' + t.id + '" aria-label="Delete">' + icon('trash') + '</button></div>';
      }).join('');
      $$('[data-vol]', box).forEach(function (r) { r.oninput = function () { var t = p.tracks.filter(function (x) { return x.id === r.dataset.vol; })[0]; if (t) { t.vol = r.value / 100; clearTimeout(r._t); r._t = setTimeout(function () { saveProject(p); }, 400); } }; });
    }
    function trackAction(kind, id) {
      var p = X.proj, t = p.tracks.filter(function (x) { return x.id === id; })[0]; if (!t || X.rec) return;
      if (kind === 'mute') { t.mute = !t.mute; haptic(); saveProject(p); paintTracks(); }
      else if (kind === 'del') {
        var b = document.querySelector('[data-tr="del"][data-tid="' + id + '"]');
        if (!b.classList.contains('sure')) { b.classList.add('sure'); b.innerHTML = 'Delete?'; setTimeout(function () { if (b.isConnected) { b.classList.remove('sure'); b.innerHTML = icon('trash'); } }, 2500); return; }
        p.tracks = p.tracks.filter(function (x) { return x !== t; }); saveProject(p); paintTracks(); toast('Track deleted');
      }
    }
    function renameSheet() {
      var p = X.proj;
      var sh = openSheet('<h3>Name your song</h3><div class="search" style="margin:8px 0 14px"><input id="stRn" maxlength="60" value="' + esc(p.name) + '" autocomplete="off"></div><button class="btn block tap" id="stRnGo">Save</button>');
      var go = function () { var v = $('#stRn', sh).value.trim(); if (v) { p.name = v; saveProject(p); var n = $('#stName'); if (n) n.textContent = v; } closeSheet(); };
      $('#stRnGo', sh).onclick = go; $('#stRn', sh).onkeydown = function (e) { if (e.key === 'Enter') go(); };
      setTimeout(function () { var i = $('#stRn', sh); if (i) { i.focus(); i.select(); } }, 350);
    }
    function moreSheet() {
      var p = X.proj;
      var sh = openSheet('<h3>' + esc(p.name) + '</h3><div class="group" style="margin:0">' +
        '<button class="row tap-row" data-mo="dup"><span class="ic-box" style="background:var(--blue)">' + icon('plus') + '</span><span class="label">Make a copy</span></button>' +
        '<button class="row tap-row" data-mo="del"><span class="ic-box" style="background:var(--red)">' + icon('trash') + '</span><span class="label">Delete this song</span></button></div>' +
        '<p class="hint" style="margin-top:12px">Coming next: more instruments, editing the timeline and saving the mix as an audio file.</p>');
      sh.onclick = async function (e) {
        var b = e.target.closest('[data-mo]'); if (!b) return;
        if (b.dataset.mo === 'dup') { var c = JSON.parse(JSON.stringify(p)); c.id = 'p' + Date.now().toString(36); c.name = p.name + ' (copy)'; await saveProject(c); closeSheet(); toast('Copy made'); }
        else { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.querySelector('.label').textContent = 'Tap again to delete'; return; } await deleteProject(p.id); closeSheet(); home(); toast('Song deleted'); }
      };
    }

    // ---------- instruments on screen ----------
    function paintInst() {
      var box = $('#stInst'); if (!box) return;
      if (X.inst === 'drums') {
        box.innerHTML = '<div class="st-pads">' + DRUMS.map(function (d, i) { return '<button class="st-pad" data-pad="' + d.id + '" style="--c:' + d.col + ';--i:' + i + '"><span>' + d.label + '</span></button>'; }).join('') + '</div>';
        $$('[data-pad]', box).forEach(function (b) {
          b.addEventListener('pointerdown', function (e) {
            e.preventDefault();
            var r = b.getBoundingClientRect(), vel = 0.55 + 0.45 * (1 - Math.min(1, Math.abs((e.clientY - r.top) / r.height - 0.5) * 2)); // harder in the middle
            drum(b.dataset.pad, vel); capture({ n: b.dataset.pad, v: +vel.toFixed(2), drum: true });
            b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
            if (navigator.vibrate) try { navigator.vibrate(4); } catch (er) {}
          });
        });
        return;
      }
      if (!X.pianoReady) {
        box.innerHTML = '<div class="st-loading"><span class="spin-sm"></span> Loading the grand piano… <b id="stPl">0%</b></div>';
        loadPiano(function (f) { var e = $('#stPl'); if (e) e.textContent = Math.round(f * 100) + '%'; }).then(paintInst).catch(function (e) { box.innerHTML = '<div class="st-loading err">' + esc(e.message || 'Couldn’t load the piano') + '<button class="btn gray tap" id="stPr" style="margin-top:10px;height:36px">Try again</button></div>'; var r = $('#stPr'); if (r) r.onclick = paintInst; });
        return;
      }
      var wide = innerWidth > innerHeight, span = wide ? 3 : 2;
      if (X.octave + span > 7) X.octave = 7 - span;
      var lo = 12 * (X.octave + 1), hi = lo + 12 * span, keys = '', blacks = '', wi = 0;
      X.span = span;
      for (var m = lo; m <= hi; m++) {
        var pc = m % 12, black = [1, 3, 6, 8, 10].indexOf(pc) !== -1;
        if (black) blacks += '<div class="st-bk" data-key="' + m + '" style="left:calc(' + wi + ' * var(--kw) - var(--bw) / 2)"></div>';
        else { keys += '<div class="st-wk" data-key="' + m + '">' + (pc === 0 ? '<span>C' + (Math.floor(m / 12) - 1) + '</span>' : '') + '</div>'; wi++; }
      }
      box.innerHTML = '<div class="st-pctl"><button class="tap" data-oct="-1">' + icon('prev') + '</button><span>C' + X.octave + ' – C' + (X.octave + span) + '</span><button class="tap" data-oct="1">' + icon('next') + '</button>' +
        '<button class="st-sus tap' + (X.sustain ? ' on' : '') + '" data-sus="1">Sustain</button></div>' +
        '<div class="st-kbd" id="stKbd" style="--whites:' + wi + '"><div class="st-keys">' + keys + blacks + '</div></div>';
      var kbd = $('#stKbd', box);
      bindKeys(kbd);
      $$('[data-oct]', box).forEach(function (b) { b.onclick = function () { X.octave = Math.max(1, Math.min(7 - (X.span || 2), X.octave + (+b.dataset.oct))); paintInst(); }; });
      $('[data-sus]', box).onclick = function () { X.sustain = !X.sustain; this.classList.toggle('on', X.sustain); if (!X.sustain) releaseSustained(); };
    }
    function bindKeys(kbd) {
      var active = {}; // pointerId -> midi
      function keyAt(x, y) { var el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('[data-key]') : null; }
      function down(id, k, e) {
        if (!k) return;
        var m = +k.dataset.key; active[id] = m;
        var r = k.getBoundingClientRect(), vel = 0.45 + 0.55 * Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)); // lower on the key = louder
        if (X.held[m]) pianoOff(X.held[m]);
        X.held[m] = pianoOn(m, vel); X.held[m].start = noteClock(); X.held[m].vel = vel;
        k.classList.add('down');
      }
      function up(id) {
        var m = active[id]; if (m == null) return; delete active[id];
        var k = kbd.querySelector('[data-key="' + m + '"]'); if (k) k.classList.remove('down');
        var v = X.held[m]; if (!v) return; delete X.held[m];
        if (X.rec && v.start != null) capture({ n: m, v: +v.vel.toFixed(2), t: v.start, d: Math.max(0.05, noteClock() - v.start) });
        if (X.sustain) X.sustained.push(v); else pianoOff(v);
      }
      kbd.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); kbd.setPointerCapture && kbd.setPointerCapture(e.pointerId); down(e.pointerId, e.target.closest('[data-key]'), e); });
      // slide across the keys (glissando)
      kbd.addEventListener('pointermove', function (e) {
        if (active[e.pointerId] == null) return;
        var k = keyAt(e.clientX, e.clientY); if (!k || +k.dataset.key === active[e.pointerId]) return;
        up(e.pointerId); down(e.pointerId, k, e);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { kbd.addEventListener(ev, function (e) { up(e.pointerId); }); });
    }
    function releaseSustained() { X.sustained.forEach(function (v) { pianoOff(v); }); X.sustained = []; }

    // ---------- recording ----------
    function noteClock() { return X.rec && X.rec.started ? X.ctx.currentTime - X.rec.t0 : null; }
    function capture(n) {
      if (!X.rec || !X.rec.started) return;
      if (n.drum) X.rec.notes.push({ t: +(X.ctx.currentTime - X.rec.t0).toFixed(3), n: n.n, v: n.v });
      else if (n.t != null) X.rec.notes.push({ t: +n.t.toFixed(3), d: +n.d.toFixed(3), n: n.n, v: n.v });
    }
    function startRec() {
      var ctx = audioCtx(), p = X.proj;
      if (X.inst === 'piano' && !X.pianoReady) { toast('The piano is still loading'); return; }
      stopAll();
      var beat = 60 / p.bpm, countIn = X.metro ? 4 : 0, t0 = ctx.currentTime + 0.15 + countIn * beat;
      X.rec = { inst: X.inst, t0: t0, notes: [], started: false };
      var el = X.el; el.classList.add('recording');
      for (var i = 0; i < countIn; i++) click(ctx.currentTime + 0.15 + i * beat, i === 0);
      // count-in numbers, then the other tracks start with the recording
      var cEl = $('#stCount', el);
      if (countIn) { var shown = countIn; cEl.textContent = shown; cEl.classList.add('on'); }
      X.rec.tick = setInterval(function () {
        var now = ctx.currentTime;
        if (!X.rec.started) {
          var left = Math.ceil((X.rec.t0 - now) / beat);
          if (cEl) { if (left > 0) { cEl.textContent = left; cEl.classList.add('on'); } else { cEl.textContent = ''; cEl.classList.remove('on'); } }
          if (now >= X.rec.t0 - 0.02) { X.rec.started = true; haptic(); }
        }
        var tEl = $('#stTime'); if (tEl) tEl.textContent = X.rec.started ? fmtT(now - X.rec.t0) : '−' + Math.max(0, X.rec.t0 - now).toFixed(1);
      }, 50);
      schedulePlayback(t0, true);
      if (X.metro) metronome(t0, beat);
    }
    function metronome(t0, beat) {
      var next = 0;
      X.metroT = setInterval(function () {
        if (!X.ctx) return;
        var ahead = X.ctx.currentTime + 0.12;
        while (t0 + next * beat < ahead) { var at = t0 + next * beat; if (at >= X.ctx.currentTime - 0.01) click(at, next % 4 === 0); next++; }
      }, 25);
    }
    function stopRec() {
      var r = X.rec; if (!r) return;
      clearInterval(r.tick); clearInterval(X.metroT); X.rec = null;
      Object.keys(X.held).forEach(function (m) { var v = X.held[m]; if (v && v.start != null && r.started) r.notes.push({ t: +v.start.toFixed(3), d: +Math.max(0.05, X.ctx.currentTime - r.t0 - v.start).toFixed(3), n: +m, v: +v.vel.toFixed(2) }); });
      stopPlayback();
      X.el && X.el.classList.remove('recording');
      var cEl = $('#stCount'); if (cEl) { cEl.textContent = ''; cEl.classList.remove('on'); }
      if (!r.notes.length) { toast('Nothing was recorded'); return; }
      var p = X.proj, same = p.tracks.filter(function (t) { return t.inst === r.inst; }).length + 1;
      r.notes.sort(function (a, b) { return a.t - b.t; });
      p.tracks.push({ id: 't' + Date.now().toString(36), name: (r.inst === 'drums' ? 'Drums ' : 'Piano ') + same, inst: r.inst, notes: r.notes, vol: 1, mute: false });
      saveProject(p); paintTracks(); haptic();
      toast('Recorded ' + r.notes.length + ' notes. Record another layer on top');
      applog('studio', { op: 'record', inst: r.inst, notes: r.notes.length });
    }

    // ---------- playback (all unmuted tracks) ----------
    function schedulePlayback(t0, withRec) {
      var ctx = audioCtx(), p = X.proj, events = [];
      p.tracks.forEach(function (tr) {
        if (tr.mute || !tr.notes.length) return;
        var g = ctx.createGain(); g.gain.value = tr.vol == null ? 1 : tr.vol; g.connect(X.master);
        tr.notes.forEach(function (n) { events.push({ at: t0 + n.t, n: n, tr: tr, g: g }); });
      });
      events.sort(function (a, b) { return a.at - b.at; });
      var i = 0, len = withRec ? Infinity : projLen(p);
      X.play = { t0: t0, voices: [], timer: null, len: len };
      if (!withRec && !events.length) { X.play = null; toast('Record something first'); return; }
      X.play.timer = setInterval(function () {
        var now = ctx.currentTime, ahead = now + 0.15;
        while (i < events.length && events[i].at < ahead) {
          var e = events[i++];
          if (e.at < now - 0.05) continue;
          if (e.tr.inst === 'drums') drum(e.n.n, e.n.v, e.at, e.g);
          else { var v = pianoOn(e.n.n, e.n.v, e.at, e.g); if (v) { pianoOff(v, e.at + (e.n.d || 0.3)); X.play.voices.push(v); } }
        }
        if (!withRec) {
          var tEl = $('#stTime'); if (tEl) tEl.textContent = fmtT(now - t0);
          if (now > t0 + len + 1.2) stopAll();
        }
      }, 25);
      if (!withRec) { var pb = X.el && $('.st-play', X.el); if (pb) { pb.innerHTML = icon('pause'); pb.classList.add('on'); } }
    }
    function playAll() {
      if (X.proj.tracks.some(function (t) { return t.inst === 'piano' && !t.mute; }) && !X.pianoReady) { toast('Loading the piano…'); loadPiano().then(playAll).catch(function () {}); return; }
      schedulePlayback(audioCtx().currentTime + 0.1, false);
    }
    function stopPlayback() {
      if (!X.play) return;
      clearInterval(X.play.timer);
      X.play.voices.forEach(function (v) { pianoOff(v); });
      X.play = null;
      var pb = X.el && $('.st-play', X.el); if (pb) { pb.innerHTML = icon('play'); pb.classList.remove('on'); }
    }
    function stopAll() { if (X.rec) stopRec(); stopPlayback(); releaseSustained(); }

    // the instrument follows rotation (3 octaves sideways, 2 upright)
    var lastWide = null;
    window.addEventListener('resize', function () {
      if (!X.el || X.el.getAttribute('data-screen') !== 'editor') return;
      var wide = innerWidth > innerHeight;
      if (wide !== lastWide) { lastWide = wide; if (!X.rec && !Object.keys(X.held).length) paintInst(); }
    });
    function open() { home(); }
    function close() {
      stopAll();
      if (!X.el) return;
      Rotate.set('auto');
      var el = X.el; X.el = null;
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 320);
    }
    function back() {
      if (X.rec) { stopRec(); return; }
      if (X.play) { stopAll(); return; }
      if (X.el && X.el.getAttribute('data-screen') === 'editor') home(); else close();
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) stopAll(); });
    return { open: open, close: close, back: back, isOpen: function () { return !!X.el; } };
  })();

  async function boot() {
    checkCompat();
    tuneEffects();
    if (!window.indexedDB || !window.caches) {
      root.innerHTML = '<div class="empty" style="padding-top:30vh"><b>This browser can’t run the app</b>Open it in Chrome or Safari.</div>';
      return;
    }
    if (!window.isSecureContext) {
      root.innerHTML = '<div class="empty" style="padding-top:25vh">' + icon('alert') + '<b>Open the app over HTTPS</b>The offline app needs a secure (https://) link. Ask the hub owner for the https address.</div>';
      return;
    }
    var swReady = registerSW();
    // Android app: opening the app always gives the newest screens. If an update
    // is waiting (or the hub has one), it's switched in behind the splash first.
    // Android app and Lite alike: switch in a waiting update before anything loads
    if (await freshStart(swReady)) return;
    var qs = new URLSearchParams(location.search);
    var linkCode = qs.get('code');
    if (linkCode) { try { localStorage.setItem('oni_pending_pair', JSON.stringify({ code: linkCode, exp: Date.now() + 30 * 60 * 1000 })); } catch (e) {} }
    if (!isStandalone() && !sessionStorage.getItem('oni_browser_ok')) { screenInstall(linkCode); return; }
    installGateOpen = false;
    try {
      S.token = await META.get('token');
      S.device = await META.get('device');
      S.prefs = await META.get('prefs');
      S.setupDone = !!(await META.get('setupDone'));
      S.linkCode = (await META.get('linkCode')) || null;
      S.linkRegistered = !!(await META.get('linkRegistered'));
      Player.recent = (await META.get('recent')) || [];
      S.extractions = (await META.get('extractions')) || [];
      S.playlists = (await META.get('playlists')) || [];
      REC.graph = (await META.get('recGraph')) || {};
      REC.log = (await META.get('listenLog')) || [];
      var ap = await META.get('autoplay'); S.autoplay = ap === undefined ? true : !!ap;
      S.autoStopH = +(await META.get('autoStopH')) || 0;
      await Sound.load();
      S.offlineMode = !!(await META.get('offlineMode'));
      if (S.offlineMode) S.net = 'off';
      S.libSort = (await META.get('libSort')) || 'recent';
      S.ops = (await META.get('ops')) || [];
      S.plMap = (await META.get('plMap')) || {};
      S.libSyncedAt = (await META.get('libSyncedAt')) || null;
      await UP.load();
      FB.queue = (await META.get('fbQueue')) || [];
      S.saveMode = (await META.get('saveMode')) || 'off';
      var sk = await META.get('streamKey');
      // A key belongs to one pairing: a re-paired phone gets a new one
      if (sk && sk.exp > Date.now() + 60000 && (!sk.dev || !S.device || sk.dev === S.device.id)) { S.streamKey = sk.key; S.streamKeyExp = sk.exp; }
      // Audio of songs merged into another copy while they were playing
      var orphans = (await META.get('orphanMedia')) || [];
      if (orphans.length) {
        caches.open(MEDIA_CACHE).then(function (c) { return Promise.all(orphans.map(function (u) { return S.tracks.has(u) ? null : Promise.all([c.delete('/app/media/' + u), c.delete('/app/art/' + u)]); })); }).catch(function () {});
        META.set('orphanMedia', []);
      }
      S.dialBand = (await META.get('dialBand')) || 'telugu';
      S.dialFreq = (await META.get('dialFreq')) || 98.3;
      lastSyncCache = await META.get('lastSync');
      (await allTracks()).forEach(function (t) {
        // a phone-only song has nothing to download: it's simply saved
        if (/^local-/.test(t.uid) && t.status !== 'ready') { t.status = 'ready'; t.error = null; t.progress = 1; saveTrack(t); }
        // phone-only songs get the same language/mood tags as hub songs
        if (/^local-/.test(t.uid) && !t.autoTagged && !t.tagsOwn && (t.language || 'Other') === 'Other' && (t.mood || 'Mixed') === 'Mixed') { tagSong(t); saveTrack(t); }
        if (t.status === 'downloading') t.status = 'pending'; // interrupted last time
        S.tracks.set(t.uid, t);
      });
    } catch (e) {
      root.innerHTML = '<div class="empty" style="padding-top:30vh"><b>Storage unavailable</b>' + esc(e.message) + '<br>Private browsing can block storage.</div>';
      return;
    }
    if (S.setupDone) { startMain(); return; }
    if (S.token && S.device && S.device.status === 'approved') { screenSummary(); return; }
    if (S.token) { screenWaiting(); return; }
    screenWelcome();
  }

  // Android app: leaving it with music paused is the perfect moment to switch
  // in a waiting update (nobody sees the reload)
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden || !isNativeApp() || !audio.paused) return;
    var w = swWaiting || (swReg && swReg.waiting);
    if (!w) return;
    applog('update', { from: APP_VERSION, at: 'background' });
    flushLog();
    navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload(); }, { once: true });
    w.postMessage('skip-waiting');
  });

  // Re-check the hub whenever the app comes back to the foreground
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !S.setupDone) return;
    if (!S.token) { checkClipboard(); return; }
    var pending = Date.now() - S.lastCheck > 60000 ? checkHub({ quiet: true }) : Promise.resolve();
    pending.then(function () { checkClipboard(); if (S.hubOnline) pollExtractions(); });
  });

  boot();
})();

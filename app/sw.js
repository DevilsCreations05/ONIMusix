// ONI Music app — service worker ("the local server").
// Serves the app shell offline, and serves downloaded songs/art from the
// device with proper Range support (iOS Safari requires it for audio).
const VERSION = '1.29.2';
const SHELL_CACHE = 'oni-app-shell-' + VERSION;
const MEDIA_CACHE = 'oni-app-media';
const SHELL = [
  '/app/',
  '/app/app.css',
  '/app/app.js',
  '/app/theme-washi.css',
  '/app/fonts/Kalam-400.woff2', '/app/fonts/Kalam-700.woff2', '/app/fonts/CaveatBrush-400.woff2',
  '/app/themes/washi/paper.jpg', '/app/themes/washi/frame.png', '/app/themes/washi/label.png', '/app/themes/washi/brush.png', '/app/themes/washi/brush-solid.png',
  '/app/themes/washi/header.jpg', '/app/themes/washi/mix1.jpg', '/app/themes/washi/mix2.jpg',
  '/app/themes/washi/ic-note.png', '/app/themes/washi/ic-play.png', '/app/themes/washi/ic-vinyl.png',
  '/app/themes/washi/cover1.jpg', '/app/themes/washi/cover2.jpg', '/app/themes/washi/cover3.jpg', '/app/themes/washi/cover4.jpg', '/app/themes/washi/cover5.jpg',
  '/app/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/favicon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // cache: 'reload' bypasses the HTTP cache so a new version is really new
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    // First install takes over immediately; updates wait for the user's OK
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('oni-app-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  if (event.data === 'version' && event.source) event.source.postMessage({ type: 'version', version: VERSION });
});

async function serveMedia(request, url) {
  const cache = await caches.open(MEDIA_CACHE);
  const cached = await cache.match(url.pathname);
  if (!cached) return new Response('Not downloaded', { status: 404 });
  const type = cached.headers.get('Content-Type') || 'application/octet-stream';
  const blob = await cached.blob();
  const range = request.headers.get('Range');
  if (!range) {
    return new Response(blob, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(blob.size), 'Accept-Ranges': 'bytes' } });
  }
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : blob.size - 1;
  if (m && !m[1] && m[2]) { start = Math.max(0, blob.size - parseInt(m[2], 10)); end = blob.size - 1; } // suffix range
  if (start >= blob.size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + blob.size } });
  }
  end = Math.min(end, blob.size - 1);
  const part = blob.slice(start, end + 1);
  return new Response(part, {
    status: 206,
    headers: {
      'Content-Type': type,
      'Content-Length': String(part.size),
      'Content-Range': `bytes ${start}-${end}/${blob.size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}


// ---------------------------------------------------------------------------
// Song library while the hub is off: encrypted copies on GitHub (passed
// through by onibeats.in). Decrypted here, so the app sees plain songs at
// /api/v1/mirror/... (manifest, <uid>/file|art|lyrics), with Range support.
// AES-256-CTR; each file's key and nonce come from LIB_K and its name.
// ---------------------------------------------------------------------------
const LIB_K = 'cPdYVxZKA1fy2qozelWZW239WwbyiJmCGNAI2sFdzbk';
let libMaster = null, libMan = null, libManAt = 0;
function b64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
async function libHmac(label) {
  if (!libMaster) libMaster = await crypto.subtle.importKey('raw', b64u(LIB_K), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', libMaster, new TextEncoder().encode(label)));
}
async function libDecrypt(name, buf, offset) {
  const key = await crypto.subtle.importKey('raw', await libHmac('k:' + name), 'AES-CTR', false, ['decrypt']);
  const nonce = (await libHmac('n:' + name)).slice(0, 8);
  const counter = new Uint8Array(16); counter.set(nonce);
  new DataView(counter.buffer).setBigUint64(8, BigInt(Math.floor(offset / 16)));
  return crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 64 }, key, buf);
}
function libAuth(request, url) {
  const h = {}; const a = request.headers.get('Authorization'); if (a) h.Authorization = a;
  const k = url.searchParams.get('k'); return { headers: h, q: k ? '?k=' + encodeURIComponent(k) : '' };
}
async function libManifest(request, url, force) {
  if (libMan && !force && Date.now() - libManAt < 5 * 60 * 1000) return libMan;
  const au = libAuth(request, url);
  const r = await fetch('/api/v1/mirror-raw/library.bin' + au.q, { headers: au.headers, cache: 'no-store' });
  if (!r.ok) throw Object.assign(new Error('No song library'), { status: r.status });
  libMan = JSON.parse(new TextDecoder().decode(await libDecrypt('library.bin', await r.arrayBuffer(), 0)));
  libManAt = Date.now();
  return libMan;
}
async function serveLibrary(request, url) {
  const json = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const rest = url.pathname.slice('/api/v1/mirror/'.length);
    if (rest === 'manifest') { const m = await libManifest(request, url, true); return json(Object.assign({}, m, { assets: undefined })); }
    const mm = rest.match(/^([0-9a-f-]{36})\/(file|art|lyrics)$/);
    if (!mm) return json({ error: 'Not found', code: 'not_found' }, 404);
    const m = await libManifest(request, url, false);
    const a = m.assets && m.assets[mm[1]] && m.assets[mm[1]][mm[2]];
    if (!a) return json({ error: 'This isn’t available while the hub is offline.', code: 'not_found' }, 404);
    const rg = (request.headers.get('Range') || '').match(/^bytes=(\d*)-(\d*)$/);
    let start = 0, end = a.size - 1, partial = false;
    if (rg && (rg[1] || rg[2])) {
      partial = true;
      if (rg[1]) { start = +rg[1]; if (rg[2]) end = Math.min(+rg[2], a.size - 1); } else start = Math.max(0, a.size - +rg[2]);
      if (start >= a.size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + a.size } });
    }
    const from = start - (start % 16);
    const au = libAuth(request, url);
    const r = await fetch('/api/v1/mirror-raw/' + a.name + au.q, { headers: Object.assign({ Range: 'bytes=' + from + '-' + end }, au.headers), cache: 'no-store' });
    if (!r.ok) return json({ error: 'Couldn’t get it while the hub is offline.', code: 'http_' + r.status }, r.status === 404 ? 404 : 502);
    let raw = await r.arrayBuffer(), rawFrom = from;
    if (r.status === 200) { rawFrom = 0; raw = raw.slice(0, end + 1); } // whole file came back
    const plain = new Uint8Array(await libDecrypt(a.name, raw, rawFrom)).slice(start - rawFrom, end - rawFrom + 1);
    const h = { 'Content-Type': a.type || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': String(plain.length) };
    if (mm[2] === 'file' && a.sha256) h['X-Content-SHA256'] = a.sha256;
    if (partial) h['Content-Range'] = 'bytes ' + start + '-' + end + '/' + a.size;
    return new Response(plain, { status: partial ? 206 : 200, headers: h });
  } catch (e) {
    return json({ error: 'The song library isn’t available right now.', code: 'no_mirror' }, e.status === 404 ? 404 : 503);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/app/media/') || url.pathname.startsWith('/app/art/')) {
    event.respondWith(serveMedia(request, url));
    return;
  }
  if (url.pathname.startsWith('/api/v1/mirror/')) { event.respondWith(serveLibrary(request, url)); return; }
  // The hub API is always live — the app decides what to do when it's offline
  if (url.pathname.startsWith('/api/')) return;
  // Studio instrument samples are cached by the app itself (oni-app-studio)
  if (url.pathname.startsWith('/app/studio/')) return;

  // App shell: cache first, so it opens instantly and offline
  if (url.pathname.startsWith('/app/') || SHELL.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const key = request.mode === 'navigate' ? '/app/' : url.pathname;
      const hit = await cache.match(key);
      if (hit) return hit;
      try {
        return await fetch(request);
      } catch (e) {
        const shell = await cache.match('/app/');
        return shell || new Response('Offline', { status: 503 });
      }
    })());
  }
});

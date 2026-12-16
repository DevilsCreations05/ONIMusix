// ONI Music app — service worker ("the local server").
// Serves the app shell offline, and serves downloaded songs/art from the
// device with proper Range support (iOS Safari requires it for audio).
const VERSION = '1.29.0';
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

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/app/media/') || url.pathname.startsWith('/app/art/')) {
    event.respondWith(serveMedia(request, url));
    return;
  }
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

// Caches the app shell so the installed web app opens offline. Network first, so updates arrive.
const CACHE = 'mousiki-v14';
const SHELL = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'js/app.js', 'js/desktop.js', 'js/player.js', 'js/db.js', 'js/sources.js', 'js/tags.js', 'js/util.js', 'js/nav.js', 'js/theme.js', 'js/palette.js', 'js/swipe.js', 'js/screen.js', 'js/device.js', 'js/version.js', 'js/native-audio.js', 'js/countries.js', 'js/quality.js', 'js/convert.js',
  'vendor/manrope-latin.woff2', 'vendor/manrope-greek.woff2',
  'vendor/hls.min.js', 'vendor/capacitor.js', 'icons/logo.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin || e.request.headers.has('range')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

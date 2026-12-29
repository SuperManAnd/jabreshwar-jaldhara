// Offline: every file of the app is cached together at install and always served from that cache,
// so a device never runs a mix of old and new files.
// RELEASE: change VERSION here and in js/config.js whenever any file changes. Devices then fetch the whole new set,
// show "Update ready", and switch when that is tapped or at the next opening.
const VERSION = 'jj-1.1';
const FILES = ['./', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/app.js', 'js/state.js', 'js/ledger.js', 'js/store.js', 'js/merge.js', 'js/cloud.js', 'js/config.js', 'js/backup.js', 'js/auth.js', 'js/i18n.js', 'js/ui.js', 'js/flow.js', 'js/screens.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];

// cache: 'reload' so a stale HTTP cache never gets into the app cache; addAll is all-or-nothing
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('jj-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(req, {ignoreSearch: true})).then(hit => hit || fetch(req)));
});

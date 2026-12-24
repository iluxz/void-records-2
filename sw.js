// void records 2 :: service worker
// only the app shell is cached. audio is streamed from the shelf host and must
// never go through the cache - 4.6gb of records would eat the quota.
//
// strategy is network-first on purpose: a stale-while-revalidate shell served
// yesterday's loop.js for one load, and "the site is running old code" is a
// much worse bug than one extra request. the cache is the offline fallback.
const VERSION = 'vr2-v4';
const SHELL = [
  './vr2.html',
  './404.html',
  './style.css',
  './favicon.svg',
  './manifest.webmanifest',
  './data/config.json',
  './data/tracks.json',
  './data/folders.json',
  './data/updates.json',
  './src/app.js',
  './src/core/util.js',
  './src/core/config.js',
  './src/core/state.js',
  './src/core/loop.js',
  './src/core/bus.js',
  './src/core/achievements.js',
  './src/core/lyrics.js',
  './src/audio/engine.js',
  './src/audio/player.js',
  './src/ui/deck.js',
  './src/ui/shelf.js',
  './src/ui/panels.js',
  './src/ui/visuals.js',
  './src/ui/fx.js',
  './src/ui/tour.js',
  './src/ui/voidview.js',
  './assets/skeleton-run.gif',
  './assets/havexy.svg',
  './assets/gta5.png',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const MEDIA = /\.(mp3|wav|ogg|opus|flac|m4a|mp4|webm|mov)(\?|$)/i;

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // never cache audio/video, and never cache any other origin (the shelf host)
  if (MEDIA.test(url.pathname)) return;
  // lyric lookups stay live and uncached
  if (/lrclib\.net$/i.test(url.hostname)) return;
  if (url.origin !== location.origin) return;

  ev.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});

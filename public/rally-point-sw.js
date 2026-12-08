// Rally Point's service worker: makes fielddayapp.ca/rally-point start fast and work offline once installed.
// It lives at the site root only so its scope can be '/rally-point' (the page has no trailing slash, and a worker's
// folder caps its scope); it is registered with that scope and never controls any other page.
//
//   the page (/rally-point)            network first (3 s), then the cached copy, so a deploy shows up on the next launch
//   /rally-point/models, icons, ...    cached on install; served from cache, refreshed in the background
//   three.js on jsDelivr               pinned version URLs never change: cache first
//   Google Fonts                       cache first, refreshed in the background
const CACHE = 'rally-point-v1';
const VOX_VER = '14'; // the voice sprites' version: the same as VOX_VER in the page
const PAGE = '/rally-point';
const PRECACHE = [
  PAGE, '/rally-point/manifest.webmanifest',
  '/rally-point/icons/icon-192.png?v=2', '/rally-point/icons/icon-512.png?v=2', '/rally-point/icons/icon-maskable-512.png?v=2', '/rally-point/icons/apple-touch-icon.png?v=2',
  ...['anim_f.json', 'anim_m.json', 'eye.jpg', 'f_dark.jpg', 'f_light.jpg', 'f_normal.png', 'female.json', 'hair1.png', 'hair2.png',
    'hair_beard.json', 'hair_buns.json', 'hair_buzzed.json', 'hair_buzzedfemale.json', 'hair_long.json', 'hair_simpleparted.json',
    'm_dark.jpg', 'm_light.jpg', 'm_normal.png', 'male.json'].map((f) => `/rally-point/models/${f}`),
  // the short recordings (the two music tracks are left to stream: offline, the synthesised beach music plays instead)
  ...['hit.wav', 'floor1.wav', 'floor2.wav', 'floor3.wav', 'sand.wav', 'whistle.wav', 'cheer1.mp4', 'cheer2.mp4', 'cheer3.mp4', 'cheer4.mp4', 'waves.mp4', 'crowd-murmur.mp4', 'crowd-excite.mp4', 'squeak1.wav', 'squeak2.wav', 'squeak3.wav', 'squeak4.wav', 'squeak5.wav', 'grunt-m1.wav', 'grunt-m2.wav', 'grunt-m3.wav', 'grunt-m4.wav', 'grunt-m5.wav', 'grunt-m6.wav', 'grunt-m7.wav', 'grunt-m8.wav', 'grunt-f1.wav', 'grunt-f2.wav', 'grunt-f3.wav', 'grunt-f4.wav', 'grunt-f5.wav',
    ...['pa', 'dj', 'pbp', 'col', 'crowd', 'fans', 'court'].flatMap((v) => [`voice-${v}.mp4?v=${VOX_VER}`, `voice-${v}.json?v=${VOX_VER}`])] // the announcers and the crowd's chants (VOX)
    .map((f) => `/rally-point/sounds/${f}`),
];

self.addEventListener('install', (e) => {
  // a model that fails to fetch must not sink the install: cache what arrives, the rest fills in at runtime
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('rally-point-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const cacheFirst = async (req) => {
  const c = await caches.open(CACHE), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') c.put(req, res.clone());
  return res;
};
const staleWhileRevalidate = async (req, e) => {
  const c = await caches.open(CACHE), hit = await c.match(req);
  const fresh = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
  if (hit) { e.waitUntil(fresh); return hit; }
  return (await fresh) || Response.error();
};
const networkFirst = async (req) => {
  const c = await caches.open(CACHE);
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3000))]);
    if (res.ok && !res.redirected) c.put(PAGE, res.clone());
    return res;
  } catch {
    return (await c.match(PAGE)) || Response.error();
  }
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate' && (url.pathname === PAGE || url.pathname === PAGE + '/')) { e.respondWith(networkFirst(req)); return; }
    // an <audio> element streams the music with Range requests: a partial response can't be cached, so leave those alone
    if (req.headers.has('range')) return;
    if (url.pathname.startsWith('/rally-point/')) { e.respondWith(staleWhileRevalidate(req, e)); return; }
    return;
  }
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/three@0.160.0/')) { e.respondWith(cacheFirst(req)); return; }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { e.respondWith(staleWhileRevalidate(req, e)); return; }
});

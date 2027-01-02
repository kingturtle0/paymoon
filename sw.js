// 온라인이면 최신 파일, 오프라인이면 마지막으로 받은 파일을 쓴다.
// 브라우저 캐시를 그냥 쓰면 새 화면과 옛 코드가 섞여 버튼이 반응하지 않는다. 그래서 늘 서버에 바뀌었는지 묻는다.
const CACHE = 'paymoon-9';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/accounts.js', 'js/app.js', 'js/cloud.js', 'js/firebase-config.js', 'js/sync.js',
  'js/vendor/firebase-app.js', 'js/vendor/firebase-auth.js', 'js/vendor/firebase-firestore.js', 'js/categories.js', 'js/cycle.js', 'js/fixed.js', 'js/holidays.js', 'js/stats.js', 'js/import.js', 'js/mmbak.js', 'js/sqlite.js', 'js/store.js', 'js/xlsx.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  // 같은 주소를 쓰는 다른 앱의 캐시는 건드리지 않는다.
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('paymoon-') && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request.url, { cache: 'no-cache' });
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});

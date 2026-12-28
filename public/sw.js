/* Chỉ phục vụ việc cài lên điện thoại và báo mất mạng.
   KHÔNG lưu trang có dữ liệu thiết bị: số liệu cũ trên máy có thể làm người dùng hiểu sai trạng thái thiết bị. */
const CACHE = 'ptn-offline-v1';
const OFFLINE = ['/static/offline.html', '/static/css/offline.css'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ptn-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE[0])));
  } else if (new URL(e.request.url).pathname === OFFLINE[1]) {
    e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE[1])));
  }
});

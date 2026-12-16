/* QLTC v3.9.11 — Service Worker.
   App shell: cache-first (chỉ file tĩnh, có phiên bản trong tên cache).
   /api/*: network-only — KHÔNG cache dữ liệu, KHÔNG cache phản hồi lỗi.
   Trang điều hướng: network-first, rớt mạng thì dùng lại vỏ app đã cache. */
const CACHE_NAME = "qltc-v3.9.11";
const APP_SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/logo.svg",
  "/logo.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-512-maskable.png",
  "/apple-touch-icon.png",
  "/og.png",
  "/minh-hoa-so-20261216-v396.jpg",
  "/minh-hoa-co-van-vay-20261216-v396.jpg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API: đi thẳng mạng, không cache gì cả (kể cả khi lỗi).
  if (url.pathname.startsWith("/api/")) return;

  // Vỏ app: cache-first.
  if (APP_SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Điều hướng trang: thử mạng trước, rớt mạng thì trả vỏ app đã cache.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("/index.html", copy));
          }
          return res;
        })
        .catch(() => caches.match("/index.html"))
    );
  }
});

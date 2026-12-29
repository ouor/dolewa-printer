// 인터넷이 없어도 열리게 한다. 페이지를 열 때 모든 파일을 한 벌로 새로 받고,
// 제때 다 받지 못하면 지난번 한 벌을 그대로 쓴다. 새 파일과 옛 파일이 섞이지 않는다.
const CACHE = "dolewa-printer";
const OLD_CACHE = "dolewa-d8"; // D8만 있던 때
const TIMEOUT_MS = 3000;
const FILES = [
  "./", "style.css", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable.png",
  "app.js", "head.js", "printer.js", "raster.js", "send.js", "timer.js",
  "d8/feed.js", "d8/head.js", "d8/model.js", "d8/page.js", "d8/session.js",
  "t01/codes.js", "t01/compose.js", "t01/feed.js", "t01/head.js", "t01/model.js", "t01/qr.js",
];

async function refresh(signal) {
  const files = await Promise.all(FILES.map(async (file) => {
    const response = await fetch(file, { cache: "no-cache", signal });
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    // 본문까지 받은 뒤에 저장해야 중간에 끊긴 파일이 남지 않는다.
    return [file, new Response(await response.blob(), { headers: response.headers })];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([file, response]) => cache.put(file, response)));
}

const cached = async (request) => (await caches.open(CACHE)).match(request, { ignoreSearch: true });

async function openPage(request) {
  await refresh(AbortSignal.timeout(TIMEOUT_MS)).catch(() => {});
  return (await cached("./")) ?? fetch(request);
}

const urls = new Set(FILES.map((file) => new URL(file, self.registration.scope).pathname));

self.addEventListener("install", (event) => event.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil(Promise.all([self.clients.claim(), caches.delete(OLD_CACHE)])));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !urls.has(url.pathname)) return;
  if (request.mode === "navigate") event.respondWith(openPage(request));
  else event.respondWith(cached(request).then((response) => response ?? fetch(request)));
});

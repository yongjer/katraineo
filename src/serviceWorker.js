// The web version's service worker, made into sw.js by the build (vite.config.ts), which fills in SHELL: the files of
// the app, kept so that it opens without a network (the KataGo it connects to aside), from the cache, at once. Other
// files of the app, such as its sounds, are kept as they are first used. A new version is downloaded in the background
// and takes over once no page of the old one is open, so that a page never mixes the files of two versions.

/* global self, caches, fetch, SHELL */

const CACHE = `katraineo-${SHELL.version}`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL.files)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("katraineo-") && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  // the app's page, whatever the address says after it (?engine=…)
  const key = request.mode === "navigate" ? "./" : request;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(key, { ignoreSearch: request.mode === "navigate" });
      if (kept) return kept;
      const response = await fetch(request);
      if (response.ok && request.mode !== "navigate") void cache.put(request, response.clone());
      return response;
    }),
  );
});

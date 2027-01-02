// Service worker logic. Plain JavaScript with no imports so the build can inline it
// into /sw.js as-is (the `export` keywords are stripped there). Tested in worker.test.ts.

/**
 * The one page this app has. Each version's copy is cached at install, together
 * with the exact files it loads, and never replaced afterwards: the offline copy
 * always matches the cached scripts and styles. A new version gets its own cache,
 * which is used only once that version installed completely.
 */
export const SHELL = "/";

/**
 * Caches one release: its page and the files that page loads. During a deploy,
 * "/" can come from a different release than this worker. So the page is fetched
 * first and must be exactly the one this worker was built with. If it isn't, the
 * install fails, the previous worker and its cache stay in charge, and the browser
 * tries again later. The page is stored only after all its files are.
 */
export async function installRelease(scope, { cacheName, precache, shellHash }) {
  const fresh = (u) => new Request(new URL(u, scope.location.origin).href, { cache: "reload" });
  const res = await scope.fetch(fresh(SHELL));
  if (!res.ok) throw new TypeError(`The page returned ${res.status}`);
  const digest = await crypto.subtle.digest("SHA-256", await res.clone().arrayBuffer());
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== shellHash) throw new TypeError("The page is from another release");
  const cache = await scope.caches.open(cacheName);
  await cache.addAll(precache.filter((u) => u !== SHELL).map(fresh));
  await cache.put(SHELL, res);
}

/**
 * @param {any} scope  the service worker global (self), or a fake in tests
 * @param {{ cacheName: string, precache: string[], shellHash: string }} config  shellHash: SHA-256 of the page, in hex
 */
export function registerWorker(scope, config) {
  const { cacheName } = config;

  scope.addEventListener("install", (event) => {
    event.waitUntil(installRelease(scope, config).then(() => scope.skipWaiting()));
  });

  scope.addEventListener("activate", (event) => {
    event.waitUntil(
      scope.caches
        .keys()
        .then((keys) => Promise.all(keys.filter((k) => k !== cacheName).map((k) => scope.caches.delete(k))))
        .then(() => scope.clients.claim()),
    );
  });

  scope.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET" || new URL(req.url).origin !== scope.location.origin) return;
    // Search-engine files (robots, sitemap, IndexNow key) always come from the network, never the app shell.
    if (/^\/(robots\.txt|sitemap\.xml|[0-9a-f]{32}\.txt)$/.test(new URL(req.url).pathname)) return;
    if (req.mode === "navigate") {
      event.respondWith(handleNavigation(scope, cacheName, req));
      return;
    }
    // ignoreVary: a module script asks with an Origin header, the precache didn't.
    event.respondWith(
      scope.caches
        .open(cacheName)
        .then((c) => c.match(req, { ignoreVary: true }))
        .then((hit) => hit || scope.fetch(req)),
    );
  });
}

/**
 * Network first, so people get updates. The network response is passed through
 * as it is and never cached here: the offline copy stays the one installed with
 * this version's files. With no network, that copy is served.
 */
export async function handleNavigation(scope, cacheName, req) {
  try {
    return await scope.fetch(req);
  } catch {
    const cache = await scope.caches.open(cacheName);
    const hit = await cache.match(SHELL, { ignoreVary: true });
    return hit || Response.error();
  }
}

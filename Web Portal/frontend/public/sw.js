/*
 * MICO360 Tasks service worker. It lets a page that was opened here load again with no signal — an
 * inspection started on a phone keeps working even if the page reloads — and changes nothing else:
 *
 * - Page loads (navigations): the network first, always (so an online person always gets the newest
 *   app); the last good page is kept and used only when the network can't be reached.
 * - The app's files under /assets/ have their content's hash in their names and never change: kept
 *   once fetched, and used from the cache.
 * - Installable website (v2): the offline page, the manifest and the app icons (KEPT) are kept when it
 *   installs. A page load with no signal and no last good page shows the offline page; the manifest and
 *   icons come from the network when it answers, else from what was kept. Nothing personal: never an
 *   API answer, an uploaded file or a download.
 * - Never cached: the API (/api/), the client page (/client/), uploaded files (/uploads/), the
 *   downloads (/downloads/), realtime (/socket.io/), email pictures, and every other request.
 *
 * - Offline app (v3, Task 16): the app shell — index.html and every file in /sw-precache.json (the build's
 *   start files and every page's lazy chunk, written by scripts/write-precache.mjs) — is kept under the build's
 *   own name (mico360-app-<build>) at the installed app's page loads (its page asks; never a tab or a door
 *   screen), so the installed app opens on any page with no internet. A complete shell is the offline fallback. All or nothing: a shell is used only once every file is kept (then the
 *   older shell goes); until then the older complete shell, else the last good page, else the offline page.
 *   Page loads stay network first. The worker can't tell a tab from the installed app: a tab opened offline
 *   shows the app's "needs internet" card (TabOfflineGate). Never the API, uploads or client pages.
 *
 * - Notices (1.28): a push from the server is shown as a notice (title, text); tapping it opens its task or
 *   meeting in an open window of the site (else a new one). Only paths on this site are opened.
 *
 * To switch it off everywhere: deploy this file with KILL_SWITCH = true. Each browser that checks for
 * an update (on its next page load) removes its caches, unregisters it and reloads its pages. One
 * browser can also open any page with ?nosw (the page does the same for itself).
 */
const KILL_SWITCH = false;
/** Changes when the way things are cached changes: older caches are removed when this one starts. */
const VERSION = 'v3';
const PREFIX = 'mico360-';
const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
const ASSET_CACHE = `${PREFIX}assets-${VERSION}`;
/** Where the last good page (index.html) is kept. */
const SHELL_KEY = '/__mico360-shell__';
/** The app's files kept at most (the oldest go first): a few releases' worth. */
const MAX_ASSETS = 300;
/** Kept when it installs (v2), besides the page and its files: the offline page, the manifest and the icons. */
const KEPT = ['/offline.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/apple-touch-icon.png'];
const OFFLINE_PAGE = '/offline.html';
const NEVER = [/^\/api\//, /^\/client(\/|$)/, /^\/uploads\//, /^\/downloads\//, /^\/socket\.io\//, /^\/email-assets\//];

/**
 * What it never handles goes straight to the network, without waking it (static routing, Chrome 123
 * and later; other browsers ignore it). A request sent as a page goes — a notification's Remove still
 * waiting for its Undo when the page reloads — is otherwise lost with the page while it waits for
 * the worker. The same paths as NEVER.
 */
const NETWORK_PATHS = ['/api/*', '/socket.io/*', '/uploads/*', '/downloads/*', '/email-assets/*', '/client', '/client/*'];
function networkRoutes() {
  const Pattern = globalThis.URLPattern;
  if (typeof Pattern !== 'function') return null;
  return NETWORK_PATHS.map((pathname) => ({ condition: { urlPattern: new Pattern({ pathname }) }, source: 'network' }));
}

/**
 * How long it waits for the network. A browser lets a new worker take over only once the old one has
 * nothing in progress: one request the server never answers (a dropped connection on a phone, a stuck
 * proxy) kept every update — and the kill switch — out until the browser was closed. So every wait ends:
 * a page load then counts as no signal (the last good page), an app file fails as a dropped connection
 * would, and the worker's own background work (keeping files) simply stops waiting.
 */
const PAGE_WAIT_MS = 30_000;
const FILE_WAIT_MS = 120_000;
const BACKGROUND_MS = 30_000;

/** The promise, or a "no answer" failure after ms. */
function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new TypeError('No answer in time')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Background work: done, or given up on after ms (it may still finish; nothing waits for it). */
const settleWithin = (promise, ms) => within(promise, ms).catch(() => undefined);

const isAsset = (path) => path.startsWith('/assets/');
const isKept = (path) => KEPT.includes(path);

/** The page's own files (scripts, styles, its icon and fonts under /assets/), read from its HTML. */
function assetsIn(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/(?:src|href)="(\/assets\/[^"#?]+)"/g)) out.add(m[1]);
  return [...out];
}

/**
 * The oldest go first — never what the current last good page loads: the files that keep their name
 * across releases (the vendor chunks, the fonts) were fetched first and stay "oldest" for good, and
 * trimming them left an offline reload blank (second review, 13 Nov).
 */
async function trimAssets() {
  const cache = await caches.open(ASSET_CACHE);
  const keys = await cache.keys();
  let extra = keys.length - MAX_ASSETS;
  if (extra <= 0) return;
  const shell = await caches.match(SHELL_KEY);
  const needed = new Set(shell ? assetsIn(await shell.text()) : []);
  for (const request of keys) {
    if (extra <= 0) break;
    if (needed.has(new URL(request.url, self.location.origin).pathname)) continue;
    await cache.delete(request);
    extra -= 1;
  }
}

/** Keeping a copy of an answer, after the answer: background work that may fail or give up, never the answer. */
function keepCopy(event, work) {
  event.waitUntil(settleWithin(Promise.resolve().then(work), BACKGROUND_MS));
}

async function cacheAssets(urls) {
  const cache = await caches.open(ASSET_CACHE);
  for (const raw of urls || []) {
    let url;
    try {
      url = new URL(raw, self.location.origin);
    } catch {
      continue;
    }
    if (url.origin !== self.location.origin || !isAsset(url.pathname)) continue;
    if (await cache.match(url.pathname)) continue;
    try {
      const res = await fetch(url.pathname, { credentials: 'same-origin' });
      if (res.ok) await cache.put(url.pathname, res);
    } catch {
      /* fetched again when it's needed */
    }
  }
  await trimAssets();
}

/**
 * The page kept as the last good page, without the address it came from (a password-reset link's token
 * in /reset?token=… is never kept with it).
 */
async function pageCopy(res) {
  return new Response(await res.clone().arrayBuffer(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

/**
 * The page as it is now, and the files it loads first (so a first visit can already load again offline).
 * A last good page kept already stays: a worker installing while a page of the older build is open must
 * not swap it for the new build's (the open page's code is what was kept); the next page load updates it.
 */
async function cacheShell() {
  try {
    const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return;
    const html = await res.clone().text();
    if (!(await caches.match(SHELL_KEY))) await (await caches.open(SHELL_CACHE)).put(SHELL_KEY, await pageCopy(res));
    await cacheAssets(assetsIn(html));
  } catch {
    /* no signal while installing: kept on the next page load */
  }
}

const pathOf = (request) => new URL(request.url, self.location.origin).pathname;

/**
 * Before an older version's caches go (v1 → v2): its last good page and its app files come along, so
 * the rename loses nothing a page opened before it needs offline. What the current caches hold wins.
 * Only the app files that fit come along (the newest first), and they go in before the current build's
 * own: the oldest are what a later trim removes first, never the files of the build running now.
 */
async function carryOver(name) {
  try {
    if (name.startsWith(`${PREFIX}shell-`)) {
      const old = await caches.open(name);
      const kept = await old.match(SHELL_KEY);
      if (!kept) return;
      const target = await caches.open(SHELL_CACHE);
      // Without the address it came from (as every last good page is kept now).
      if (!(await target.match(SHELL_KEY))) await target.put(SHELL_KEY, await pageCopy(kept));
      return;
    }
    if (!name.startsWith(`${PREFIX}assets-`)) return;
    const old = await caches.open(name);
    const oldFiles = (await old.keys()).filter((request) => isAsset(pathOf(request)));
    if (!oldFiles.length) return;
    const target = await caches.open(ASSET_CACHE);
    const current = [];
    for (const request of await target.keys()) {
      const res = await target.match(request);
      if (res) current.push([pathOf(request), res]);
    }
    const have = new Set(current.map(([path]) => path));
    const candidates = oldFiles.filter((request) => !have.has(pathOf(request)));
    const take = candidates.slice(Math.max(0, candidates.length - Math.max(0, MAX_ASSETS - current.length)));
    if (!take.length) return;
    try {
      for (const request of take) {
        const res = await old.match(request);
        if (res) await target.put(pathOf(request), res);
      }
    } finally {
      // Put again, the current build's files go to the newest end (a put replaces): whatever happened above.
      for (const [path, res] of current) await target.put(path, res).catch(() => undefined);
    }
  } catch {
    /* an older cache that can't be read is simply removed */
  }
}

/** The offline page, the manifest and the icons, fetched fresh; one that can't be fetched now is skipped. */
async function cacheKept() {
  const cache = await caches.open(SHELL_CACHE);
  for (const path of KEPT) {
    try {
      const res = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
      if (res.ok) await cache.put(path, res);
    } catch {
      /* no signal while installing: kept on its next fetch */
    }
  }
}

// ── The app shell (v3) ─────────────────────────────────────────────────────────────────────────────
/** One cache per build: `mico360-app-<build>`, the build id from /sw-precache.json (a hash of index.html + its files). */
const APP_PREFIX = `${PREFIX}app-`;
const PRECACHE_LIST = '/sw-precache.json';
/** Where a shell's index.html is kept. */
const APP_INDEX = '/index.html';
/** Written last, once every file is kept: a shell without it is never used (all or nothing). */
const APP_COMPLETE = '/__mico360-complete__';

/** The build's list, fetched fresh: { build, files, index }; null when missing or not a list (then v2 as before). */
async function readPrecacheList() {
  let res;
  try {
    res = await fetch(PRECACHE_LIST, { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let list;
  try {
    list = await res.json();
  } catch {
    return null;
  }
  if (!list || typeof list.build !== 'string' || !/^[\w.-]{1,64}$/.test(list.build) || !Array.isArray(list.files)) return null;
  // Only this site's build files: never a source map, and never the API, uploads or client pages.
  const files = [...new Set(list.files.filter((f) => typeof f === 'string' && isAsset(f) && !f.includes('..') && !/\.map$/i.test(f)))];
  return { build: list.build, files };
}

/** The complete shells there are, the most recently completed first. */
async function completeShells() {
  const out = [];
  for (const name of await caches.keys()) {
    if (!name.startsWith(APP_PREFIX)) continue;
    const marker = await (await caches.open(name)).match(APP_COMPLETE);
    if (!marker) continue;
    let at = 0;
    try {
      at = Number((await marker.json()).at) || 0;
    } catch {
      /* an unreadable marker still marks a complete shell */
    }
    out.push({ name, at });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Once `name` is complete, every other shell goes (never before: the older one is what opens offline until then). */
async function removeOtherShells(name) {
  for (const other of await caches.keys()) if (other.startsWith(APP_PREFIX) && other !== name) await caches.delete(other);
}

/**
 * Keeps the build's app shell: its index.html and every file in its list, under its own name. A file already kept
 * (an earlier try, the page's own files, or the previous build's shell: the names are content hashes) isn't fetched
 * again. Any file that fails stops it: the shell stays incomplete (never used) and the next try goes on from there.
 * Only a complete shell replaces the older one. Only for the installed app (its page asks: design §2).
 */
async function precacheApp() {
  const list = await readPrecacheList();
  if (!list) return false;
  const name = `${APP_PREFIX}${list.build}`;
  const cache = await caches.open(name);
  if (!(await cache.match(APP_COMPLETE))) {
    // Fix round 1 (M3): another build's unfinished shell is never finished now — it goes (a complete one stays for now).
    await removeIncompleteShells(name);
    const page = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
    if (!page.ok || !(page.headers.get('content-type') || '').includes('text/html')) throw new TypeError('No start page');
    const html = await page.clone().text();
    const files = new Set(list.files);
    // index.html and its chunks belong together: a page naming files the list doesn't (a deploy half-way) is never kept.
    const missing = assetsIn(html).filter((f) => !files.has(f));
    if (missing.length) throw new TypeError(`The start page names files the list doesn't: ${missing.join(', ')}`);
    const assets = await caches.open(ASSET_CACHE);
    for (const path of list.files) {
      if (await cache.match(path)) continue;
      // Fix round 1 (I-2): a file this device has already (same name = same content) is copied, not downloaded again.
      const have = (await assets.match(path)) || (await fromShells(path));
      const res = have || (await within(fetch(path, { credentials: 'same-origin' }), FILE_WAIT_MS));
      if (!res.ok) throw new TypeError(`Not kept: ${path} (${res.status})`);
      await cache.put(path, res);
    }
    await cache.put(APP_INDEX, await pageCopy(page));
    await cache.put(APP_COMPLETE, new Response(JSON.stringify({ build: list.build, at: Date.now() }), { headers: { 'content-type': 'application/json' } }));
  }
  await removeOtherShells(name);
  return true;
}

/** Every complete shell but the newest (an incomplete one stays: the next try goes on from it). */
async function removeOlderShells() {
  for (const { name } of (await completeShells()).slice(1)) await caches.delete(name);
}

/** Every other shell that isn't complete. */
async function removeIncompleteShells(name) {
  for (const other of await caches.keys()) {
    if (!other.startsWith(APP_PREFIX) || other === name) continue;
    if (!(await (await caches.open(other)).match(APP_COMPLETE))) await caches.delete(other);
  }
}

/**
 * One run at a time (two pages loading at once). Every run prunes (fix round 1, M5: the install-time run that didn't is
 * gone, so a page joining a run in progress gets what it asked for).
 */
let appShellRun = null;
function keepAppShell() {
  if (!appShellRun) appShellRun = precacheApp().catch(() => false).finally(() => (appShellRun = null));
  return appShellRun;
}

/** The newest complete shell's index.html, or undefined. */
async function appShellPage() {
  for (const { name } of await completeShells()) {
    const page = await (await caches.open(name)).match(APP_INDEX);
    if (page) return page;
  }
  return undefined;
}

/** An app file kept in a shell (complete or not: a hashed file never changes). */
async function fromShells(path) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(APP_PREFIX)) continue;
    const kept = await (await caches.open(name)).match(path);
    if (kept) return kept;
  }
  return undefined;
}

/** With no network: the app shell, else the last good page, else the offline page (v2); undefined if none. */
async function pageWithoutNetwork() {
  return (await appShellPage()) || (await caches.match(SHELL_KEY)) || (await caches.match(OFFLINE_PAGE));
}

async function removeEverything() {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
}

/** A page load: the network first; the last good page only when the network can't be reached. */
async function pageLoad(request, event) {
  try {
    const res = await within(fetch(request), PAGE_WAIT_MS);
    const type = res.headers.get('content-type') || '';
    if (res.ok && type.includes('text/html')) {
      const copy = res.clone();
      keepCopy(event, async () => (await caches.open(SHELL_CACHE)).put(SHELL_KEY, await pageCopy(copy)));
      return res;
    }
    // The server answered, but not with the app (a proxy's 502 page while it restarts): the app shell or
    // the last good page if there is one, else what the server said.
    if (res.status >= 500) {
      const kept = (await appShellPage()) || (await caches.match(SHELL_KEY));
      if (kept) return kept;
    }
    return res;
  } catch (err) {
    // v3: the app shell first; else the last good page; else (no page was ever kept here) the offline page.
    const kept = await pageWithoutNetwork();
    if (kept) return kept;
    throw err;
  }
}

/** The manifest or an icon: the network first (kept up to date); what was kept only without signal. */
async function keptFile(request, event) {
  const path = new URL(request.url).pathname;
  try {
    const res = await within(fetch(request), PAGE_WAIT_MS);
    if (res.ok) {
      const copy = res.clone();
      keepCopy(event, async () => (await caches.open(SHELL_CACHE)).put(path, copy));
    }
    return res;
  } catch (err) {
    const kept = await (await caches.open(SHELL_CACHE)).match(path);
    if (kept) return kept;
    throw err;
  }
}

/** One of the app's files: from the cache when it's there (it never changes), else fetched and kept. */
async function appFile(request, event) {
  const path = new URL(request.url).pathname;
  const cache = await caches.open(ASSET_CACHE);
  const kept = (await cache.match(path)) || (await fromShells(path));
  if (kept) return kept;
  const res = await within(fetch(request), FILE_WAIT_MS);
  if (res.ok) {
    const copy = res.clone();
    keepCopy(event, async () => {
      await cache.put(path, copy);
      await trimAssets();
    });
  }
  return res;
}

self.addEventListener('install', (event) => {
  // Routes can only be added while installing; a browser that refuses them installs all the same.
  const routes = !KILL_SWITCH && typeof event.addRoutes === 'function' ? networkRoutes() : null;
  let routed = Promise.resolve();
  if (routes) {
    try {
      routed = Promise.resolve(event.addRoutes(routes)).catch(() => {});
    } catch {
      /* not supported here */
    }
  }
  event.waitUntil(
    (async () => {
      await routed;
      if (!KILL_SWITCH) {
        await settleWithin(
          (async () => {
            await cacheShell();
            await cacheKept();
          })(),
          BACKGROUND_MS,
        );
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (KILL_SWITCH) {
        await removeEverything();
        await self.registration.unregister();
        for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
        return;
      }
      const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
      for (const name of await caches.keys()) {
        // v3: app shells stay — an older one goes only once a newer one is complete (removeOtherShells).
        if (!name.startsWith(PREFIX) || keep.has(name) || name.startsWith(APP_PREFIX)) continue;
        await carryOver(name);
        await caches.delete(name);
      }
      // v3: an older shell goes now, once a newer one is complete (never before: it is what opens offline until then).
      // Fix round 1 (M7): whatever happens there, the open pages are still taken over.
      try {
        await removeOlderShells();
      } catch {
        /* removed at the next page load that completes a shell */
      }
      await self.clients.claim();
    })(),
  );
});

// The page sends the files it loaded before this worker took over, so they are kept too. It sends this at each
// page load. v3: the installed app's page says appShell: true — only then is the live build's app shell kept (or
// finished). A tab or a door screen never downloads it (design §2; fix round 1, I-1).
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'cache-assets' && Array.isArray(data.urls) && !KILL_SWITCH) {
    event.waitUntil(
      settleWithin(
        (async () => {
          await cacheAssets(data.urls);
          if (data.appShell === true) await keepAppShell();
        })(),
        BACKGROUND_MS,
      ),
    );
  }
});

self.addEventListener('fetch', (event) => {
  if (KILL_SWITCH) return;
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER.some((re) => re.test(url.pathname))) return;
  // The offline page, the manifest and the icons — opened as a page too (the offline page is never the
  // last good page).
  if (isKept(url.pathname)) {
    event.respondWith(keptFile(request, event));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(pageLoad(request, event));
    return;
  }
  if (isAsset(url.pathname)) event.respondWith(appFile(request, event));
  // Anything else goes to the network as if there were no worker.
});

// ── Notices (1.28): Web Push from the server ─────────────────────────────────────────────────────────
const NOTICE_ICON = '/icons/icon-192.png';
/** Only a path on this site ("/…", never "//host" or another scheme); anything else: the Notifications page. */
function noticePath(url) {
  return typeof url === 'string' && /^\/(?![/\\])/.test(url) ? url : '/notifications';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = (event.data && event.data.json()) || {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title.trim() ? data.title : 'MICO360 Tasks';
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : undefined;
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: NOTICE_ICON,
    badge: NOTICE_ICON,
    ...(tag ? { tag, renotify: true } : {}),
    data: { url: noticePath(data.url) },
  };
  // Browsers require a notice for every push: one that can't be read still shows the app's name.
  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * The window a tapped notice uses: one of this site's staff pages — never a client's page or a door screen —
 * preferring the focused one, then a visible one, then the first. None: undefined (a new window opens).
 */
function pickNoticeWindow(windows, origin) {
  const staff = windows.filter((c) => {
    try {
      const u = new URL(c.url);
      if (u.origin !== origin) return false;
      const path = u.pathname.replace(/\/+$/, '');
      return !/^\/(client|door)(\/|$)/.test(path) && path !== '/privacy/client';
    } catch {
      return false;
    }
  });
  return staff.find((c) => c.focused) || staff.find((c) => c.visibilityState === 'visible') || staff[0];
}

const NOTICE_ANSWER_MS = 1500;

/** Ask an open page to go to `path` itself (no reload, so unsaved work stays); true once it says it did. */
function askPageToOpen(client, path) {
  if (typeof client.postMessage !== 'function' || typeof MessageChannel !== 'function') return Promise.resolve(false);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (ok) => {
      clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.close();
      resolve(ok);
    };
    // An older page doesn't answer: moved the old way.
    const timer = setTimeout(() => finish(false), NOTICE_ANSWER_MS);
    channel.port1.onmessage = (e) => finish(Boolean(e.data && e.data.type === 'mico360-notice-opened'));
    try {
      client.postMessage({ type: 'mico360-open-notice', path }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = noticePath(event.notification.data && event.notification.data.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = pickNoticeWindow(windows, self.location.origin);
      if (open) {
        try {
          await open.focus();
        } catch {
          // Focus can be refused; the page can still move.
        }
        if (await askPageToOpen(open, path)) return;
        try {
          await open.navigate(target);
          return;
        } catch {
          // A window this worker doesn't control can't be moved: a new one opens instead.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

// The real public/sw.js, run with a fake service-worker world: caches, the network and the pages.
const SOURCE = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://task.mico360.test';

type Net = (url: string) => Response | Promise<Response>;
interface FakeRequest {
  url: string;
  method: string;
  mode: string;
}

function worker(opts: { kill?: boolean; net?: Net; putFails?: boolean | ((path: string) => boolean) } = {}) {
  let net: Net = opts.net ?? (() => new Response('nothing', { status: 404 }));
  const fetched: string[] = [];
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (k: string | FakeRequest) => {
    const raw = typeof k === 'string' ? k : k.url;
    return raw.startsWith('http') ? new URL(raw).pathname : raw;
  };
  const cacheOf = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      match: async (k: string | FakeRequest) => m.get(keyOf(k))?.clone(),
      put: async (k: string | FakeRequest, res: Response) => {
        const failing = typeof opts.putFails === 'function' ? opts.putFails(keyOf(k)) : opts.putFails;
        if (failing) throw new DOMException('quota', 'QuotaExceededError');
        // As the Cache API: putting a key again replaces it at the newest end.
        m.delete(keyOf(k));
        m.set(keyOf(k), res);
      },
      keys: async () => [...m.keys()].map((url) => ({ url: `${ORIGIN}${url}` })),
      delete: async (k: string | FakeRequest) => m.delete(keyOf(k)),
    };
  };
  const caches = {
    open: async (name: string) => cacheOf(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (k: string) => {
      for (const m of stores.values()) if (m.has(keyOf(k))) return m.get(keyOf(k))!.clone();
      return undefined;
    },
  };
  const listeners: Record<string, (e: unknown) => void> = {};
  const navigated: string[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined), matchAll: async () => [{ url: `${ORIGIN}/inspections/i1`, navigate: (u: string) => void navigated.push(u) }] },
    registration: { unregister: vi.fn(async () => true) },
  };
  const fetchedWith: { path: string; cache?: string }[] = [];
  const fetchFn = async (input: string | FakeRequest, init?: { cache?: string }) => {
    const url = typeof input === 'string' ? new URL(input, ORIGIN).href : input.url;
    fetched.push(new URL(url).pathname);
    fetchedWith.push({ path: new URL(url).pathname, cache: init?.cache });
    return net(url);
  };
  const source = opts.kill ? SOURCE.replace('const KILL_SWITCH = false;', 'const KILL_SWITCH = true;') : SOURCE;
  // A stand-in URLPattern (the worker only builds them for its routes).
  class URLPattern {
    constructor(public init: { pathname: string }) {}
  }
  // Timers through the test's own (so fake timers reach the worker).
  const timers = { setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms), clearTimeout: (t: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(t) };
  vm.runInContext(source, vm.createContext({ self, caches, fetch: fetchFn, URL, URLPattern, Response, Headers, console, ...timers }));

  async function lifecycle(type: 'install' | 'activate', extra: Record<string, unknown> = {}) {
    let done: unknown;
    listeners[type]!({ waitUntil: (p: unknown) => void (done = p), ...extra });
    await done;
  }
  /** What fetch events still have in progress (copies being kept), as their waitUntil promises. */
  const extended: Promise<unknown>[] = [];
  /**
   * A request through the worker: its answer, or null when the worker leaves it to the network. By default
   * it also waits for what the event keeps doing after answering (keeping a copy).
   */
  async function request(path: string, init: { method?: string; mode?: string; origin?: string; settle?: boolean } = {}): Promise<Response | null> {
    let answer: Promise<Response> | null = null;
    listeners.fetch!({
      request: { url: `${init.origin ?? ORIGIN}${path}`, method: init.method ?? 'GET', mode: init.mode ?? 'cors' },
      respondWith: (p: Promise<Response>) => void (answer = p),
      waitUntil: (p: Promise<unknown>) => void extended.push(p),
    });
    if (!answer) return null;
    const res = await answer;
    if (init.settle !== false) await Promise.all(extended.splice(0));
    return res;
  }
  async function message(data: unknown) {
    let done: unknown;
    listeners.message!({ data, waitUntil: (p: unknown) => void (done = p) });
    await done;
  }
  return { self, stores, fetched, fetchedWith, navigated, lifecycle, request, message, extended, setNet: (n: Net) => void (net = n) };
}

const html = (body = '<script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-abc.css">') =>
  new Response(`<!doctype html><html><head>${body}</head></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const js = (text = 'console.log(1)') => new Response(text, { status: 200, headers: { 'content-type': 'text/javascript' } });
const offline: Net = () => Promise.reject(new TypeError('Failed to fetch'));
/** What v2 keeps besides the page and its files (the worker's own list). */
const KEPT_SOURCE = /const KEPT = (\[[^\]]+\]);/.exec(SOURCE)?.[1];
const KEPT: string[] = KEPT_SOURCE ? (JSON.parse(KEPT_SOURCE.replace(/'/g, '"')) as string[]) : [];

describe('the service worker (public/sw.js)', () => {
  it('on install keeps the page and the files it loads first, and takes over at once', async () => {
    const w = worker({ net: (url) => (url.endsWith('/') ? html() : js()) });
    await w.lifecycle('install');
    expect(w.fetched.slice(0, 3)).toEqual(['/', '/assets/index-abc.js', '/assets/index-abc.css']);
    expect([...w.stores.get('mico360-shell-v3')!.keys()]).toContain('/__mico360-shell__');
    expect([...w.stores.get('mico360-assets-v3')!.keys()]).toEqual(['/assets/index-abc.js', '/assets/index-abc.css']);
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  // PWA (13 Nov): the cache version is v2, and installing also keeps the offline page, the manifest and
  // the icons — those only (never an API answer, a file or anything personal).
  it('v2: on install also keeps the offline page, the manifest and the icons — nothing else', async () => {
    const w = worker({ net: (url) => (url.endsWith('/') ? html() : js()) });
    await w.lifecycle('install');
    expect(KEPT).toEqual(['/offline.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/apple-touch-icon.png']);
    expect([...w.stores.get('mico360-shell-v3')!.keys()].sort()).toEqual(['/__mico360-shell__', ...KEPT].sort());
    expect([...w.stores.keys()].sort()).toEqual(['mico360-assets-v3', 'mico360-shell-v3']);
    // Fetched fresh, never from the browser's HTTP cache.
    expect(w.fetchedWith.filter((f) => KEPT.includes(f.path)).every((f) => f.cache === 'no-store')).toBe(true);
  });

  it('v2: a kept file the server can’t give (404, no signal) is simply not kept; installing still finishes', async () => {
    const w = worker({ net: (url) => (url.endsWith('/') ? html() : url.endsWith('.png') ? new Response('no', { status: 404 }) : js()) });
    await w.lifecycle('install');
    expect([...w.stores.get('mico360-shell-v3')!.keys()].sort()).toEqual(['/__mico360-shell__', '/manifest.webmanifest', '/offline.html']);
    const off = worker({ net: offline });
    await off.lifecycle('install');
    expect(off.self.skipWaiting).toHaveBeenCalled();
  });

  it('v2: the manifest and icons come from the network when it answers (and are kept up to date), else from the cache', async () => {
    const w = worker({ net: () => js('icon v1') });
    await w.lifecycle('install');
    w.setNet(() => js('icon v2'));
    expect(await (await w.request('/icons/icon-192.png'))!.text()).toBe('icon v2');
    w.setNet(offline);
    expect(await (await w.request('/icons/icon-192.png'))!.text()).toBe('icon v2');
    expect(await (await w.request('/manifest.webmanifest'))!.text()).toBe('icon v1');
    // A kept file never kept: offline, it fails as it would without the worker.
    const empty = worker({ net: offline });
    await expect(empty.request('/manifest.webmanifest')).rejects.toThrow('Failed to fetch');
    // A server error is passed on and the kept copy stays.
    w.setNet(() => new Response('oops', { status: 500 }));
    expect((await w.request('/manifest.webmanifest'))!.status).toBe(500);
    w.setNet(offline);
    expect(await (await w.request('/manifest.webmanifest'))!.text()).toBe('icon v1');
  });

  // 1.22 QA: a request sent as a page goes (a notification's Remove still waiting for its Undo, sent
  // kept-alive on a reload) was lost when the worker had to see it first. What it never handles goes
  // straight to the network now, without waking it (static routing, where the browser has it).
  it('on install sends what it never handles straight to the network, where the browser can', async () => {
    const addRoutes = vi.fn(async () => undefined);
    const w = worker({ net: (url) => (url.endsWith('/') ? html() : js()) });
    await w.lifecycle('install', { addRoutes });
    expect(addRoutes).toHaveBeenCalledTimes(1);
    const routes = (addRoutes.mock.calls[0] as unknown as [Array<{ condition: { urlPattern: { init: { pathname: string } } }; source: string }>])[0];
    expect(routes.every((r) => r.source === 'network')).toBe(true);
    expect(routes.map((r) => r.condition.urlPattern.init.pathname)).toEqual(['/api/*', '/socket.io/*', '/uploads/*', '/downloads/*', '/email-assets/*', '/client', '/client/*']);
    // A browser without static routing: installed as before.
    const older = worker({ net: (url) => (url.endsWith('/') ? html() : js()) });
    await older.lifecycle('install');
    expect(older.self.skipWaiting).toHaveBeenCalled();
    // A browser that refuses the routes: installed all the same.
    const refusing = worker({ net: (url) => (url.endsWith('/') ? html() : js()) });
    await refusing.lifecycle('install', { addRoutes: vi.fn(async () => Promise.reject(new TypeError('no'))) });
    expect(refusing.self.skipWaiting).toHaveBeenCalled();
    // The kill switch adds none.
    const killed = worker({ kill: true });
    const none = vi.fn(async () => undefined);
    await killed.lifecycle('install', { addRoutes: none });
    expect(none).not.toHaveBeenCalled();
  });

  it('page loads: the network first (the newest app), the last good page only without signal', async () => {
    const w = worker({ net: () => html('<title>new</title>') });
    const online = await w.request('/inspections/i1', { mode: 'navigate' });
    expect(await online!.text()).toContain('new');
    w.setNet(offline);
    const offlineLoad = await w.request('/inspections/i1', { mode: 'navigate' });
    expect(await offlineLoad!.text()).toContain('new');
    // A proxy's error page while the server restarts: the last good page.
    w.setNet(() => new Response('Bad gateway', { status: 502, headers: { 'content-type': 'text/html' } }));
    expect(await (await w.request('/projects', { mode: 'navigate' }))!.text()).toContain('new');
  });

  // Owner, 5 Dec 2026 (option A): a door screen (a tablet browser or the Room Display App) restarted with no
  // network opens /door from the last good page and its files; online it always gets the newest page.
  it('a door screen reopened with no signal: /door from the last good page and its files; online: the newest', async () => {
    const w = worker({ net: (url) => (url.endsWith('/') || url.endsWith('/door') ? html('<script type="module" src="/assets/index-v1.js"></script>') : js('v1 code')) });
    await w.lifecycle('install');
    await w.request('/door', { mode: 'navigate' });
    await w.request('/assets/index-v1.js');
    w.setNet(offline);
    expect(await (await w.request('/door', { mode: 'navigate' }))!.text()).toContain('/assets/index-v1.js');
    expect(await (await w.request('/assets/index-v1.js'))!.text()).toBe('v1 code');
    // A new release is live and the network is back: the new page, never the kept one.
    w.setNet((url) => (url.endsWith('/door') ? html('<script type="module" src="/assets/index-v2.js"></script>') : js('v2 code')));
    expect(await (await w.request('/door', { mode: 'navigate' }))!.text()).toContain('/assets/index-v2.js');
    // The door API is never kept (the page keeps its own last schedule).
    expect(await w.request('/api/v1/door/status')).toBeNull();
  });

  it('without a kept page and without signal, the page load fails as it would without the worker', async () => {
    const w = worker({ net: offline });
    await expect(w.request('/inspections/i1', { mode: 'navigate' })).rejects.toThrow('Failed to fetch');
  });

  // PWA: a page load that fails with no saved page shows the offline page ("You're offline…"); the last
  // good page still comes first.
  it('v2: without signal and no last good page, the offline page; with one, the last good page first', async () => {
    const w = worker({ net: (url) => (url.endsWith('/offline.html') ? new Response('<title>You’re offline</title>', { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('nothing', { status: 404 })) });
    await w.lifecycle('install');
    expect([...w.stores.get('mico360-shell-v3')!.keys()]).not.toContain('/__mico360-shell__');
    w.setNet(offline);
    const page = await w.request('/inspections/i1', { mode: 'navigate' });
    expect(await page!.text()).toContain('You’re offline');
    // Once a page has loaded, it is what comes back without signal (inspections keep working).
    w.setNet(() => html('<title>app</title>'));
    await w.request('/inspections/i1', { mode: 'navigate' });
    w.setNet(offline);
    expect(await (await w.request('/projects', { mode: 'navigate' }))!.text()).toContain('app');
  });

  it('the app’s files: from the cache once kept (they never change)', async () => {
    const w = worker({ net: () => js('v1') });
    expect(await (await w.request('/assets/InspectionPage-x1.js'))!.text()).toBe('v1');
    w.setNet(offline);
    expect(await (await w.request('/assets/InspectionPage-x1.js'))!.text()).toBe('v1');
    expect(w.fetched.filter((p) => p === '/assets/InspectionPage-x1.js')).toHaveLength(1);
  });

  it('never keeps the API, the client page, uploads, downloads, realtime or anything else', async () => {
    const w = worker({ net: () => js() });
    for (const path of ['/api/v1/inspections/i1', '/client/abc', '/uploads/p/rig.png', '/downloads/MICO360-Tasks.apk', '/socket.io/?EIO=4', '/email-assets/logo.png', '/build-info.json', '/sw.js', '/favicon.svg', '/robots.txt', '/icons/other.png']) {
      expect(await w.request(path), path).toBeNull();
    }
    expect(await w.request('/client/abcdef', { mode: 'navigate' })).toBeNull();
    expect(await w.request('/assets/x.js', { method: 'POST' })).toBeNull();
    expect(await w.request('/assets/x.js', { origin: 'https://cdn.example' })).toBeNull();
  });

  // 1.23.31 private file links: task and chat files come as /uploads/<key>?u=…&e=…&s=… — signed for one person,
  // checked by the server on every download. The worker must never answer or keep them.
  it('signed file links go straight to the network — as a picture, a fetch or a file opened in a tab — and are never kept', async () => {
    const w = worker({ net: () => new Response('png-bytes', { status: 200, headers: { 'content-type': 'image/png' } }) });
    await w.lifecycle('install');
    const signed = '/uploads/3f2b9c1e-8d4a-4b7e-9f10-2a6c5d7e8f90.png?u=cmh3k2x9a0001qz8f7w6v5u4t&e=toi7c0&s=b1QNySDo1yrsaM_kqgUyFbd_wu5TxhhEs4cMBptut0s';
    const fetchedBefore = w.fetched.length;
    for (const mode of ['no-cors', 'cors', 'same-origin', 'navigate']) expect(await w.request(signed, { mode }), mode).toBeNull();
    expect(await w.request(signed, { mode: 'navigate', origin: 'https://api.task.mico360.test' })).toBeNull();
    expect(w.fetched.slice(fetchedBefore)).toEqual([]); // the worker itself fetched nothing for them
    for (const [, store] of w.stores) expect([...store.keys()].filter((k) => k.startsWith('/uploads/'))).toEqual([]);
    // Where the browser supports static routing, /uploads/* never even wakes the worker (a pathname-only
    // pattern matches any query, so the signed links too).
    expect(SOURCE).toContain("'/uploads/*'");
    expect(SOURCE).toContain('/^\\/uploads\\//');
  });

  it('on activate removes older caches of its own (only its own, v1 too) and takes over open pages', async () => {
    const w = worker();
    w.stores.set('mico360-assets-v0', new Map());
    w.stores.set('mico360-assets-v1', new Map());
    w.stores.set('someone-else', new Map());
    w.stores.set('mico360-shell-v1', new Map());
    w.stores.set('mico360-shell-v3', new Map());
    await w.lifecycle('activate');
    expect([...w.stores.keys()].sort()).toEqual(['mico360-shell-v3', 'someone-else']);
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it('v2: opening the offline page itself never replaces the last good page', async () => {
    const w = worker({ net: () => html('<title>app</title>') });
    await w.request('/inspections/i1', { mode: 'navigate' });
    w.setNet(() => new Response('<title>You’re offline</title>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(await (await w.request('/offline.html', { mode: 'navigate' }))!.text()).toContain('offline');
    w.setNet(offline);
    expect(await (await w.request('/inspections/i1', { mode: 'navigate' }))!.text()).toContain('app');
  });

  // Review (13 Nov): a new worker installing while a page of the older build is open (the browser's own
  // update check) must not swap the last good page for the new build's: the open page's code is what was
  // kept, and an inspection reloaded offline must find it. The next real page load updates it.
  it('installing again keeps the last good page there is (its files still fetched); the first install keeps one', async () => {
    const w = worker({ net: (url) => (url.endsWith('/') ? html('<title>new</title><script type="module" src="/assets/index-new.js"></script>') : js()) });
    w.stores.set('mico360-shell-v3', new Map([['/__mico360-shell__', html('<title>old</title>')]]));
    await w.lifecycle('install');
    expect(await w.stores.get('mico360-shell-v3')!.get('/__mico360-shell__')!.clone().text()).toContain('old');
    expect([...w.stores.get('mico360-assets-v3')!.keys()]).toContain('/assets/index-new.js');
    // A last good page kept by the older worker (v1) counts too (activate carries it over).
    const older = worker({ net: (url) => (url.endsWith('/') ? html('<title>new</title>') : js()) });
    older.stores.set('mico360-shell-v1', new Map([['/__mico360-shell__', html('<title>old</title>')]]));
    await older.lifecycle('install');
    expect(older.stores.get('mico360-shell-v3')!.has('/__mico360-shell__')).toBe(false);
  });

  // Review (13 Nov): the cache rename (v1 → v2) must not lose what the older worker kept — the last good
  // page and the app's files (a page loaded just before the new worker took over put its code in v1).
  it('on activate carries the last good page and the kept /assets/ from its older caches, then removes them', async () => {
    const w = worker();
    w.stores.set('mico360-shell-v1', new Map([['/__mico360-shell__', html('<title>old</title>')]]));
    w.stores.set('mico360-assets-v1', new Map([['/assets/InspectionPage-n.js', js('n')], ['/assets/index-n.js', js('i')]]));
    w.stores.set('mico360-shell-v3', new Map([['/offline.html', html('<title>offline</title>')]]));
    w.stores.set('mico360-assets-v3', new Map([['/assets/index-n.js', js('i2')]]));
    await w.lifecycle('activate');
    expect([...w.stores.keys()].sort()).toEqual(['mico360-assets-v3', 'mico360-shell-v3']);
    expect(await w.stores.get('mico360-shell-v3')!.get('/__mico360-shell__')!.clone().text()).toContain('old');
    expect([...w.stores.get('mico360-assets-v3')!.keys()].sort()).toEqual(['/assets/InspectionPage-n.js', '/assets/index-n.js']);
    // What the new caches already hold wins.
    expect(await w.stores.get('mico360-assets-v3')!.get('/assets/index-n.js')!.clone().text()).toBe('i2');
    const kept = worker();
    kept.stores.set('mico360-shell-v1', new Map([['/__mico360-shell__', html('<title>old</title>')]]));
    kept.stores.set('mico360-shell-v3', new Map([['/__mico360-shell__', html('<title>current</title>')]]));
    await kept.lifecycle('activate');
    expect(await kept.stores.get('mico360-shell-v3')!.get('/__mico360-shell__')!.clone().text()).toContain('current');
  });

  // Self-review (13 Nov): a phone that used the app for months has a full v1 cache (300 files). Carrying it
  // all over and then trimming oldest-first would drop the new build's own files: only what fits comes
  // along, the newest first, and the current build's files stay.
  it('carries over only what fits (the newest), never pushing out the current build’s files', async () => {
    const w = worker();
    const old = new Map<string, Response>();
    for (let i = 0; i < 300; i++) old.set(`/assets/old-${String(i).padStart(3, '0')}.js`, js(`o${i}`));
    w.stores.set('mico360-assets-v1', old);
    w.stores.set('mico360-assets-v3', new Map([['/assets/index-new.js', js('new')], ['/assets/vendor-new.js', js('vendor')]]));
    await w.lifecycle('activate');
    const kept = [...w.stores.get('mico360-assets-v3')!.keys()];
    expect(kept).toHaveLength(300);
    expect(kept).toContain('/assets/index-new.js');
    expect(kept).toContain('/assets/vendor-new.js');
    // The newest of the old ones came along; the two oldest didn't.
    expect(kept).toContain('/assets/old-299.js');
    expect(kept).not.toContain('/assets/old-000.js');
    expect(kept).not.toContain('/assets/old-001.js');
  });

  it('a kept file the cache refuses to store (full) is still answered from the network', async () => {
    const w = worker({ net: () => js('fresh'), putFails: true });
    expect(await (await w.request('/manifest.webmanifest'))!.text()).toBe('fresh');
  });

  // Second review (13 Nov): a full phone (the cache refuses to write) must still get the network's answer
  // for a page and an app file — not the stale last good page, not a failure.
  it('a page or an app file the cache refuses to keep (full) is still answered from the network', async () => {
    const w = worker({ net: () => html('<title>fresh</title>'), putFails: true });
    expect(await (await w.request('/projects', { mode: 'navigate' }))!.text()).toContain('fresh');
    w.setNet(() => js('fresh js'));
    expect(await (await w.request('/assets/x-1.js'))!.text()).toBe('fresh js');
  });

  // Second review (13 Nov, from 1.17): the oldest-first trim deleted the files that never change name (the
  // vendor chunks, the fonts) — fetched first, so "oldest" for good — while the current last good page still
  // loads them: an offline reload was blank. What the last good page loads is never trimmed.
  it('never trims what the current last good page loads', async () => {
    const w = worker({ net: () => js() });
    const shell = html('<script type="module" src="/assets/index-cur.js"></script><link rel="modulepreload" href="/assets/vendor-react-stable.js"><link rel="stylesheet" href="/assets/index-cur.css">');
    const assets = new Map<string, Response>([['/assets/vendor-react-stable.js', js('vendor')], ['/assets/index-cur.js', js('index')], ['/assets/index-cur.css', js('css')]]);
    for (let i = 0; i < 297; i++) assets.set(`/assets/lazy-${String(i).padStart(3, '0')}.js`, js());
    w.stores.set('mico360-shell-v3', new Map([['/__mico360-shell__', shell]]));
    w.stores.set('mico360-assets-v3', assets);
    await w.request('/assets/another-new.js');
    const kept = [...w.stores.get('mico360-assets-v3')!.keys()];
    expect(kept).toHaveLength(300);
    for (const p of ['/assets/vendor-react-stable.js', '/assets/index-cur.js', '/assets/index-cur.css', '/assets/another-new.js']) expect(kept, p).toContain(p);
    expect(kept).not.toContain('/assets/lazy-000.js');
  });

  // Second review (13 Nov): carrying over must never lose the current build's files, even if a write fails,
  // and the v1 last good page comes over without its address.
  it('carry-over: the current build’s files survive a failed write; the old last good page loses its address', async () => {
    const w = worker({ putFails: (p) => p === '/assets/old-1.js' });
    const oldShell = html('<title>old</title>');
    Object.defineProperty(oldShell, 'url', { value: `${ORIGIN}/reset?token=secret-token` });
    w.stores.set('mico360-shell-v1', new Map([['/__mico360-shell__', oldShell]]));
    w.stores.set('mico360-assets-v1', new Map([['/assets/old-0.js', js()], ['/assets/old-1.js', js()], ['/assets/old-2.js', js()]]));
    w.stores.set('mico360-assets-v3', new Map([['/assets/index-new.js', js('new')]]));
    await w.lifecycle('activate');
    const kept = [...w.stores.get('mico360-assets-v3')!.keys()];
    expect(kept).toContain('/assets/index-new.js');
    expect(kept[kept.length - 1]).toBe('/assets/index-new.js');
    const shell = w.stores.get('mico360-shell-v3')!.get('/__mico360-shell__')!;
    expect(await shell.clone().text()).toContain('old');
    expect(shell.url).not.toContain('secret-token');
  });

  // Review (13 Nov): the last good page is kept without the address it came from (a password-reset link's
  // token in /reset?token=… must not stay in the cache's records).
  it('keeps the last good page without the address it was loaded from', async () => {
    const w = worker({
      net: (url) => {
        // A browser's answer knows its address, and so does its copy.
        const withUrl = (r: Response): Response => {
          const clone = r.clone.bind(r);
          Object.defineProperty(r, 'url', { value: url });
          Object.defineProperty(r, 'clone', { value: () => withUrl(clone()) });
          return r;
        };
        return withUrl(html('<title>app</title>'));
      },
    });
    const page = await w.request('/reset?token=secret-token', { mode: 'navigate' });
    expect(await page!.text()).toContain('app');
    const kept = w.stores.get('mico360-shell-v3')!.get('/__mico360-shell__')!;
    expect(kept.url).not.toContain('secret-token');
    expect(kept.headers.get('content-type')).toMatch(/text\/html/);
  });

  // Coordinator follow-up (13 Nov): a new worker waits until the old one has nothing in progress. One
  // request the server never answers (a dropped connection on a phone, a stuck proxy) kept every update —
  // and the kill switch — out until the browser closed (reproduced in Chrome). Every wait now has an end.
  describe('nothing it waits for can hold up an update', () => {
    const never = () => new Promise<Response>(() => {});
    afterEach(() => vi.useRealTimers());

    it('a page load the server never answers: the last good page after 30 s (the offline page if none)', async () => {
      vi.useFakeTimers();
      const w = worker({ net: () => html('<title>kept</title>') });
      await w.request('/projects', { mode: 'navigate' });
      w.setNet(never);
      const page = w.request('/inspections/i1', { mode: 'navigate' });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await (await page)!.text()).toContain('kept');
      const fresh = worker({ net: (url) => (url.endsWith('/offline.html') ? new Response('<title>You’re offline</title>', { status: 200, headers: { 'content-type': 'text/html' } }) : html()) });
      await fresh.lifecycle('install');
      fresh.stores.get('mico360-shell-v3')!.delete('/__mico360-shell__');
      fresh.setNet(never);
      const offlinePage = fresh.request('/x', { mode: 'navigate' });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await (await offlinePage)!.text()).toContain('offline');
    });

    it('an app file the server never answers: fails after 120 s, as a dropped connection would', async () => {
      vi.useFakeTimers();
      const w = worker({ net: never });
      const file = w.request('/assets/never-1.js');
      let settled = false;
      const failed = expect(file.finally(() => (settled = true))).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000);
      await failed;
    });

    // Second review (13 Nov): the limits covered the headers only — a body that stalls half-way (a phone's
    // link dying in a big file) still held the event while the copy was written. The page gets the answer
    // at once; keeping the copy is background work that gives up after 30 s.
    it('answers as soon as the headers arrive; keeping the copy can’t hold the event past 30 s', async () => {
      vi.useFakeTimers();
      const stalled = () =>
        new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('console.log(1)')) }), { status: 200, headers: { 'content-type': 'text/javascript' } });
      const w = worker({ net: stalled });
      const res = await w.request('/assets/big-1.js', { settle: false });
      expect(res!.status).toBe(200);
      expect(w.extended).toHaveLength(1);
      let done = false;
      void Promise.all(w.extended).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(done).toBe(true);
      const page = worker({ net: () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('<html>')) }), { status: 200, headers: { 'content-type': 'text/html' } }) });
      const pageRes = await page.request('/projects', { mode: 'navigate', settle: false });
      expect(pageRes!.status).toBe(200);
      let pageDone = false;
      void Promise.all(page.extended).then(() => (pageDone = true));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pageDone).toBe(true);
    });

    it('the manifest or an icon the server never answers: the kept copy after 30 s', async () => {
      vi.useFakeTimers();
      const w = worker({ net: () => js('kept icon') });
      await w.request('/icons/icon-192.png');
      w.setNet(never);
      const icon = w.request('/icons/icon-192.png');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await (await icon)!.text()).toBe('kept icon');
    });

    it('keeping the page’s files (its message) and installing end within 30 s whatever the server does', async () => {
      vi.useFakeTimers();
      const w = worker({ net: never });
      let kept = false;
      void w.message({ type: 'cache-assets', urls: ['/assets/a.js'] }).then(() => (kept = true));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(kept).toBe(true);
      let installed = false;
      void w.lifecycle('install').then(() => (installed = true));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(installed).toBe(true);
      expect(w.self.skipWaiting).toHaveBeenCalled();
    });

    it('an answer in time is used as before (nothing waits for the timer)', async () => {
      vi.useFakeTimers();
      const w = worker({ net: () => html('<title>fresh</title>') });
      expect(await (await w.request('/projects', { mode: 'navigate' }))!.text()).toContain('fresh');
    });
  });

  it('the never list is unchanged by v2 (the API, client pages, uploads, downloads, realtime, email pictures)', () => {
    const never = /const NEVER = \[(.+)\];/.exec(SOURCE)?.[1];
    expect(never).toBe(String.raw`/^\/api\//, /^\/client(\/|$)/, /^\/uploads\//, /^\/downloads\//, /^\/socket\.io\//, /^\/email-assets\//`);
    expect(SOURCE).toContain("const VERSION = 'v3';");
  });

  it('keeps the files a page loaded before it took over (its own /assets/ only)', async () => {
    const w = worker({ net: () => js() });
    await w.message({ type: 'cache-assets', urls: [`${ORIGIN}/assets/a.js`, '/assets/b.css', 'https://cdn.example/assets/c.js', '/api/v1/me', 'not a url ::'] });
    expect([...w.stores.get('mico360-assets-v3')!.keys()]).toEqual(['/assets/a.js', '/assets/b.css']);
  });

  it('the kill switch: removes its caches, unregisters, reloads the pages and handles nothing', async () => {
    const w = worker({ kill: true, net: () => html() });
    w.stores.set('mico360-shell-v1', new Map([['/__mico360-shell__', html()]]));
    w.stores.set('mico360-shell-v3', new Map([['/offline.html', html()], ['/manifest.webmanifest', js()]]));
    w.stores.set('mico360-assets-v3', new Map([['/assets/a.js', js()]]));
    w.stores.set('someone-else', new Map());
    await w.lifecycle('install');
    expect(w.fetched).toEqual([]);
    await w.lifecycle('activate');
    expect([...w.stores.keys()]).toEqual(['someone-else']);
    expect(w.self.registration.unregister).toHaveBeenCalled();
    expect(w.navigated).toEqual([`${ORIGIN}/inspections/i1`]);
    for (const path of ['/inspections/i1', '/offline.html']) expect(await w.request(path, { mode: 'navigate' }), path).toBeNull();
    for (const path of ['/manifest.webmanifest', '/icons/icon-192.png', '/assets/a.js']) expect(await w.request(path), path).toBeNull();
  });
});

// Offline app (Task 16, design §2): v3 keeps the whole app shell — index.html and every file in /sw-precache.json —
// under the build's own name, complete or not at all, so the installed app opens with no internet on any page.
describe('the service worker app shell (v3)', () => {
  type Build = { build: string; files: string[]; index?: string[] };
  const ENTRY = (id: string) => [`/assets/index-${id}.js`, `/assets/index-${id}.css`];
  const buildOf = (id: string, extra: string[] = []): Build => ({
    build: id,
    files: [...ENTRY(id), `/assets/vendor-${id}.js`, `/assets/BoardPage-${id}.js`, `/assets/CalendarPage-${id}.js`, `/assets/MeetingDetailPage-${id}.js`, `/assets/inter-${id}.woff2`, ...extra],
    index: ENTRY(id),
  });
  const indexOf = (id: string) => html(`<title>${id}</title><script type="module" src="/assets/index-${id}.js"></script><link rel="stylesheet" href="/assets/index-${id}.css">`);
  /** A site serving one build: its page, its precache list and its files (anything else: 404). */
  const site =
    (b: Build, opts: { failing?: string; page?: () => Response } = {}): Net =>
    (url) => {
      const path = new URL(url).pathname;
      if (path === '/sw-precache.json') return new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
      if (path === '/' || !path.includes('.')) return opts.page ? opts.page() : indexOf(b.build);
      if (path === opts.failing) return new Response('gone', { status: 404 });
      if (path.startsWith('/assets/')) return js(`code ${path}`);
      return new Response('nothing', { status: 404 });
    };
  const keysOf = (w: ReturnType<typeof worker>, name: string) => [...(w.stores.get(name)?.keys() ?? [])];
  const COMPLETE = '/__mico360-complete__';

  /** A page load of the installed app: the page's message asks for the app shell (fix round 1: only it does). */
  const installedLoad = (w: ReturnType<typeof worker>) => w.message({ type: 'cache-assets', urls: [], appShell: true });
  /** The worker installs and activates, then the installed app loads a page. */
  const installedApp = async (w: ReturnType<typeof worker>) => {
    await w.lifecycle('install');
    await w.lifecycle('activate');
    await installedLoad(w);
  };

  it('precache list loaded: the installed app’s page load reads /sw-precache.json fresh and keeps index.html and every file under the build’s name', async () => {
    const b = buildOf('b1');
    const w = worker({ net: site(b) });
    await installedApp(w);
    expect(w.fetchedWith.find((f) => f.path === '/sw-precache.json')?.cache).toBe('no-store');
    const kept = keysOf(w, 'mico360-app-b1');
    expect(kept).toEqual(expect.arrayContaining(['/index.html', COMPLETE, ...b.files]));
    expect(kept).toHaveLength(b.files.length + 2);
    expect(await w.stores.get('mico360-app-b1')!.get('/index.html')!.clone().text()).toContain('/assets/index-b1.js');
  });

  // Fix round 1 (I-1, design §2: "pre-cached for the installed app"): a tab or a door tablet never downloads the shell.
  it('only the installed app precaches: install alone, a tab’s page load and a page load online fetch no list', async () => {
    const w = worker({ net: site(buildOf('b1')) });
    await w.lifecycle('install');
    await w.lifecycle('activate');
    await w.request('/board', { mode: 'navigate' });
    await w.request('/door', { mode: 'navigate' });
    await w.message({ type: 'cache-assets', urls: ['/assets/index-b1.js'] });
    await w.message({ type: 'cache-assets', urls: [], appShell: false });
    expect(w.fetched).not.toContain('/sw-precache.json');
    expect([...w.stores.keys()].filter((k) => k.startsWith('mico360-app-'))).toEqual([]);
    expect(w.self.skipWaiting).toHaveBeenCalled();
    // The installed app's page load does.
    await installedLoad(w);
    expect(w.fetched).toContain('/sw-precache.json');
    expect(keysOf(w, 'mico360-app-b1')).toContain(COMPLETE);
  });

  it('offline navigation gets app shell: any page opens from the kept index.html, and a page chunk never opened before loads', async () => {
    const w = worker({ net: site(buildOf('b1')) });
    await installedApp(w);
    w.setNet(offline);
    for (const path of ['/board', '/calendar', '/meetings/m1', '/projects/p1?task=t1', '/door']) {
      const page = await w.request(path, { mode: 'navigate' });
      expect(await page!.text(), path).toContain('/assets/index-b1.js');
    }
    for (const file of ['/assets/BoardPage-b1.js', '/assets/CalendarPage-b1.js', '/assets/MeetingDetailPage-b1.js', '/assets/inter-b1.woff2']) {
      expect(await (await w.request(file))!.text(), file).toBe(`code ${file}`);
    }
    // Online, page loads still come from the network first (the newest app).
    w.setNet(site(buildOf('b1'), { page: () => html('<title>fresh</title>') }));
    expect(await (await w.request('/board', { mode: 'navigate' }))!.text()).toContain('fresh');
  });

  it('api never cached: the shell keeps only /assets/ files from the list; /api/, /uploads/ and /client/ still go straight to the network', async () => {
    const b = buildOf('b1', ['/api/v1/me', '/uploads/p/x.png', '/client/abc', 'https://cdn.example/assets/x.js']);
    const w = worker({ net: site(b) });
    await installedApp(w);
    expect(keysOf(w, 'mico360-app-b1')).toContain(COMPLETE);
    for (const [, store] of w.stores) expect([...store.keys()].filter((k) => /^\/(api|uploads|client)\b/.test(k) || k.includes('cdn.example'))).toEqual([]);
    expect(w.fetched.filter((p) => /^\/(api|uploads|client)\b/.test(p))).toEqual([]);
    for (const path of ['/api/v1/tasks', '/uploads/p/x.png', '/client/abc']) expect(await w.request(path), path).toBeNull();
    expect(await w.request('/client/abc', { mode: 'navigate' })).toBeNull();
  });

  it('source maps in the list are never fetched or kept', async () => {
    const b = buildOf('b1', ['/assets/index-b1.js.map']);
    const w = worker({ net: site(b) });
    await installedApp(w);
    expect(w.fetched).not.toContain('/assets/index-b1.js.map');
    expect(keysOf(w, 'mico360-app-b1')).toContain(COMPLETE);
    expect(keysOf(w, 'mico360-app-b1')).not.toContain('/assets/index-b1.js.map');
  });

  it('kill switch still unregisters: it reads no list, keeps nothing and removes the app shell caches too', async () => {
    const w = worker({ kill: true, net: site(buildOf('b2')) });
    w.stores.set('mico360-app-b1', new Map([['/index.html', indexOf('b1')], [COMPLETE, js('{}')]]));
    w.stores.set('mico360-shell-v3', new Map([['/offline.html', html()]]));
    w.stores.set('someone-else', new Map());
    await w.lifecycle('install');
    expect(w.fetched).toEqual([]);
    await w.lifecycle('activate');
    expect([...w.stores.keys()]).toEqual(['someone-else']);
    expect(w.self.registration.unregister).toHaveBeenCalled();
    expect(await w.request('/board', { mode: 'navigate' })).toBeNull();
    await w.message({ type: 'cache-assets', urls: ['/assets/index-b2.js'], appShell: true });
    expect(w.fetched).toEqual([]);
  });

  it('all or nothing: one file that fails leaves no usable half shell; the older complete shell stays and is used', async () => {
    const w = worker({ net: site(buildOf('b1')) });
    await installedApp(w);
    // b2 is deployed, but one of its files can't be fetched at the next page load.
    w.setNet(site(buildOf('b2'), { failing: '/assets/CalendarPage-b2.js' }));
    await installedLoad(w);
    await w.lifecycle('activate');
    expect(keysOf(w, 'mico360-app-b2')).not.toContain(COMPLETE);
    expect(keysOf(w, 'mico360-app-b2')).not.toContain('/index.html');
    expect(keysOf(w, 'mico360-app-b1')).toContain(COMPLETE);
    w.setNet(offline);
    expect(await (await w.request('/calendar', { mode: 'navigate' }))!.text()).toContain('/assets/index-b1.js');
    expect(await (await w.request('/assets/CalendarPage-b1.js'))!.text()).toBe('code /assets/CalendarPage-b1.js');
    // The next page load online finishes b2; only then is b1 removed.
    w.setNet(site(buildOf('b2')));
    await installedLoad(w);
    expect(keysOf(w, 'mico360-app-b2')).toContain(COMPLETE);
    expect(w.stores.has('mico360-app-b1')).toBe(false);
    w.setNet(offline);
    expect(await (await w.request('/calendar', { mode: 'navigate' }))!.text()).toContain('/assets/index-b2.js');
  });

  it('all or nothing: without any complete shell, a failed precache falls back as before (last good page, else the offline page)', async () => {
    const w = worker({ net: site(buildOf('b1'), { failing: '/assets/vendor-b1.js' }) });
    await installedApp(w);
    w.setNet(offline);
    // The last good page install kept (v2 behaviour) — never the half-kept shell's index.html.
    expect(keysOf(w, 'mico360-app-b1')).not.toContain('/index.html');
    expect(await (await w.request('/board', { mode: 'navigate' }))!.text()).toContain('<title>b1</title>');
    const empty = worker({ net: (url) => (url.endsWith('/offline.html') ? new Response('<title>You’re offline</title>', { status: 200, headers: { 'content-type': 'text/html' } }) : url.endsWith('/sw-precache.json') ? new Response('{}', { status: 200 }) : new Response('x', { status: 404 })) });
    await installedApp(empty);
    empty.setNet(offline);
    expect(await (await empty.request('/board', { mode: 'navigate' }))!.text()).toContain('You’re offline');
  });

  it('build id keying: a new deploy is kept under its own name at the next page load, and the old one goes only then', async () => {
    const w = worker({ net: site(buildOf('b1')) });
    await installedApp(w);
    // b2 is live; the worker file didn't change, so no install — the installed app's next page load refreshes the shell.
    w.setNet(site(buildOf('b2')));
    await installedLoad(w);
    expect(keysOf(w, 'mico360-app-b2')).toContain(COMPLETE);
    expect([...w.stores.keys()].filter((k) => k.startsWith('mico360-app-'))).toEqual(['mico360-app-b2']);
    w.setNet(offline);
    const page = await (await w.request('/board', { mode: 'navigate' }))!.text();
    expect(page).toContain('/assets/index-b2.js');
    expect(page).not.toContain('/assets/index-b1.js');
  });

  // Fix round 1 (I-2): the files are content-hashed — one a deploy didn't change is copied from the last shell, not fetched.
  it('a deploy copies unchanged chunks from the previous shell without fetching them again', async () => {
    const b1 = buildOf('b1');
    const w = worker({ net: site(b1) });
    await installedApp(w);
    const b2: Build = { build: 'b2', files: [...ENTRY('b2'), '/assets/vendor-b1.js', '/assets/BoardPage-b1.js', '/assets/CalendarPage-b2.js'], index: ENTRY('b2') };
    w.setNet(site(b2));
    const before = w.fetched.length;
    await installedLoad(w);
    const fetchedNow = w.fetched.slice(before);
    expect(fetchedNow).not.toContain('/assets/vendor-b1.js');
    expect(fetchedNow).not.toContain('/assets/BoardPage-b1.js');
    expect(fetchedNow).toContain('/assets/CalendarPage-b2.js');
    expect(keysOf(w, 'mico360-app-b2')).toEqual(expect.arrayContaining([COMPLETE, '/assets/vendor-b1.js', '/assets/BoardPage-b1.js']));
    expect(await w.stores.get('mico360-app-b2')!.get('/assets/vendor-b1.js')!.clone().text()).toBe('code /assets/vendor-b1.js');
  });

  // Fix round 1 (M3): a new build's run removes other builds' incomplete shells (a complete older one stays until then).
  it('a new build’s run removes other incomplete shells; the complete older one stays until the new one is complete', async () => {
    const w = worker({ net: site(buildOf('b3'), { failing: '/assets/vendor-b3.js' }) });
    w.stores.set('mico360-app-b1', new Map([['/index.html', indexOf('b1')], [COMPLETE, js('{"at":1}')]]));
    w.stores.set('mico360-app-b2', new Map([['/assets/index-b2.js', js()]]));
    await installedLoad(w);
    expect(w.stores.has('mico360-app-b2')).toBe(false);
    expect(keysOf(w, 'mico360-app-b1')).toContain(COMPLETE);
    expect(w.stores.has('mico360-app-b3')).toBe(true);
  });

  it('build id keying: an index.html that names files the list doesn’t (a deploy half-way) is never kept as the shell', async () => {
    const b = buildOf('b3');
    const w = worker({ net: site(b, { page: () => html('<script type="module" src="/assets/index-other.js"></script>') }) });
    await installedApp(w);
    expect(keysOf(w, 'mico360-app-b3')).not.toContain(COMPLETE);
    expect(keysOf(w, 'mico360-app-b3')).not.toContain('/index.html');
  });

  it('activate removes an older shell only when a newer one is complete; an incomplete one stays to be finished', async () => {
    const w = worker();
    w.stores.set('mico360-app-b0', new Map([['/index.html', indexOf('b0')], [COMPLETE, js('{"at":1}')]]));
    w.stores.set('mico360-app-b1', new Map([['/index.html', indexOf('b1')], [COMPLETE, js('{"at":2}')]]));
    w.stores.set('mico360-app-b2', new Map([['/assets/index-b2.js', js()]]));
    w.stores.set('mico360-shell-v2', new Map());
    await w.lifecycle('activate');
    expect([...w.stores.keys()].sort()).toEqual(['mico360-app-b1', 'mico360-app-b2']);
    const only = worker();
    only.stores.set('mico360-app-b1', new Map([['/index.html', indexOf('b1')], [COMPLETE, js('{"at":1}')]]));
    await only.lifecycle('activate');
    expect([...only.stores.keys()]).toEqual(['mico360-app-b1']);
  });

  // Fix round 1 (M7): a shell that can't be read never stops activate from taking over the open pages.
  it('activate still takes over the pages when removing older shells fails', async () => {
    const w = worker();
    w.stores.set('mico360-app-b1', new Map([[COMPLETE, js('{"at":1}')]]));
    w.stores.set('mico360-app-b2', new Map([[COMPLETE, js('{"at":2}')]]));
    const realKeys = w.stores.keys.bind(w.stores);
    let calls = 0;
    // The second look at the caches (the shells) fails.
    Object.defineProperty(w.stores, 'keys', { value: () => (++calls === 2 ? (() => { throw new Error('broken'); })() : realKeys()) });
    await w.lifecycle('activate');
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it('a missing or broken list changes nothing: installs as v2 did', async () => {
    const w = worker({ net: (url) => (url.endsWith('/sw-precache.json') ? new Response('not json', { status: 200 }) : url.endsWith('/') ? html() : js()) });
    await installedApp(w);
    expect([...w.stores.keys()].sort()).toEqual(['mico360-assets-v3', 'mico360-shell-v3']);
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });
});

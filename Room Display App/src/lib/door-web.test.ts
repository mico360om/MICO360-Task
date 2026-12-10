import { describe, expect, it, vi } from 'vitest';
import {
  DOOR_SAVED_KEY,
  DOOR_TOKEN_KEY,
  forgetPageScript,
  reloadWhenBack,
  webCacheMode,
  pageCacheMode,
  UNPAIRED_MESSAGE,
  INITIAL_WEB,
  allowNavigation,
  checkOutcome,
  doorPageUrl,
  parseDoorMessage,
  retryDelay,
  siteOrigin,
  tokenInjectionScript,
  webReducer,
} from './door-web';
import { DoorRequestError, NETWORK } from './door-api';

/** Run the injected script in a tiny fake page: its origin, its localStorage and the app's message bridge. */
function runInPage(script: string, origin: string, opts: { stored?: string | null; readyState?: string; session?: Map<string, string>; now?: number } = {}) {
  const store = new Map<string, string>();
  if (opts.stored) store.set(DOOR_TOKEN_KEY, opts.stored);
  const session = opts.session ?? new Map<string, string>();
  const reloads: number[] = [];
  const posted: string[] = [];
  const timers: Array<() => void> = [];
  const listeners: Array<() => void> = [];
  const window: Record<string, unknown> = {
    location: { origin, reload: () => reloads.push(1) },
    document: { readyState: opts.readyState ?? 'loading' },
    Date: { now: () => opts.now ?? 1_000_000 },
    sessionStorage: {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => void session.set(k, String(v)),
    },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    setInterval: (f: () => void) => timers.push(f),
    addEventListener: (_n: string, f: () => void) => listeners.push(f),
  };
  const result = new Function('window', `with (window) { return eval(${JSON.stringify(script)}); }`)(window);
  const tick = () => timers.forEach((f) => f());
  return { store, posted, tick, window, result, reloads, session };
}

describe('the door page address', () => {
  it('is the site’s /door page (the web router’s route), also under a sub-path', () => {
    expect(doorPageUrl('https://task.mico360.com')).toBe('https://task.mico360.com/door');
    expect(doorPageUrl('http://192.168.1.20:4000/tasks')).toBe('http://192.168.1.20:4000/tasks/door');
  });
  it('never carries the token', () => {
    expect(doorPageUrl('https://task.mico360.com')).not.toContain('rdt_');
  });
  it('siteOrigin drops a sub-path', () => {
    expect(siteOrigin('http://192.168.1.20:4000/tasks')).toBe('http://192.168.1.20:4000');
    expect(siteOrigin('not a url')).toBeNull();
  });
});

describe('navigation stays on the paired site', () => {
  const site = 'https://task.mico360.com';
  it('the site’s own pages load', () => {
    expect(allowNavigation('https://task.mico360.com/door', site)).toBe(true);
    expect(allowNavigation('https://task.mico360.com/uploads/logo.png?x=1', site)).toBe(true);
    expect(allowNavigation('about:blank', site)).toBe(true);
  });
  it('anything else is refused: another site, plain http of the same host, a look-alike, other schemes', () => {
    expect(allowNavigation('https://evil.example/door', site)).toBe(false);
    expect(allowNavigation('http://task.mico360.com/door', site)).toBe(false);
    expect(allowNavigation('https://task.mico360.com.evil.example/door', site)).toBe(false);
    expect(allowNavigation('https://task.mico360.com:8443/door', site)).toBe(false);
    expect(allowNavigation('file:///sdcard/x.html', site)).toBe(false);
    expect(allowNavigation('javascript:alert(1)', site)).toBe(false);
    expect(allowNavigation('intent://scan#Intent;end', site)).toBe(false);
    expect(allowNavigation('data:text/html,hi', site)).toBe(false);
    expect(allowNavigation('', site)).toBe(false);
  });
  it('an office server with a sub-path: same host and port only', () => {
    expect(allowNavigation('http://192.168.1.20:4000/tasks/door', 'http://192.168.1.20:4000/tasks')).toBe(true);
    expect(allowNavigation('http://192.168.1.21:4000/tasks/door', 'http://192.168.1.20:4000/tasks')).toBe(false);
  });
});

describe('handing the token to the page (injected before the page’s own code)', () => {
  const site = 'https://task.mico360.com';
  it('writes the token to the web door’s localStorage key on the paired site', () => {
    const page = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1.1.0' }), site);
    expect(page.store.get(DOOR_TOKEN_KEY)).toBe('rdt_abc');
    expect(page.window.MICO360_DOOR_APP).toEqual({ version: '1.1.0', platform: 'android' });
    expect(page.result).toBe(true);
  });
  it('uses the same key as the website (Web Portal DoorPage.tsx)', () => {
    expect(DOOR_TOKEN_KEY).toBe('mico360-door-token');
  });
  it('does nothing on any other origin', () => {
    const page = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), 'https://evil.example');
    expect(page.store.size).toBe(0);
    expect(page.window.MICO360_DOOR_APP).toBeUndefined();
  });
  it('a hostile token cannot break out of its string', () => {
    const token = '"); window.hacked = true; (" </script>\\';
    const script = tokenInjectionScript({ token, origin: site, appVersion: '1' });
    expect(script).not.toContain('</script>');
    expect(script).not.toContain(' ');
    const page = runInPage(script, site);
    expect(page.window.hacked).toBeUndefined();
    expect(page.store.get(DOOR_TOKEN_KEY)).toBe(token);
  });
  it('tells the app once when the page drops or replaces the token (the website unpaired it)', () => {
    const page = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), site);
    page.tick();
    expect(page.posted).toEqual([]);
    page.store.delete(DOOR_TOKEN_KEY);
    page.tick();
    page.tick();
    expect(page.posted).toEqual([JSON.stringify({ type: UNPAIRED_MESSAGE })]);
  });
  it('runs early (before the page’s code): no reload', () => {
    const page = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), site, { readyState: 'loading' });
    expect(page.reloads).toEqual([]);
  });
  it('runs late (Android may inject after the page started) and the page had no token: reloads once so the page reads it', () => {
    const session = new Map<string, string>();
    const first = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), site, { readyState: 'complete', session, now: 1_000_000 });
    expect(first.store.get(DOOR_TOKEN_KEY)).toBe('rdt_abc');
    expect(first.reloads).toEqual([1]);
    // The same again within 10 seconds (the page dropped it straight away): no reload loop.
    const again = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), site, { readyState: 'complete', session, now: 1_005_000 });
    expect(again.reloads).toEqual([]);
  });
  it('runs late but the page already had this token: no reload', () => {
    const page = runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' }), site, { readyState: 'complete', stored: 'rdt_abc' });
    expect(page.reloads).toEqual([]);
  });
  it('run twice in one page (early and at load end): one watcher, one message', () => {
    const script = tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' });
    const page = runInPage(script, site);
    new Function('window', `with (window) { return eval(${JSON.stringify(script)}); }`)(page.window);
    page.store.delete(DOOR_TOKEN_KEY);
    page.tick();
    expect(page.posted).toHaveLength(1);
  });
  it('the token is never in the address', () => {
    const script = tokenInjectionScript({ token: 'rdt_abc', origin: site, appVersion: '1' });
    expect(script).not.toMatch(/location\s*\.\s*(href|search|hash)\s*=/);
  });
});

describe('messages from the page', () => {
  const site = 'https://task.mico360.com';
  it('"mico-door:unpaired" from the paired site is understood (JSON or the bare word)', () => {
    expect(parseDoorMessage(JSON.stringify({ type: 'mico-door:unpaired' }), 'https://task.mico360.com/door', site)).toEqual({ type: 'unpaired' });
    expect(parseDoorMessage('mico-door:unpaired', 'https://task.mico360.com/door', site)).toEqual({ type: 'unpaired' });
  });
  it('from another origin, unknown or broken messages are ignored', () => {
    expect(parseDoorMessage(JSON.stringify({ type: 'mico-door:unpaired' }), 'https://evil.example/', site)).toBeNull();
    expect(parseDoorMessage(JSON.stringify({ type: 'other' }), 'https://task.mico360.com/door', site)).toBeNull();
    expect(parseDoorMessage('{not json', 'https://task.mico360.com/door', site)).toBeNull();
    expect(parseDoorMessage('', 'https://task.mico360.com/door', site)).toBeNull();
  });
});

describe('trying again', () => {
  it('waits 2, 4, 8 … seconds, never more than a minute', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
  it('a bad attempt number is treated as the first', () => {
    expect(retryDelay(-3)).toBe(2000);
    expect(retryDelay(Number.NaN)).toBe(2000);
  });
});

describe('the native check (the door API with the token)', () => {
  it('a turned-off screen → unpaired; no network → unreachable; any other answer → the site is up', () => {
    expect(checkOutcome(null)).toBe('ok');
    expect(checkOutcome(new DoorRequestError('x', 'DOOR_UNPAIRED', 401))).toBe('unpaired');
    expect(checkOutcome(new DoorRequestError('x', NETWORK, 0))).toBe('unreachable');
    expect(checkOutcome(new DoorRequestError('busy', 'ERROR', 503))).toBe('unreachable');
    expect(checkOutcome(new DoorRequestError('x', 'RATE_LIMITED', 429))).toBe('ok');
    expect(checkOutcome(new Error('?'))).toBe('unreachable');
  });
});

describe('the page’s state on the tablet', () => {
  it('loads, shows, and on a failed load says it can’t reach the site', () => {
    let s = webReducer(INITIAL_WEB, { type: 'loadStart' });
    expect(s.phase).toBe('loading');
    s = webReducer(s, { type: 'loadEnd' });
    expect(s).toMatchObject({ phase: 'shown', attempt: 0 });
    s = webReducer(s, { type: 'loadFailed' });
    expect(s).toMatchObject({ phase: 'offline', attempt: 0 });
  });
  it('each failed check waits longer; a good check reloads the page (key changes)', () => {
    let s = webReducer(INITIAL_WEB, { type: 'loadFailed' });
    s = webReducer(s, { type: 'checkFailed' });
    s = webReducer(s, { type: 'checkFailed' });
    expect(s.attempt).toBe(2);
    const key = s.reloadKey;
    s = webReducer(s, { type: 'reachable' });
    expect(s).toMatchObject({ phase: 'loading', attempt: 2 });
    expect(s.reloadKey).toBe(key + 1);
    s = webReducer(s, { type: 'loadEnd' });
    expect(s).toMatchObject({ phase: 'shown', attempt: 0 });
  });
  it('a check while the page is showing changes nothing (the page shows its own "Reconnecting…")', () => {
    const shown = webReducer(INITIAL_WEB, { type: 'loadEnd' });
    expect(webReducer(shown, { type: 'checkFailed' })).toBe(shown);
    expect(webReducer(shown, { type: 'reachable' })).toBe(shown);
  });
  it('reload by hand (admin) or after the page crashed', () => {
    const s = webReducer(webReducer(INITIAL_WEB, { type: 'loadEnd' }), { type: 'reload' });
    expect(s.phase).toBe('loading');
    expect(s.reloadKey).toBe(INITIAL_WEB.reloadKey + 1);
  });
});

describe('a spy never leaks the token', () => {
  it('the script logs nothing', () => {
    const log = vi.spyOn(console, 'log');
    runInPage(tokenInjectionScript({ token: 'rdt_abc', origin: 'https://task.mico360.com', appVersion: '1' }), 'https://task.mico360.com');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('offline start (5 Dec 2026)', () => {
  it('unpaired: the page’s token and last schedule are removed, only on the paired site', () => {
    const js = forgetPageScript('https://task.mico360.com');
    expect(js).toContain('"https://task.mico360.com"');
    expect(js).toContain(`removeItem("${DOOR_SAVED_KEY}")`);
    expect(js).toContain(`removeItem("${DOOR_TOKEN_KEY}")`);
    expect(DOOR_SAVED_KEY).toBe('mico360-door-last');
    const store = new Map<string, string>([[DOOR_SAVED_KEY, 'x'], [DOOR_TOKEN_KEY, 't'], ['other', 'y']]);
    const run = (origin: string) =>
      new Function('window', js)({ location: { origin }, localStorage: { removeItem: (k: string) => store.delete(k) } });
    run('https://elsewhere.example');
    expect(store.size).toBe(3);
    run('https://task.mico360.com');
    expect([...store.keys()]).toEqual(['other']);
  });
  it('the WebView’s cache: only with no network; online the site is always asked first', () => {
    expect(webCacheMode(true)).toBe('LOAD_CACHE_ELSE_NETWORK');
    expect(webCacheMode(false)).toBe('LOAD_DEFAULT');
  });
  it('a page loaded offline is loaded again once the site answers (not before, not twice)', () => {
    expect(reloadWhenBack({ loadedOffline: true, phase: 'shown', check: 'ok' })).toBe(true);
    expect(reloadWhenBack({ loadedOffline: true, phase: 'shown', check: 'unreachable' })).toBe(false);
    expect(reloadWhenBack({ loadedOffline: false, phase: 'shown', check: 'ok' })).toBe(false);
    expect(reloadWhenBack({ loadedOffline: true, phase: 'loading', check: 'ok' })).toBe(false);
  });
});

describe('the WebView cache follows the network (1.34.1, review 7 Dec 2026, row 44)', () => {
  it('started offline, network back: the page is asked of the site again (no stale page after a release)', () => {
    expect(pageCacheMode(false, true)).toBe('LOAD_DEFAULT');
  });
  it('online at start, network gone: the cached copy', () => {
    expect(pageCacheMode(true, false)).toBe('LOAD_CACHE_ELSE_NETWORK');
  });
  it('nothing heard since the start: the start decides', () => {
    expect(pageCacheMode(null, true)).toBe('LOAD_CACHE_ELSE_NETWORK');
    expect(pageCacheMode(null, false)).toBe('LOAD_DEFAULT');
    expect(pageCacheMode(null, null)).toBe('LOAD_DEFAULT');
  });
});

import { DoorRequestError, NETWORK } from './door-api';

/**
 * Door templates (owner 4 Dec 2026): the door's look is built once, on the website. After pairing, the app shows the
 * website's own door page (`<site>/door`, Web Portal/frontend/src/App.tsx) in a WebView, so new templates reach every
 * tablet without a new APK. The app keeps pairing, the administrator's code, keep-awake, kiosk and night dimming.
 *
 * The plain-TypeScript rules for that WebView live here (tested in door-web.test.ts):
 * - the token is handed over WITHOUT the address: a script injected before the page's own code writes it to the
 *   web door's localStorage key, and only when the page really is the paired site;
 * - the WebView never leaves the paired site (scheme, host and port must match);
 * - the postMessage contract (see UNPAIRED_MESSAGE);
 * - "Can't reach <site>. Trying again…" waits 2, 4, 8 … seconds (at most a minute) between checks.
 */

/** The website's key for the door token (Web Portal/frontend/src/pages/DoorPage.tsx, DOOR_TOKEN_KEY). */
export const DOOR_TOKEN_KEY = 'mico360-door-token';

/**
 * The website's key for the door's last schedule (Web Portal/frontend/src/components/rooms/door/door-saved.ts,
 * DOOR_SAVED_KEY): a door screen restarted with no network shows it with "Offline · last synced …" (5 Dec 2026).
 */
export const DOOR_SAVED_KEY = 'mico360-door-last';

/**
 * Unpaired (5 Dec 2026): the page's copy of the token and of the last schedule are removed from the WebView's
 * storage — only on the paired site's own page — so nothing of the room stays on the tablet.
 */
export function forgetPageScript(site: string): string {
  const origin = siteOrigin(site) ?? 'null';
  return `(function () {
  try {
    if (window.location.origin !== ${jsString(origin)}) return;
    window.localStorage.removeItem(${jsString(DOOR_SAVED_KEY)});
    window.localStorage.removeItem(${jsString(DOOR_TOKEN_KEY)});
  } catch (e) {}
})();
true;`;
}

/**
 * The postMessage contract, page → app: `window.ReactNativeWebView.postMessage(JSON.stringify({ type:
 * 'mico-door:unpaired' }))` (the bare string 'mico-door:unpaired' is accepted too). It means "this screen's token is
 * gone — show the app's pairing screen". The app checks the token with the server before it forgets it.
 *
 * Today's website doesn't send it itself: the injected script sends it for the page whenever the page removes or
 * replaces the token in localStorage (what DoorPage.tsx does on DOOR_UNPAIRED / `door:unpaired`). The app also
 * checks the door API with the token every minute, so an unpaired screen gets back to pairing either way.
 */
export const UNPAIRED_MESSAGE = 'mico-door:unpaired';

/** The website's door page for a paired site (the origin may carry a sub-path, e.g. an office server's /tasks). */
export function doorPageUrl(site: string): string {
  return `${site.replace(/\/+$/, '')}/door`;
}

/** scheme://host[:port] of the paired site, without its sub-path (null when it isn't an address). */
export function siteOrigin(site: string): string | null {
  try {
    const u = new URL(site);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** May the WebView open this address? Only the paired site itself (same scheme, host and port), or about:blank. */
export function allowNavigation(url: string, site: string): boolean {
  if (url === 'about:blank') return true;
  const want = siteOrigin(site);
  if (!want || !url) return false;
  return siteOrigin(url) === want;
}

/** A string as a JavaScript literal that is safe anywhere: JSON, plus the characters a page or old engine trips on. */
function jsString(s: string): string {
  return JSON.stringify(s)
    .replace(/</g, '\\u003C')
    .replace(/>/g, '\\u003E')
    .replace(new RegExp('\u2028', 'g'), '\\u2028')
    .replace(new RegExp('\u2029', 'g'), '\\u2029');
}

/**
 * The script that hands the token over. It is injected twice: before the page's own code
 * (injectedJavaScriptBeforeContentLoaded) and again when the page has loaded (injectedJavaScript), both main frame
 * only — on Android, react-native-webview 13.8 runs the "before" script from onPageStarted, which can be too late or
 * land in the previous document. It only acts when the page's origin is the paired site's:
 * - writes the token where the web door reads it (localStorage[DOOR_TOKEN_KEY]);
 * - if it ran late and the page had no (or another) token, reloads the page once (at most every 10 s) so the page
 *   reads it;
 * - tells the page it runs in the app (window.MICO360_DOOR_APP: version, platform — for a later web change that
 *   puts the app's version in the heartbeat);
 * - watches the key (one watcher per page): once the page removes or replaces the token, it posts
 *   UNPAIRED_MESSAGE to the app (once).
 */
export function tokenInjectionScript(o: { token: string; origin: string; appVersion: string }): string {
  const origin = siteOrigin(o.origin) ?? 'null';
  return `(function () {
  try {
    if (window.location.origin !== ${jsString(origin)}) return;
    var KEY = ${jsString(DOOR_TOKEN_KEY)};
    var TOKEN = ${jsString(o.token)};
    var RELOADED = 'mico360-door-app-reloaded';
    var before = window.localStorage.getItem(KEY);
    window.localStorage.setItem(KEY, TOKEN);
    window.MICO360_DOOR_APP = { version: ${jsString(o.appVersion)}, platform: 'android' };
    if (before !== TOKEN && window.document.readyState !== 'loading') {
      var last = Number(window.sessionStorage.getItem(RELOADED) || 0);
      if (window.Date.now() - last > 10000) {
        window.sessionStorage.setItem(RELOADED, String(window.Date.now()));
        window.location.reload();
        return;
      }
    }
    if (window.__mico360DoorWatch) return;
    window.__mico360DoorWatch = true;
    var told = false;
    var check = function () {
      if (told) return;
      var now = null;
      try { now = window.localStorage.getItem(KEY); } catch (e) { return; }
      if (now !== TOKEN && window.ReactNativeWebView) {
        told = true;
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: ${jsString(UNPAIRED_MESSAGE)} }));
      }
    };
    window.setInterval(check, 2000);
    window.addEventListener('storage', check);
  } catch (e) {}
})();
true;`;
}

export type DoorMessage = { type: 'unpaired' };

/** A message from the page: only from the paired site, only the contract's words. */
export function parseDoorMessage(data: string, fromUrl: string, site: string): DoorMessage | null {
  if (!allowNavigation(fromUrl, site) || fromUrl === 'about:blank' || !data) return null;
  if (data === UNPAIRED_MESSAGE) return { type: 'unpaired' };
  try {
    const m = JSON.parse(data) as { type?: unknown } | null;
    return m && typeof m === 'object' && m.type === UNPAIRED_MESSAGE ? { type: 'unpaired' } : null;
  } catch {
    return null;
  }
}

/** How long to wait before the next check after `attempt` failed ones: 2 s, 4 s, 8 s … at most a minute. */
export function retryDelay(attempt: number): number {
  const n = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return Math.min(60_000, 2_000 * 2 ** Math.min(n, 10));
}

export type CheckOutcome = 'ok' | 'unpaired' | 'unreachable';

/**
 * What a native check of the door API (GET /door/status with the token) says: null = it answered. A turned-off
 * screen is "unpaired"; no network or a server error (5xx) is "unreachable"; any other answer means the site is up.
 */
export function checkOutcome(err: unknown): CheckOutcome {
  if (err === null || err === undefined) return 'ok';
  if (!(err instanceof DoorRequestError)) return 'unreachable';
  if (err.code === 'DOOR_UNPAIRED') return 'unpaired';
  if (err.code === NETWORK || err.status >= 500) return 'unreachable';
  return 'ok';
}

/** The page on the tablet: loading, shown, or "Can't reach <site>" (offline) with the failed checks counted. */
export interface WebState {
  phase: 'loading' | 'shown' | 'offline';
  attempt: number;
  /** Changes to make the WebView load the page again. */
  reloadKey: number;
}

export type WebEvent =
  | { type: 'loadStart' }
  | { type: 'loadEnd' }
  | { type: 'loadFailed' }
  | { type: 'checkFailed' }
  | { type: 'reachable' }
  | { type: 'reload' };

export const INITIAL_WEB: WebState = { phase: 'loading', attempt: 0, reloadKey: 0 };

export function webReducer(s: WebState, e: WebEvent): WebState {
  switch (e.type) {
    case 'loadStart':
      return s.phase === 'loading' ? s : { ...s, phase: 'loading' };
    case 'loadEnd':
      return { ...s, phase: 'shown', attempt: 0 };
    case 'loadFailed':
      return { ...s, phase: 'offline' };
    case 'checkFailed':
      return s.phase === 'offline' ? { ...s, attempt: s.attempt + 1 } : s;
    case 'reachable':
      return s.phase === 'offline' ? { ...s, phase: 'loading', reloadKey: s.reloadKey + 1 } : s;
    case 'reload':
      return { ...s, phase: 'loading', reloadKey: s.reloadKey + 1 };
  }
}

/**
 * Offline start, the app's safety net (5 Dec 2026). The website's service worker keeps the door page and its files
 * (https sites and localhost); an office server on plain http has no service worker, so when the tablet has no
 * network as the page loads the WebView takes the page from its own cache. Online it always asks the site first
 * (never a stale page after a new website release); a page loaded from the cache is loaded again once the site
 * answers.
 */
export type WebCacheMode = 'LOAD_DEFAULT' | 'LOAD_CACHE_ELSE_NETWORK';
export function webCacheMode(offline: boolean): WebCacheMode {
  return offline ? 'LOAD_CACHE_ELSE_NETWORK' : 'LOAD_DEFAULT';
}

/** The network is back: should the page (loaded while offline) be loaded again? Only once the site answers. */
export function reloadWhenBack(o: { loadedOffline: boolean; phase: WebState['phase']; check: CheckOutcome }): boolean {
  return o.loadedOffline && o.phase === 'shown' && o.check === 'ok';
}

/**
 * 1.34.1 (review 7 Dec 2026, row 44): the cache mode as the page is (re)loaded — the network as NetInfo last said
 * (`downNow`, kept up to date by its listener), the start's answer only until NetInfo has said anything. Before, the
 * start's "offline" stuck for the whole run, so a tablet started without a network kept loading its cached (old)
 * page after a website release.
 */
export function pageCacheMode(downNow: boolean | null, downAtStart: boolean | null): WebCacheMode {
  return webCacheMode(downNow ?? downAtStart ?? false);
}

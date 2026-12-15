import { isExtensionSource } from './error-redact';
import { isAiRequest } from './ai-requests';
import type { ErrorReport, ErrorReporter } from './error-reporter';
import type { RequestDone } from './api-client';
import { createPageLifecycle, type PageLifecycle } from './page-lifecycle';

/** When a page counts as slow (1.22.4, the Error log's Slow). */
export const SLOW = {
  /** The page took this long to load. */
  loadMs: 8000,
  /** Its largest content was shown after this long ("poor" largest contentful paint). */
  lcpMs: 4000,
  /** A click or key press took this long to answer ("poor" interaction to next paint). */
  inpMs: 500,
  /** The layout jumped this much ("poor" cumulative layout shift). */
  cls: 0.25,
  /** 1.26.1: layout shifts count in a page's first this many ms (it opening, not it updating hours later). */
  clsWindowMs: 15_000,
  /** An API request took this long. */
  apiMs: 10_000,
  /**
   * 1.23.14: a page-show time (largest content, page load) over this is the page in the background — a
   * sleeping machine, a tab left behind — never slowness: it is not reported.
   */
  maxPageMs: 120_000,
  /**
   * 1.23.0: a request that waits on the AI (ai-requests.ts) took this long — an AI answer legitimately
   * takes a while (the provider is given minutes); one that fails is still logged as an error.
   */
  aiApiMs: 60_000,
};

/**
 * 15 Dec 2026: a page still on an older version after its one reload asked for one of its files (gone with the
 * update): the update's row, with the file (/assets/…) when it is known.
 */
export function olderVersionCode(fileOrMessage: string | null | undefined): ErrorReport {
  const file = /\/assets\/[^\s'"()?#]+/.exec(String(fileOrMessage ?? ''))?.[0];
  return file ? { kind: 'UPDATE', detail: 'code', resource: file } : { kind: 'UPDATE', detail: 'code' };
}

/** A failed load of the site's own code — usually a page left open across a deployment. */
export const CHUNK_FAILURE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;
/** A request that never got an answer: the network report covers it, not an error. */
const LOST = /^(Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|Network request failed)$/i;

type Sink = Pick<ErrorReporter, 'report' | 'flush'>;

let leaving = false;
/** Is the page going away (a reload, another address, the tab closing)? Its requests then fail on purpose. */
export function isLeaving(): boolean {
  return leaving;
}

/** A Server-Timing duration: a plain number of milliseconds (at most 1e9, what the server takes). */
const DURATION = /^\d+(\.\d+)?$/;
/** The Server-Timing metrics read: the server's time, the database's, and (1.34.2) the time it was stuck. */
const TIMED_METRICS = new Set(['app', 'db', 'busy', 'stall']);

/**
 * 1.23.3 — the server's own time on a request and its time in the database, from the answer's
 * Server-Timing header (`app;dur=9912.3, db;dur=9700.1`; a proxy may add metrics of its own). Null
 * without the server's time. 1.34.2: and how long the server was stuck on other work while the request ran
 * (`busy`) and just before it could read it (`stall`) — said only when it was (the server's event-loop watch).
 */
export function serverTimingOf(header: string | null | undefined): { serverMs: number; dbMs: number | null; busyMs?: number; stallMs?: number } | null {
  const durations = new Map<string, number>();
  for (const metric of String(header ?? '').split(',')) {
    const [name = '', ...params] = metric.split(';').map((p) => p.trim());
    const key = name.toLowerCase();
    if (!TIMED_METRICS.has(key) || durations.has(key)) continue;
    const dur = params.map((p) => /^dur\s*=\s*"?([^"]*)"?$/i.exec(p)?.[1]?.trim()).find((v) => v !== undefined);
    const ms = dur && DURATION.test(dur) ? Number(dur) : NaN;
    if (Number.isFinite(ms) && ms <= 1e9) durations.set(key, ms);
  }
  const serverMs = durations.get('app');
  if (serverMs === undefined) return null;
  const busyMs = durations.get('busy');
  const stallMs = durations.get('stall');
  return { serverMs, dbMs: durations.get('db') ?? null, ...(busyMs ? { busyMs } : {}), ...(stallMs ? { stallMs } : {}) };
}

/** 1.23.23: a failed read's tries, as its report's value (the Error log says "Tried 3 times"); nothing for one try. */
export function triesOf(info: Pick<RequestDone, 'tries'>): { value?: number } {
  const n = info.tries;
  return typeof n === 'number' && Number.isInteger(n) && n > 1 ? { value: n } : {};
}

/**
 * What the API client tells about one request: a request that never reached the server while the
 * device says it is online (blocked on the way: a firewall, a proxy, an antivirus) is a network
 * problem; one that took over 10 s is slow (one that waits on the AI: over a minute) — 1.23.3: with
 * the server's time and its time in the database when the answer said them. The server logs its own
 * errors, so an answer is not one. 1.23.23: a failed read the API client tried more than once says how many
 * tries it took (value).
 */
export function requestReport(info: RequestDone, ctx: { online: boolean; leaving: boolean }): ErrorReport | null {
  if (info.path.startsWith('/client-errors')) return null;
  const resource = `${info.method.toUpperCase()} /api/v1${info.path}`;
  if (info.status === 0) return ctx.online && !ctx.leaving ? { kind: 'NETWORK', detail: 'api', resource, ...triesOf(info) } : null;
  // 15 Dec 2026: an AI request answered with a failure waited on the AI — the server logs that failure itself.
  if (info.status >= 400 && isAiRequest(info.method, info.path)) return null;
  if (info.ms > (isAiRequest(info.method, info.path) ? SLOW.aiApiMs : SLOW.apiMs)) {
    const timing = serverTimingOf(info.serverTiming);
    const report: ErrorReport = { kind: 'SLOW', detail: 'api', value: Math.round(info.ms), resource };
    if (timing) {
      report.serverMs = timing.serverMs;
      if (timing.dbMs !== null) report.dbMs = timing.dbMs;
      // 1.34.2: how long the server was stuck on other work.
      if (timing.busyMs) report.busyMs = timing.busyMs;
      if (timing.stallMs) report.stallMs = timing.stallMs;
    }
    return report;
  }
  return null;
}

/** The largest "session" of layout shifts (gaps under 1 s, at most 5 s long): the page's layout-shift score. */
export function layoutShiftScore(entries: { startTime: number; value: number; hadRecentInput: boolean }[]): number {
  let best = 0;
  let session = 0;
  let start = 0;
  let last = 0;
  for (const e of entries) {
    if (e.hadRecentInput) continue;
    if (session && (e.startTime - last > 1000 || e.startTime - start > 5000)) session = 0;
    if (!session) start = e.startTime;
    session += e.value;
    last = e.startTime;
    best = Math.max(best, session);
  }
  return best;
}

const pathOf = (win: Window) => {
  try {
    return win.location.pathname;
  } catch {
    return '/';
  }
};

/** Plain words for what kind of element a click or key press was on (never its text, label or value). */
const ELEMENT_WORDS: [string, string][] = [
  ['a, [role="link"]', 'a link'],
  ['button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"], summary', 'a button'],
  ['input[type="checkbox"], [role="checkbox"]', 'a tick box'],
  ['input[type="radio"], [role="radio"]', 'a choice'],
  ['[role="switch"]', 'a switch'],
  ['select, [role="listbox"], [role="combobox"], [role="option"]', 'a list'],
  ['[role="tab"]', 'a tab'],
  ['[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]', 'a menu item'],
  ['textarea, input, [role="textbox"], [role="searchbox"]', 'a text box'],
  ['[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]', 'a text editor'],
];

/**
 * 1.23.14 — what a slow click or key press was on, in plain words ("a click on a button", "a key press in a
 * text box"): the kind of event and of the element (or its nearest clickable ancestor), never its text.
 */
export function interactionText(eventName: string, target: Element | null | undefined): string {
  const name = String(eventName ?? '').toLowerCase();
  const key = /^key/.test(name);
  const tap = /^touch/.test(name);
  const what = key ? 'a key press' : tap ? 'a tap' : 'a click';
  if (!target || typeof target.closest !== 'function') return what;
  let words = 'the page';
  try {
    for (const [selector, w] of ELEMENT_WORDS) {
      if (target.closest(selector)) {
        words = w;
        break;
      }
    }
  } catch {
    // An element the selectors can't read: just the event.
    return what;
  }
  return `${what} ${key && (words === 'a text box' || words === 'a text editor') ? 'in' : 'on'} ${words}`;
}

/**
 * Slow pages, measured with the browser's own PerformanceObserver (no package). Returns what to run when the page is hidden.
 *
 * 1.23.14 — only while the page is on screen (web-vitals' rules): a page-show time (largest content, page
 * load) counts only from what happened before the page was first hidden, from a prerendered page's
 * activation, never from a page restored from the back-forward cache, and never over 2 minutes (that is the
 * page in the background). A slow click or key press, or a layout shift, while the page was hidden or frozen
 * isn't the page's.
 */
function observePerformance(win: Window, sink: Sink, life: PageLifecycle): { finish: () => void; stop: () => void } {
  const observers: PerformanceObserver[] = [];
  const PO = (win as Window & { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
  const supported: readonly string[] = PO?.supportedEntryTypes ?? [];
  let lcp = { ms: 0, page: '/' };
  const shifts: { startTime: number; value: number; hadRecentInput: boolean }[] = [];
  let shiftPage = '/';
  // 1.26.1: the page now showing and when it opened (a page opened inside the site starts again).
  let openPage = pathOf(win);
  let openedAt = 0;
  let finished = false;
  /** A page-show time from the activation; null when it doesn't count (shown after the page was first hidden, or too long). */
  const shown = (at: number): number | null => {
    if (!(at < life.firstHiddenTime())) return null;
    const ms = Math.max(0, at - life.activationStart());
    return ms > SLOW.maxPageMs ? null : ms;
  };
  const watch = (type: string, onEntries: (entries: PerformanceEntry[]) => void, extra: Record<string, unknown> = {}) => {
    if (!PO || !supported.includes(type)) return;
    try {
      const o = new PO((list) => {
        try {
          onEntries(list.getEntries());
        } catch {
          // A reading we can't take is just not reported.
        }
      });
      o.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      observers.push(o);
    } catch {
      // Older browsers: no such reading.
    }
  };
  watch('largest-contentful-paint', (entries) => {
    if (finished || life.restored()) return;
    // The latest one shown before the page was first hidden (a later one is the page coming back).
    for (const e of entries) {
      if (e.startTime < life.firstHiddenTime()) lcp = { ms: e.startTime, page: pathOf(win) };
    }
  });
  watch('layout-shift', (entries) => {
    for (const e of entries as (PerformanceEntry & { value?: number; hadRecentInput?: boolean })[]) {
      if (life.awayBetween(e.startTime, e.startTime)) continue;
      const page = pathOf(win);
      if (page !== openPage) {
        openPage = page;
        openedAt = e.startTime;
      }
      if (e.startTime - openedAt > SLOW.clsWindowMs) continue;
      shifts.push({ startTime: e.startTime, value: Number(e.value) || 0, hadRecentInput: !!e.hadRecentInput });
    }
    if (shifts.length > 500) shifts.splice(0, shifts.length - 500);
    shiftPage = pathOf(win);
  });
  watch(
    'event',
    (entries) => {
      for (const e of entries as (PerformanceEntry & { interactionId?: number; target?: Element | null })[]) {
        if (!e.interactionId || !(e.duration > SLOW.inpMs)) continue;
        // A click or key press the page couldn't answer because it was hidden or frozen isn't slow.
        if (life.awayBetween(e.startTime, e.startTime + e.duration)) continue;
        sink.report({ kind: 'SLOW', detail: 'inp', value: Math.round(e.duration), resource: interactionText(e.name, e.target) });
      }
    },
    { durationThreshold: 104 },
  );

  let loadTimer: number | undefined;
  const onLoad = () => {
    loadTimer = win.setTimeout(() => {
      try {
        if (life.restored()) return;
        const nav = win.performance?.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
        if (!nav) return; // no timing: nothing to say (never the time the page has been open)
        const ms = shown(nav.loadEventEnd || nav.duration);
        if (ms !== null && ms > SLOW.loadMs) sink.report({ kind: 'SLOW', detail: 'load', value: Math.round(ms), page: pathOf(win) });
      } catch {
        // No timing: nothing to say.
      }
    }, 0);
  };
  if (win.document.readyState === 'complete') onLoad();
  else win.addEventListener('load', onLoad, { once: true });

  return {
    finish() {
      if (finished) return;
      finished = true;
      const ms = life.restored() ? null : shown(lcp.ms);
      if (ms !== null && ms > SLOW.lcpMs) sink.report({ kind: 'SLOW', detail: 'lcp', value: Math.round(ms), page: lcp.page });
      const cls = layoutShiftScore(shifts);
      if (cls > SLOW.cls) sink.report({ kind: 'SLOW', detail: 'cls', value: Math.round(cls * 1000) / 1000, page: shiftPage });
    },
    stop() {
      for (const o of observers) o.disconnect();
      win.removeEventListener('load', onLoad);
      if (loadTimer !== undefined) win.clearTimeout(loadTimer);
    },
  };
}

/** 1.24.5: a site picture that failed is tried again after these waits (about a minute in all). */
export const PICTURE_RETRY_MS: readonly number[] = [2_000, 8_000, 20_000, 30_000];

/**
 * 1.24.5 — the live Error log's "A picture file didn't load: /assets/logo-….png" (on /login, no one signed in):
 * the logos are in the build, and failed for a moment (the site restarting for an update while the page came
 * from the installed app's copy, or the connection). Try the picture again a few times apart: true when it
 * loads ('loaded'), the page was left, hidden or offline meanwhile ('skipped': nothing that stands, nothing
 * shown again), or it still fails ('failed').
 */
export type PictureRetry = 'loaded' | 'skipped' | 'failed';
export async function retryPicture(url: string, world: { wait: (ms: number) => Promise<void>; loads: (url: string) => Promise<boolean>; onScreen: () => boolean }): Promise<PictureRetry> {
  for (const ms of PICTURE_RETRY_MS) {
    await world.wait(ms);
    if (!world.onScreen()) return 'skipped';
    try {
      if (await world.loads(url)) return 'loaded';
    } catch {
      // Still failing: tried again next time.
    }
  }
  return world.onScreen() ? 'failed' : 'skipped';
}

/**
 * Listens for what goes wrong on the page and hands it to the reporter: uncaught errors and promise
 * rejections (a failed load of the site's code after a deploy is a "chunk" error), the site's own
 * script / style / picture files that fail to load, what the security policy blocks, and slow pages.
 * Each listener is wrapped: nothing here can throw at the page. Returns a function that removes them.
 */
export function installErrorCapture(
  win: Window,
  sink: Sink,
  opts: {
    origin: string;
    /**
     * 1.23.2: the site's own code failed to load (a script or style of /assets/, a chunk error): does the
     * failure stand? A page that reloads to a newer build by itself (update-recovery) says no, and it isn't
     * recorded. Absent: it always stands. 15 Dec 2026: 'older-version' — the page already reloaded once for the newer
     * build and is still the older one: told as the update's row (UPDATE code), never as a blocked file or an error.
     */
    codeFailureStands?: () => Promise<boolean | 'older-version'>;
    /** 1.23.14: whether the page was on screen (error-reporting shares one with the API requests); made here when absent. */
    lifecycle?: PageLifecycle;
    /**
     * 1.24.5: a site picture (/assets/) failed: is it fine when tried again (retryPicture)? Yes: it is shown
     * again and not recorded. Absent: it is recorded at once (as before).
     */
    pictureLoads?: (url: string) => Promise<PictureRetry>;
  },
): () => void {
  const ownLifecycle = opts.lifecycle ? null : createPageLifecycle(win);
  /** 1.24.5: the site pictures shown again after a failure (once each). */
  const reshown = new Set<string>();
  const life = (opts.lifecycle ?? ownLifecycle)!;
  /** Report a code-loading failure only when it stands (the automatic reload can't help). */
  const reportCode = (report: ErrorReport) => {
    if (!opts.codeFailureStands) return sink.report(report);
    void opts.codeFailureStands().then(
      (stands) => {
        if (stands === 'older-version') sink.report(olderVersionCode(report.resource ?? report.message));
        else if (stands) sink.report(report);
      },
      () => sink.report(report),
    );
  };
  const safe = <E extends Event>(fn: (e: E) => void) => (e: E) => {
    try {
      fn(e);
    } catch {
      // Capturing must never be what breaks the page.
    }
  };

  const onError = safe((e: Event) => {
    const el = e.target as (Element & { src?: string; href?: string; rel?: string }) | null;
    if (el && el !== (win as unknown) && typeof el.tagName === 'string') {
      const tag = el.tagName.toLowerCase();
      if (tag !== 'script' && tag !== 'link' && tag !== 'img') return;
      if (tag === 'link' && !/stylesheet|modulepreload|preload|icon/i.test(el.rel ?? '')) return;
      const url = String((tag === 'link' ? el.href : el.src) ?? '');
      if (!url.startsWith(`${opts.origin}/`)) return; // another site's file isn't the site's
      const path = url.slice(opts.origin.length).split(/[?#]/)[0]!;
      if (path.startsWith('/uploads/') || path.startsWith('/api/')) return; // someone's picture, not the site's own files
      const blocked: ErrorReport = { kind: 'BLOCKED', detail: 'resource', tag: tag as 'script' | 'link' | 'img', resource: path };
      if (tag !== 'img' && path.startsWith('/assets/')) reportCode(blocked);
      else if (tag === 'img' && opts.pictureLoads && path.startsWith('/assets/') && !reshown.has(url)) {
        // 1.24.5: a moment's failure (the site restarting for an update, the connection) is tried again;
        // a picture is shown again once at most — failing after that, it is recorded.
        const img = el as HTMLImageElement;
        void opts.pictureLoads(url).then(
          (result) => {
            if (result === 'failed') return sink.report(blocked);
            // Shown after all (still the same picture: the page may have moved on).
            if (result === 'loaded' && img.isConnected && img.src === url) {
              reshown.add(url);
              img.src = url;
            }
          },
          () => sink.report(blocked),
        );
      } else sink.report(blocked);
      return;
    }
    if (!(e instanceof ErrorEvent)) return;
    if (isExtensionSource(e.filename)) return;
    const err = e.error as { name?: unknown; message?: unknown; stack?: unknown } | null | undefined;
    const message = err && typeof err.message === 'string' ? `${typeof err.name === 'string' ? err.name : 'Error'}: ${err.message}` : String(e.message ?? '').replace(/^Uncaught\s+/, '');
    const report: ErrorReport = { kind: 'ERROR', detail: CHUNK_FAILURE.test(message) ? 'chunk' : 'error', message };
    if (err && typeof err.stack === 'string') report.stack = err.stack;
    if (report.detail === 'chunk') reportCode(report);
    else sink.report(report);
  });

  const onRejection = safe((e: Event) => {
    const reason = (e as PromiseRejectionEvent).reason as unknown;
    let message: string;
    let stack: string | undefined;
    if (reason && typeof reason === 'object' && typeof (reason as { message?: unknown }).message === 'string') {
      const r = reason as { name?: unknown; message: string; stack?: unknown };
      const name = typeof r.name === 'string' ? r.name : 'Error';
      // The server logs its own refusals and errors; a lost connection is a network report; an abort is wanted.
      if (name === 'ApiError' || name === 'AbortError' || LOST.test(r.message)) return;
      message = `${name}: ${r.message}`;
      if (typeof r.stack === 'string') stack = r.stack;
    } else if (typeof reason === 'string') {
      message = reason;
    } else {
      message = 'A promise was rejected without an error';
    }
    const report: ErrorReport = { kind: 'ERROR', detail: CHUNK_FAILURE.test(message) ? 'chunk' : 'rejection', message };
    if (stack) report.stack = stack;
    if (report.detail === 'chunk') reportCode(report);
    else sink.report(report);
  });

  const onViolation = safe((e: Event) => {
    const v = e as SecurityPolicyViolationEvent;
    if (isExtensionSource(v.sourceFile) || isExtensionSource(v.blockedURI)) return;
    const directive = v.effectiveDirective || v.violatedDirective;
    if (!directive) return;
    sink.report({ kind: 'BLOCKED', detail: 'csp', directive, resource: v.blockedURI || null });
  });

  const perf = (() => {
    try {
      return observePerformance(win, sink, life);
    } catch {
      return { finish() {}, stop() {} };
    }
  })();

  const onHidden = safe(() => {
    if (win.document.visibilityState !== 'hidden') {
      leaving = false; // back on the page (a "Leave site?" prompt was cancelled, or the tab came back)
      return;
    }
    perf.finish();
    void sink.flush({ hidden: true });
  });
  const onLeave = safe(() => {
    leaving = true;
    perf.finish();
    void sink.flush({ hidden: true });
  });
  const onBeforeUnload = safe(() => {
    leaving = true;
  });
  const onShow = safe(() => {
    leaving = false;
  });
  // A cancelled "Leave site?" prompt: the page stays, and is used again.
  const onBack = safe(() => {
    leaving = false;
  });

  win.addEventListener('error', onError, true);
  win.addEventListener('unhandledrejection', onRejection);
  win.document.addEventListener('securitypolicyviolation', onViolation);
  win.document.addEventListener('visibilitychange', onHidden);
  win.addEventListener('pagehide', onLeave);
  win.addEventListener('beforeunload', onBeforeUnload);
  win.addEventListener('pageshow', onShow);
  win.addEventListener('focus', onBack);
  win.document.addEventListener('pointerdown', onBack, true);
  win.document.addEventListener('keydown', onBack, true);
  return () => {
    win.removeEventListener('error', onError, true);
    win.removeEventListener('unhandledrejection', onRejection);
    win.document.removeEventListener('securitypolicyviolation', onViolation);
    win.document.removeEventListener('visibilitychange', onHidden);
    win.removeEventListener('pagehide', onLeave);
    win.removeEventListener('beforeunload', onBeforeUnload);
    win.removeEventListener('pageshow', onShow);
    win.removeEventListener('focus', onBack);
    win.document.removeEventListener('pointerdown', onBack, true);
    win.document.removeEventListener('keydown', onBack, true);
    perf.stop();
    ownLifecycle?.stop();
    leaving = false;
  };
}

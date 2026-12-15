import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installErrorCapture, isLeaving, layoutShiftScore, PICTURE_RETRY_MS, requestReport, retryPicture, serverTimingOf, SLOW } from './error-capture';
import type { ErrorReport } from './error-reporter';

let reports: ErrorReport[];
let flushed: { hidden?: boolean }[];
let uninstall: () => void;

beforeEach(() => {
  reports = [];
  flushed = [];
  uninstall = installErrorCapture(window, { report: (r) => reports.push(r), flush: async (o) => void flushed.push(o ?? {}) }, { origin: window.location.origin });
});
afterEach(() => {
  uninstall();
  document.body.innerHTML = '';
});

function errorEvent(init: ErrorEventInit) {
  window.dispatchEvent(new ErrorEvent('error', { cancelable: true, ...init }));
}

describe('installErrorCapture: what the page reports by itself', () => {
  it('an uncaught error: its name, message and stack', () => {
    const err = new TypeError('x is undefined');
    errorEvent({ message: 'Uncaught TypeError: x is undefined', error: err, filename: `${window.location.origin}/assets/a-Ab12Cd34.js` });
    expect(reports).toEqual([{ kind: 'ERROR', detail: 'error', message: 'TypeError: x is undefined', stack: err.stack }]);
  });

  it('an error from a browser extension is left out', () => {
    errorEvent({ message: 'boom', filename: 'chrome-extension://abc/content.js' });
    expect(reports).toEqual([]);
  });

  it('an unhandled promise rejection; a failed load of the site’s code after a deploy is a “chunk” error', () => {
    const rejection = (reason: unknown) => {
      const e = new Event('unhandledrejection') as Event & { reason: unknown };
      e.reason = reason;
      window.dispatchEvent(e);
    };
    rejection(new Error('Task is gone'));
    rejection(new TypeError('Failed to fetch dynamically imported module: https://h/assets/BoardPage-B3x9kQ2a.js'));
    rejection('plain words');
    expect(reports.map((r) => [r.detail, r.message])).toEqual([
      ['rejection', 'Error: Task is gone'],
      ['chunk', 'TypeError: Failed to fetch dynamically imported module: https://h/assets/BoardPage-B3x9kQ2a.js'],
      ['rejection', 'plain words'],
    ]);
  });

  it('API refusals and lost connections are not page errors (the server and the network report cover them)', () => {
    const rejection = (reason: unknown) => {
      const e = new Event('unhandledrejection') as Event & { reason: unknown };
      e.reason = reason;
      window.dispatchEvent(e);
    };
    const api = Object.assign(new Error('Not found.'), { name: 'ApiError' });
    rejection(api);
    rejection(new TypeError('Failed to fetch'));
    rejection(new DOMException('The user aborted a request.', 'AbortError'));
    expect(reports).toEqual([]);
  });

  it('a site file that failed to load (an antivirus, a firewall, an ad blocker): blocked, with its path', () => {
    const script = document.createElement('script');
    script.src = `${window.location.origin}/assets/index-Ab12Cd34.js?v=1`;
    document.body.appendChild(script);
    script.dispatchEvent(new Event('error'));
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${window.location.origin}/assets/index-Qq11Ww22.css`;
    document.body.appendChild(css);
    css.dispatchEvent(new Event('error'));
    expect(reports).toEqual([
      { kind: 'BLOCKED', detail: 'resource', tag: 'script', resource: '/assets/index-Ab12Cd34.js' },
      { kind: 'BLOCKED', detail: 'resource', tag: 'link', resource: '/assets/index-Qq11Ww22.css' },
    ]);
  });

  it('1.23.2: a site code file that failed while the page reloads to a newer build isn’t recorded; when the reload can’t help, it is', async () => {
    uninstall();
    let stands = false;
    uninstall = installErrorCapture(window, { report: (r) => reports.push(r), flush: async () => {} }, { origin: window.location.origin, codeFailureStands: async () => stands });
    const fail = (src: string) => {
      const script = document.createElement('link');
      script.rel = 'modulepreload';
      script.href = `${window.location.origin}${src}`;
      document.body.appendChild(script);
      script.dispatchEvent(new Event('error'));
    };
    fail('/assets/ManagementPage-SAS2EKa4.js');
    await new Promise((r) => setTimeout(r, 0));
    expect(reports).toEqual([]);
    stands = true;
    fail('/assets/ManagementPage-SAS2EKa4.js');
    await vi.waitFor(() => expect(reports).toEqual([{ kind: 'BLOCKED', detail: 'resource', tag: 'link', resource: '/assets/ManagementPage-SAS2EKa4.js' }]));
  });

  it('another site’s file, an uploaded picture or an avatar that is gone is not a blocked site file', () => {
    for (const src of ['https://elsewhere.example/x.png', `${window.location.origin}/uploads/avatar.png`]) {
      const img = document.createElement('img');
      img.src = src;
      document.body.appendChild(img);
      img.dispatchEvent(new Event('error'));
    }
    expect(reports).toEqual([]);
  });

  // 1.23.15 (after the avatar photos merge): a face picture that isn't there (the page then shows the photo
  // itself, or the initials) is someone's picture, never a blocked site file.
  it('a missing face picture (/uploads/faces/…) is not a blocked site file', () => {
    const img = document.createElement('img');
    img.src = `${window.location.origin}/uploads/faces/clx0p8k2a0000qz8y6j1v3n4r.png.webp`;
    document.body.appendChild(img);
    img.dispatchEvent(new Event('error'));
    expect(reports).toEqual([]);
  });

  it('what the security policy blocked (the page’s own event)', () => {
    const e = new Event('securitypolicyviolation') as Event & Record<string, unknown>;
    Object.assign(e, { blockedURI: 'https://evil.example/x.js?token=1', effectiveDirective: 'script-src-elem', violatedDirective: 'script-src-elem', sourceFile: '', disposition: 'enforce' });
    document.dispatchEvent(e);
    const ext = new Event('securitypolicyviolation') as Event & Record<string, unknown>;
    Object.assign(ext, { blockedURI: 'inline', effectiveDirective: 'script-src-elem', sourceFile: 'chrome-extension://abc/inject.js', disposition: 'enforce' });
    document.dispatchEvent(ext);
    expect(reports).toEqual([{ kind: 'BLOCKED', detail: 'csp', directive: 'script-src-elem', resource: 'https://evil.example/x.js?token=1' }]);
  });

  it('hiding the page sends what is waiting', () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    window.dispatchEvent(new Event('pagehide'));
    expect(flushed).toEqual([{ hidden: true }, { hidden: true }]);
  });

  it('leaving the page: its failing requests are not reported — until a cancelled “Leave site?” brings the person back', () => {
    window.dispatchEvent(new Event('beforeunload'));
    expect(isLeaving()).toBe(true);
    window.dispatchEvent(new Event('focus'));
    expect(isLeaving()).toBe(false);
    window.dispatchEvent(new Event('beforeunload'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(isLeaving()).toBe(false);
  });

  it('a capture step that throws never reaches the page', () => {
    uninstall();
    uninstall = installErrorCapture(window, { report: () => { throw new Error('reporter broke'); }, flush: async () => {} }, { origin: window.location.origin });
    expect(() => errorEvent({ message: 'x', error: new Error('x') })).not.toThrow();
  });
});

describe('requestReport: the API client’s requests', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('a request that never reached the server while online: a network problem', () => {
    expect(requestReport({ method: 'GET', path: '/tasks/1', status: 0, ms: 300 }, { online: true, leaving: false })).toEqual({ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/tasks/1' });
  });
  it('offline, or the page going away: nothing', () => {
    expect(requestReport({ method: 'GET', path: '/tasks/1', status: 0, ms: 300 }, { online: false, leaving: false })).toBeNull();
    expect(requestReport({ method: 'GET', path: '/tasks/1', status: 0, ms: 300 }, { online: true, leaving: true })).toBeNull();
  });
  it('a slow request (over 10 s) whatever its answer; an ordinary error is the server’s to log', () => {
    expect(requestReport({ method: 'POST', path: '/tasks', status: 201, ms: SLOW.apiMs + 1 }, { online: true, leaving: false })).toEqual({ kind: 'SLOW', detail: 'api', value: SLOW.apiMs + 1, resource: 'POST /api/v1/tasks' });
    expect(requestReport({ method: 'GET', path: '/tasks', status: 500, ms: 100 }, { online: true, leaving: false })).toBeNull();
    expect(requestReport({ method: 'GET', path: '/tasks', status: 200, ms: 100 }, { online: true, leaving: false })).toBeNull();
  });
  it('1.23.0: a request that waits on the AI is slow only after a minute; everything else after 10 s', () => {
    const ok = { online: true, leaving: false };
    expect(SLOW.aiApiMs).toBe(60_000);
    // Describe the task, MICO AI, the search AI panel, Final MOM "Draft with AI", AI Management's Test.
    for (const [method, path] of [['POST', '/ai/parse-task'], ['POST', '/mico-ai/chats/c1/messages'], ['POST', '/search/ai'], ['POST', '/meetings/m1/final-minutes/draft'], ['POST', '/ai/models/m9/test']] as const) {
      expect(requestReport({ method, path, status: 200, ms: 45_000 }, ok), path).toBeNull();
      expect(requestReport({ method, path, status: 200, ms: SLOW.aiApiMs + 1 }, ok), path).toEqual({ kind: 'SLOW', detail: 'api', value: SLOW.aiApiMs + 1, resource: `${method} /api/v1${path}` });
    }
    // The same pages' ordinary requests keep the 10 s rule.
    for (const [method, path] of [['GET', '/ai/config'], ['GET', '/mico-ai/chats'], ['GET', '/search/all'], ['GET', '/meetings/m1/final-minutes']] as const) {
      expect(requestReport({ method, path, status: 200, ms: SLOW.apiMs + 1 }, ok), path).toMatchObject({ kind: 'SLOW', value: SLOW.apiMs + 1 });
    }
    // An AI request that fails is still the server's to log (an error, not slow).
    expect(requestReport({ method: 'POST', path: '/search/ai', status: 502, ms: 2000 }, ok)).toBeNull();
  });
  it('never about its own reports', () => {
    expect(requestReport({ method: 'POST', path: '/client-errors', status: 0, ms: 20_000 }, { online: true, leaving: false })).toBeNull();
  });

  // 1.23.3: a slow request says where its time went — the server's own time and its time in the database.
  it('a slow request carries the server’s time and its time in the database (Server-Timing)', () => {
    const ok = { online: true, leaving: false };
    expect(requestReport({ method: 'GET', path: '/tasks', status: 200, ms: 10_200, serverTiming: 'app;dur=9912.3, db;dur=9700.1' }, ok)).toEqual({ kind: 'SLOW', detail: 'api', value: 10_200, resource: 'GET /api/v1/tasks', serverMs: 9912.3, dbMs: 9700.1 });
    // No header (an older server, a proxy's own answer): as before.
    expect(requestReport({ method: 'GET', path: '/tasks', status: 200, ms: 10_200 }, ok)).toEqual({ kind: 'SLOW', detail: 'api', value: 10_200, resource: 'GET /api/v1/tasks' });
    // A request that wasn't slow says nothing, whatever its header.
    expect(requestReport({ method: 'GET', path: '/tasks', status: 200, ms: 300, serverTiming: 'app;dur=250, db;dur=200' }, ok)).toBeNull();
  });
});

describe('serverTimingOf: the server’s time and its time in the database, from a Server-Timing header', () => {
  it('reads app and db, among others a proxy may add, in any order', () => {
    expect(serverTimingOf('app;dur=9912.3, db;dur=9700.1')).toEqual({ serverMs: 9912.3, dbMs: 9700.1 });
    expect(serverTimingOf('cdn-cache;desc=HIT, db;dur=12, edge;dur=4, app;desc="Server";dur=80')).toEqual({ serverMs: 80, dbMs: 12 });
    expect(serverTimingOf('APP;DUR=5')).toEqual({ serverMs: 5, dbMs: null });
  });

  it('nothing without the server’s time or when it is nonsense', () => {
    for (const h of [null, undefined, '', 'db;dur=5', 'app', 'app;dur=', 'app;dur=-3', 'app;dur=abc', 'app;dur=Infinity', 'apps;dur=4']) {
      expect(serverTimingOf(h), String(h)).toBeNull();
    }
    expect(serverTimingOf('app;dur=50, db;dur=x')).toEqual({ serverMs: 50, dbMs: null });
  });
});

// 1.34.2 (live Error log, 10 Dec 2026): the server says how long it was stuck on other work (busy: while the request
// ran; stall: just before it could read it) — the Error log names it instead of blaming the network.
describe('serverTimingOf: the time the server was stuck on other work (1.34.2)', () => {
  it('reads busy and stall beside app and db; absent when not said', () => {
    expect(serverTimingOf('app;dur=11300, db;dur=1300, busy;dur=9800, stall;dur=4200, up;dur=1')).toEqual({ serverMs: 11_300, dbMs: 1300, busyMs: 9800, stallMs: 4200 });
    expect(serverTimingOf('app;dur=300, db;dur=20, stall;dur=9800')).toEqual({ serverMs: 300, dbMs: 20, stallMs: 9800 });
    expect(serverTimingOf('busy;dur=9800')).toBeNull();
  });
});

describe('layoutShiftScore: how much the layout jumped (the largest session of shifts)', () => {
  it('adds shifts less than a second apart, at most five seconds long; shifts right after input do not count', () => {
    expect(layoutShiftScore([])).toBe(0);
    expect(layoutShiftScore([{ startTime: 0, value: 0.1, hadRecentInput: false }, { startTime: 500, value: 0.2, hadRecentInput: false }])).toBeCloseTo(0.3);
    expect(layoutShiftScore([{ startTime: 0, value: 0.1, hadRecentInput: false }, { startTime: 2000, value: 0.2, hadRecentInput: false }])).toBeCloseTo(0.2);
    expect(layoutShiftScore([{ startTime: 0, value: 0.5, hadRecentInput: true }])).toBe(0);
    const steady = Array.from({ length: 12 }, (_, i) => ({ startTime: i * 900, value: 0.05, hadRecentInput: false }));
    expect(layoutShiftScore(steady)).toBeCloseTo(0.3); // 0–4.5 s is one session (6 shifts), then a new one
  });
});

// 1.24.5 (the Error log: "A picture file didn't load: /assets/logo-GheeKhGJ.png", on /login, no one signed in):
// the logos are in the build; they failed for a moment (the site restarting for an update while the page came
// from the installed app's copy). A site picture that fails is tried again; one that loads then is shown and
// isn't recorded; one that still fails is.
describe('a site picture that fails for a moment', () => {
  const failImg = (src: string) => {
    const img = document.createElement('img');
    img.src = `${window.location.origin}${src}`;
    document.body.appendChild(img);
    img.dispatchEvent(new Event('error'));
    return img;
  };
  const install = (pictureLoads: (url: string) => Promise<'loaded' | 'skipped' | 'failed'>) => {
    uninstall();
    uninstall = installErrorCapture(window, { report: (r) => reports.push(r), flush: async () => {} }, { origin: window.location.origin, pictureLoads });
  };

  it('loads when tried again: shown, and not recorded', async () => {
    const tried: string[] = [];
    install(async (url) => {
      tried.push(url);
      return 'loaded';
    });
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');
    failImg('/assets/logo-GheeKhGJ.png');
    await vi.waitFor(() => expect(setSrc).toHaveBeenCalledWith(`${window.location.origin}/assets/logo-GheeKhGJ.png`));
    expect(tried).toEqual([`${window.location.origin}/assets/logo-GheeKhGJ.png`]);
    expect(reports).toEqual([]);
    setSrc.mockRestore();
  });

  it('still failing: recorded as before', async () => {
    install(async () => 'failed');
    failImg('/assets/logo-w-jZTCgZne.png');
    await vi.waitFor(() => expect(reports).toEqual([{ kind: 'BLOCKED', detail: 'resource', tag: 'img', resource: '/assets/logo-w-jZTCgZne.png' }]));
  });

  it('page hidden, left or offline meanwhile: neither shown again nor recorded (no endless tries)', async () => {
    install(async () => 'skipped');
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');
    const img = failImg('/assets/logo-GheeKhGJ.png');
    await new Promise((r) => setTimeout(r, 10));
    expect(setSrc).toHaveBeenCalledTimes(1); // only failImg's own
    expect(reports).toEqual([]);
    expect(img).toBeTruthy();
    setSrc.mockRestore();
  });

  it('shown again once: failing again after that is recorded, not tried again', async () => {
    let tries = 0;
    install(async () => {
      tries++;
      return 'loaded';
    });
    const img = failImg('/assets/logo-GheeKhGJ.png');
    await vi.waitFor(() => expect(tries).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    img.dispatchEvent(new Event('error'));
    await vi.waitFor(() => expect(reports).toEqual([{ kind: 'BLOCKED', detail: 'resource', tag: 'img', resource: '/assets/logo-GheeKhGJ.png' }]));
    expect(tries).toBe(1);
  });

  it('retryPicture: tries a few times apart, and says whether it loaded', async () => {
    const waits: number[] = [];
    const answers = [false, false, true];
    const ok = await retryPicture('/assets/logo.png', { wait: async (ms) => void waits.push(ms), loads: async () => answers.shift() ?? false, onScreen: () => true });
    expect(ok).toBe('loaded');
    expect(waits).toEqual(PICTURE_RETRY_MS.slice(0, 3));
    const never = await retryPicture('/assets/logo.png', { wait: async () => {}, loads: async () => false, onScreen: () => true });
    expect(never).toBe('failed');
    // A page that is left or hidden meanwhile: nothing to say.
    const away = await retryPicture('/assets/logo.png', { wait: async () => {}, loads: async () => false, onScreen: () => false });
    expect(away).toBe('skipped');
  });
});

// 15 Dec 2026 (live Error log): an AI request answered with a failure after the AI's wait is the server's to log.
describe('an AI request that failed after the AI’s wait (15 Dec 2026)', () => {
  it('is not a slow request; one that got its answer slowly still is', () => {
    expect(requestReport({ method: 'POST', path: '/ai/parse-task', status: 400, ms: 120_200 }, { online: true, leaving: false })).toBeNull();
    expect(requestReport({ method: 'POST', path: '/ai/parse-task', status: 200, ms: 75_000 }, { online: true, leaving: false })).toMatchObject({ kind: 'SLOW', detail: 'api' });
  });
});

// 15 Dec 2026 (live Error log: “A style file didn’t load: /assets/BookmarksPage-BIrtdP0N.js”, version 1.36.0): a page still on an
// older version after its one reload — one calm update row, never a blocked file.
describe('a page still on an older version missing one of its files (15 Dec 2026)', () => {
  it('is told as the update’s row, with the file', async () => {
    const reports: ErrorReport[] = [];
    const uninstall = installErrorCapture(window, { report: (r) => reports.push(r), flush: async () => {} }, { origin: window.location.origin, codeFailureStands: async () => 'older-version' });
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = `${window.location.origin}/assets/BookmarksPage-BIrtdP0N.js`;
    document.body.appendChild(link);
    link.dispatchEvent(new Event('error'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'TypeError: Failed to fetch dynamically imported module: https://task.mico360.com/assets/BookmarksPage-BIrtdP0N.js' }));
    await vi.waitFor(() => expect(reports).toHaveLength(2));
    expect(reports).toEqual([
      { kind: 'UPDATE', detail: 'code', resource: '/assets/BookmarksPage-BIrtdP0N.js' },
      { kind: 'UPDATE', detail: 'code', resource: '/assets/BookmarksPage-BIrtdP0N.js' },
    ]);
    uninstall();
    link.remove();
  });
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { breakdownOf, createRequestWatch, PROBE_DELAYS_MS, RECOVERY_MS, serverUpMs, type ResourceTimingLike } from './request-watch';
import { createPageLifecycle, type PageLifecycle } from './page-lifecycle';
import type { RequestDone } from './api-client';
import type { ErrorReport } from './error-reporter';

// 1.23.14 — the Error log's slow and failed requests, measured right: not while the page was away (a
// background or frozen tab, a sleeping device), timed by the browser's own Resource Timing (the network's
// time, not the page's), with where the time went; a failure is "blocked on the way" only when the server
// was up all along — a request cut by an update restart is the update's.

let mono: number;
let wall: number;
let life: PageLifecycle;
let reports: ErrorReport[];
let timers: { at: number; fn: () => void; id: number }[];
let online: boolean;
let leaving: boolean;
let uptimes: (number | null)[];
let probes: number;
let watch: ReturnType<typeof createRequestWatch>;

const setVisibility = (state: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
const BASE = 'https://task.mico360.com/api/v1';

/** Let time pass: timers fall due and the probes' answers arrive. */
async function advance(ms: number) {
  const until = mono + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > until) break;
    timers.shift();
    const step = next.at - mono;
    mono += step;
    wall += step;
    next.fn();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
  wall += until - mono;
  mono = until;
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function make() {
  watch = createRequestWatch({
    lifecycle: life,
    online: () => online,
    // As on the page: being left, or hidden now (the older rule); gone: only being left.
    leaving: () => leaving || document.visibilityState === 'hidden',
    gone: () => leaving,
    report: (r) => reports.push(r),
    setTimeout: (fn, ms) => {
      const id = Math.random();
      timers.push({ at: mono + ms, fn, id });
      return id;
    },
    clearTimeout: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    mono: () => mono,
    wall: () => wall,
    serverUptimeMs: async () => {
      probes += 1;
      return uptimes.length ? uptimes.shift()! : null;
    },
    absolute: (url) => new URL(url, 'https://task.mico360.com/').href,
  });
}

/** A request that started now: its RequestDone when it ends `ms` later (the page's own clock). */
function request(over: Partial<RequestDone> & { path?: string } = {}) {
  const path = over.path ?? '/tasks';
  const started = { startedAt: mono, wallStart: wall, mark: life.mark() };
  return {
    started,
    done(ms: number, more: Partial<RequestDone> = {}): RequestDone {
      mono += ms;
      wall += ms;
      return { method: 'GET', path, status: 200, ms, url: `${BASE}${path}?limit=50`, ...started, ...over, ...more };
    },
  };
}

/** Its Resource Timing entry: a breakdown in ms from its start. */
function entry(startedAt: number, parts: { queue?: number; connect?: number; wait: number; download?: number }, over: Partial<ResourceTimingLike> = {}): ResourceTimingLike {
  const q = parts.queue ?? 0;
  const c = parts.connect ?? 0;
  const start = startedAt + 0.4;
  const connectStart = start + 0;
  const connectEnd = connectStart + c;
  const requestStart = connectEnd + q;
  const responseStart = requestStart + parts.wait;
  return {
    name: `${BASE}/tasks?limit=50`,
    initiatorType: 'fetch',
    startTime: start,
    fetchStart: start,
    domainLookupStart: connectStart,
    connectStart,
    connectEnd,
    requestStart,
    responseStart,
    responseEnd: responseStart + (parts.download ?? 0),
    ...over,
  };
}

beforeEach(() => {
  mono = 5000;
  wall = Date.parse('2026-11-11T00:41:00Z');
  setVisibility('visible');
  life = createPageLifecycle(window, { clock: { mono: () => mono, wall: () => wall }, visibilityEntries: () => [] });
  reports = [];
  timers = [];
  online = true;
  leaving = false;
  uptimes = [];
  probes = 0;
  make();
});
afterEach(() => {
  life.stop();
  setVisibility('visible');
});

describe('a slow request: timed by the browser’s Resource Timing, with where the time went', () => {
  it('waiting on the way to the server (the server itself fast): reported with the breakdown and Server-Timing', () => {
    const r = request();
    const info = r.done(10_600, { serverTiming: 'app;dur=48.2, db;dur=12.5, up;dur=86400000' });
    watch.requestDone(info);
    watch.resources([entry(r.started.startedAt, { connect: 30, wait: 10_400, download: 120 })]);
    expect(reports).toEqual([
      { kind: 'NETWORK', detail: 'way', value: 10_550, resource: 'GET /api/v1/tasks', serverMs: 48.2, dbMs: 12.5, queueMs: 0, connectMs: 30, waitMs: 10_400, downloadMs: 120 },
    ]);
  });

  it('a slow download (the answer started at once): reported, though the page saw its first byte in 0.5 s', () => {
    const r = request();
    watch.requestDone(r.done(500, { serverTiming: 'app;dur=420, db;dur=300' }));
    watch.resources([entry(r.started.startedAt, { wait: 450, download: 11_500 })]);
    expect(reports).toEqual([{ kind: 'SLOW', detail: 'api', value: 11_950, resource: 'GET /api/v1/tasks', serverMs: 420, dbMs: 300, queueMs: 0, connectMs: 0, waitMs: 450, downloadMs: 11_500 }]);
  });

  it('the network answered in 0.3 s but the page saw it 29.8 s later (a frozen or busy page): not slow', () => {
    const r = request();
    watch.requestDone(r.done(29_800));
    watch.resources([entry(r.started.startedAt, { wait: 250, download: 50 })]);
    expect(reports).toEqual([]);
  });

  it('the entry seen before the request’s end is told: matched all the same', () => {
    const r = request();
    const e = entry(r.started.startedAt, { queue: 9_700, wait: 400 });
    watch.resources([e]);
    watch.requestDone(r.done(10_200));
    // 15 Dec 2026: nearly all of it before the request was sent — the person's connection (a Network row).
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'wait', value: 10_100, resource: 'GET /api/v1/tasks' }]);
  });

  // 1.24.7: the protocol it went over, and the one the page's request before it used (an HTTP/3 connection that
  // stopped answering shows as a long wait, then a new HTTP/2 connection).
  it('says the protocol it went over and the one before it', () => {
    const first = request({ path: '/version' });
    const fe = entry(first.started.startedAt, { wait: 200 }, { name: `${BASE}/version?limit=50`, nextHopProtocol: 'h3' });
    watch.requestDone(first.done(250));
    watch.resources([fe]);
    mono += 60_000;
    const r = request();
    watch.requestDone(r.done(10_800));
    watch.resources([entry(r.started.startedAt, { queue: 10_100, connect: 400, wait: 200 }, { nextHopProtocol: 'h2' })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', queueMs: 10_100, protocol: 'h2', priorProtocol: 'h3' }]);
  });

  it('no protocol said (an older browser): neither field', () => {
    const r = request();
    watch.requestDone(r.done(10_500));
    watch.resources([entry(r.started.startedAt, { wait: 10_400 })]);
    expect(reports[0]).not.toHaveProperty('protocol');
    expect(reports[0]).not.toHaveProperty('priorProtocol');
  });

  it('another request to the same address is not mistaken for it (matched by its start)', () => {
    const r1 = request();
    watch.requestDone(r1.done(11_000));
    watch.resources([entry(r1.started.startedAt + 30_000, { wait: 100 })]); // a later one's entry
    expect(reports).toEqual([]);
    watch.resources([entry(r1.started.startedAt, { wait: 10_900 })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', value: 10_900 }]);
  });

  it('no entry at all (a browser without Resource Timing): the page’s own time after a while, without a breakdown', async () => {
    const r = request();
    watch.requestDone(r.done(11_000, { serverTiming: 'app;dur=80' }));
    expect(reports).toEqual([]);
    await advance(20_000);
    expect(reports).toEqual([{ kind: 'SLOW', detail: 'api', value: 11_000, resource: 'GET /api/v1/tasks', serverMs: 80 }]);
  });

  it('a request that waits on the AI is slow only after a minute', () => {
    const r = request({ method: 'POST', path: '/mico-ai/chats/c1/messages' });
    watch.requestDone(r.done(45_000));
    watch.resources([entry(r.started.startedAt, { wait: 44_900 }, { name: `${BASE}/mico-ai/chats/c1/messages?limit=50` })]);
    expect(reports).toEqual([]);
  });

  it('never about its own reports', async () => {
    const r = request({ method: 'POST', path: '/client-errors' });
    watch.requestDone(r.done(20_000));
    await advance(60_000);
    expect(reports).toEqual([]);
  });
});

describe('a slow request while the page was away is not the network’s', () => {
  it('hidden (a background tab) at any moment during it: nothing — the live log’s unread-count “15 times in one visit”', async () => {
    for (let i = 0; i < 15; i++) {
      const r = request({ path: '/notifications/unread-count' });
      mono += 100;
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      const info = r.done(15_000);
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      watch.requestDone(info);
      watch.resources([entry(r.started.startedAt, { wait: 14_900 }, { name: `${BASE}/notifications/unread-count?limit=50` })]);
    }
    await advance(60_000);
    expect(reports).toEqual([]);
  });

  it('a frozen tab, or a sleeping laptop (the wall clock ran on): nothing — the live log’s requests all at 29.8 s', async () => {
    const r1 = request();
    document.dispatchEvent(new Event('freeze'));
    mono += 29_000;
    document.dispatchEvent(new Event('resume'));
    watch.requestDone(r1.done(800));
    const r2 = request({ path: '/projects/p1/members' });
    wall += 29_800 - 500; // asleep: the wall clock went on, the page's clock didn't
    watch.requestDone(r2.done(500));
    watch.resources([entry(r1.started.startedAt, { wait: 29_700 }), entry(r2.started.startedAt, { wait: 29_700 }, { name: `${BASE}/projects/p1/members?limit=50` })]);
    await advance(60_000);
    expect(reports).toEqual([]);
  });

  it('hidden while the answer was still downloading: nothing', () => {
    const r = request();
    const info = r.done(400);
    watch.requestDone(info);
    mono += 200;
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    mono += 12_000;
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    watch.resources([entry(r.started.startedAt, { wait: 350, download: 12_000 })]);
    expect(reports).toEqual([]);
  });

  it('switched away only after it ended: still reported', () => {
    const r = request();
    watch.requestDone(r.done(10_500));
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    watch.resources([entry(r.started.startedAt, { wait: 10_400 })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', value: 10_400 }]);
  });
});

describe('a slow request while the server was starting (an update restart) is the update’s', () => {
  it('the answering server started after the request was sent: Update restart, with the breakdown', () => {
    const r = request({ path: '/projects/p1/columns' });
    // Answered after 29.8 s by a server up for 1.2 s: it started while the request waited at the front door.
    watch.requestDone(r.done(29_800, { serverTiming: 'app;dur=35, db;dur=20, up;dur=1200' }));
    watch.resources([entry(r.started.startedAt, { wait: 29_750 }, { name: `${BASE}/projects/p1/columns?limit=50` })]);
    expect(reports).toEqual([{ kind: 'UPDATE', detail: 'slow', value: 29_750, resource: 'GET /api/v1/projects/p1/columns', serverMs: 35, dbMs: 20, queueMs: 0, connectMs: 0, waitMs: 29_750, downloadMs: 0 }]);
  });

  it('a server that started well before the request: an ordinary slow request', () => {
    const r = request();
    watch.requestDone(r.done(12_000, { serverTiming: 'app;dur=11900, db;dur=11800, up;dur=600000' }));
    watch.resources([entry(r.started.startedAt, { wait: 11_950 })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', detail: 'api' }]);
  });
});

describe('a request that never reached the server (status 0)', () => {
  it('aborted on purpose, offline, the page away or being left: nothing', async () => {
    watch.requestDone(request().done(50, { status: 0, aborted: true }));
    online = false;
    watch.requestDone(request().done(50, { status: 0 }));
    online = true;
    const r = request();
    window.dispatchEvent(new Event('pagehide')); // into the back-forward cache, then back
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    watch.requestDone(r.done(50, { status: 0 }));
    await advance(180_000);
    expect(reports).toEqual([]);
    expect(probes).toBe(0);
  });

  it('a server up all along: “blocked on the way” (a firewall, a proxy, an antivirus)', async () => {
    uptimes = [3_600_000];
    watch.requestDone(request({ path: '/dashboard/priorities' }).done(80, { status: 0 }));
    await advance(10);
    expect(probes).toBe(1);
    await advance(RECOVERY_MS); // 1.34.2: once the page's next try had its chance
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/dashboard/priorities' }]);
  });

  it('the server restarted meanwhile (an update): Update restart, not “blocked” — after it came back', async () => {
    uptimes = [null, null, 2_000];
    watch.requestDone(request({ path: '/conversations' }).done(300, { status: 0 }));
    await advance(PROBE_DELAYS_MS[0]! + 10);
    expect(reports).toEqual([]);
    await advance(PROBE_DELAYS_MS[1]! + PROBE_DELAYS_MS[2]! + 10);
    expect(probes).toBe(3);
    expect(reports).toEqual([{ kind: 'UPDATE', detail: 'api', resource: 'GET /api/v1/conversations' }]);
  });

  it('several at once share one round of asking the server', async () => {
    uptimes = [500]; // up for half a second: it started (well within the uptime's rounding) after they were sent
    watch.requestDone(request({ path: '/tasks' }).done(10, { status: 0 }));
    watch.requestDone(request({ path: '/projects' }).done(10, { status: 0 }));
    await advance(10);
    expect(probes).toBe(1);
    expect(reports.map((r) => [r.kind, r.resource])).toEqual([
      ['UPDATE', 'GET /api/v1/tasks'],
      ['UPDATE', 'GET /api/v1/projects'],
    ]);
  });

  it('the server never answered again within two minutes: “blocked on the way”', async () => {
    watch.requestDone(request().done(10, { status: 0 }));
    await advance(PROBE_DELAYS_MS.reduce((a, b) => a + b, 0) + 1000);
    expect(probes).toBe(PROBE_DELAYS_MS.length);
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/tasks' }]);
  });

  it('the page left while asking: nothing', async () => {
    watch.requestDone(request().done(10, { status: 0 }));
    leaving = true;
    await advance(180_000);
    expect(reports).toEqual([]);
  });
});

describe('older callers (no start mark or address): as before', () => {
  it('slow by the page’s own time; failed while online and not leaving', () => {
    watch.requestDone({ method: 'GET', path: '/tasks', status: 200, ms: 10_500 });
    watch.requestDone({ method: 'GET', path: '/x', status: 0, ms: 10 });
    leaving = true;
    watch.requestDone({ method: 'GET', path: '/y', status: 0, ms: 10 });
    expect(reports).toEqual([
      { kind: 'SLOW', detail: 'api', value: 10_500, resource: 'GET /api/v1/tasks' },
      { kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/x' },
    ]);
  });
});

describe('breakdownOf and serverUpMs', () => {
  it('splits a Resource Timing entry into waiting for a connection, connecting, waiting for the first byte and downloading', () => {
    const e: ResourceTimingLike = { name: 'x', initiatorType: 'fetch', startTime: 100, fetchStart: 100, domainLookupStart: 150, connectStart: 160, connectEnd: 400, requestStart: 900, responseStart: 10_900, responseEnd: 11_400 };
    expect(breakdownOf(e)).toEqual({ totalMs: 11_300, queueMs: 550, connectMs: 250, waitMs: 10_000, downloadMs: 500 });
  });
  it('a reused connection (no lookup, no connect); an entry without detail gives only its total; nonsense gives nothing', () => {
    const reused: ResourceTimingLike = { name: 'x', initiatorType: 'fetch', startTime: 10, fetchStart: 10, domainLookupStart: 10, connectStart: 10, connectEnd: 10, requestStart: 12, responseStart: 30, responseEnd: 31 };
    expect(breakdownOf(reused)).toEqual({ totalMs: 21, queueMs: 2, connectMs: 0, waitMs: 18, downloadMs: 1 });
    expect(breakdownOf({ name: 'x', initiatorType: 'fetch', startTime: 10, domainLookupStart: 0, connectStart: 0, connectEnd: 0, requestStart: 0, responseStart: 0, responseEnd: 5010 })).toEqual({ totalMs: 5000 });
    expect(breakdownOf({ name: 'x', initiatorType: 'fetch', startTime: 10, domainLookupStart: 0, connectStart: 0, connectEnd: 0, requestStart: 0, responseStart: 0, responseEnd: 0 })).toBeNull();
  });
  it('the server’s uptime from its Server-Timing (up;dur=…); none without it', () => {
    expect(serverUpMs('app;dur=4, db;dur=1, up;dur=86400000')).toBe(86_400_000);
    expect(serverUpMs('app;dur=4')).toBeNull();
    expect(serverUpMs('up;dur=-1')).toBeNull();
    expect(serverUpMs(undefined)).toBeNull();
  });
});

// Review fixes (1.23.14).
describe('review fixes', () => {
  it('a request sent at the very moment the tab came back is judged (not dropped as away)', () => {
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    mono += 5000;
    wall += 5000;
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    const r = request(); // same moment
    watch.requestDone(r.done(10_600));
    watch.resources([entry(r.started.startedAt, { wait: 10_500 })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', value: 10_500 }]);
  });

  it('a failed request is still judged when the person switches tabs while the server is asked', async () => {
    uptimes = [null, 3_600_000];
    watch.requestDone(request().done(10, { status: 0 }));
    await advance(10);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(PROBE_DELAYS_MS[1]! + 10);
    await advance(RECOVERY_MS); // 1.34.2: once the page's next try had its chance
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/tasks' }]);
  });

  it('a slow request waiting for its entry is never pruned (an AI request of 4.5 minutes; many others meanwhile)', async () => {
    const r = request({ method: 'POST', path: '/ai/parse-task' });
    watch.requestDone(r.done(270_000));
    for (let i = 0; i < 70; i++) watch.requestDone(request({ path: `/x${i}` }).done(10));
    await advance(20_000);
    expect(reports).toMatchObject([{ kind: 'SLOW', resource: 'POST /api/v1/ai/parse-task', value: 270_000 }]);
  });

  it('an entry that started 300 ms after the request is another request’s', () => {
    const r = request();
    watch.requestDone(r.done(11_000));
    watch.resources([entry(r.started.startedAt + 300, { wait: 100 })]);
    expect(reports).toEqual([]);
    watch.resources([entry(r.started.startedAt, { wait: 10_900 })]); // its own
    expect(reports).toMatchObject([{ kind: 'SLOW', value: 10_900 }]);
  });
});

// 1.23.15 (after the avatar photos merge): the top bar's own account request (GET /users/me, on every page)
// is an ordinary request — slow after 10 s, with where the time went; never the AI's minute.
describe('GET /users/me', () => {
  it('slow like any request, with its breakdown; a quick one says nothing', () => {
    const quick = request({ path: '/users/me' });
    watch.requestDone(quick.done(200));
    watch.resources([entry(quick.started.startedAt, { wait: 150 }, { name: `${BASE}/users/me?limit=50` })]);
    const r = request({ path: '/users/me' });
    watch.requestDone(r.done(10_700, { serverTiming: 'app;dur=12, db;dur=4, up;dur=3600000' }));
    watch.resources([entry(r.started.startedAt, { wait: 10_600 }, { name: `${BASE}/users/me?limit=50` })]);
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'way', value: 10_600, resource: 'GET /api/v1/users/me', serverMs: 12, dbMs: 4, queueMs: 0, connectMs: 0, waitMs: 10_600, downloadMs: 0 }]);
  });
});

// 1.23.23 — the API client tries a dropped read again (up to 3 tries) and tells the request once: a read that
// got through on a retry is an ordinary request (nothing for a quick one; a slow one timed by the try that got
// through); one that failed every try is reported once, saying how many tries it took (value).
describe('a dropped read tried again (1.23.23)', () => {
  it('got through on the 2nd or 3rd try, quickly: nothing reported', async () => {
    uptimes = [3_600_000, 3_600_000];
    const r2 = request({ path: '/projects/p1/next-actions' });
    watch.requestDone(r2.done(120, { tries: 2 }));
    watch.resources([entry(r2.started.startedAt, { wait: 100 }, { name: `${BASE}/projects/p1/next-actions?limit=50` })]);
    const r3 = request();
    watch.requestDone(r3.done(90, { tries: 3 }));
    await advance(180_000);
    expect(reports).toEqual([]);
    expect(probes).toBe(0);
  });

  it('a slow read that got through on a retry is timed by that try’s own entry, not the failed one’s', () => {
    const failedStart = mono;
    mono += 450; // the failed try and the wait before the second
    wall += 450;
    const r = request();
    watch.requestDone(r.done(10_700, { tries: 2 }));
    // The failed try's entry (the browser may keep one for it) started 450 ms earlier: not this request's.
    watch.resources([entry(failedStart, { wait: 30 }), entry(r.started.startedAt, { wait: 10_650 })]);
    expect(reports).toEqual([{ kind: 'SLOW', detail: 'api', value: 10_650, resource: 'GET /api/v1/tasks', queueMs: 0, connectMs: 0, waitMs: 10_650, downloadMs: 0 }]);
  });

  it('failed every try, the server up all along: “blocked on the way” once, saying it was tried 3 times', async () => {
    uptimes = [3_600_000];
    watch.requestDone(request({ path: '/projects/p1/next-actions' }).done(1_700, { status: 0, tries: 3 }));
    await advance(RECOVERY_MS + 10); // 1.34.2: once the page's next try had its chance
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/projects/p1/next-actions', value: 3 }]);
  });

  it('failed every try while the server restarted: the update’s, saying it was tried 3 times', async () => {
    uptimes = [1_000];
    watch.requestDone(request({ path: '/conversations' }).done(1_700, { status: 0, tries: 3 }));
    await advance(10);
    expect(reports).toEqual([{ kind: 'UPDATE', detail: 'api', resource: 'GET /api/v1/conversations', value: 3 }]);
  });

  it('older callers too: a failure says how many tries it took', () => {
    watch.requestDone({ method: 'GET', path: '/x', status: 0, ms: 1_700, tries: 3 });
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/x', value: 3 }]);
  });
});

// 1.34.2 (live Error log, 10 Dec 2026)
describe('the server stuck on other work, and failures just after coming back (1.34.2)', () => {
  it('a slow request carries how long the server was stuck (busy, stall) from its answer', () => {
    const r = request();
    const e = entry(r.started.startedAt, { wait: 12_000 });
    watch.resources([e]);
    watch.requestDone(r.done(12_050, { serverTiming: 'app;dur=300, db;dur=20, stall;dur=9800, up;dur=3600000' }));
    expect(reports).toMatchObject([{ kind: 'SLOW', serverMs: 300, dbMs: 20, stallMs: 9800 }]);
    expect(reports[0]).not.toHaveProperty('busyMs');
  });

  it('a request that failed just after the page came back from a long time away: the device reconnecting, not reported', async () => {
    uptimes = [3_600_000];
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(8 * 3600_000);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(100);
    watch.requestDone(request({ path: '/notifications/unread-count' }).done(80, { status: 0, tries: 3 }));
    await advance(180_000);
    expect(reports).toEqual([]);
  });

  it('a failed read that got an answer on its next round (the page tries it again about 4 s later): not reported', async () => {
    uptimes = [3_600_000];
    watch.requestDone(request({ path: '/version' }).done(1_700, { status: 0, tries: 3 }));
    await advance(4_000);
    watch.requestDone(request({ path: '/version' }).done(200));
    await advance(180_000);
    expect(reports).toEqual([]);
  });

  it('…one that stayed failed is reported once the next round had its chance', async () => {
    uptimes = [3_600_000];
    watch.requestDone(request({ path: '/version' }).done(1_700, { status: 0, tries: 3 }));
    watch.requestDone(request({ path: '/projects' }).done(200)); // another request getting through says nothing about this one
    await advance(RECOVERY_MS - 400);
    expect(reports).toEqual([]);
    await advance(300);
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'api', resource: 'GET /api/v1/version', value: 3 }]);
  });

  it('…or just after the network came back', async () => {
    uptimes = [3_600_000];
    window.dispatchEvent(new Event('online'));
    await advance(500);
    watch.requestDone(request({ path: '/users/me' }).done(80, { status: 0 }));
    await advance(180_000);
    expect(reports).toEqual([]);
  });
});

// 1.26.1 (Error log, 2 Dec: a board left open overnight, its requests "waited 15.7 s for a connection" at
// 09:15): a request sent in the first seconds after the page came back from a long time away, that spent
// nearly all its time waiting for a connection, waited for the device's network — not the site.
describe('requests just after coming back', () => {
  it('mostly waiting for a connection, sent just after coming back: not reported', async () => {
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(8 * 3600_000);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(100);
    const r = request();
    const e = entry(r.started.startedAt, { queue: 15_700, wait: 200 });
    watch.resources([e]);
    watch.requestDone(r.done(15_950));
    expect(reports).toEqual([]);
  });

  it('…but the server being slow then is still reported', async () => {
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(8 * 3600_000);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    const r = request();
    const e = entry(r.started.startedAt, { queue: 100, wait: 11_000 });
    watch.resources([e]);
    watch.requestDone(r.done(11_150));
    expect(reports).toMatchObject([{ kind: 'SLOW', waitMs: 11_000 }]);
  });

  it('the same wait with the page on screen all along is reported (15 Dec 2026: as the person’s connection)', () => {
    const r = request();
    const e = entry(r.started.startedAt, { queue: 15_700, wait: 200 });
    watch.resources([e]);
    watch.requestDone(r.done(15_950));
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'wait', value: 15_900, resource: 'GET /api/v1/tasks' }]);
  });
});

// The live Error log of 15 Dec 2026.
describe('the Error log of 15 Dec 2026', () => {
  // "Slow request: GET /api/v1/notifications/unread-count 16.8 s — the browser waited 16.7 s before sending it
  // (getting a connection ready)", 3 people: the server answered at once; the wait was the person's connection.
  it('held up before it was sent, the server quick: a Network row (the person’s connection), never a slow request of the site', () => {
    const r = request({ path: '/notifications/unread-count' });
    const e = entry(r.started.startedAt, { connect: 300, queue: 16_400, wait: 60, download: 10 }, { name: `${BASE}/notifications/unread-count?limit=50`, nextHopProtocol: 'h2', serverTiming: [{ name: 'app', duration: 40 }] });
    watch.resources([e]);
    watch.requestDone(r.done(16_800, { serverTiming: 'app;dur=40' }));
    expect(reports).toEqual([{ kind: 'NETWORK', detail: 'wait', value: 16_770, resource: 'GET /api/v1/notifications/unread-count' }]);
  });

  // 27 Dec 2026: ten rows of one second, 12.7 s each, the server 0.0–0.1 s.
  it('held up on the way while the server was quick is the Network’s; the server slow, or stuck on other work, stays its own', () => {
    const at = (serverTiming: string) => {
      const r = request();
      watch.resources([entry(r.started.startedAt, { wait: 12_700 })]);
      watch.requestDone(r.done(12_800, { serverTiming }));
      return reports.pop();
    };
    expect(at('app;dur=60, db;dur=50, up;dur=86400000')).toMatchObject({ kind: 'NETWORK', detail: 'way', value: 12_700, serverMs: 60, waitMs: 12_700 });
    expect(at('app;dur=9000, db;dur=8000, up;dur=86400000')).toMatchObject({ kind: 'SLOW', detail: 'api' });
    expect(at('app;dur=60, db;dur=50, busy;dur=0, stall;dur=11000, up;dur=86400000')).toMatchObject({ kind: 'SLOW', detail: 'api', stallMs: 11_000 });
  });

  it('a long wait for the server itself is still a slow request', () => {
    const r = request();
    watch.resources([entry(r.started.startedAt, { queue: 2_000, wait: 9_000 })]);
    watch.requestDone(r.done(11_100));
    expect(reports).toMatchObject([{ kind: 'SLOW', detail: 'api', value: 11_000 }]);
  });

  it('an HTTP/3 connection that stopped answering (then HTTP/2) stays a slow request: it may be the hosting’s', () => {
    const first = request({ path: '/version' });
    watch.requestDone(first.done(250));
    watch.resources([entry(first.started.startedAt, { wait: 200 }, { name: `${BASE}/version?limit=50`, nextHopProtocol: 'h3' })]);
    mono += 60_000;
    const r = request();
    watch.requestDone(r.done(10_800));
    watch.resources([entry(r.started.startedAt, { queue: 10_100, connect: 400, wait: 200 }, { nextHopProtocol: 'h2' })]);
    expect(reports).toMatchObject([{ kind: 'SLOW', detail: 'api' }]);
  });

  // "Slow request: POST /api/v1/ai/parse-task 120.2 s" beside the server's own "MICO360 AI: describe a task failed:
  // The AI provider did not respond in time": one problem, told once — by the server, which knows why.
  it('an AI request the server answered with a failure after the AI’s wait: not a slow request (the server logs the AI’s failure)', async () => {
    const r = request({ method: 'POST', path: '/ai/parse-task' });
    watch.requestDone(r.done(120_200, { status: 400, serverTiming: 'app;dur=120100, db;dur=40' }));
    await advance(20_000);
    expect(reports).toEqual([]);
  });

  it('an AI request that got its answer after more than a minute is still a slow request', async () => {
    const r = request({ method: 'POST', path: '/ai/parse-task' });
    watch.requestDone(r.done(75_000));
    await advance(20_000);
    expect(reports).toMatchObject([{ kind: 'SLOW', resource: 'POST /api/v1/ai/parse-task' }]);
  });
});

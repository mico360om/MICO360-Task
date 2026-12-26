import { isAiRequest } from './ai-requests';
import { requestReport, serverTimingOf, SLOW, triesOf } from './error-capture';
import type { RequestDone } from './api-client';
import type { ErrorReport } from './error-reporter';
import type { PageLifecycle, PageMark } from './page-lifecycle';

/**
 * 1.23.14 — the Error log's slow and failed API requests, measured right.
 *
 * The live log said "Slow request … took 10.1–21 s; server under 0.1 s · the rest was the network" for
 * requests that waited in a frozen background tab or on a sleeping laptop (the bell's 30-second request
 * "15 times in one visit" at night; many requests all at the same 29.8 s), because a request's time was
 * the page's own clock from start to answer. Now:
 *
 *  - a request during which the page was away at any moment (hidden, frozen, being left, prerendered; the
 *    device asleep: page-lifecycle) is never slow and never "blocked on the way";
 *  - a request's time is the network's own, from the browser's Resource Timing entry for it (matched by
 *    its address and start): a page too busy to see an answer that came in 0.3 s didn't wait 29.8 s for it.
 *    The entry also says where the time went — waiting for a free connection, connecting, waiting for the
 *    first byte, downloading — sent with the server's own time (Server-Timing) for the Error log's words;
 *  - a request answered by a server that started after it was sent waited for an update restart: it is
 *    reported as the update's (kind UPDATE), not as slow;
 *  - a request that never reached the server (status 0) on a page that stayed on screen and online: the
 *    server is asked how long it has been up (/health, a few times over two minutes). Up from before the
 *    request → "blocked on the way" (a firewall, a proxy, an antivirus, the connection); started after it,
 *    or never answering until then too → cut by an update restart, or still the network (as before).
 *    A request aborted on purpose is neither.
 *
 * 1.23.23: the API client tries a dropped read again (up to 3 tries) and tells it once — a read that got through
 * on a retry as the try that got through (its own start and time: nothing for a quick one, an ordinary slow
 * request for a slow one); one that failed every try with its first try's start and `tries`, reported once
 * with the tries as its value (the Error log: "Tried 3 times").
 */

/** What is needed of a Resource Timing entry (a PerformanceResourceTiming). */
export interface ResourceTimingLike {
  name: string;
  initiatorType: string;
  startTime: number;
  fetchStart?: number;
  domainLookupStart: number;
  connectStart: number;
  connectEnd: number;
  requestStart: number;
  responseStart: number;
  responseEnd: number;
  serverTiming?: readonly { name: string; duration: number }[];
  /** 1.24.7: the protocol it went over ("h3", "h2", "http/1.1"); '' or absent when the browser doesn't say. */
  nextHopProtocol?: string;
}

/** Where a request's time went (ms); only its total when the browser gave no detail. */
export interface Breakdown {
  totalMs: number;
  queueMs?: number;
  connectMs?: number;
  waitMs?: number;
  downloadMs?: number;
}

/** How long a slow request waits for its Resource Timing entry before it is judged on the page's own time. */
export const ENTRY_WAIT_MS = 15_000;
/** Requests and entries kept for matching (a request waiting on the AI may take three minutes). */
const KEEP_MS = 4 * 60_000;
const MAX_KEPT = 60;
/** A failed request: the server is asked at once, then after these waits (about two minutes in all). */
export const PROBE_DELAYS_MS: readonly number[] = [0, 5_000, 10_000, 15_000, 30_000, 60_000];
/**
 * 1.34.2 (live Error log, 10 Dec 2026: 96 "blocked on the way", some "Tried 3 times"): the page tries a failed read
 * again about 4 s after the API client's own tries (queryRetry). A request that never reached the server is told
 * only this long after it failed, and not at all when the same request got an answer meanwhile: it got through.
 */
export const RECOVERY_MS = 8_000;
/** /health says its uptime in whole seconds: a server started this little before the request still counts as after. */
const RESTART_SLACK_MS = 2000;
/** Server-Timing's `up` is exact: a server started this little before the request still counts as after. */
const UP_SLACK_MS = 1000;

/** The server stuck on other work for this long in a request's time is the site's own trouble, never "on the way". */
const STUCK_MS = 1000;

const tenth = (ms: number) => Math.round(ms * 10) / 10;

/** A Resource Timing entry split into waiting for a connection, connecting, waiting for the first byte and downloading. */
export function breakdownOf(e: ResourceTimingLike): Breakdown | null {
  const start = Number(e.startTime);
  const end = Number(e.responseEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > 0) || end < start) return null;
  const totalMs = tenth(end - start);
  // Without detail (an answer from another site that doesn't allow it): only the total.
  if (!(e.requestStart > 0) || !(e.responseStart > 0)) return { totalMs };
  const fetchStart = e.fetchStart || start;
  const lookup = e.domainLookupStart || fetchStart;
  const connectEnd = e.connectEnd || e.connectStart || lookup;
  const span = (a: number, b: number) => Math.max(0, b - a);
  return {
    totalMs,
    queueMs: tenth(span(start, lookup) + span(connectEnd, e.requestStart)),
    connectMs: tenth(span(lookup, connectEnd)),
    waitMs: tenth(span(e.requestStart, e.responseStart)),
    downloadMs: tenth(span(e.responseStart, end)),
  };
}

/** The answering server's uptime (ms) from its Server-Timing (`up;dur=…`, 1.23.14); null without it. */
export function serverUpMs(header: string | null | undefined): number | null {
  for (const metric of String(header ?? '').split(',')) {
    const [name = '', ...params] = metric.split(';').map((p) => p.trim());
    if (name.toLowerCase() !== 'up') continue;
    const dur = params.map((p) => /^dur\s*=\s*"?([^"]*)"?$/i.exec(p)?.[1]?.trim()).find((v) => v !== undefined);
    const ms = dur && /^\d+(\.\d+)?$/.test(dur) ? Number(dur) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export interface RequestWatchWorld {
  /** Whether the page was on screen (null: not known — the older rules apply). */
  lifecycle: Pick<PageLifecycle, 'awaySince' | 'awayBetween'> & Partial<Pick<PageLifecycle, 'justBack'>> | null;
  online(): boolean;
  /** The page is being left (or hidden now): the older rule, for requests without a start mark. */
  leaving(): boolean;
  /** The page is being left (not merely hidden): asking the server about a failed request stops then. */
  gone?(): boolean;
  report(r: ErrorReport): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  /** The page's own clock (performance.now) and the wall clock. */
  mono(): number;
  wall(): number;
  /** How long the server has been up (ms), from /health; null when it didn't answer. */
  serverUptimeMs(): Promise<number | null>;
  /** A request's address as the browser names its entry. */
  absolute(url: string): string;
}

interface Pending {
  info: RequestDone;
  url: string;
  limit: number;
  timer: unknown;
  /** When the request was told (the page's clock): kept for matching from then. */
  doneAt: number;
}

/** An entry this close after a request's start is its own (fetch is called right after the start is taken). */
const MATCH_MS = 100;

export function createRequestWatch(world: RequestWatchWorld) {
  const pending: Pending[] = [];
  const entries: ResourceTimingLike[] = [];
  /** 1.24.7: the protocols of the page's latest API requests (when each ended), for a slow one's "before it". */
  const protocols: { end: number; protocol: string }[] = [];
  const PROTOCOL = /^[a-z0-9./-]{1,16}$/i;
  const protocolOf = (e: ResourceTimingLike | null) => (e && typeof e.nextHopProtocol === 'string' && PROTOCOL.test(e.nextHopProtocol) ? e.nextHopProtocol : null);
  let probing: { info: RequestDone; failedAt: number }[] | null = null;
  /** 1.34.2: when each request (method and path) last got an answer from the server (the page's clock). */
  const answered = new Map<string, number>();

  const resourceOf = (info: RequestDone) => `${info.method.toUpperCase()} /api/v1${info.path}`;

  /** Was the page away (or the device asleep) from the request's start to its answer? */
  function interrupted(info: RequestDone): boolean {
    if (!world.lifecycle || !info.mark) return world.leaving();
    return world.lifecycle.awaySince(info.mark as PageMark);
  }

  /** Judge a slow request, with its entry when there is one. */
  function judge(p: Pending, entry: ResourceTimingLike | null): void {
    const { info } = p;
    const b = entry ? breakdownOf(entry) : null;
    // Still downloading when the page went away: not the network's time either.
    if (entry && b && world.lifecycle && info.startedAt !== undefined && world.lifecycle.awayBetween(info.startedAt, entry.responseEnd)) return;
    const total = b ? b.totalMs : info.ms;
    if (!(total > p.limit)) return;
    // 1.26.1: sent just after the page came back from a long time away (or the network came back), and
    // nearly all of it waiting for a connection: the device's network reconnecting, not the site.
    const sentAt = entry ? entry.startTime : info.startedAt;
    if (b && b.queueMs !== undefined && b.queueMs >= total * 0.8 && sentAt !== undefined && world.lifecycle?.justBack?.(sentAt)) return;
    // 15 Dec 2026 (live Error log: "Slow request: GET …/unread-count 16.8 s — the browser waited 16.7 s before sending
    // it", 3 people): nearly all of it before the request was even sent (getting a connection to the site ready),
    // the server quick — the person's connection, never the site's speed: a Network row of its own. An HTTP/3
    // connection that stopped answering (then HTTP/2) stays a slow request: that one may be the hosting's.
    const protocol = protocolOf(entry);
    const prior = entry ? priorProtocolOf(entry) : null;
    const fellBack = !!prior && /^h3/i.test(prior) && !!protocol && !/^h3/i.test(protocol);
    if (b && b.queueMs !== undefined && (b.queueMs + (b.connectMs ?? 0)) >= total * 0.8 && !fellBack) {
      world.report({ kind: 'NETWORK', detail: 'wait', value: Math.round(total), resource: resourceOf(info) });
      return;
    }
    const timing = serverTimingOf(info.serverTiming) ?? serverTimingOfEntry(entry);
    const up = serverUpMs(info.serverTiming) ?? upOfEntry(entry);
    // Answered by a server that started after the request was sent: it waited for an update restart.
    const answeredAt = entry && entry.responseStart > 0 ? entry.responseStart : (info.startedAt ?? 0) + info.ms;
    const restarted = up !== null && info.startedAt !== undefined && answeredAt - up > info.startedAt - UP_SLACK_MS;
    const report: ErrorReport = restarted
      ? { kind: 'UPDATE', detail: 'slow', value: Math.round(total), resource: resourceOf(info) }
      : { kind: 'SLOW', detail: 'api', value: Math.round(total), resource: resourceOf(info) };
    if (timing) {
      report.serverMs = timing.serverMs;
      if (timing.dbMs !== null) report.dbMs = timing.dbMs;
      // 1.34.2: how long the server was stuck on other work while it ran and just before it could read it.
      if (timing.busyMs) report.busyMs = timing.busyMs;
      if (timing.stallMs) report.stallMs = timing.stallMs;
    }
    if (b && b.waitMs !== undefined) {
      report.queueMs = b.queueMs;
      report.connectMs = b.connectMs;
      report.waitMs = b.waitMs;
      report.downloadMs = b.downloadMs;
    }
    // 27 Dec 2026 (live Error log: ten "Slow request" rows of one second, 12.7 s each, the server 0.0–0.1 s): sent, and
    // held up on the way there or back while the server, up and not stuck, was quick. One pause of the connection or of
    // the hosting's front door holds every request of the page: one Network row, with its times.
    if (
      report.kind === 'SLOW' && timing && b && b.waitMs !== undefined && (timing.busyMs ?? 0) + (timing.stallMs ?? 0) < STUCK_MS && !fellBack &&
      b.waitMs - timing.serverMs >= total * 0.8
    ) {
      report.kind = 'NETWORK';
      report.detail = 'way';
    }
    if (entry && protocol) {
      report.protocol = protocol;
      if (prior) report.priorProtocol = prior;
    }
    world.report(report);
  }

  /** The protocol of the page's latest API request that ended before this one started (1.24.7). */
  function priorProtocolOf(entry: ResourceTimingLike): string | null {
    let prior: { end: number; protocol: string } | null = null;
    for (const x of protocols) if (x.end <= entry.startTime && (!prior || x.end > prior.end)) prior = x;
    return prior ? prior.protocol : null;
  }

  function forget(p: Pending): void {
    const i = pending.indexOf(p);
    if (i >= 0) pending.splice(i, 1);
    if (p.timer !== null && p.timer !== undefined) world.clearTimeout(p.timer);
  }

  /** The entry of this request: the same address, started with it (the closest start). */
  function entryFor(p: Pending): ResourceTimingLike | null {
    const at = p.info.startedAt ?? NaN;
    let best: ResourceTimingLike | null = null;
    for (const e of entries) {
      const d = e.startTime - at;
      if (e.name !== p.url || d < -2 || d > MATCH_MS) continue;
      if (!best || Math.abs(d) < Math.abs(best.startTime - at)) best = e;
    }
    if (best) entries.splice(entries.indexOf(best), 1);
    return best;
  }

  /** Old requests and entries go; a slow request still waiting for its entry (its timer armed) never does. */
  function prune(): void {
    const old = world.mono() - KEEP_MS;
    for (const p of [...pending]) if (p.doneAt < old && !p.timer) forget(p);
    const unarmed = pending.filter((p) => !p.timer);
    while (unarmed.length && pending.length > MAX_KEPT) forget(unarmed.shift()!);
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i]!.startTime < old) entries.splice(i, 1);
    if (entries.length > MAX_KEPT) entries.splice(0, entries.length - MAX_KEPT);
  }

  /** A failed request on a page that stayed on screen: was the server up all along, or did it restart? */
  function probeServer(info: RequestDone): void {
    const failed = { info, failedAt: world.mono() };
    if (probing) {
      probing.push(failed);
      return;
    }
    const waiting = [failed];
    probing = waiting;
    const left = () => (world.gone ? world.gone() : world.leaving());
    const settle = (serverStartedAt: number | null) => {
      probing = null;
      if (left() || !world.online()) return;
      for (const { info: i, failedAt } of waiting) {
        const restarted = serverStartedAt !== null && i.wallStart !== undefined && serverStartedAt > i.wallStart - RESTART_SLACK_MS;
        // 1.23.23: one report for the whole request, saying how many tries the API client gave it.
        const report: ErrorReport = { kind: restarted ? 'UPDATE' : 'NETWORK', detail: 'api', resource: resourceOf(i), ...triesOf(i) };
        if (restarted) {
          world.report(report);
          continue;
        }
        // 1.34.2: "blocked on the way" only if the page's next try didn't get through either.
        const tell = () => {
          if (left() || !world.online()) return;
          const got = answered.get(report.resource!);
          if (got !== undefined && got >= failedAt) return;
          world.report(report);
        };
        const wait = failedAt + RECOVERY_MS - world.mono();
        if (wait > 0) world.setTimeout(tell, wait);
        else tell();
      }
    };
    const attempt = (n: number) => {
      world.setTimeout(() => {
        // Only a page being left stops it: the failure happened on screen, whatever the person does next.
        if (left()) {
          probing = null;
          return;
        }
        void world
          .serverUptimeMs()
          .catch(() => null)
          .then((up) => {
            if (up !== null && up >= 0) return settle(world.wall() - up);
            if (n + 1 < PROBE_DELAYS_MS.length) return attempt(n + 1);
            settle(null);
          });
      }, PROBE_DELAYS_MS[n]!);
    };
    attempt(0);
  }

  return {
    /** One request, from the API client (headers received, or failed). Never throws. */
    requestDone(info: RequestDone): void {
      try {
        if (info.path.startsWith('/client-errors')) return;
        // Without its start (an older caller, or no lifecycle): the older rules.
        if (!info.url || info.startedAt === undefined || !info.mark || !world.lifecycle) {
          const r = requestReport(info, { online: world.online(), leaving: world.leaving() });
          if (r) world.report(r);
          return;
        }
        // 1.34.2: an answer from the server (any status) — a failure of the same request before it got through after all.
        if (info.status > 0) {
          const key = resourceOf(info);
          answered.delete(key);
          answered.set(key, world.mono());
          if (answered.size > 200) answered.delete(answered.keys().next().value!);
        }
        if (interrupted(info)) return;
        // 15 Dec 2026 (live Error log: "Slow request: POST …/ai/parse-task 120.2 s" beside the server's "MICO360 AI:
        // describe a task failed: The AI provider did not respond in time"): an AI request the server answered with
        // a failure — its time was the AI's wait, and the server logs the AI's failure itself.
        if (info.status >= 400 && isAiRequest(info.method, info.path)) return;
        if (info.status === 0) {
          if (info.aborted || !world.online()) return;
          // 1.34.2 (live Error log, 10 Dec 2026: 96 "blocked on the way", mostly a page's first requests): sent just
          // after the page came back from a long time away, or the network came back — the device's network was
          // still reconnecting (as 1.26.1 already rules for a slow one), not the way to the site being blocked.
          if (world.lifecycle.justBack?.(info.startedAt)) return;
          probeServer(info);
          return;
        }
        prune();
        const p: Pending = { info, url: world.absolute(info.url), limit: isAiRequest(info.method, info.path) ? SLOW.aiApiMs : SLOW.apiMs, timer: null, doneAt: world.mono() };
        const seen = entryFor(p);
        if (seen) return judge(p, seen);
        pending.push(p);
        // Slow already by the page's own time: judged on it if no entry comes.
        if (info.ms > p.limit) {
          p.timer = world.setTimeout(() => {
            p.timer = null;
            forget(p);
            judge(p, null);
          }, ENTRY_WAIT_MS);
        }
      } catch {
        // Never in the request's way.
      }
    },
    /** Resource Timing entries (a PerformanceObserver's): an API request's is matched to its request. */
    resources(list: readonly ResourceTimingLike[]): void {
      try {
        for (const e of list) {
          if (e.initiatorType !== 'fetch' && e.initiatorType !== 'xmlhttprequest') continue;
          if (!/\/api\/v1\//.test(e.name) || /\/client-errors(\?|$|\/)/.test(e.name)) continue;
          entries.push(e);
          const proto = protocolOf(e);
          if (proto) {
            protocols.push({ end: e.responseEnd, protocol: proto });
            if (protocols.length > 50) protocols.splice(0, protocols.length - 50);
          }
          let match: Pending | null = null;
          for (const p of pending) {
            const d = e.startTime - (p.info.startedAt ?? NaN);
            if (p.url !== e.name || d < -2 || d > MATCH_MS) continue;
            if (!match || Math.abs(d) < Math.abs(e.startTime - (match.info.startedAt ?? 0))) match = p;
          }
          if (match) {
            entries.splice(entries.indexOf(e), 1);
            forget(match);
            judge(match, e);
          }
        }
        prune();
      } catch {
        // A reading we can't take is just not reported.
      }
    },
  };
}

function serverTimingOfEntry(e: ResourceTimingLike | null): ReturnType<typeof serverTimingOf> {
  const list = e?.serverTiming;
  if (!list?.length) return null;
  return serverTimingOf(list.map((m) => `${m.name};dur=${m.duration}`).join(', '));
}

function upOfEntry(e: ResourceTimingLike | null): number | null {
  const up = e?.serverTiming?.find((m) => m.name.toLowerCase() === 'up');
  return up && Number.isFinite(up.duration) && up.duration >= 0 ? up.duration : null;
}

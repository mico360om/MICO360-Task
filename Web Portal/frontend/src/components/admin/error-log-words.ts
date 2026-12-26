import type { BadgeTone } from '../ui/Badge';
import { currentLang, msg, plural, t as tx } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';
import type { ErrorGroup, ErrorKind, ErrorKindFilter, ErrorOccurrence, ErrorRange, SlowTiming } from '../../api/error-log';

/** Each row's kind as its badge says it. */
export const KIND_WORDS: Record<ErrorKind, { label: string; tone: BadgeTone }> = {
  ERROR: { label: msg('Error'), tone: 'danger' },
  NETWORK: { label: msg('Network'), tone: 'warning' },
  BLOCKED: { label: msg('Blocked'), tone: 'warning' },
  SLOW: { label: msg('Slow'), tone: 'info' },
  SERVER: { label: msg('Server'), tone: 'brand' },
  // 1.23.14: an update restart is not an error — a calm, grey badge.
  UPDATE: { label: msg('Update restart'), tone: 'neutral' },
};

/** The filter chips: Errors include network problems (a request or the live connection blocked on the way). */
export const KIND_FILTERS: { key: ErrorKindFilter; label: string; hint: string }[] = [
  { key: 'all', label: msg('All'), hint: msg('Everything') },
  { key: 'errors', label: msg('Errors'), hint: msg('Errors in the page, and requests blocked on the way') },
  { key: 'blocked', label: msg('Blocked'), hint: msg('Files and scripts the browser or the security policy stopped') },
  { key: 'slow', label: msg('Slow'), hint: msg('Slow pages, clicks and requests') },
  { key: 'server', label: msg('Server'), hint: msg('Failed requests and background jobs on the server, and update restarts') },
];

export const RANGES: { key: ErrorRange; label: string }[] = [
  { key: 'today', label: msg('Today') },
  { key: '7d', label: msg('7 days') },
  { key: '30d', label: msg('30 days') },
];

/** "1,234 times" (grouped as before in English; the language's own way otherwise). */
export const timesText = (n: number) => plural(n, { one: '{count} time', other: '{count} times' }, { count: n.toLocaleString(currentLang() === 'en' ? 'en-US' : intlLocale()) });

/** People affected; a server job happens to no one. */
export function peopleText(group: Pick<ErrorGroup, 'people' | 'kind'>): string {
  if (group.people === 0) return group.kind === 'SERVER' || group.kind === 'UPDATE' ? tx('No one in particular') : tx('No one signed in');
  if (group.people >= 500) return tx('500+ people');
  return plural(group.people, { one: '{count} person', other: '{count} people' });
}

/** First seen, or back after "Mark as fixed", since the administrator's previous visit. */
export function isNewSince(group: Pick<ErrorGroup, 'firstSeenAt' | 'reopenedAt'>, previousVisitAt: string | null | undefined): boolean {
  if (!previousVisitAt) return false;
  const since = Date.parse(previousVisitAt);
  if (Number.isNaN(since)) return false;
  return Date.parse(group.firstSeenAt) > since || (!!group.reopenedAt && Date.parse(group.reopenedAt) > since);
}

/** How an occurrence was noticed. */
const DETAIL_WORDS: Record<string, string> = {
  error: msg('Uncaught error'),
  rejection: msg('Unhandled promise'),
  boundary: msg('Caught by the page (it showed “Something went wrong”)'),
  chunk: msg('The site’s code didn’t load (a page left open over an update?)'),
  api: msg('Request'),
  socket: msg('Live connection'),
  // 15 Dec 2026: a request the browser held back before sending it; a page of an older version missing a file.
  wait: msg('Waiting for the connection'),
  way: msg('Held up on the way'),
  code: msg('A page still open on an older version'),
  resource: msg('Site file'),
  csp: msg('Seen by the page'),
  'csp-report': msg('Reported by the browser'),
  load: msg('Page load'),
  lcp: msg('Showing the page'),
  inp: msg('Answering a click or key'),
  cls: msg('Layout jumping'),
  request: msg('Request on the server'),
  slow: msg('Request held up while the server started'),
  // 1.23.14: an update restart the server saw itself — while it stopped, or while it started.
  stopping: msg('While the server stopped'),
  starting: msg('While the server started (an update or a restart)'),
  job: msg('Background job'),
  background: msg('Background step on the server'),
};
export const detailText = (detail: string | null) => (detail ? (DETAIL_WORDS[detail] ? tx(DETAIL_WORDS[detail]!) : detail) : '');

/**
 * 1.23.23: a request the site tried again after its connection dropped, and that failed every try — its
 * value is the number of tries ("Tried 3 times"); nothing for older reports or any other row.
 */
export function triesText(e: Pick<ErrorOccurrence, 'kind' | 'detail' | 'value'>): string {
  if ((e.kind !== 'NETWORK' && e.kind !== 'UPDATE') || e.detail !== 'api') return '';
  const n = e.value;
  return typeof n === 'number' && Number.isInteger(n) && n > 1 && n <= 10 ? tx('Tried {n} times', { n }) : '';
}

/** Who it happened to. */
export function personText(e: Pick<ErrorOccurrence, 'person' | 'kind' | 'job'>): string {
  if (e.person) return e.person.name ?? tx('Someone no longer here');
  if (e.kind === 'SERVER' || e.kind === 'UPDATE') return e.job ? tx('Background job') : '—';
  return tx('Not signed in');
}

/** Browser and system ("Chrome 130 on Windows"). */
export function browserText(e: Pick<ErrorOccurrence, 'browser' | 'system'>): string {
  if (!e.browser && !e.system) return '';
  if (!e.system) return e.browser ?? '';
  if (!e.browser) return e.system;
  return tx('{browser} on {system}', { browser: e.browser, system: e.system });
}

/** Where: the page (a route pattern), the request, or the job's name. */
export function placeText(e: Pick<ErrorOccurrence, 'page' | 'job'>): string {
  return e.job ?? e.page ?? '';
}

/** Seconds to a tenth, like the Error log's own titles ("took 10.2 s"); a sliver is "under 0.1 s". */
const secondsText = (ms: number) => (ms < 50 ? tx('under 0.1 s') : tx('{seconds} s', { seconds: (ms / 1000).toFixed(1) }));

/**
 * 1.23.3 — where a slow request's time went, from its Server-Timing: "server 9.9 s · in the database
 * 9.7 s", or "server 0.1 s · the rest was the network". The database's part is said when the server's
 * part matters (a second or more); the network when the server's part is under half of the whole wait.
 */
export function slowTimingText(t: SlowTiming | null | undefined, kind?: ErrorKind): string {
  if (!t) return '';
  // 1.23.14: a request held up by an update restart waited for the server to start.
  if (kind === 'UPDATE' && t.waitMs !== undefined) {
    return t.serverMs === null
      ? tx('waited {wait} while the server started', { wait: secondsText(t.waitMs) })
      : tx('waited {wait} while the server started; the server itself then took {server}', { wait: secondsText(t.waitMs), server: secondsText(t.serverMs) });
  }
  if (t.waitMs !== undefined) return breakdownText(t);
  if (t.serverMs === null) return '';
  const parts = [tx('server {time}', { time: secondsText(t.serverMs) })];
  if (t.dbMs !== null && (t.serverMs >= 1000 || t.dbMs >= 1000)) parts.push(tx('in the database {time}', { time: secondsText(t.dbMs) }));
  // 1.34.2: the server stuck on other work (its one thread busy) — the site's to fix, so said by name.
  if ((t.busyMs ?? 0) >= STUCK_SAID_MS) parts.push(tx('busy with other work {time}', { time: secondsText(t.busyMs!) }));
  if (t.totalMs !== null && t.serverMs < t.totalMs / 2) parts.push(tx('the rest was the network'));
  return parts.join(' · ');
}

/**
 * 1.23.14 — where the time went, from the browser's own timing: its biggest part in plain words. Waiting for
 * the first byte is split by the server's own time: the server's work, or a hold-up on the way (the
 * hosting's front door or the connection).
 */
function breakdownText(t: SlowTiming): string {
  const queue = t.queueMs ?? 0;
  const connect = t.connectMs ?? 0;
  const wait = t.waitMs ?? 0;
  const download = t.downloadMs ?? 0;
  const biggest = Math.max(queue, connect, wait, download);
  if (biggest === wait) {
    if (t.serverMs === null) return tx('waited {wait} before the server started answering (the server didn’t say its own time)', { wait: secondsText(wait) });
    if (t.serverMs >= wait - t.serverMs) {
      const db = t.dbMs !== null && (t.serverMs >= 1000 || t.dbMs >= 1000) ? ` · ${tx('in the database {time}', { time: secondsText(t.dbMs) })}` : '';
      const busy = (t.busyMs ?? 0) >= STUCK_SAID_MS ? ` · ${tx('busy with other work {time}', { time: secondsText(t.busyMs!) })}` : '';
      return `${tx('the server took {time}', { time: secondsText(t.serverMs) })}${db}${busy}`;
    }
    // 1.34.2: the request waited behind other work on the server before the server could even read it.
    if ((t.stallMs ?? 0) >= STUCK_SAID_MS) {
      return tx('waited {wait} before the server started answering: the server was busy with other work for {stall} before it could read it (see “The server was stuck on other work” in this log)', { wait: secondsText(wait), stall: secondsText(t.stallMs!) });
    }
    return tx('waited {wait} before the server started answering; the server itself took {server} — the hold-up was on the way between the browser and the server (the person’s connection or the hosting’s front door), not the site’s own work', { wait: secondsText(wait), server: secondsText(t.serverMs) });
  }
  if (biggest === download) return tx('downloading the answer took {time}', { time: secondsText(download) });
  if (biggest === connect) return tx('connecting to the server took {time} (a slow or changing connection)', { time: secondsText(connect) });
  // 1.24.7: the site answers over HTTP/2 and HTTP/3 (one connection for every request): never "no free connection".
  const fellBack = t.priorProtocol && /^h3/.test(t.priorProtocol) && t.protocol && !/^h3/.test(t.protocol);
  if (fellBack) return tx('the browser waited {time} before sending it (its HTTP/3 connection had stopped answering, so it went over {protocol} instead)', { time: secondsText(queue), protocol: protocolName(t.protocol!) });
  // 1.34.2: over HTTP/1.1 a browser sends only 6 requests to a site at a time; the site answers over HTTP/2, so
  // something in the way (an antivirus that reads secure pages, a company proxy) made it HTTP/1.1.
  if (t.protocol && /^http\/1/i.test(t.protocol)) {
    return tx('the browser waited {time} before sending it: it was using HTTP/1.1, which sends only 6 requests at a time (an antivirus or a company proxy usually causes this)', { time: secondsText(queue) });
  }
  return tx('the browser waited {time} before sending it (getting a connection to the site ready: the person’s network or the way to the hosting, not the site’s own work)', { time: secondsText(queue) });
}

/** "h3" → "HTTP/3", "h2" → "HTTP/2", "http/1.1" → "HTTP/1.1". */
function protocolName(p: string): string {
  if (/^h3/i.test(p)) return 'HTTP/3';
  if (/^h2/i.test(p)) return 'HTTP/2';
  return p.toUpperCase();
}

/** 1.23.14 — each part of a request's time, for its occurrence ("Waiting for a connection … · downloading …"); '' for older reports. */
export function partsText(t: SlowTiming | null | undefined): string {
  if (!t || t.waitMs === undefined) return '';
  return [
    tx('Waiting for a connection {time}', { time: secondsText(t.queueMs ?? 0) }),
    tx('connecting {time}', { time: secondsText(t.connectMs ?? 0) }),
    tx('waiting for the first byte {time}', { time: secondsText(t.waitMs) }),
    tx('downloading {time}', { time: secondsText(t.downloadMs ?? 0) }),
    ...(t.protocol
      ? [t.priorProtocol ? tx('over {protocol} (the request before it: {prior})', { protocol: protocolName(t.protocol), prior: protocolName(t.priorProtocol) }) : tx('over {protocol}', { protocol: protocolName(t.protocol) })]
      : []),
  ].join(' · ');
}

/** 1.34.2: the server stuck on other work this long or more is said by name (shorter is everyday jitter). */
const STUCK_SAID_MS = 1000;

/**
 * 1.34.2 (live Error log, 10 Dec 2026) — a row's note under its title: what a Network row means (outside the site,
 * already tried again), what the live connection's row means, what the server-stuck row's details say, and the
 * page-show rows' counting rule (pageTimeNote). '' for any other row.
 */
export function groupNote(g: Pick<ErrorGroup, 'kind' | 'title'>): string {
  if (g.kind === 'NETWORK') {
    // 15 Dec 2026: held back before it was sent — the person's connection.
    if (/waited for the person’s connection/i.test(g.title)) {
      return tx('The browser held these requests back before sending them while it got a connection to the site ready; the server answered each one quickly once it came. That wait is the person’s network (Wi-Fi or mobile data, a VPN, an antivirus or a company proxy), not the site’s speed.');
    }
    if (/held up/i.test(g.title) && /on the way/i.test(g.title)) {
      return tx('These requests were sent, and the site answered each one quickly, but they were held up on the way there or back: a pause in the person’s connection (Wi-Fi or mobile data, a VPN) or at the hosting’s front door. One pause holds up everything a page asked for, so it is listed once. If several people have it at the same minute, ask the hosting company.');
    }
    if (/live connection/i.test(g.title)) {
      return tx('Live updates couldn’t connect for over a minute while the page was on screen. The pages still work; changes from others show when the person refreshes. Usually the person’s network, a VPN or a firewall.');
    }
    return tx('These requests never reached the site: something between the person’s device and the hosting stopped them (their Wi-Fi or mobile data, a VPN, an antivirus or firewall, or the hosting’s front door). The site tried each one again by itself. Only failures seen on screen, with the device online, are counted.');
  }
  if (g.kind === 'SERVER' && /^The server was stuck on other work\b/.test(g.title)) {
    return tx('The server answers everyone on one line of work: while one job holds it, every other request waits. “Running then” in each time below names what was running, longest first: the first is usually the cause.');
  }
  return pageTimeNote(g);
}

/**
 * 1.23.14 — a page-show row (largest content, page load) says how its times are counted: only while the
 * page is on screen; the rows kept from before may include time it spent in the background.
 */
export function pageTimeNote(g: Pick<ErrorGroup, 'kind' | 'title'>): string {
  if (g.kind !== 'SLOW' || !/^(Slow to show the page|Slow page load)\b/.test(g.title)) return '';
  return tx('Counted only while the page is on screen — older entries may include time it spent in the background.');
}

/** 1.23.14 — what a slow click or key press was on ("On a click on a button"); '' for anything else. */
export function interactionWords(e: Pick<ErrorOccurrence, 'detail' | 'resource'>): string {
  return e.detail === 'inp' && e.resource ? tx('On {what}', { what: e.resource }) : '';
}

/** A slow request's row: where the last time's wait went ("Last time 10.2 s: server 9.9 s · …"). */
export function lastTimeText(t: SlowTiming | null | undefined, kind?: ErrorKind): string {
  if (!t) return '';
  return t.totalMs !== null
    ? tx('Last time {time}: {where}', { time: secondsText(t.totalMs), where: slowTimingText(t, kind) })
    : tx('Last time: {where}', { where: slowTimingText(t, kind) });
}

/** A database error's diagnosis (1.22.5), as an occurrence shows it. */
export function databaseText(e: Pick<ErrorOccurrence, 'database'>): string {
  return e.database ? tx('Database said: {text}', { text: e.database }) : '';
}

/** The site's own file:line and function, when known. */
export function topFrameText(g: { topFile: string | null; topLine: number | null; topFunction: string | null }): string {
  if (!g.topFile) return '';
  const at = g.topLine ? `${g.topFile}:${g.topLine}` : g.topFile;
  return g.topFunction ? `${at} (${g.topFunction})` : at;
}

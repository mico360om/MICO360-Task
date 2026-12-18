/**
 * Dependency-free iCalendar (RFC 5545) builder for meeting invites, updates and
 * cancellations, attached to emails so calendar clients (Outlook, Google, Apple) can
 * add/update/remove the event. A repeating series is one event with an RRULE; one meeting of
 * it is changed or cancelled with a RECURRENCE-ID event, and cancelled dates are EXDATEs.
 */

import type { Lang } from './i18n-core';
import { translator } from './server-i18n';

export type IcsMethod = 'REQUEST' | 'CANCEL';

export interface IcsPerson {
  name?: string | null;
  email: string;
  /** REQUIRED (default) or OPTIONAL — maps to REQ-PARTICIPANT / OPT-PARTICIPANT. */
  role?: 'REQUIRED' | 'OPTIONAL';
}

export interface IcsRecurrence {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  interval: number;
  count?: number | null;
  until?: string | null; // ISO
  /** 0=Sunday … 6=Saturday. */
  weekdays?: number[];
  dayOfMonth?: number;
  /** "The 2nd Tuesday" of the month (week -1 = the last). */
  nthWeekday?: { week: number; day: number };
  /** The first meeting's day of the month, when no day is named. */
  anchorDay?: number;
  /** A paused series is sent as a single occurrence (no RRULE). */
  paused?: boolean;
}

export interface IcsEvent {
  method: IcsMethod;
  uid: string;
  sequence?: number;
  start: Date;
  end?: Date | null;
  /**
   * IANA zone the meeting is scheduled in. Recurring events are anchored in it
   * (DTSTART;TZID=… plus a VTIMEZONE) so BYDAY weekdays follow local time, not UTC.
   */
  timeZone?: string | null;
  summary: string;
  description?: string | null;
  location?: string | null;
  url?: string | null;
  /** 1.23: where to join online — written under the description (a web address only). */
  onlineLink?: string | null;
  /** 1.23: 'TEAMS' — the link is a Microsoft Teams meeting's (Outlook's Teams property is added). */
  onlineMeetingProvider?: 'TEAMS' | null;
  organizer: IcsPerson;
  attendees?: IcsPerson[];
  recurrence?: IcsRecurrence | null;
  /** One meeting of a series: the start the series gave it (RECURRENCE-ID); no RRULE is written. */
  recurrenceId?: Date | null;
  /** Dates of a series that don't take place (cancelled or deleted meetings). */
  exdates?: Date[];
  /** Overrides DTSTAMP (defaults to now) — injectable for deterministic tests. */
  stamp?: Date;
  prodId?: string;
  /**
   * Arabic version (Dec 2026): the language of the file's own words ("Join online: …"), the recipient's. The meeting's
   * title, description and place are people's words and stay as written. Left out: English.
   */
  lang?: Lang;
}

/** "Join the Microsoft Teams meeting: …" / "Join online: …" in the reader's language. */
function joinWords(link: string, teams: boolean, lang: Lang | undefined): string {
  const tr = translator(lang ?? 'en');
  return teams ? tr.t('Join the Microsoft Teams meeting: {link}', { link }) : tr.t('Join online: {link}', { link });
}

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** iCalendar UTC timestamp: YYYYMMDDTHHMMSSZ. */
function formatUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** Escape a TEXT value per RFC 5545 §3.3.11 (backslash, semicolon, comma, newline). */
function escapeText(s: string): string {
  // A lone carriage return is a line break too (final test, 19 Dec 2026): left raw, some calendar apps start a new
  // line — and a property of its own — there.
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold a content line to <=75 octets, continuation lines start with a space (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let start = 0;
  // First line takes 75 octets; continuations take 74 (a leading space costs one octet).
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Don't split a multi-byte UTF-8 sequence: back up while the next byte is a continuation byte.
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--;
    const chunk = bytes.subarray(start, end).toString('utf8');
    out.push(start === 0 ? chunk : ` ${chunk}`);
    start = end;
    limit = 74;
  }
  return out.join('\r\n');
}

/** The last second of a 'YYYY-MM-DD' day in a zone (UTC without one), for UNTIL. */
function endOfDay(day: string, timeZone: string | null): Date {
  const wall = Date.parse(`${day}T00:00:00Z`) + DAY_MS;
  if (!timeZone) return new Date(wall - 1000);
  const guess = wall - offsetMinutes(new Date(wall), timeZone) * MINUTE_MS;
  return new Date(wall - offsetMinutes(new Date(guess), timeZone) * MINUTE_MS - 1000);
}

/**
 * The RRULE for a rule, matching how the app schedules it: weeks run from Sunday, and a day of
 * the month past the 28th is clamped to short months (the 31st is each month's last day).
 */
function recurrenceToRrule(r: IcsRecurrence, timeZone: string | null, start: Date): string {
  const parts: string[] = [];
  if (r.freq === 'QUARTERLY') {
    parts.push('FREQ=MONTHLY', `INTERVAL=${Math.max(1, r.interval) * 3}`);
  } else {
    parts.push(`FREQ=${r.freq}`, `INTERVAL=${Math.max(1, r.interval)}`);
  }
  const monthly = r.freq === 'MONTHLY' || r.freq === 'QUARTERLY';
  if (r.weekdays && r.weekdays.length && r.freq === 'WEEKLY') {
    parts.push(`BYDAY=${r.weekdays.map((d) => BYDAY[((d % 7) + 7) % 7]).join(',')}`);
  }
  if (monthly && r.nthWeekday) {
    parts.push(`BYDAY=${r.nthWeekday.week}${BYDAY[((r.nthWeekday.day % 7) + 7) % 7]}`);
  } else if (monthly && (r.dayOfMonth || r.anchorDay)) {
    const day = (r.dayOfMonth || r.anchorDay)!;
    if (day > 28) {
      const days = [];
      for (let d = 28; d <= day; d++) days.push(d);
      parts.push(`BYMONTHDAY=${days.join(',')}`, 'BYSETPOS=-1');
    } else {
      parts.push(`BYMONTHDAY=${day}`);
    }
  }
  // A yearly series on 29 February is on 28 February in other years (the app clamps it).
  const local = timeZone ? new Date(start.getTime() + offsetMinutes(start, timeZone) * MINUTE_MS) : start;
  if (r.freq === 'YEARLY' && local.getUTCMonth() === 1 && local.getUTCDate() === 29) parts.push('BYMONTH=2', 'BYMONTHDAY=28,29', 'BYSETPOS=-1');
  if (r.freq === 'WEEKLY' && r.interval > 1) parts.push('WKST=SU');
  if (r.count != null) parts.push(`COUNT=${r.count}`);
  else if (r.until) {
    const u = /^\d{4}-\d{2}-\d{2}$/.test(r.until) ? endOfDay(r.until, timeZone) : new Date(r.until);
    if (!Number.isNaN(u.getTime())) parts.push(`UNTIL=${formatUtc(u)}`);
  }
  return parts.join(';');
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Offset of a time zone from UTC at an instant, in minutes (throws for an unknown zone). */
function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / MINUTE_MS);
}

/** Wall-clock time of an instant at a fixed offset: YYYYMMDDTHHMMSS (no Z). */
function formatLocal(instant: Date, offsetMin: number): string {
  return formatUtc(new Date(instant.getTime() + offsetMin * MINUTE_MS)).replace(/Z$/, '');
}

function formatOffset(min: number): string {
  const a = Math.abs(min);
  return `${min < 0 ? '-' : '+'}${pad2(Math.floor(a / 60))}${pad2(a % 60)}`;
}

/** UTC-offset changes of a zone during one calendar year (to the minute). */
function transitionsInYear(timeZone: string, year: number): { at: Date; from: number; to: number }[] {
  const out: { at: Date; from: number; to: number }[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  let prev = offsetMinutes(new Date(Date.UTC(year, 0, 1)), timeZone);
  for (let t = Date.UTC(year, 0, 1) + DAY_MS; t <= end; t += DAY_MS) {
    const off = offsetMinutes(new Date(t), timeZone);
    if (off === prev) continue;
    let lo = t - DAY_MS;
    let hi = t;
    while (hi - lo > MINUTE_MS) {
      const mid = lo + Math.floor((hi - lo) / (2 * MINUTE_MS)) * MINUTE_MS;
      if (offsetMinutes(new Date(mid), timeZone) === prev) lo = mid;
      else hi = mid;
    }
    out.push({ at: new Date(hi), from: prev, to: off });
    prev = off;
  }
  return out;
}

/**
 * VTIMEZONE for a zone, derived from its offsets in the event's year: a single STANDARD
 * block for fixed-offset zones (e.g. Asia/Muscat), yearly STANDARD/DAYLIGHT rules for DST zones.
 */
function vtimezone(timeZone: string, around: Date): string[] {
  const year = new Date(around.getTime() + offsetMinutes(around, timeZone) * MINUTE_MS).getUTCFullYear();
  const changes = transitionsInYear(timeZone, year);
  const lines = ['BEGIN:VTIMEZONE', `TZID:${timeZone}`];
  if (changes.length === 0) {
    const off = formatOffset(offsetMinutes(around, timeZone));
    lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${off}`, `TZOFFSETTO:${off}`, 'END:STANDARD');
  } else {
    for (const c of changes) {
      const kind = c.to > c.from ? 'DAYLIGHT' : 'STANDARD';
      const local = new Date(c.at.getTime() + c.from * MINUTE_MS); // wall clock just before the change
      lines.push(`BEGIN:${kind}`, `DTSTART:${formatLocal(c.at, c.from)}`, `TZOFFSETFROM:${formatOffset(c.from)}`, `TZOFFSETTO:${formatOffset(c.to)}`);
      // Two changes a year follow a weekday rule ("last Sunday of October"); anything else is listed as-is.
      if (changes.length === 2) {
        const dom = local.getUTCDate();
        const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
        const nth = dom + 7 > daysInMonth ? -1 : Math.ceil(dom / 7);
        lines.push(`RRULE:FREQ=YEARLY;BYMONTH=${local.getUTCMonth() + 1};BYDAY=${nth}${BYDAY[local.getUTCDay()]}`);
      }
      lines.push(`END:${kind}`);
    }
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

/** The zone to anchor a series' event in (a repeat, or one meeting of it), or null to keep plain UTC times. */
function anchorZone(event: IcsEvent): string | null {
  const tz = event.timeZone;
  const series = (event.recurrence && !event.recurrence.paused) || event.recurrenceId || event.exdates?.length;
  if (!tz || !series || /^(Etc\/)?(UTC|GMT)$/i.test(tz)) return null;
  try {
    offsetMinutes(event.start, tz);
    return tz;
  } catch {
    return null; // unknown zone: fall back to UTC rather than emit a broken calendar
  }
}

function person(prop: 'ORGANIZER' | 'ATTENDEE', p: IcsPerson): string {
  const params: string[] = [];
  if (p.name) params.push(`CN=${p.name.replace(/[;:,]/g, ' ')}`);
  if (prop === 'ATTENDEE') {
    params.push(`ROLE=${p.role === 'OPTIONAL' ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT'}`);
    params.push('RSVP=TRUE');
  }
  return `${prop}${params.length ? `;${params.join(';')}` : ''}:mailto:${p.email}`;
}

/** One VEVENT's lines. */
function vevent(event: IcsEvent, method: IcsMethod): string[] {
  const tz = anchorZone(event);
  const local = (d: Date) => (tz ? formatLocal(d, offsetMinutes(d, tz)) : formatUtc(d));
  const when = (prop: 'DTSTART' | 'DTEND' | 'RECURRENCE-ID', d: Date) => (tz ? `${prop};TZID=${tz}:${local(d)}` : `${prop}:${local(d)}`);
  const lines: string[] = [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `SEQUENCE:${event.sequence ?? 0}`,
    `DTSTAMP:${formatUtc(event.stamp ?? new Date())}`,
  ];
  if (event.recurrenceId) lines.push(when('RECURRENCE-ID', event.recurrenceId));
  lines.push(when('DTSTART', event.start));
  if (event.end) lines.push(when('DTEND', event.end));
  lines.push(`SUMMARY:${escapeText(event.summary)}`);
  // 1.23: the meeting's link travels in the calendar file too (a Teams one also as Outlook's Teams property).
  const link = event.onlineLink && /^https?:\/\/\S+$/i.test(event.onlineLink.trim()) ? event.onlineLink.trim() : null;
  const teams = Boolean(link && event.onlineMeetingProvider === 'TEAMS');
  const join = link ? joinWords(link, teams, event.lang) : null;
  const description = [event.description || null, join].filter(Boolean).join('\n\n');
  if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  if (teams) lines.push(`X-MICROSOFT-SKYPETEAMSMEETINGURL:${escapeText(link!)}`);
  lines.push(person('ORGANIZER', event.organizer));
  for (const a of event.attendees ?? []) lines.push(person('ATTENDEE', a));
  if (event.recurrence && !event.recurrence.paused && !event.recurrenceId) lines.push(`RRULE:${recurrenceToRrule(event.recurrence, tz, event.start)}`);
  if (event.exdates?.length && !event.recurrenceId) {
    lines.push(tz ? `EXDATE;TZID=${tz}:${event.exdates.map(local).join(',')}` : `EXDATE:${event.exdates.map(local).join(',')}`);
  }
  lines.push(`STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`);
  lines.push('END:VEVENT');
  return lines;
}

/**
 * Build a complete iCalendar document with several events of one UID: a series and the
 * meetings of it that differ, or several meetings of a series being cancelled.
 */
export function buildIcsCalendar(method: IcsMethod, events: IcsEvent[]): string {
  const first = events[0];
  if (!first) throw new Error('A calendar needs at least one event.');
  // Every zone an event is written in is described once (a meeting moved to another zone included).
  const zones = new Map<string, Date>();
  for (const e of events) {
    const tz = anchorZone(e);
    if (tz && !zones.has(tz)) zones.set(tz, e.start);
  }
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${first.prodId ?? '-//MICO360//Meetings//EN'}`,
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    ...[...zones].flatMap(([tz, around]) => vtimezone(tz, around)),
    ...events.flatMap((e) => vevent(e, method)),
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Build a complete iCalendar document (VCALENDAR with one VEVENT). */
export function buildIcs(event: IcsEvent): string {
  return buildIcsCalendar(event.method, [event]);
}

/** 1.28 Calendar feed: one event of a subscribed calendar. */
export type IcsFeedEvent =
  | {
      kind: 'all-day';
      uid: string;
      /** 'YYYY-MM-DD' — the event takes that whole day. */
      day: string;
      /** Calendar integration: the last day (inclusive) of an event of several days. Missing: just `day`. */
      endDay?: string | null;
      location?: string | null;
      summary: string;
      description?: string | null;
      url?: string | null;
    }
  | {
      kind: 'timed';
      uid: string;
      start: Date;
      /** Missing: an hour. */
      end?: Date | null;
      summary: string;
      description?: string | null;
      location?: string | null;
      url?: string | null;
      onlineLink?: string | null;
      onlineMeetingProvider?: 'TEAMS' | null;
    };

const dateValue = (day: string) => day.replace(/-/g, '');
function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** One feed event's lines: no ORGANIZER or ATTENDEE (a subscribed calendar offers no RSVP), times in UTC. */
function feedEvent(e: IcsFeedEvent, stamp: Date, lang?: Lang): string[] {
  const lines = ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${formatUtc(stamp)}`];
  if (e.kind === 'all-day') {
    lines.push(`DTSTART;VALUE=DATE:${dateValue(e.day)}`, `DTEND;VALUE=DATE:${dateValue(nextDay(e.endDay && e.endDay > e.day ? e.endDay : e.day))}`);
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    // A due date doesn't make the person busy all day.
    lines.push('TRANSP:TRANSPARENT');
  } else {
    const end = e.end ?? new Date(e.start.getTime() + 60 * MINUTE_MS);
    lines.push(`DTSTART:${formatUtc(e.start)}`, `DTEND:${formatUtc(end)}`);
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    const link = e.onlineLink && /^https?:\/\/\S+$/i.test(e.onlineLink.trim()) ? e.onlineLink.trim() : null;
    const teams = Boolean(link && e.onlineMeetingProvider === 'TEAMS');
    const join = link ? joinWords(link, teams, lang) : null;
    const description = [e.description || null, join].filter(Boolean).join('\n\n');
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    if (teams) lines.push(`X-MICROSOFT-SKYPETEAMSMEETINGURL:${escapeText(link!)}`);
    lines.push('STATUS:CONFIRMED');
  }
  lines.push('END:VEVENT');
  return lines;
}

/**
 * 1.28 Calendar feed: a whole subscribed calendar (METHOD:PUBLISH) — tasks as all-day events, meetings with
 * their times. Calendar apps are asked to look again every hour (most poll on their own schedule anyway).
 */
export function buildIcsFeed(input: { name: string; events: IcsFeedEvent[]; stamp?: Date; lang?: Lang }): string {
  const stamp = input.stamp ?? new Date();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MICO360//Tasks calendar feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(input.name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...input.events.flatMap((e) => feedEvent(e, stamp, input.lang)),
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

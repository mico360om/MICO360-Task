/**
 * Calendar integration (owner, 18 Dec 2026): read a pasted Google / Outlook calendar (iCalendar, RFC 5545) into plain
 * events inside a window. Written here rather than added as a package (no iCal parser was in the tree, and the parts a
 * subscribed calendar uses are small): folded lines, escaped text, all-day and timed events, TZID zones (IANA, Windows
 * names as Outlook writes them, mozilla-style prefixes, else the calendar's own VTIMEZONE offset), floating times,
 * DURATION, cancelled events, RRULE repeats (DAILY / WEEKLY / MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL, BYDAY,
 * BYMONTHDAY, BYMONTH, BYSETPOS), EXDATE and changed or cancelled single occurrences (RECURRENCE-ID). RDATE is not read.
 * Anything it can't read in an event is skipped; never a crash.
 */

export interface ParsedEvent {
  uid: string;
  title: string;
  location: string | null;
  allDay: boolean;
  /** All day: the first day's UTC midnight; otherwise the instant. */
  startAt: Date;
  /** All day: the last day's UTC midnight (inclusive); otherwise the instant. */
  endAt: Date;
}

export class IcalError extends Error {
  readonly code: 'NOT_ICAL' | 'TOO_BIG' = 'NOT_ICAL';
  constructor(message = 'This is not a calendar file.') {
    super(message);
  }
}

/** A calendar that would take too long to read (review, 18 Dec 2026: a parse has a fixed budget of steps). */
export class IcalTooBig extends IcalError {
  override readonly code = 'TOO_BIG' as const;
  constructor() {
    super('This calendar is too big to read.');
  }
}

/**
 * Every calendar reader is in use (re-review, 18 Dec 2026: the server reads at most 2 at once). Not a problem with the
 * calendar: try again shortly — the sweep simply leaves the link for its next turn.
 */
export class IcalBusy extends Error {
  constructor() {
    super('A calendar is being read. Try again in a moment.');
  }
}

export type Zone = string | { offsetMinutes: number };
export interface WallTime {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

const DAY = 86_400_000;
const MAX_PER_SERIES = 1000;
const MAX_PERIODS = 200_000;
export const MAX_ICAL_EVENTS = 3000;
/** Repeat steps for one whole calendar; past it the calendar is "too big" (a hostile file can't hold the server). */
export const MAX_PARSE_STEPS = 1_500_000;
/** Zone names looked up in one calendar: unknown ones (beyond, cheap checks only) and all (beyond, the calendar's own zone). */
const MAX_UNKNOWN_ZONES = 50;
const MAX_ZONE_NAMES = 200;
/** Steps a zone lookup costs (an Intl check is far dearer than a date). */
const ZONE_LOOKUP_STEPS = 20;

interface Budget {
  steps: number;
}
const spend = (budget: Budget, n = 1) => {
  budget.steps += n;
  if (budget.steps > MAX_PARSE_STEPS) throw new IcalTooBig();
};

// ── Zones ────────────────────────────────────────────────────────────────────

/** Windows time-zone names (Outlook's TZID) → IANA, the common ones. */
const WINDOWS_ZONES: Record<string, string> = {
  'Arabian Standard Time': 'Asia/Dubai',
  'Arab Standard Time': 'Asia/Riyadh',
  'Arabic Standard Time': 'Asia/Baghdad',
  'Egypt Standard Time': 'Africa/Cairo',
  'Jordan Standard Time': 'Asia/Amman',
  'Syria Standard Time': 'Asia/Damascus',
  'Middle East Standard Time': 'Asia/Beirut',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Iran Standard Time': 'Asia/Tehran',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Russian Standard Time': 'Europe/Moscow',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev',
  'GTB Standard Time': 'Europe/Bucharest',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'E. Africa Standard Time': 'Africa/Nairobi',
  'W. Central Africa Standard Time': 'Africa/Lagos',
  'Morocco Standard Time': 'Africa/Casablanca',
  'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Kolkata',
  'Nepal Standard Time': 'Asia/Kathmandu',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'Afghanistan Standard Time': 'Asia/Kabul',
  'West Asia Standard Time': 'Asia/Tashkent',
  'Caucasus Standard Time': 'Asia/Yerevan',
  'Azerbaijan Standard Time': 'Asia/Baku',
  'Georgian Standard Time': 'Asia/Tbilisi',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Singapore Standard Time': 'Asia/Singapore',
  'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'W. Australia Standard Time': 'Australia/Perth',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'Canada Central Standard Time': 'America/Regina',
  'SA Pacific Standard Time': 'America/Bogota',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
};

const knownZones = new Map<string, boolean>();
/** The runtime's own zone names (canonical), read once: a lookup in it never throws. */
let canonicalZones: ReadonlySet<string> | null = null;
function isCanonicalZone(name: string): boolean {
  canonicalZones ??= new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
  return canonicalZones.has(name);
}
function isIanaZone(name: string): boolean {
  if (!name || name.length > 64) return false;
  if (isCanonicalZone(name)) return true;
  const hit = knownZones.get(name);
  if (hit !== undefined) return hit;
  let ok = false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    ok = true;
  } catch {
    ok = false;
  }
  if (knownZones.size < 500) knownZones.set(name, ok);
  return ok;
}

/** A TZID as a zone: IANA, a Windows name, a "/vendor/…/Area/City" name, the calendar's VTIMEZONE offset, else null. */
function lookupZone(tzid: string, vtimezones: ReadonlyMap<string, { offsetMinutes: number }>, cheapOnly = false): Zone | null {
  const id = tzid.replace(/^"|"$/g, '').trim();
  const isZone = cheapOnly ? isCanonicalZone : isIanaZone;
  if (isZone(id)) return id;
  const windows = WINDOWS_ZONES[id];
  if (windows) return windows;
  const tail = id.match(/([A-Za-z_]+\/[A-Za-z0-9_+-]+(?:\/[A-Za-z_]+)?)$/)?.[1];
  if (tail && tail !== id && isZone(tail)) return tail;
  return vtimezones.get(id) ?? null;
}

/** A TZID as a zone: IANA, a Windows name, a "/vendor/…/Area/City" name, the calendar's VTIMEZONE offset, else `fallback`. */
export function resolveZone(tzid: string | undefined, vtimezones: ReadonlyMap<string, { offsetMinutes: number }>, fallback: Zone): Zone {
  return (tzid ? lookupZone(tzid, vtimezones) : null) ?? fallback;
}

type ZoneOf = (tzid: string | undefined, fallback: Zone) => Zone;

const formatters = new Map<string, Intl.DateTimeFormat>();
/**
 * A zone's offset by (UTC) day (final review, 18 Dec 2026; by quarter hour before, which many zones at many times of
 * day could overflow and empty again and again): a day's offset is its first and last quarter hour's when those agree;
 * on a change-over day (they differ) it is worked out at the quarter hour asked for. The cache holds zones × days
 * (a read has at most 200 zone names and about 300 days), emptied when full. `charge` costs a read's steps: a day
 * worked out (or a change-over quarter) OFFSET_MISS_STEPS; a cached day is a map lookup, already paid for by the
 * repeat's own step.
 */
const offsetDays = new Map<string, Map<number, number>>();
let offsetDayCount = 0;
const MAX_OFFSET_DAYS = 100_000;
const QUARTER = 15 * 60_000;
export const OFFSET_MISS_STEPS = 10;
type Charge = (steps: number) => void;
function offsetAt(ms: number, zone: string, charge?: Charge): number {
  const day = Math.floor(ms / DAY);
  let days = offsetDays.get(zone);
  let off = days?.get(day);
  if (off === undefined) {
    charge?.(OFFSET_MISS_STEPS);
    const first = offsetUncached(day * DAY, zone);
    const last = offsetUncached(day * DAY + DAY - QUARTER, zone);
    off = first === last ? first : NaN;
    if (offsetDayCount >= MAX_OFFSET_DAYS) {
      offsetDays.clear();
      offsetDayCount = 0;
      days = undefined;
    }
    if (!days) {
      days = new Map();
      offsetDays.set(zone, days);
    }
    days.set(day, off);
    offsetDayCount++;
  }
  if (!Number.isNaN(off)) return off;
  charge?.(OFFSET_MISS_STEPS);
  return offsetUncached(Math.floor(ms / QUARTER) * QUARTER, zone);
}
function offsetUncached(ms: number, zone: string): number {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(zone, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** A wall-clock time in a zone → the instant. */
export function zonedToUtc(w: WallTime, zone: Zone, charge?: Charge): Date {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  if (typeof zone !== 'string') return new Date(guess - zone.offsetMinutes * 60_000);
  if (zone === 'UTC') return new Date(guess);
  const first = offsetAt(guess, zone, charge);
  let at = guess - first;
  const second = offsetAt(at, zone, charge);
  if (second !== first) at = guess - second;
  return new Date(at);
}

// ── Lines ────────────────────────────────────────────────────────────────────

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=a;PARAM="b:c":VALUE — the first colon outside quotes ends the name and parameters.
  let inQuote = false;
  let at = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      at = i;
      break;
    }
  }
  if (at <= 0) return null;
  const head = line.slice(0, at);
  const parts = head.match(/(?:[^;"]+|"[^"]*")+/g) ?? [];
  const name = (parts[0] ?? '').trim().toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).trim().toUpperCase()] = p.slice(eq + 1).trim().replace(/^"|"$/g, '');
  }
  return { name, params, value: line.slice(at + 1) };
}

const unescapeText = (v: string) => v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

// ── Values ───────────────────────────────────────────────────────────────────

interface When {
  allDay: boolean;
  wall: WallTime;
  zone: Zone;
}

function readWhen(value: string, params: Record<string, string>, zoneOf: ZoneOf, floating: Zone): When | null {
  const v = value.trim();
  const date = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (date || params.VALUE === 'DATE') {
    if (!date) return null;
    const [y, mo, d] = [Number(date[1]), Number(date[2]), Number(date[3])];
    if (!validDay(y, mo, d)) return null;
    return { allDay: true, wall: { y, mo, d, h: 0, mi: 0, s: 0 }, zone: 'UTC' };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const wall = { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), h: Number(m[4]), mi: Number(m[5]), s: Number(m[6]) };
  if (!validDay(wall.y, wall.mo, wall.d) || wall.h > 23 || wall.mi > 59 || wall.s > 60) return null;
  const zone: Zone = m[7] ? 'UTC' : zoneOf(params.TZID, floating);
  return { allDay: false, wall, zone };
}

function validDay(y: number, mo: number, d: number): boolean {
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}
const daysInMonth = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate();

const instantOf = (w: When): Date => (w.allDay ? new Date(Date.UTC(w.wall.y, w.wall.mo - 1, w.wall.d)) : zonedToUtc(w.wall, w.zone));

function durationMs(v: string): number | null {
  const m = v.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const ms = ((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 24 * 3600 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

// ── Repeats ──────────────────────────────────────────────────────────────────

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  until: { at: Date; day: string } | null;
  byDay: { n: number; wd: number }[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  wkst: number;
}

function readRule(value: string, when: (value: string, params: Record<string, string>, fallback: Zone) => When | null, startZone: Zone): Rule | null {
  const kv: Record<string, string> = {};
  for (const part of value.split(';')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) kv[k.trim().toUpperCase()] = v.trim().toUpperCase();
  }
  const freq = kv.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  // Each BY… list is read once, without repeats (re-review, 18 Dec 2026: "MO" 300,000 times is one Monday), so a
  // list holds at most its few dozen possible values and a period's work stays small.
  const ints = (s: string | undefined, lo: number, hi: number) => {
    const seen = new Set<number>();
    for (const x of (s ?? '').split(',')) {
      const n = Number(x);
      if (x && Number.isInteger(n) && n !== 0 && Math.abs(n) >= lo && Math.abs(n) <= hi) seen.add(n);
    }
    return [...seen].sort((a, b) => a - b);
  };
  let until: Rule['until'] = null;
  if (kv.UNTIL) {
    const w = when(kv.UNTIL, {}, startZone);
    if (w) until = { at: instantOf(w), day: dayKey(w.wall) };
  }
  const byDayKeys = new Set<string>();
  const byDay: Rule['byDay'] = [];
  for (const part of (kv.BYDAY ?? '').split(',')) {
    const m = part.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
    if (!m) continue;
    // An ordinal (2nd Monday, last Friday) belongs to MONTHLY / YEARLY only (RFC 5545), up to 53.
    const n = m[1] && (freq === 'MONTHLY' || freq === 'YEARLY') ? Number(m[1]) : 0;
    if (Math.abs(n) > 53) continue;
    const key = `${n}${m[2]}`;
    if (byDayKeys.has(key)) continue;
    byDayKeys.add(key);
    byDay.push({ n, wd: WEEKDAYS.indexOf(m[2]!) });
  }
  const interval = Math.max(1, Math.min(1000, Number(kv.INTERVAL ?? 1) || 1));
  const count = kv.COUNT ? Math.max(1, Math.min(100_000, Number(kv.COUNT) || 1)) : null;
  const wkst = kv.WKST && WEEKDAYS.includes(kv.WKST) ? WEEKDAYS.indexOf(kv.WKST) : 1;
  return { freq, interval, count, until, byDay, byMonthDay: ints(kv.BYMONTHDAY, 1, 31), byMonth: ints(kv.BYMONTH, 1, 12), bySetPos: ints(kv.BYSETPOS, 1, 366), wkst };
}

const dayKey = (w: { y: number; mo: number; d: number }) => `${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
/** A day as a UTC-midnight number (days only). */
const dayNum = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d) / DAY;
const fromDayNum = (n: number) => {
  const dt = new Date(n * DAY);
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
};
const weekdayOf = (n: number) => new Date(n * DAY).getUTCDay();

/** The days of a month matching BYDAY (with ordinals) / BYMONTHDAY, or `fallbackDay`; sorted. */
function monthDays(y: number, mo: number, rule: Rule, fallbackDay: number): number[] {
  const last = daysInMonth(y, mo);
  let days: number[] = [];
  if (rule.byMonthDay.length) {
    days = rule.byMonthDay.map((n) => (n > 0 ? n : last + n + 1)).filter((d) => d >= 1 && d <= last);
  }
  if (rule.byDay.length) {
    const matched: number[] = [];
    const firstWd = weekdayOf(dayNum(y, mo, 1));
    const byWeekday: number[][] = [[], [], [], [], [], [], []];
    for (let d = 1; d <= last; d++) byWeekday[(firstWd + d - 1) % 7]!.push(d);
    for (const { n, wd } of rule.byDay) {
      const all = byWeekday[wd]!;
      if (n === 0) matched.push(...all);
      else {
        const pick = n > 0 ? all[n - 1] : all[all.length + n];
        if (pick) matched.push(pick);
      }
    }
    const hit = new Set(matched);
    days = rule.byMonthDay.length ? days.filter((d) => hit.has(d)) : matched;
  }
  if (!rule.byMonthDay.length && !rule.byDay.length) days = fallbackDay <= last ? [fallbackDay] : [];
  days = [...new Set(days)].sort((a, b) => a - b);
  return applySetPos(days, rule.bySetPos);
}

function applySetPos(list: number[], pos: number[]): number[] {
  if (!pos.length) return list;
  return [...new Set(pos.map((p) => (p > 0 ? list[p - 1] : list[list.length + p])).filter((x): x is number => x !== undefined))].sort((a, b) => a - b);
}

/** One occurrence in every period (no BY… parts): the occurrences jumped over can be counted. */
const oneEachPeriod = (rule: Rule) =>
  (rule.freq === 'DAILY' || rule.freq === 'WEEKLY') && !rule.byDay.length && !rule.byMonth.length && !rule.byMonthDay.length && !rule.bySetPos.length;

/** Whole periods (in the rule's unit, a multiple of INTERVAL) from DTSTART's period to the one holding `fromDay`. */
function periodsBefore(rule: Rule, start: { y: number; mo: number; d: number }, fromDay: number): number {
  const startNum = dayNum(start.y, start.mo, start.d);
  if (fromDay <= startNum) return 0;
  let units: number;
  if (rule.freq === 'DAILY') units = fromDay - startNum;
  else if (rule.freq === 'WEEKLY') units = Math.floor((fromDay - (startNum - ((weekdayOf(startNum) - rule.wkst + 7) % 7))) / 7);
  else {
    const f = fromDayNum(fromDay);
    units = rule.freq === 'MONTHLY' ? (f.y - start.y) * 12 + (f.mo - start.mo) : f.y - start.y;
  }
  return Math.max(0, Math.floor(units / rule.interval) * rule.interval);
}

/**
 * The repeat's days (day numbers), first DTSTART's day, in order; stops at `limitDay`. `skip` (periods, from
 * periodsBefore) starts at a later period: the days before it are never produced.
 */
function* ruleDays(rule: Rule, start: { y: number; mo: number; d: number }, limitDay: number, budget: Budget, skip = 0): Generator<number> {
  const startNum = dayNum(start.y, start.mo, start.d);
  if (!skip) yield startNum;
  const sorted = (xs: number[]) => xs.filter((n) => n > startNum).sort((a, b) => a - b);
  // A period costs its rule's work, not 1 (re-review, 18 Dec 2026): long BY… lists use the budget up sooner.
  const perPeriod = 1 + rule.byDay.length + rule.byMonthDay.length + rule.byMonth.length + rule.bySetPos.length;
  for (let k = skip, periods = 0; periods < MAX_PERIODS; k += rule.interval, periods++) {
    spend(budget, rule.freq === 'YEARLY' ? perPeriod * Math.max(1, rule.byMonth.length) : perPeriod);
    let candidates: number[] = [];
    if (rule.freq === 'DAILY') {
      const n = startNum + k;
      if (n > limitDay) return;
      const { mo, d } = fromDayNum(n);
      const okDay = !rule.byDay.length || rule.byDay.some((b) => b.wd === weekdayOf(n));
      const okMonth = !rule.byMonth.length || rule.byMonth.includes(mo);
      const okMonthDay = !rule.byMonthDay.length || rule.byMonthDay.includes(d);
      if (okDay && okMonth && okMonthDay) candidates = [n];
    } else if (rule.freq === 'WEEKLY') {
      const weekStart = startNum - ((weekdayOf(startNum) - rule.wkst + 7) % 7) + k * 7;
      if (weekStart > limitDay) return;
      const wds = new Set(rule.byDay.length ? rule.byDay.map((b) => b.wd) : [weekdayOf(startNum)]);
      candidates = Array.from({ length: 7 }, (_, i) => weekStart + i).filter((n) => wds.has(weekdayOf(n)) && (!rule.byMonth.length || rule.byMonth.includes(fromDayNum(n).mo)));
      candidates = applySetPos(candidates, rule.bySetPos);
    } else if (rule.freq === 'MONTHLY') {
      const total = start.mo - 1 + k;
      const y = start.y + Math.floor(total / 12);
      const mo = (total % 12) + 1;
      if (dayNum(y, mo, 1) > limitDay) return;
      if (!rule.byMonth.length || rule.byMonth.includes(mo)) candidates = monthDays(y, mo, rule, start.d).map((d) => dayNum(y, mo, d));
    } else {
      const y = start.y + k;
      if (dayNum(y, 1, 1) > limitDay) return;
      const months = rule.byMonth.length ? rule.byMonth : [start.mo];
      for (const mo of [...months].sort((a, b) => a - b)) candidates.push(...monthDays(y, mo, { ...rule, bySetPos: [] }, start.d).map((d) => dayNum(y, mo, d)));
      candidates = applySetPos(candidates, rule.bySetPos);
    }
    for (const n of sorted(candidates)) {
      if (n > limitDay) return;
      yield n;
    }
  }
}

// ── Calendar ─────────────────────────────────────────────────────────────────

interface RawEvent {
  props: Prop[];
}

const prop = (e: RawEvent, name: string) => e.props.find((p) => p.name === name);
const props = (e: RawEvent, name: string) => e.props.filter((p) => p.name === name);

/**
 * The events of an iCalendar text that overlap [from, to), at most `maxEvents` (3000), sorted by start. Text that isn't
 * a calendar (no BEGIN:VCALENDAR — a sign-in page, an error page) throws IcalError.
 */
export function parseIcal(text: string, opts: { from: Date; to: Date; defaultTimeZone: string; maxEvents?: number; now?: Date }): ParsedEvent[] {
  const maxEvents = opts.maxEvents ?? MAX_ICAL_EVENTS;
  const budget: Budget = { steps: 0 };
  const unfolded = text.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '');
  if (!/^BEGIN:VCALENDAR\s*$/im.test(unfolded)) throw new IcalError();

  const events: RawEvent[] = [];
  const zones = new Map<string, { offsetMinutes: number }>();
  let floating: Zone = isIanaZone(opts.defaultTimeZone) ? opts.defaultTimeZone : 'UTC';
  const stack: string[] = [];
  let current: RawEvent | null = null;
  let tz: { id: string | null; std: number | null; any: number | null } | null = null;
  for (const raw of unfolded.split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const what = p.value.trim().toUpperCase();
      stack.push(what);
      if (what === 'VEVENT' && stack.length === 2) current = { props: [] };
      if (what === 'VTIMEZONE') tz = { id: null, std: null, any: null };
      continue;
    }
    if (p.name === 'END') {
      const what = stack.pop();
      if (what === 'VEVENT' && current) {
        if (events.length < 20_000) events.push(current);
        current = null;
      }
      if (what === 'VTIMEZONE' && tz) {
        const off = tz.std ?? tz.any;
        if (tz.id && off !== null && zones.size < 100) zones.set(tz.id, { offsetMinutes: off });
        tz = null;
      }
      continue;
    }
    const top = stack[stack.length - 1];
    if (current && top === 'VEVENT') {
      if (current.props.length < 200) current.props.push(p);
    } else if (tz && top === 'VTIMEZONE' && p.name === 'TZID') {
      tz.id = p.value.trim();
    } else if (tz && (top === 'STANDARD' || top === 'DAYLIGHT') && p.name === 'TZOFFSETTO') {
      const m = p.value.trim().match(/^([+-])(\d{2})(\d{2})/);
      if (m) {
        const off = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
        if (top === 'STANDARD' && tz.std === null) tz.std = off;
        if (tz.any === null) tz.any = off;
      }
    } else if (top === 'VCALENDAR' && p.name === 'X-WR-TIMEZONE' && isIanaZone(p.value.trim())) {
      floating = p.value.trim();
    }
  }

  // Each zone name is looked up once a read (third review, 18 Dec 2026: names a calendar makes up — each a costly
  // failed lookup — kept a read busy for seconds). Past MAX_UNKNOWN_ZONES unknown names, or MAX_ZONE_NAMES names in
  // all, a new name gets only the cheap checks (no failed Intl lookups) or the calendar's own zone. Every date read and every lookup costs steps.
  const zoneNames = new Map<string, Zone | null>();
  let unknownZones = 0;
  const zoneOf: ZoneOf = (tzid, fallback) => {
    if (!tzid) return fallback;
    const known = zoneNames.get(tzid);
    if (known !== undefined) return known ?? fallback;
    if (zoneNames.size >= MAX_ZONE_NAMES) return fallback;
    spend(budget, ZONE_LOOKUP_STEPS);
    // Past the unknown-name limit only the cheap checks run (the runtime's zone list, Windows names, the calendar's own).
    const zone = lookupZone(tzid, zones, unknownZones >= MAX_UNKNOWN_ZONES);
    if (zone === null) unknownZones++;
    zoneNames.set(tzid, zone);
    return zone ?? fallback;
  };
  const charge: Charge = (n) => spend(budget, n);
  const instant = (w: When): Date => (w.allDay ? new Date(Date.UTC(w.wall.y, w.wall.mo - 1, w.wall.d)) : zonedToUtc(w.wall, w.zone, charge));
  const when = (value: string, params: Record<string, string>, fallback: Zone) => {
    spend(budget);
    return readWhen(value, params, zoneOf, fallback);
  };

  const fromMs = opts.from.getTime();
  const toMs = opts.to.getTime();
  const out: ParsedEvent[] = [];
  const overlaps = (e: ParsedEvent) => {
    const end = e.allDay ? e.endAt.getTime() + DAY : Math.max(e.endAt.getTime(), e.startAt.getTime() + 1);
    return e.startAt.getTime() < toMs && end > fromMs;
  };

  // Changed / cancelled single occurrences, by series and original start.
  const overrides = new Map<string, Map<number, RawEvent>>();
  for (const e of events) {
    const rid = prop(e, 'RECURRENCE-ID');
    const uid = prop(e, 'UID')?.value.trim();
    if (!rid || !uid) continue;
    const w = when(rid.value, rid.params, floating);
    if (!w) continue;
    const byStart = overrides.get(uid) ?? new Map<number, RawEvent>();
    byStart.set(instant(w).getTime(), e);
    overrides.set(uid, byStart);
  }

  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
  const base = (e: RawEvent): { uid: string; title: string; location: string | null } => {
    const title = unescapeText(prop(e, 'SUMMARY')?.value ?? '');
    const location = unescapeText(prop(e, 'LOCATION')?.value ?? '');
    return { uid: (prop(e, 'UID')?.value ?? '').trim(), title: cut(title || '(No title)', 300), location: location ? cut(location, 300) : null };
  };
  const cancelled = (e: RawEvent) => (prop(e, 'STATUS')?.value ?? '').trim().toUpperCase() === 'CANCELLED';

  /** One event's start/end (a single occurrence), or null when its dates can't be read. */
  const span = (e: RawEvent): { start: When; startAt: Date; lengthMs: number } | null => {
    const ds = prop(e, 'DTSTART');
    if (!ds) return null;
    const start = when(ds.value, ds.params, floating);
    if (!start) return null;
    const startAt = instant(start);
    const de = prop(e, 'DTEND');
    const dur = prop(e, 'DURATION');
    let lengthMs = start.allDay ? DAY : 0;
    if (de) {
      const end = when(de.value, de.params, floating);
      if (end) lengthMs = instant(end).getTime() - startAt.getTime();
    } else if (dur) {
      lengthMs = durationMs(dur.value) ?? lengthMs;
    }
    if (!(lengthMs >= 0) || lengthMs > 400 * DAY) lengthMs = start.allDay ? DAY : 0;
    if (start.allDay) lengthMs = Math.max(DAY, Math.round(lengthMs / DAY) * DAY);
    return { start, startAt, lengthMs };
  };
  // Kept nearest today: whenever the list passes twice the limit it is cut back to the limit (re-review, 18 Dec 2026:
  // stopping at a fixed count kept the file's first series and dropped a meeting today further down).
  const nowMs = (opts.now ?? new Date()).getTime();
  const away = (e: ParsedEvent) => {
    const end = e.allDay ? e.endAt.getTime() + DAY : e.endAt.getTime();
    return e.startAt.getTime() > nowMs ? e.startAt.getTime() - nowMs : end < nowMs ? nowMs - end : 0;
  };
  const nearestFirst = (a: ParsedEvent, b: ParsedEvent) => away(a) - away(b) || a.startAt.getTime() - b.startAt.getTime();
  const keep = (e: ParsedEvent) => {
    out.push(e);
    if (out.length > 2 * maxEvents) out.sort(nearestFirst).length = maxEvents;
  };
  const make = (info: ReturnType<typeof base>, uid: string, allDay: boolean, startMs: number, lengthMs: number): ParsedEvent => ({
    uid: cut(uid, 191),
    title: info.title,
    location: info.location,
    allDay,
    startAt: new Date(startMs),
    endAt: new Date(allDay ? startMs + lengthMs - DAY : startMs + lengthMs),
  });

  for (const e of events) {
    spend(budget);
    if (prop(e, 'RECURRENCE-ID')) continue; // handled with its series (or alone, below)
    if (cancelled(e)) continue;
    const s = span(e);
    if (!s) continue;
    const info = base(e);
    const uid = info.uid || `${s.startAt.toISOString()}-${info.title}`;
    const rrule = prop(e, 'RRULE');
    const rule = rrule ? readRule(rrule.value, when, s.start.zone) : null;
    if (!rule) {
      const one = make(info, uid, s.start.allDay, s.startAt.getTime(), s.lengthMs);
      if (overlaps(one)) keep(one);
      continue;
    }
    const excluded = new Set<number>();
    // An EXDATE written as a date takes out that (local) day, on an all-day or a timed series.
    const excludedDays = new Set<string>();
    for (const ex of props(e, 'EXDATE')) {
      for (const v of ex.value.split(',')) {
        const w = when(v, ex.params, s.start.zone);
        if (!w) continue;
        if (w.allDay) excludedDays.add(dayKey(w.wall));
        else excluded.add(instant(w).getTime());
      }
    }
    const changed = overrides.get(info.uid) ?? new Map<number, RawEvent>();
    const limitDay = Math.floor(toMs / DAY) + 1;
    // Days well before the window are only counted, never turned into instants: an occurrence there can't reach it.
    const nearDay = Math.floor(fromMs / DAY) - Math.ceil(s.lengthMs / DAY) - 2;
    const untilDay = rule.until ? Math.floor(rule.until.at.getTime() / DAY) + 1 : Infinity;
    // Without COUNT (or with one occurrence a period) jump straight to the period holding the window.
    const skip = rule.count === null || oneEachPeriod(rule) ? periodsBefore(rule, s.start.wall, nearDay) : 0;
    let n = rule.count !== null && skip ? skip / rule.interval : 0;
    let made = 0;
    for (const day of ruleDays(rule, s.start.wall, limitDay, budget, skip)) {
      if (rule.count !== null && n >= rule.count) break;
      n++;
      if (day > untilDay) break;
      if (day < nearDay) continue;
      const { y, mo, d } = fromDayNum(day);
      const occ = s.start.allDay ? Date.UTC(y, mo - 1, d) : zonedToUtc({ ...s.start.wall, y, mo, d }, s.start.zone, charge).getTime();
      if (rule.until && (s.start.allDay ? dayKey({ y, mo, d }) > rule.until.day : occ > rule.until.at.getTime())) break;
      if (occ >= toMs) break;
      if (excluded.has(occ) || excludedDays.has(dayKey({ y, mo, d }))) continue;
      const replacement = changed.get(occ);
      if (replacement) continue; // added below, with its own times (or not at all when cancelled)
      const one = make(info, `${uid}/${new Date(occ).toISOString()}`, s.start.allDay, occ, s.lengthMs);
      if (overlaps(one)) {
        keep(one);
        if (++made >= MAX_PER_SERIES) break;
      }
    }
  }
  // Changed single occurrences (their series' original day replaced above), unless cancelled.
  for (const e of events) {
    spend(budget);
    const rid = prop(e, 'RECURRENCE-ID');
    if (!rid || cancelled(e)) continue;
    const s = span(e);
    if (!s) continue;
    const info = base(e);
    const ridWhen = when(rid.value, rid.params, floating);
    const key = ridWhen ? instant(ridWhen).toISOString() : s.startAt.toISOString();
    const one = make(info, `${info.uid}/${key}`, s.start.allDay, s.startAt.getTime(), s.lengthMs);
    if (overlaps(one)) keep(one);
  }
  // Over the limit, keep the events nearest today (not the first in the file), then put them in order.
  const kept = out.length > maxEvents ? out.sort(nearestFirst).slice(0, maxEvents) : out;
  return kept.sort((a, b) => a.startAt.getTime() - b.startAt.getTime() || a.uid.localeCompare(b.uid, 'en'));
}

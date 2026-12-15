import type { RoomBookingStatus } from '@prisma/client';
import { formatDay } from '../../lib/export-format';
import { wallTime } from './room-rules';

/**
 * 1.34.0 (owner, 6 Dec 2026: "make a complete Room booking report"): the summaries and charts above the bookings
 * list — totals by room, company, project and organizer; busiest days and hours; bookings over time; how bookings
 * were made — and each booking's history, built from the booking row and the audit log. Pure: no database here.
 * Times are in each booking's building time zone.
 */

export type BookingWay = 'Website' | 'Door screen' | 'Meeting' | 'From the desk';
export type StepWhere = BookingWay | 'By itself';
export const BOOKING_WAYS: readonly BookingWay[] = ['Website', 'Door screen', 'Meeting', 'From the desk'];

type UseFacts = { status: RoomBookingStatus | string; startAt: Date; endAt: Date; freedAt: Date | null };
export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

/** Bookings that held the room at their time (counted as booked hours). */
export const HELD: ReadonlySet<string> = new Set<RoomBookingStatus>(['CONFIRMED', 'CHECKED_IN', 'ENDED_EARLY', 'RELEASED']);
/** Bookings that never held, nor waited for, the room: left out of the busiest-times and over-time charts. */
const NEVER_HELD: ReadonlySet<string> = new Set<RoomBookingStatus>(['CANCELLED', 'DECLINED', 'CLASH']);

/**
 * Minutes the room was in use: a held booking up to its end (or now, while it runs); ended early, until it was
 * freed; released for no check-in, none. Null when it never held the room (cancelled, declined, waiting, taken) or
 * hasn't started yet.
 */
export function usedMinutes(b: UseFacts, now: Date): number | null {
  if (b.status === 'RELEASED') return 0;
  if (b.status === 'ENDED_EARLY') return minutesBetween(b.startAt, b.freedAt ?? b.endAt);
  if (b.status !== 'CONFIRMED' && b.status !== 'CHECKED_IN') return null;
  if (b.startAt > now) return null;
  return minutesBetween(b.startAt, b.endAt < now ? b.endAt : now);
}

/** How a booking was made: for a meeting, at the door, by Book now from the desk, else on the website. */
export function bookingWay(b: { meetingId: string | null; atDoor: boolean }, facts: ReadonlyArray<{ action: string }>): BookingWay {
  if (b.meetingId) return 'Meeting';
  if (b.atDoor) return 'Door screen';
  if (facts.some((f) => f.action === 'room.booked_now')) return 'From the desk';
  return 'Website';
}

// ── Summaries and charts ────────────────────────────────────────────────────

export interface InsightBooking extends UseFacts {
  id: string;
  tz: string;
  /** "Room 1 · HQ". */
  room: string;
  company: string | null;
  project: string | null;
  organizer: string;
  way: BookingWay;
  /** Its history has at least one change. */
  changed: boolean;
}

export interface TotalsRow {
  name: string;
  bookings: number;
  hoursBooked: number;
  hoursUsed: number;
  noShows: number;
}

export interface RoomBookingInsights {
  totals: TotalsRow;
  byRoom: TotalsRow[];
  byCompany: TotalsRow[];
  byProject: TotalsRow[];
  byOrganizer: TotalsRow[];
  /** Sunday first. Bookings that held or waited for the room. */
  weekdays: Array<{ day: string; bookings: number }>;
  /** Bookings in the room during each hour (any part of it), per weekday; `hours` are the columns (0–23). */
  heat: { hours: number[]; rows: Array<{ day: string; counts: number[] }>; max: number };
  overTime: { unit: 'day' | 'week'; points: Array<{ key: string; label: string; bookings: number; hours: number }> };
  ways: Array<{ way: BookingWay; bookings: number }>;
  outcomes: { changed: number; cancelled: number; declined: number; released: number };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 86_400_000;
/** Longer periods are drawn per week. */
export const DAILY_UP_TO_DAYS = 62;
const tenths = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

function totalsOf(name: string, list: InsightBooking[], now: Date): TotalsRow {
  let booked = 0;
  let used = 0;
  let noShows = 0;
  for (const b of list) {
    if (HELD.has(b.status)) booked += minutesBetween(b.startAt, b.endAt);
    used += usedMinutes(b, now) ?? 0;
    if (b.status === 'RELEASED') noShows++;
  }
  return { name, bookings: list.length, hoursBooked: tenths(booked), hoursUsed: tenths(used), noShows };
}

function grouped(list: InsightBooking[], key: (b: InsightBooking) => string, now: Date): TotalsRow[] {
  const groups = new Map<string, InsightBooking[]>();
  for (const b of list) groups.set(key(b), [...(groups.get(key(b)) ?? []), b]);
  return [...groups].map(([name, l]) => totalsOf(name, l, now)).sort((a, b) => b.bookings - a.bookings || b.hoursBooked - a.hoursBooked || a.name.localeCompare(b.name, 'en'));
}

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

export function bookingInsights(list: InsightBooking[], period: { from: string; to: string }, now: Date): RoomBookingInsights {
  const active = list.filter((b) => !NEVER_HELD.has(b.status));

  const weekdays = WEEKDAYS.map((day) => ({ day, bookings: 0 }));
  const counts = WEEKDAYS.map(() => new Array<number>(24).fill(0));
  for (const b of active) {
    const start = wallTime(b.startAt, b.tz);
    weekdays[start.weekday]!.bookings++;
    // Review 1.34.0: walk the booking in real time, an hour slot at a time, reading each slot's wall clock — past
    // midnight it counts on the next weekday, and across a DST change it follows the clock (at most 8 days).
    const seen = new Set<string>();
    const end = Math.min(b.endAt.getTime(), b.startAt.getTime() + 8 * DAY_MS);
    for (let t = b.startAt.getTime(); t < end; ) {
      const w = wallTime(new Date(t), b.tz);
      const slot = `${w.weekday}:${Math.floor(w.minutes / 60)}`;
      if (!seen.has(slot)) {
        seen.add(slot);
        counts[w.weekday]![Math.floor(w.minutes / 60)]!++;
      }
      t += (60 - (w.minutes % 60)) * 60_000 - (t % 60_000);
    }
  }
  const used = counts.flatMap((row) => row.map((n, h) => (n ? h : -1))).filter((h) => h >= 0);
  const first = Math.min(7, ...used);
  const last = Math.max(18, ...used);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const heat = { hours, rows: WEEKDAYS.map((day, d) => ({ day, counts: hours.map((h) => counts[d]![h]!) })), max: Math.max(0, ...counts.flat()) };

  const span = daysBetween(period.from, period.to) + 1;
  const unit: 'day' | 'week' = span > DAILY_UP_TO_DAYS ? 'week' : 'day';
  const step = unit === 'day' ? 1 : 7;
  const points: RoomBookingInsights['overTime']['points'] = [];
  for (let k = period.from; k <= period.to; k = addDays(k, step)) {
    const short = formatDay(k, { year: false });
    points.push({ key: k, label: unit === 'day' ? short : `Week of ${short}`, bookings: 0, hours: 0 });
  }
  const minutes = new Array<number>(points.length).fill(0);
  for (const b of active) {
    const i = Math.floor(daysBetween(period.from, wallTime(b.startAt, b.tz).day) / step);
    if (i < 0 || i >= points.length) continue;
    points[i]!.bookings++;
    if (HELD.has(b.status)) minutes[i]! += minutesBetween(b.startAt, b.endAt);
  }
  points.forEach((p, i) => (p.hours = tenths(minutes[i]!)));

  return {
    totals: totalsOf('All bookings', list, now),
    byRoom: grouped(list, (b) => b.room, now),
    byCompany: grouped(list, (b) => b.company ?? 'No company', now),
    byProject: grouped(list, (b) => b.project ?? 'No project', now),
    byOrganizer: grouped(list, (b) => b.organizer, now),
    weekdays,
    heat,
    overTime: { unit, points },
    ways: BOOKING_WAYS.map((way) => ({ way, bookings: list.filter((b) => b.way === way).length })),
    outcomes: {
      changed: list.filter((b) => b.changed).length,
      cancelled: list.filter((b) => b.status === 'CANCELLED').length,
      declined: list.filter((b) => b.status === 'DECLINED').length,
      released: list.filter((b) => b.status === 'RELEASED').length,
    },
  };
}

// ── A booking's history ─────────────────────────────────────────────────────

/** An audit-log entry about the booking: module 'rooms' (entityId = the booking) or its meeting's History. */
export interface AuditFact {
  action: string;
  at: Date;
  userId: string | null;
  oldValue: unknown;
  newValue: unknown;
  module: string;
}

export interface TimelineBooking {
  id: string;
  meetingId: string | null;
  atDoor: boolean;
  status: RoomBookingStatus | string;
  startAt: Date;
  endAt: Date;
  createdAt: Date;
  updatedAt: Date;
  createdById: string;
  organizerId: string;
  checkedInAt: Date | null;
  freedAt: Date | null;
  decidedAt: Date | null;
  decidedById: string | null;
  declineReason: string | null;
  cancelledAt: Date | null;
  cancelledById: string | null;
  tz: string;
  /** "Room 1 · HQ". */
  room: string;
  title: string;
  private: boolean;
  company: string | null;
  project: string | null;
  /** Several doors per room (Dec 2026): the door screen a Book now was made at (null/absent: none, or not kept). */
  doorScreen?: string | null;
}

export interface BookingStep {
  /** ISO time (for sorting and Excel). */
  at: string;
  /** In the building's time: "12 Jan 2027, 9:00 AM". */
  when: string;
  what: string;
  details: string[];
  who: string | null;
  where: StepWhere | null;
}

export interface BookingTimeline {
  steps: BookingStep[];
  /** "Changes before 6 Dec 2026 weren’t recorded." when that applies; else null. */
  note: string | null;
  way: BookingWay;
  changed: boolean;
}

export interface TimelineOptions {
  /** When the record of who cancelled began (a cancel with nobody before it is "Not recorded"). */
  cancelRecordSince: Date;
  /** When booking on the website began to be recorded (the first `room.booked` entry; now when there's none yet). */
  changesRecordedFrom: Date;
}

/** Change booking (1.33.0) arrived on 5 Dec 2026: a booking untouched since before then was never changed. */
export const CHANGE_BOOKING_SINCE = new Date('2026-12-05T00:00:00Z');
export const NOT_RECORDED_NOTE = 'Changes before 6 Dec 2026 weren’t recorded.';
/** Book now: the booking is made and checked in in the same moment. */
const SAME_MOMENT_MS = 5_000;

const clockIn = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
const stampIn = (d: Date, tz: string) => `${formatDay(wallTime(d, tz).day)}, ${clockIn(d, tz)}`;
const dayIn = (d: Date, tz: string) => formatDay(wallTime(d, tz).day, { weekday: true, year: false });
const slotIn = (s: Date, e: Date, tz: string) => `${dayIn(s, tz)}, ${clockIn(s, tz)}–${clockIn(e, tz)}`;
const dateOf = (v: unknown): Date | null => {
  if (typeof v !== 'string' && !(v instanceof Date)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const word = (v: unknown, none = 'None') => (v == null || v === '' ? none : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

/** What a `room.changed` entry changed, old → new, in plain words. */
function changeLines(oldV: Record<string, unknown>, newV: Record<string, unknown>, tz: string, b: TimelineBooking): string[] {
  const lines: string[] = [];
  if (has(newV, 'startAt') || has(newV, 'endAt')) {
    const os = dateOf(oldV.startAt) ?? b.startAt;
    const oe = dateOf(oldV.endAt) ?? b.endAt;
    const ns = dateOf(newV.startAt) ?? os;
    const ne = dateOf(newV.endAt) ?? oe;
    lines.push(`Time: ${slotIn(os, oe, tz)} → ${slotIn(ns, ne, tz)}`);
  }
  const fields: Array<[string, string]> = [
    ['room', 'Room'],
    ['title', 'Title'],
    ['private', 'Private'],
    ['company', 'Company'],
    ['project', 'Project'],
  ];
  for (const [k, label] of fields) if (has(newV, k)) lines.push(`${label}: ${word(oldV[k])} → ${word(newV[k])}`);
  return lines;
}

/** A meeting's own change (its History): the parts that touch the booking — time, title, place. */
function meetingChangeLines(oldV: Record<string, unknown>, newV: Record<string, unknown>, tz: string): string[] {
  const lines: string[] = [];
  const when = (k: string, label: string) => {
    if (!has(newV, k)) return;
    const o = dateOf(oldV[k]);
    const n = dateOf(newV[k]);
    lines.push(`${label}: ${o ? `${dayIn(o, tz)}, ${clockIn(o, tz)}` : 'None'} → ${n ? `${dayIn(n, tz)}, ${clockIn(n, tz)}` : 'None'}`);
  };
  when('startAt', 'Starts');
  when('endAt', 'Ends');
  if (has(newV, 'title')) lines.push(`Title: ${word(oldV.title)} → ${word(newV.title)}`);
  if (has(newV, 'location')) lines.push(`Place: ${word(oldV.location)} → ${word(newV.location)}`);
  return lines;
}

export function bookingTimeline(b: TimelineBooking, facts: ReadonlyArray<AuditFact>, names: ReadonlyMap<string, string>, opts: TimelineOptions): BookingTimeline {
  const tz = b.tz;
  const way = bookingWay(b, facts);
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? 'A removed account') : null);
  const steps: Array<BookingStep & { order: number }> = [];
  const add = (at: Date, what: string, details: string[], who: string | null, where: StepWhere | null) =>
    steps.push({ at: at.toISOString(), when: stampIn(at, tz), what, details, who, where, order: steps.length });
  const doorWhere = (v: Record<string, unknown>): StepWhere => (v.fromDesk ? 'From the desk' : 'Door screen');
  const doorWho = (id: string | null) => nameOf(id) ?? 'Someone at the door';
  const byPerson = (id: string | null): StepWhere => (id ? 'Website' : 'By itself');
  // Several doors per room (Dec 2026): which door (steps from before it was kept say nothing).
  const atScreen = (v: Record<string, unknown>): string[] => (typeof v.screen === 'string' && v.screen ? [`At ${v.screen}`] : []);

  const sorted = [...facts].sort((x, y) => x.at.getTime() - y.at.getTime());
  const bookedFact = sorted.find((f) => f.action === 'room.booked');
  const changes = sorted.filter((f) => f.action === 'room.changed');
  const instant = !b.meetingId && !!b.checkedInAt && Math.abs(b.checkedInAt.getTime() - b.createdAt.getTime()) <= SAME_MOMENT_MS;

  // Booked: as it was then (the audit entry; else the first change's old values over the row; else the row).
  {
    const first = obj(bookedFact?.newValue ?? (changes[0] ? { ...b, ...obj(changes[0].oldValue) } : null));
    const start = dateOf(first.startAt) ?? b.startAt;
    const end = dateOf(first.endAt) ?? b.endAt;
    const pick = <T>(k: string, fallback: T) => (has(first, k) ? (first[k] as T) : fallback);
    const company = pick<string | null>('company', b.company);
    const project = pick<string | null>('project', b.project);
    const details = [
      String(pick('room', b.room)),
      slotIn(start, end, tz),
      `Title: ${pick('title', b.title)}`,
      ...(company ? [`Company: ${company}`] : []),
      ...(project ? [`Project: ${project}`] : []),
      ...(pick('private', b.private) ? ['Private'] : []),
      ...(b.organizerId !== b.createdById ? [`For ${nameOf(b.organizerId)}`] : []),
      ...(instant ? ['Checked in at once'] : []),
      ...(b.atDoor && b.doorScreen ? [`At ${b.doorScreen}`] : []),
    ];
    add(b.createdAt, instant ? 'Booked now' : 'Booked', details, nameOf(b.createdById), way);
    // Without the entry: it waited for approval when it was ever decided (or waits now), unless a change sent it.
    const decided = b.status === 'PENDING' || b.status === 'DECLINED' || !!b.decidedAt || sorted.some((f) => f.action === 'room.approved' || f.action === 'room.declined');
    const pendingAtFirst = bookedFact ? obj(bookedFact.newValue).status === 'PENDING' : decided && !changes.some((f) => obj(f.newValue).status === 'PENDING');
    if (pendingAtFirst) add(b.createdAt, 'Sent for approval', [], nameOf(b.createdById), way);
  }

  const decidedInLog = sorted.some((f) => f.action === 'room.approved' || f.action === 'room.declined');
  for (const f of sorted) {
    const nv = obj(f.newValue);
    const ov = obj(f.oldValue);
    switch (f.action) {
      case 'room.changed': {
        add(f.at, 'Changed', changeLines(ov, nv, tz, b), nameOf(f.userId), 'Website');
        if (nv.status === 'PENDING') add(f.at, 'Sent for approval again', [], nameOf(f.userId), 'Website');
        break;
      }
      case 'meeting.updated': {
        const lines = meetingChangeLines(ov, nv, tz);
        if (lines.length) add(f.at, 'Meeting changed', lines, nameOf(f.userId), 'Meeting');
        break;
      }
      case 'room.approved':
      case 'room.declined': {
        const reason = typeof nv.reason === 'string' && nv.reason ? [`Reason: ${nv.reason}`] : [];
        add(f.at, f.action === 'room.approved' ? 'Approved' : 'Declined', reason, nameOf(f.userId) ?? 'The system', byPerson(f.userId));
        break;
      }
      case 'room.checked_in':
        add(f.at, 'Checked in', atScreen(nv), doorWho(f.userId), nv.atDoor === false ? 'From the desk' : doorWhere(nv));
        break;
      case 'room.extended': {
        const from = dateOf(nv.from);
        const to = dateOf(nv.to);
        add(f.at, 'Extended', [...(from && to ? [`Ends: ${clockIn(from, tz)} → ${clockIn(to, tz)}`] : []), ...atScreen(nv)], doorWho(f.userId), doorWhere(nv));
        break;
      }
      case 'room.ended_early':
        add(f.at, 'Ended early', atScreen(nv), doorWho(f.userId), doorWhere(nv));
        break;
      default:
        // room.booked (the first step), room.booked_now (Book now: the first step), room.released (from the row).
        break;
    }
  }

  // From the booking row: what the log doesn't have.
  if (!decidedInLog && b.decidedAt) {
    const declined = b.status === 'DECLINED';
    add(b.decidedAt, declined ? 'Declined' : 'Approved', declined && b.declineReason ? [`Reason: ${b.declineReason}`] : [], nameOf(b.decidedById) ?? 'The system', byPerson(b.decidedById));
  }
  if (b.checkedInAt && !instant && !sorted.some((f) => f.action === 'room.checked_in')) add(b.checkedInAt, 'Checked in', [], null, 'Door screen');
  if (b.status === 'ENDED_EARLY' && b.freedAt && !sorted.some((f) => f.action === 'room.ended_early')) add(b.freedAt, 'Ended early', [], null, null);
  if (b.status === 'RELEASED' && b.freedAt) add(b.freedAt, 'Released — nobody checked in', [], 'The system', 'By itself');
  if (b.cancelledAt) {
    const who = nameOf(b.cancelledById) ?? (b.cancelledAt.getTime() <= opts.cancelRecordSince.getTime() ? 'Not recorded' : 'The system');
    const where: StepWhere | null = b.cancelledById ? (b.meetingId ? 'Meeting' : 'Website') : who === 'Not recorded' ? null : 'By itself';
    add(b.cancelledAt, 'Cancelled', [], who, where);
  }

  steps.sort((x, y) => x.at.localeCompare(y.at) || x.order - y.order);
  const changed = steps.some((s) => s.what === 'Changed' || s.what === 'Meeting changed');
  // A website booking made before booking was recorded, and touched since Change booking arrived: it may have been
  // changed without a trace.
  const note =
    way === 'Website' && !bookedFact && b.createdAt.getTime() < opts.changesRecordedFrom.getTime() && b.updatedAt.getTime() >= CHANGE_BOOKING_SINCE.getTime() ? NOT_RECORDED_NOTE : null;
  return { steps: steps.map(({ order: _order, ...s }) => s), note, way, changed };
}

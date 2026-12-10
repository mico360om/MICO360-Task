import type { RoomBookingStatus } from '@prisma/client';
import { impliedRoles } from '../auth/company-manager';

/**
 * 1.28 Meeting rooms: the rules every booking follows (design 2026-12-03, v2 "Booking rules"). Pure — the
 * service (rooms.ts) applies them inside a transaction that locks the room.
 */

/** Only these hold the room; the rest (released, ended early, cancelled, declined, clash) leave it free. */
export const HOLDING: ReadonlySet<RoomBookingStatus> = new Set<RoomBookingStatus>(['PENDING', 'CONFIRMED', 'CHECKED_IN']);

export const MAX_BOOKING_MS = 24 * 3600_000;

/** The place of a meeting whose room was taken by someone else (until its organizer picks another room). */
export const NO_ROOM_PLACE = 'No room booked';

export interface Slot {
  startAt: Date;
  endAt: Date;
}

/** Do two bookings get in each other's way, keeping the room's buffer free before and after each? */
export function overlaps(a: Slot, b: Slot, bufferMinutes: number): boolean {
  const gap = Math.max(0, bufferMinutes) * 60_000;
  return a.startAt.getTime() < b.endAt.getTime() + gap && b.startAt.getTime() < a.endAt.getTime() + gap;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 1.29: the companies a building (or room) is in — every company (also ones added later), or these. */
export type CompanySet = 'all' | string[];

/** A building's companies: "All companies", or the ones linked to it. */
export function buildingCompanySet(b: { allCompanies: boolean; companies: Array<{ companyId: string }> }): CompanySet {
  return b.allCompanies ? 'all' : [...new Set(b.companies.map((c) => c.companyId))];
}

/**
 * A room's companies (1.29, owner 4 Dec: rooms follow the building): its building's, narrowed by the room's own
 * limit when it has one (a list) — never wider than the building's.
 */
export function roomCompanySet(building: CompanySet, limit: unknown): CompanySet {
  if (!Array.isArray(limit)) return building;
  const ids = [...new Set(strings(limit))];
  return building === 'all' ? ids : ids.filter((id) => building.includes(id));
}

/** Why a room's limit can't be saved (plain words), or null. */
export function limitProblem(building: CompanySet, limit: string[]): string | null {
  if (!limit.length) return 'Pick at least one of the building’s companies.';
  if (building !== 'all' && limit.some((id) => !building.includes(id))) return 'A room can only be limited to its building’s companies.';
  return null;
}

export interface BookableRoom {
  /** The room's companies (roomCompanySet): everyone working in one of them may book it. */
  companies: CompanySet;
  bookable: boolean;
  archivedAt: Date | null;
  /** 1.28 stage 1b: everyone in its companies ('everyone', the default), chosen people, or roles. */
  whoMayBook?: string | null;
  bookerIds?: unknown;
  bookerRoles?: unknown;
}

/** companyIds: the companies the person works in — null for every company. Administrators may book any room. */
export function canBookRoom(room: BookableRoom, viewer: { id?: string; roles: string[]; companyIds: string[] | null }): boolean {
  if (!room.bookable || room.archivedAt) return false;
  if (viewer.roles.includes('ADMIN')) return true;
  const inCompany = (() => {
    if (viewer.companyIds === null || room.companies === 'all') return true;
    const mine = new Set(viewer.companyIds);
    return room.companies.some((c) => mine.has(c));
  })();
  if (!inCompany) return false;
  if (room.whoMayBook === 'people') return !!viewer.id && strings(room.bookerIds).includes(viewer.id);
  // Manager role (10 Dec 2026): a Manager counts as an employee too (they can do everything an employee can).
  if (room.whoMayBook === 'roles') return strings(room.bookerRoles).some((r) => impliedRoles(viewer.roles).includes(r));
  return true;
}

// ── 1.28 stage 1b: the room's own rules ──────────────────────────────────────
export interface RoomRules {
  name: string;
  /** Minutes after midnight in the building's time (null: any time). */
  openFrom: number | null;
  openUntil: number | null;
  /** Weekdays it can be booked, 0 = Sunday (null: every day). */
  openDays: unknown;
  minLength: number | null;
  maxLength: number | null;
  bookAheadDays: number | null;
}

/** The door app's night dimming (stage 2): the room's open hours, weekdays cleaned to 0–6. */
export function openHoursOf(rules: Pick<RoomRules, 'openFrom' | 'openUntil' | 'openDays'>): { openFrom: number | null; openUntil: number | null; openDays: number[] | null } {
  const days = Array.isArray(rules.openDays) ? (rules.openDays as unknown[]).filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 6) : null;
  return { openFrom: rules.openFrom ?? null, openUntil: rules.openUntil ?? null, openDays: days };
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "8:00 AM" for minutes after midnight. */
export function clockOf(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A time's weekday (0 = Sunday), date and minutes after midnight in a time zone. */
export function wallTime(d: Date, timeZone: string): { weekday: number; day: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!);
  return { weekday, day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const lengthWords = (min: number) => (min % 60 === 0 ? `${min / 60} hour${min === 60 ? '' : 's'}` : `${min} minutes`);

/** Is this start beyond how far ahead the room can be booked? */
export function beyondBookAhead(rules: Pick<RoomRules, 'bookAheadDays'>, startAt: Date, now: Date): boolean {
  return rules.bookAheadDays != null && startAt.getTime() > now.getTime() + rules.bookAheadDays * 86_400_000;
}

/**
 * Why this time can't be booked under the room's rules (plain words), or null. `ignoreMin`: Book now at the door
 * (cut short by the next booking); `ignoreAhead`: a repeat date booked later, when it comes within the limit.
 */
export function ruleProblem(rules: RoomRules, slot: Slot, opts: { now: Date; timeZone: string; ignoreMin?: boolean; ignoreAhead?: boolean; ignoreMax?: boolean }): string | null {
  const minutes = Math.round((slot.endAt.getTime() - slot.startAt.getTime()) / 60_000);
  const start = wallTime(slot.startAt, opts.timeZone);
  const days = Array.isArray(rules.openDays) ? (rules.openDays as unknown[]).filter((x): x is number => typeof x === 'number') : null;
  if (days && !days.includes(start.weekday)) return `${rules.name} can’t be booked on ${DAY_NAMES[start.weekday]}.`;
  if (rules.openFrom != null || rules.openUntil != null) {
    const from = rules.openFrom ?? 0;
    const until = rules.openUntil ?? 24 * 60;
    const end = wallTime(new Date(slot.endAt.getTime() - 1), opts.timeZone);
    const endMinutes = end.minutes + 1;
    if (start.minutes < from || end.day !== start.day || endMinutes > until) return `${rules.name} can be booked from ${clockOf(from)} to ${clockOf(until % (24 * 60))}.`;
  }
  if (!opts.ignoreMin && rules.minLength != null && minutes < rules.minLength) return `${rules.name} is booked for at least ${lengthWords(rules.minLength)}.`;
  if (!opts.ignoreMax && rules.maxLength != null && minutes > rules.maxLength) return `${rules.name} can be booked for up to ${lengthWords(rules.maxLength)}.`;
  if (!opts.ignoreAhead && beyondBookAhead(rules, slot.startAt, opts.now)) return `${rules.name} can be booked up to ${rules.bookAheadDays} day${rules.bookAheadDays === 1 ? '' : 's'} ahead.`;
  return null;
}

// ── 1.28 stage 1b: the door ──────────────────────────────────────────────────
/** The next booking starting within this time makes the door say "Starting soon". */
export const SOON_MS = 15 * 60_000;
/** Check-in opens this long before the start. */
export const CHECK_IN_EARLY_MS = 10 * 60_000;

export function doorState<T extends Slot & { status: string }>(bookings: T[], now: Date): { state: 'FREE' | 'BUSY' | 'SOON'; current: T | null; next: T | null } {
  const holding = bookings.filter((b) => HOLDING.has(b.status as RoomBookingStatus)).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const t = now.getTime();
  const current = holding.find((b) => b.startAt.getTime() <= t && b.endAt.getTime() > t) ?? null;
  const next = holding.find((b) => b.startAt.getTime() > t) ?? null;
  const state = current ? 'BUSY' : next && next.startAt.getTime() - t <= SOON_MS ? 'SOON' : 'FREE';
  return { state, current, next };
}

// 1.34.1 (review 7 Dec 2026, row 4): a booking made after its start time (10:12 for 10:00–11:00) gets the whole
// grace time from when it was made — counted from the start, it was released within a minute.
export function checkInWindow(b: Slot & { createdAt?: Date | null }, graceMinutes: number): { opens: Date; closes: Date } {
  const from = Math.max(b.startAt.getTime(), b.createdAt?.getTime() ?? 0);
  return { opens: new Date(b.startAt.getTime() - CHECK_IN_EARLY_MS), closes: new Date(from + graceMinutes * 60_000) };
}

/**
 * 1.34.1 (review 7 Dec 2026): what a meeting's new booking keeps from the one it replaces in the same room.
 * - Nothing from a booking that has already ended (moved to a later time: it starts fresh).
 * - Checked in and still running → still checked in, when the new time touches the running booking or is about to
 *   start (second review, 8 Dec: also when its start moved more than 10 minutes later the same day).
 * - Approved and started, still running → approved (never waiting for approval again).
 * Null: the new booking starts fresh (another room, another day, or a booking that held nothing).
 */
export function inUseState(
  before: { roomId: string; status: RoomBookingStatus; startAt: Date; endAt: Date; checkedInAt: Date | null } | null,
  roomId: string,
  slot: Slot,
  now: Date,
): { status: 'CHECKED_IN' | 'CONFIRMED'; checkedInAt: Date | null } | null {
  const t = now.getTime();
  if (!before || before.roomId !== roomId || slot.endAt.getTime() <= t || before.endAt.getTime() <= t) return null;
  const touches = slot.startAt.getTime() <= before.endAt.getTime() && slot.endAt.getTime() >= before.startAt.getTime();
  if (before.status === 'CHECKED_IN' && (touches || slot.startAt.getTime() - CHECK_IN_EARLY_MS <= t)) return { status: 'CHECKED_IN', checkedInAt: before.checkedInAt ?? now };
  const started = before.startAt.getTime() <= t && slot.startAt.getTime() <= t;
  if ((before.status === 'CONFIRMED' || before.status === 'CHECKED_IN') && started) return { status: 'CONFIRMED', checkedInAt: null };
  return null;
}

/** A booking always has an end: the meeting's, else start + the room's default length (minutes). */
export function bookingEnd(startAt: Date, endAt: Date | null, defaultLength: number): Date {
  return endAt ?? new Date(startAt.getTime() + defaultLength * 60_000);
}

export function roomLabel(room: { name: string }, building: { name: string }): string {
  return `${room.name} · ${building.name}`;
}

/** Why a time can't be booked (in plain words), or null. */
export function validateSlot(startAt: Date, endAt: Date): string | null {
  if (!(endAt.getTime() > startAt.getTime())) return 'The end time must be after the start time.';
  if (endAt.getTime() - startAt.getTime() > MAX_BOOKING_MS) return 'A room can be booked for up to 24 hours.';
  return null;
}

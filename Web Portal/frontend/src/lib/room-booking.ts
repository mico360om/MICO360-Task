import type { RoomOption } from '../api/rooms';

/**
 * 1.28 Rooms → the booking window (design pass, 4 Dec): the length chips, the clash check against the room's
 * day, the room's rules as hints, and the line that names the times' zone.
 */
export const LENGTHS: readonly number[] = [15, 30, 45, 60, 90];

/** "15 min", "1 h", "1 h 30 min". */
export function lengthLabel(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The first booking that overlaps [startAt, endAt) — touching ends are fine — or null. */
export function bookingClash<T extends { startAt: string; endAt: string }>(bookings: T[], startAt: string, endAt: string): T | null {
  const a = Date.parse(startAt);
  const z = Date.parse(endAt);
  return [...bookings].sort((x, y) => Date.parse(x.startAt) - Date.parse(y.startAt)).find((b) => Date.parse(b.startAt) < z && a < Date.parse(b.endAt)) ?? null;
}

const clock = (minutes: number) => {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
function minutesOfDay(iso: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return Number(parts.find((p) => p.type === 'hour')?.value ?? 0) * 60 + Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
}

export interface RuleHint {
  text: string | null;
  /** The chosen time breaks this rule (the hint turns amber; the server refuses it). */
  broken: boolean;
}

/** The room's rules (when known) as short hints beside the fields. */
export function ruleHints(
  room: Pick<RoomOption, 'openFrom' | 'openUntil' | 'minLength' | 'maxLength' | 'bookAheadDays'>,
  at: { startAt: string | null; minutes: number | null; timeZone: string },
  now = new Date(),
): { open: RuleHint; length: RuleHint; ahead: RuleHint } {
  const none = { text: null, broken: false };
  let open: RuleHint = none;
  if (room.openFrom != null || room.openUntil != null) {
    const from = room.openFrom ?? 0;
    const until = room.openUntil ?? 24 * 60;
    const start = at.startAt ? minutesOfDay(at.startAt, at.timeZone) : null;
    open = { text: `Open ${clock(from)}–${until >= 24 * 60 ? '12:00 AM' : clock(until)}`, broken: start != null && (start < from || start + (at.minutes ?? 0) > until) };
  }
  let length: RuleHint = none;
  const lo = room.minLength ?? null;
  const hi = room.maxLength ?? null;
  if (lo != null || hi != null) {
    const text = lo != null && hi != null ? `${lengthLabel(lo)} to ${lengthLabel(hi)}` : lo != null ? `At least ${lengthLabel(lo)}` : `Up to ${lengthLabel(hi!)}`;
    length = { text, broken: at.minutes != null && ((lo != null && at.minutes < lo) || (hi != null && at.minutes > hi)) };
  }
  let ahead: RuleHint = none;
  if (room.bookAheadDays != null) {
    const n = room.bookAheadDays;
    ahead = { text: `Up to ${n} day${n === 1 ? '' : 's'} ahead`, broken: !!at.startAt && Date.parse(at.startAt) > now.getTime() + n * 86_400_000 };
  }
  return { open, length, ahead };
}

/** A few zones by the country people call them by; others by their city. */
const PLACE: Record<string, string> = {
  'Asia/Muscat': 'Oman',
  'Asia/Dubai': 'UAE',
  'Asia/Riyadh': 'Saudi',
  'Asia/Qatar': 'Qatar',
  'Asia/Bahrain': 'Bahrain',
  'Asia/Kuwait': 'Kuwait',
  'Asia/Karachi': 'Pakistan',
  'Asia/Kolkata': 'India',
  'Europe/London': 'UK',
};

/** "Times are Oman time (Asia/Muscat, GMT+4)." */
export function zoneNote(timeZone: string, now = new Date()): string {
  const place = PLACE[timeZone] ?? timeZone.split('/').pop()!.replace(/_/g, ' ');
  let offset = '';
  try {
    offset = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    offset = '';
  }
  return `Times are ${place} time (${timeZone}${offset ? `, ${offset}` : ''}).`;
}

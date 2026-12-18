import type { RoomOption } from '../api/rooms';
import { msg, plural, t } from './i18n';
import { clockLabel } from './room-slot';
import { zoneName } from './time-zone-name';

/**
 * 1.28 Rooms → the booking window (design pass, 4 Dec): the length chips, the clash check against the room's
 * day, the room's rules as hints, and the line that names the times' zone.
 */
export const LENGTHS: readonly number[] = [15, 30, 45, 60, 90];

/** "15 min", "1 h", "1 h 30 min". */
export function lengthLabel(min: number): string {
  const mins = (n: number) => plural(n, { one: '{count} min', other: '{count} min' });
  if (min < 60) return mins(min);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const hours = plural(h, { one: '{count} h', other: '{count} h' });
  return m ? t('{hours} {minutes}', { hours, minutes: mins(m) }, 'duration') : hours;
}

/** "12 seats" (the room's seats; Arabic in its own plural forms). */
export const seatsLabel = (n: number) => plural(n, { one: '{count} seats', other: '{count} seats' });

/** The first booking that overlaps [startAt, endAt) — touching ends are fine — or null. */
export function bookingClash<T extends { startAt: string; endAt: string }>(bookings: T[], startAt: string, endAt: string): T | null {
  const a = Date.parse(startAt);
  const z = Date.parse(endAt);
  return [...bookings].sort((x, y) => Date.parse(x.startAt) - Date.parse(y.startAt)).find((b) => Date.parse(b.startAt) < z && a < Date.parse(b.endAt)) ?? null;
}

const clock = (minutes: number) => clockLabel(minutes);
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
    open = { text: t('Open {from}–{until}', { from: clock(from), until: clock(until >= 24 * 60 ? 0 : until) }), broken: start != null && (start < from || start + (at.minutes ?? 0) > until) };
  }
  let length: RuleHint = none;
  const lo = room.minLength ?? null;
  const hi = room.maxLength ?? null;
  if (lo != null || hi != null) {
    const text =
      lo != null && hi != null
        ? t('{min} to {max}', { min: lengthLabel(lo), max: lengthLabel(hi) })
        : lo != null
          ? t('At least {length}', { length: lengthLabel(lo) })
          : t('Up to {length}', { length: lengthLabel(hi!) });
    length = { text, broken: at.minutes != null && ((lo != null && at.minutes < lo) || (hi != null && at.minutes > hi)) };
  }
  let ahead: RuleHint = none;
  if (room.bookAheadDays != null) {
    const n = room.bookAheadDays;
    ahead = { text: plural(n, { one: 'Up to {count} day ahead', other: 'Up to {count} days ahead' }), broken: !!at.startAt && Date.parse(at.startAt) > now.getTime() + n * 86_400_000 };
  }
  return { open, length, ahead };
}

/** A few zones by the country people call them by; others by their city. */
const PLACE: Record<string, string> = {
  'Asia/Muscat': msg('Oman'),
  'Asia/Dubai': msg('UAE'),
  'Asia/Riyadh': msg('Saudi'),
  'Asia/Qatar': msg('Qatar'),
  'Asia/Bahrain': msg('Bahrain'),
  'Asia/Kuwait': msg('Kuwait'),
  'Asia/Karachi': msg('Pakistan'),
  'Asia/Kolkata': msg('India'),
  'Europe/London': msg('UK'),
};

/** "Times are Oman time (Asia/Muscat, GMT+4)." */
export function zoneNote(timeZone: string, now = new Date()): string {
  const known = PLACE[timeZone];
  const place = known ? t(known) : timeZone.split('/').pop()!.replace(/_/g, ' ');
  let offset = '';
  try {
    offset = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    offset = '';
  }
  return offset ? t('Times are {place} time ({zone}, {offset}).', { place, zone: zoneName(timeZone), offset }) : t('Times are {place} time ({zone}).', { place, zone: zoneName(timeZone) });
}

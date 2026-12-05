import type { RoomBookingStatus } from '../api/rooms';
import { lengthLabel } from './room-booking';

/**
 * 1.34.0 (owner, 6 Dec 2026 "Improve this page design"): My bookings grouped by day, each day in the booking's
 * own building time — Today, Tomorrow, then "Thursday 14 January". A booking still running from an earlier day is
 * under Today.
 */
interface Timed {
  id: string;
  startAt: string;
  endAt: string;
  status: RoomBookingStatus;
}

export interface BookingDay<T> {
  /** YYYY-MM-DD, with "-today" / "-tomorrow" when it is that in its building (unique per group). */
  key: string;
  label: string;
  items: T[];
}

const dayKey = (ms: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const longDay = (key: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${key}T12:00:00Z`)).replace(',', '');
const nextKey = (key: string) => new Date(Date.parse(`${key}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export function groupMyBookings<T extends Timed>(bookings: T[], tzOf: (b: T) => string, now: number): BookingDay<T>[] {
  const days = new Map<string, BookingDay<T>>();
  for (const b of [...bookings].sort((x, y) => Date.parse(x.startAt) - Date.parse(y.startAt))) {
    const tz = tzOf(b);
    const today = dayKey(now, tz);
    const start = dayKey(Date.parse(b.startAt), tz);
    const date = start < today ? today : start;
    const label = date === today ? 'Today' : date === nextKey(today) ? 'Tomorrow' : longDay(date);
    // Review 1.34.0: buildings in other time zones may be on another date right now — the same date can be Today in
    // one and Tomorrow in another, so a group is the date and its name together.
    const key = label === 'Today' ? `${date}-today` : label === 'Tomorrow' ? `${date}-tomorrow` : date;
    const day = days.get(key) ?? { key, label, items: [] };
    day.items.push(b);
    days.set(key, day);
  }
  const rank = (d: BookingDay<T>) => (d.label === 'Today' ? 0 : d.label === 'Tomorrow' ? 1 : 2);
  return [...days.values()].sort((a, z) => (a.key.slice(0, 10) < z.key.slice(0, 10) ? -1 : a.key.slice(0, 10) > z.key.slice(0, 10) ? 1 : 0) || rank(a) - rank(z));
}

/** "1 h 30 min". */
export const bookingLength = (startAt: string, endAt: string) => lengthLabel(Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000));

/** "In use · ends in 25 min" while a confirmed or checked-in booking runs; else null. */
export function inUseNote(b: Timed, now: number): string | null {
  if (b.status !== 'CONFIRMED' && b.status !== 'CHECKED_IN') return null;
  const start = Date.parse(b.startAt);
  const end = Date.parse(b.endAt);
  if (now < start || now >= end) return null;
  return `In use · ends in ${lengthLabel(Math.max(1, Math.ceil((end - now) / 60_000)))}`;
}

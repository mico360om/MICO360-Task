import { currentLang } from './i18n';
import { intlLocale } from './i18n/format';
import { fromLocalInputValue, toLocalInputValue } from './meetingFormat';

/**
 * 1.28 Rooms page: a room's day on a timeline — owner 4 Dec: the whole day, 12 AM to 12 AM, in the room's own
 * time zone — and the times a
 * booking dialog starts with.
 */
export const DAY_FROM_HOUR = 0;
export const DAY_TO_HOUR = 24;

/** Minutes after midnight of `iso` in the time zone. */
function minutesOfDay(iso: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** The day ("YYYY-MM-DD") of `iso` in the time zone. */
export function dayOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export interface DayHours {
  from: number;
  to: number;
}

/** A booking's first and last minute on `date` (minutes after midnight, room time). */
function minutesOn(b: { startAt: string; endAt: string }, date: string, timeZone: string): { start: number; end: number } {
  const start = dayOf(b.startAt, timeZone) < date ? 0 : minutesOfDay(b.startAt, timeZone);
  const lastMinute = new Date(Date.parse(b.endAt) - 1).toISOString();
  // The end, from the booking's last moment (so an end at 7:00 AM or at midnight lands on its own day).
  const end = dayOf(lastMinute, timeZone) > date ? 24 * 60 : minutesOfDay(lastMinute, timeZone) + 1;
  return { start, end };
}

/**
 * QA 1.28: the hours the day's timeline shows — 7 AM–8 PM, widened (to whole hours) so a booking earlier or
 * later that day is never hidden.
 */
export function dayRange(bookings: Array<{ startAt: string; endAt: string; timeZone: string }>, date: string): DayHours {
  let from = DAY_FROM_HOUR;
  let to = DAY_TO_HOUR;
  for (const b of bookings) {
    const { start, end } = minutesOn(b, date, b.timeZone);
    if (end <= start) continue;
    from = Math.min(from, Math.floor(start / 60));
    to = Math.max(to, Math.ceil(end / 60));
  }
  return { from: Math.max(0, from), to: Math.min(24, to) };
}

/** Where a booking sits on the day's timeline, in % of its width (cut to the timeline; null when outside it). */
export function blockOf(
  b: { startAt: string; endAt: string },
  date: string,
  timeZone: string,
  hours: DayHours = { from: DAY_FROM_HOUR, to: DAY_TO_HOUR },
): { left: number; width: number } | null {
  const span = (hours.to - hours.from) * 60;
  const on = minutesOn(b, date, timeZone);
  const from = on.start - hours.from * 60;
  const to = on.end - hours.from * 60;
  const a = Math.max(0, from);
  const z = Math.min(span, to);
  if (z <= a) return null;
  return { left: (a / span) * 100, width: ((z - a) / span) * 100 };
}

/** "10:00 AM–11:00 AM" in the time zone. */
export function timeRange(startAt: string, endAt: string, timeZone: string): string {
  const f = new Intl.DateTimeFormat(currentLang() === 'ar' ? intlLocale() : 'en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  return `${f.format(new Date(startAt))}–${f.format(new Date(endAt))}`;
}

/**
 * The times a new booking starts with, as the form's local values: on today, the next half hour; on another
 * day, 9:00 AM. Half an hour long.
 */
export function defaultSlot(date: string, today: string, timeZone: string, now = new Date()): { start: string; end: string } {
  let start: string;
  if (date === today) {
    const next = new Date(Math.ceil(now.getTime() / 1_800_000) * 1_800_000).toISOString();
    start = toLocalInputValue(next, timeZone);
  } else start = `${date}T09:00`;
  const from = fromLocalInputValue(start, timeZone);
  const end = from ? toLocalInputValue(new Date(Date.parse(from) + 30 * 60_000).toISOString(), timeZone) : '';
  return { start, end };
}

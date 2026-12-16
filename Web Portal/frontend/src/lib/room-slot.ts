import { currentLang } from './i18n';
import { intlLocale } from './i18n/format';
import type { DayHours } from './room-day';

/**
 * 1.29.1 (owner, 4 Dec): picking a booking time by pointing at a room's day — click an empty time on the Rooms
 * page, or drag the booking on the booking window's timeline. Times here are minutes after midnight in the
 * room's own time; every pick snaps to a 15-minute step.
 */
export const SLOT_STEP = 15;

const pad = (n: number) => String(n).padStart(2, '0');

/** 930 → "15:30" (the time field's value). */
export function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** "15:30" → 930 (null when it isn't a time). */
export function minutesOf(value: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 930 → "3:30 PM"; 1440 → "12 AM" style ends read "12:00 AM". */
export function clockLabel(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  if (currentLang() === 'ar') return new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(Date.UTC(2000, 0, 1, h, m % 60));
  return `${h % 12 || 12}:${pad(m % 60)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Now, in minutes after midnight in the time zone. */
export function nowMinutes(timeZone: string, at: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/**
 * The slot under a point of the day's timeline: `fraction` 0–1 across it, rounded down to the step and kept
 * inside the timeline (so the last slot starts a step before its end).
 */
export function slotAt(fraction: number, hours: DayHours, step = SLOT_STEP): number {
  const from = hours.from * 60;
  const span = (hours.to - hours.from) * 60;
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const raw = from + f * span;
  return Math.max(from, Math.min(from + span - step, Math.floor(raw / step) * step));
}

/**
 * The start a booking opened from a clicked time gets: the clicked time, or — on today, when it has already
 * passed — the next step from now (never past the end of the day).
 */
export function bookingStartFor(date: string, today: string, minutes: number, now: number, step = SLOT_STEP): number {
  if (date !== today || minutes >= now) return minutes;
  return Math.min(24 * 60 - step, Math.ceil(now / step) * step);
}

export type DragMode = 'move' | 'start' | 'end';

/**
 * The booking's times while it is dragged on the timeline: the whole block (the length stays), or its start or
 * end edge (at least one step long). Snapped to the step, kept between `min` and `max`.
 */
export function dragTimes(
  mode: DragMode,
  origin: { start: number; end: number },
  delta: number,
  bounds: { min: number; max: number },
  step = SLOT_STEP,
): { start: number; end: number } {
  const snap = (x: number) => Math.round(x / step) * step;
  if (mode === 'move') {
    const len = origin.end - origin.start;
    const start = Math.max(bounds.min, Math.min(bounds.max - len, snap(origin.start + delta)));
    return { start, end: start + len };
  }
  if (mode === 'start') return { start: Math.max(bounds.min, Math.min(origin.end - step, snap(origin.start + delta))), end: origin.end };
  return { start: origin.start, end: Math.min(bounds.max, Math.max(origin.start + step, snap(origin.end + delta))) };
}

/** Owner 4 Dec: which hours carry a label on a timeline of `hours` hours — fewer on a whole day, fewer still on a phone. */
export function hourLabelStep(hours: number, narrow: boolean): number {
  if (hours > 14) return narrow ? 6 : 3;
  return narrow ? 2 : 1;
}

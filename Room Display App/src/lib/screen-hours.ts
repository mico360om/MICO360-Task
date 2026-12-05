import type { OpenHours } from './door-types';
import { isNight } from './night';

/**
 * Screen-on hours (owner, 5 Dec 2026): the door screen stays on and bright during the room's hours (the hours the
 * door status carries, in the building's time zone — the same rule as night dimming, night.ts). Outside them the app
 * lets the tablet dim and switch its screen off, and an alarm wakes it again at the start of the next hours.
 * A room with no hours set uses the default night (7 PM – 7 AM): on from 7 AM to 7 PM.
 */
export interface RoomHours {
  timeZone: string;
  /** undefined: an older server that sends none (the default night). */
  hours?: OpenHours;
}

/**
 * Should the screen be kept on now? During the room's hours, for a minute after a tap (wokenUntil), while the
 * administrator's box is open, and whenever the hours aren't known yet (never dark by mistake).
 */
export function keepScreenOn(o: { now: Date; room: RoomHours | null; wokenUntil: number; adminOpen: boolean }): boolean {
  if (!o.room || o.adminOpen || o.now.getTime() < o.wokenUntil) return true;
  return !isNight(o.now, o.room.timeZone, o.room.hours);
}

const MINUTE = 60_000;
/** Steps through the coming week this coarse first, then minute by minute (hours are whole minutes). */
const STEP = 5 * MINUTE;
const HORIZON = 8 * 24 * 60 * MINUTE;

/**
 * The next moment the room's hours start (night → day) after `now`, to the minute; null when it never changes in
 * the coming 8 days (open all the time, or closed every day).
 */
export function nextHoursStart(now: Date, room: RoomHours): Date | null {
  const night = (t: number) => isNight(new Date(t), room.timeZone, room.hours);
  const start = Math.floor(now.getTime() / MINUTE) * MINUTE + MINUTE;
  let prevT = start - MINUTE;
  let prev = night(prevT);
  for (let t = start; t <= start + HORIZON; t += STEP) {
    const cur = night(t);
    if (prev && !cur) {
      // The start lies in (prevT, t]: the first minute that is day.
      for (let m = prevT + MINUTE; m <= t; m += MINUTE) if (!night(m)) return new Date(m);
      return new Date(t);
    }
    prev = cur;
    prevT = t;
  }
  return null;
}

/** The hours kept on the tablet (so a restart with no network still knows them); null when unreadable. */
export function parseRoomHours(raw: string | null): RoomHours | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { timeZone?: unknown; hours?: unknown };
    if (typeof o.timeZone !== 'string' || !o.timeZone) return null;
    const h = o.hours as OpenHours | undefined;
    const okNum = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
    if (h !== undefined && (typeof h !== 'object' || h === null || !okNum(h.openFrom) || !okNum(h.openUntil) || !(h.openDays === null || Array.isArray(h.openDays)))) return null;
    return { timeZone: o.timeZone, ...(h ? { hours: h } : {}) };
  } catch {
    return null;
  }
}

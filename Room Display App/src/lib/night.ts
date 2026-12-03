import { wallClock } from './clock';
import type { OpenHours } from './door-types';

/** When a room has no hours set: dim from 7 PM to 7 AM (minutes after midnight). */
export const DEFAULT_NIGHT = { from: 19 * 60, until: 7 * 60 } as const;

/**
 * Should the door screen dim now? Outside the room's open hours and on its closed days, in the building's time.
 * A room with no rules at all dims at the default night hours.
 */
export function isNight(now: Date, timeZone: string, hours: OpenHours | undefined): boolean {
  const { weekday, minutes } = wallClock(now, timeZone);
  const h = hours ?? { openFrom: null, openUntil: null, openDays: null };
  if (h.openDays && !h.openDays.includes(weekday)) return true;
  if (h.openFrom == null && h.openUntil == null) {
    if (h.openDays) return false;
    return minutes >= DEFAULT_NIGHT.from || minutes < DEFAULT_NIGHT.until;
  }
  const from = h.openFrom ?? 0;
  const until = h.openUntil ?? 24 * 60;
  return minutes < from || minutes >= until;
}

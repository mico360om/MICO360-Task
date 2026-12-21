import { daysBetween, isWorkingDay, minutesOf, zonedClock } from '../../lib/working-days';
import { decideDelivery, isQuiet, quietSpecFor, type DeliveryContext, type PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { Detail } from './missing-details';

/** The notice's type (kind “Profile reminders”: the bell; nobody is emailed or texted). */
export const PROFILE_REMINDER = 'PROFILE_REMINDER';

/** The first reminder: this many days after a person's first sign-in (after the update for existing staff). */
export const FIRST_AFTER_DAYS = 3;
/** Then this often, until the profile is complete. */
export const EVERY_DAYS = 7;
/** An administrator's “Ask for it” (Birthdays page) counts as the reminder about the birthday for this long. */
export const ASKED_QUIET_DAYS = 7;

export interface ReminderFacts {
  missing: readonly Detail[];
  /** Company days ('YYYY-MM-DD'): when their three days began, the last reminder, the last “Ask for it”. */
  startedDay: string;
  lastDay: string | null;
  askedDay: string | null;
}

/** Is a reminder due on `today` (whatever the hour)? */
export function reminderDue(f: ReminderFacts, today: string): boolean {
  if (f.missing.length === 0) return false;
  if (f.missing.length === 1 && f.missing[0] === 'birthday' && f.askedDay && daysBetween(f.askedDay, today) < ASKED_QUIET_DAYS) return false;
  return f.lastDay ? daysBetween(f.lastDay, today) >= EVERY_DAYS : daysBetween(f.startedDay, today) >= FIRST_AFTER_DAYS;
}

/**
 * May it go at this moment? From the start of a working day of the person's company (its calendar and hours, company
 * time) until that day ends; never in their quiet hours or while they paused their notices (it waits); never when they
 * turned the kind off.
 */
export function mayRemindNow(ctx: DeliveryContext, prefs: PersonDeliveryPrefs): boolean {
  const { day, minutes } = zonedClock(ctx.now, ctx.companyZone);
  if (!isWorkingDay(day, ctx.calendar)) return false;
  if (minutes < minutesOf(ctx.hours.start) || minutes >= minutesOf(ctx.hours.end)) return false;
  if (isQuiet(ctx.now, quietSpecFor(prefs, ctx))) return false;
  const paused = prefs.pauseUntil ? new Date(prefs.pauseUntil).getTime() : NaN;
  if (paused > ctx.now.getTime()) return false;
  return decideDelivery(PROFILE_REMINDER, prefs, ctx).bell;
}

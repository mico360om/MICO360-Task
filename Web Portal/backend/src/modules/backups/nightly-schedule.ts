import { shiftDayKey, zonedDayKey } from '../../lib/due-date';
import type { BackupFrequency } from './backup-settings';

/** The automatic copy is made from 02:00 company time unless an administrator chose another hour (a quiet hour in Oman). */
export const NIGHTLY_HOUR = 2;
/** Tries a run before giving up (and telling the administrators). */
export const MAX_NIGHTLY_ATTEMPTS = 3;
/** Time between a failed try and the next. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

export interface NightlyAttempt {
  status: 'RUNNING' | 'OK' | 'FAILED';
  startedAt: Date;
  finishedAt: Date | null;
}

/** When automatic copies are made (Admin → Backups): how often, the hour, and for "once a week" and "once a month" the day. */
export interface BackupSchedule {
  frequency: BackupFrequency;
  /** 0–23, company time. */
  hour: number;
  /** 0 Sunday … 6 Saturday (once a week only). */
  weekDay: number;
  /** 1–28 (once a month only; the 1st when absent). */
  monthDay?: number;
}

export const DEFAULT_SCHEDULE: BackupSchedule = { frequency: 'daily', hour: NIGHTLY_HOUR, weekDay: 0 };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formats = new Map<string, Intl.DateTimeFormat>();
/** The company clock at an instant: the hour, the minute and the day of the week. */
function companyClock(at: Date, timeZone: string): { hour: number; minute: number; weekDay: number } {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    formats.set(timeZone, f);
  }
  const parts = Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
  return { hour: Number(parts.hour), minute: Number(parts.minute), weekDay: WEEKDAYS.indexOf(String(parts.weekday)) };
}

/** The hours of a day a run starts at, earliest first: one for "every day", "once a week" and "once a month", two, four or all otherwise. */
export function slotHours(schedule: Pick<BackupSchedule, 'frequency' | 'hour'>): number[] {
  const step = schedule.frequency === '12h' ? 12 : schedule.frequency === '6h' ? 6 : schedule.frequency === 'hourly' ? 1 : 24;
  const hours: number[] = [];
  for (let h = schedule.hour % step; h < 24; h += step) hours.push(h);
  return hours;
}

const MINUTE_MS = 60 * 1000;
/** The start of the company hour `now` is in. */
function hourStart(now: Date, timeZone: string): Date {
  return new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS - companyClock(now, timeZone).minute * MINUTE_MS);
}

const dayOfMonth = (day: string) => Number(day.slice(8, 10));

/** Once a month: the company date of the latest start that has come (this month's, or last month's). */
function monthStartDay(now: Date, timeZone: string, schedule: BackupSchedule): string {
  const today = zonedDayKey(now, timeZone);
  const wanted = schedule.monthDay ?? 1;
  const come = dayOfMonth(today) > wanted || (dayOfMonth(today) === wanted && companyClock(now, timeZone).hour >= schedule.hour);
  const month = come ? today.slice(0, 7) : shiftDayKey(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  return `${month}-${String(wanted).padStart(2, '0')}`;
}

/**
 * The run that is current at `now`: the latest start hour of today (company date) that has come — on the chosen
 * day only for "once a week" — or null before today's first one. `tries` are today's tries that belong to it.
 * Every hour: this hour's run. Once a month: a run stays current until the next month's, so a server that was off on
 * the day still makes the copy.
 */
export function currentSlot(input: { now: Date; timeZone: string; schedule: BackupSchedule; today: NightlyAttempt[] }): { hour: number; tries: NightlyAttempt[] } | null {
  const { now, timeZone, schedule, today } = input;
  const clock = companyClock(now, timeZone);
  if (schedule.frequency === 'hourly') {
    // By the instant, not the hour's name: when the clocks go back, an hour comes twice.
    const start = hourStart(now, timeZone);
    return { hour: clock.hour, tries: today.filter((a) => a.startedAt >= start) };
  }
  if (schedule.frequency === 'monthly') {
    const onTheDay = monthStartDay(now, timeZone, schedule) === zonedDayKey(now, timeZone);
    return { hour: schedule.hour, tries: onTheDay ? today.filter((a) => companyClock(a.startedAt, timeZone).hour >= schedule.hour) : today };
  }
  if (schedule.frequency === 'weekly' && clock.weekDay !== schedule.weekDay) return null;
  const hour = slotHours(schedule).filter((h) => h <= clock.hour).at(-1);
  if (hour === undefined) return null;
  return { hour, tries: today.filter((a) => companyClock(a.startedAt, timeZone).hour >= hour) };
}

/**
 * Is an automatic copy due? From the run's start hour (company time), when that run has no good copy yet, nothing
 * is being made, fewer than three tries were made for it, and the last try ended an hour ago. A server that was
 * off at the start hour makes the copy as soon as it is back, the same day (and before the next run's hour).
 * `today` holds today's automatic tries (company date).
 *
 * Every hour: a failed run is not tried again within its hour, the next hour's run is the next try; and a run that came
 * while another backup was under way (`underway`, `lastGood`) is skipped, not made late, so copies never follow each
 * other without a pause. Once a month: due until an automatic copy made since the start day is there (`lastGood`),
 * three tries a day.
 */
export function scheduleDue(input: {
  now: Date;
  timeZone: string;
  schedule: BackupSchedule;
  today: NightlyAttempt[];
  running: boolean;
  /** The newest good automatic copy, whatever its day (every hour and once a month only). */
  lastGood?: NightlyAttempt | null;
  /** The last backup this server made, of any kind, until all of it was done (sending it to Google Drive included). */
  underway?: { startedAt: Date; endedAt: Date } | null;
}): boolean {
  const slot = currentSlot(input);
  if (!slot) return false;
  if (input.running || slot.tries.some((a) => a.status === 'RUNNING' || a.status === 'OK')) return false;
  if (slot.tries.length >= MAX_NIGHTLY_ATTEMPTS) return false;
  const { schedule, timeZone, lastGood, underway } = input;
  if (schedule.frequency === 'hourly') {
    const start = hourStart(input.now, timeZone);
    if (slot.tries.length) return false;
    const over = (from: Date, to: Date) => from < start && to > start;
    return !(lastGood && over(lastGood.startedAt, lastGood.finishedAt ?? lastGood.startedAt)) && !(underway && over(underway.startedAt, underway.endedAt));
  }
  if (schedule.frequency === 'monthly' && lastGood) {
    const start = monthStartDay(input.now, timeZone, schedule);
    const made = zonedDayKey(lastGood.startedAt, timeZone);
    if (made > start || (made === start && companyClock(lastGood.startedAt, timeZone).hour >= schedule.hour)) return false;
  }
  const lastEnd = Math.max(0, ...slot.tries.map((a) => (a.finishedAt ?? a.startedAt).getTime()));
  return input.now.getTime() - lastEnd >= RETRY_AFTER_MS;
}

/** The rule before the settings page (every day at 02:00): kept for the callers and tests that name it. */
export function nightlyDue(input: { now: Date; timeZone: string; today: NightlyAttempt[]; running: boolean }): boolean {
  return scheduleDue({ ...input, schedule: DEFAULT_SCHEDULE });
}

/**
 * Every hour and once a month, where a run is not followed by two more tries of its own: do the administrators hear
 * about this failure? At the third failure in a row, then once each new company day while it lasts (never every hour).
 * `newestFirst` starts with the try that just failed; any good copy starts the count again.
 */
export function failuresToTell(newestFirst: { status: NightlyAttempt['status']; trigger: string; startedAt: Date }[], timeZone: string): boolean {
  const streak: Date[] = [];
  for (const r of newestFirst) {
    if (r.status === 'OK') break;
    if (r.status === 'FAILED' && r.trigger === 'NIGHTLY') streak.push(r.startedAt);
  }
  if (streak.length <= MAX_NIGHTLY_ATTEMPTS) return streak.length === MAX_NIGHTLY_ATTEMPTS;
  return zonedDayKey(streak[0]!, timeZone) !== zonedDayKey(streak[1]!, timeZone);
}

const QUARTER_MS = 15 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
/** Once a month: the start on the next chosen day that is still ahead (within two months). */
function nextMonthRun(now: Date, timeZone: string, schedule: BackupSchedule): Date | null {
  const wanted = schedule.monthDay ?? 1;
  const first = Math.floor(now.getTime() / QUARTER_MS) * QUARTER_MS;
  // Half days, so no date is stepped over when the clocks change; then the quarter hours around the day found.
  for (let half = 0; half < 2 * 63; half += 1) {
    const near = first + half * HALF_DAY_MS;
    if (dayOfMonth(zonedDayKey(new Date(near), timeZone)) !== wanted) continue;
    for (let t = near - 2 * HALF_DAY_MS - 8 * QUARTER_MS; t <= near + 2 * HALF_DAY_MS + 8 * QUARTER_MS; t += QUARTER_MS) {
      const at = new Date(t);
      // The first moment of that day at or after the hour (an hour the clocks skip starts an hour later).
      if (dayOfMonth(zonedDayKey(at, timeZone)) !== wanted || companyClock(at, timeZone).hour < schedule.hour) continue;
      if (at > now) return at;
      break; // this month's has come: look for the next month's
    }
  }
  return null;
}

/**
 * When the next automatic run starts, after `now` (every time zone is a whole number of quarter hours from UTC, so
 * the quarter hours of the next eight days are looked at; once a month looks further ahead).
 */
export function nextRunAt(now: Date, timeZone: string, schedule: BackupSchedule): Date | null {
  if (schedule.frequency === 'monthly') return nextMonthRun(now, timeZone, schedule);
  const hours = new Set(slotHours(schedule));
  let t = Math.floor(now.getTime() / QUARTER_MS) * QUARTER_MS + QUARTER_MS;
  for (let i = 0; i < 8 * 24 * 4; i += 1, t += QUARTER_MS) {
    const clock = companyClock(new Date(t), timeZone);
    if (clock.minute === 0 && hours.has(clock.hour) && (schedule.frequency !== 'weekly' || clock.weekDay === schedule.weekDay)) return new Date(t);
  }
  return null;
}

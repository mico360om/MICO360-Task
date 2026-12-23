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

/** When automatic copies are made (Admin → Backups): how often, the hour, and for "once a week" the day. */
export interface BackupSchedule {
  frequency: BackupFrequency;
  /** 0–23, company time. */
  hour: number;
  /** 0 Sunday … 6 Saturday (once a week only). */
  weekDay: number;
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

/** The hours of a day a run starts at, earliest first: one for "every day" and "once a week", two or four otherwise. */
export function slotHours(schedule: Pick<BackupSchedule, 'frequency' | 'hour'>): number[] {
  const step = schedule.frequency === '12h' ? 12 : schedule.frequency === '6h' ? 6 : 24;
  const hours: number[] = [];
  for (let h = schedule.hour % step; h < 24; h += step) hours.push(h);
  return hours;
}

/**
 * The run that is current at `now`: the latest start hour of today (company date) that has come — on the chosen
 * day only for "once a week" — or null before today's first one. `tries` are today's tries that belong to it.
 */
export function currentSlot(input: { now: Date; timeZone: string; schedule: BackupSchedule; today: NightlyAttempt[] }): { hour: number; tries: NightlyAttempt[] } | null {
  const { now, timeZone, schedule, today } = input;
  const clock = companyClock(now, timeZone);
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
 */
export function scheduleDue(input: { now: Date; timeZone: string; schedule: BackupSchedule; today: NightlyAttempt[]; running: boolean }): boolean {
  const slot = currentSlot(input);
  if (!slot) return false;
  if (input.running || slot.tries.some((a) => a.status === 'RUNNING' || a.status === 'OK')) return false;
  if (slot.tries.length >= MAX_NIGHTLY_ATTEMPTS) return false;
  const lastEnd = Math.max(0, ...slot.tries.map((a) => (a.finishedAt ?? a.startedAt).getTime()));
  return input.now.getTime() - lastEnd >= RETRY_AFTER_MS;
}

/** The rule before the settings page (every day at 02:00): kept for the callers and tests that name it. */
export function nightlyDue(input: { now: Date; timeZone: string; today: NightlyAttempt[]; running: boolean }): boolean {
  return scheduleDue({ ...input, schedule: DEFAULT_SCHEDULE });
}

const QUARTER_MS = 15 * 60 * 1000;
/**
 * When the next automatic run starts, after `now` (every time zone is a whole number of quarter hours from UTC, so
 * the quarter hours of the next eight days are looked at).
 */
export function nextRunAt(now: Date, timeZone: string, schedule: BackupSchedule): Date | null {
  const hours = new Set(slotHours(schedule));
  let t = Math.floor(now.getTime() / QUARTER_MS) * QUARTER_MS + QUARTER_MS;
  for (let i = 0; i < 8 * 24 * 4; i += 1, t += QUARTER_MS) {
    const clock = companyClock(new Date(t), timeZone);
    if (clock.minute === 0 && hours.has(clock.hour) && (schedule.frequency !== 'weekly' || clock.weekDay === schedule.weekDay)) return new Date(t);
  }
  return null;
}

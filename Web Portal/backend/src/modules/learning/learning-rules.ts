import { daysBetween, isWorkingDay, shiftDay, weekdayOf, workingDaysBetween, type WorkCalendar } from '../../lib/working-days';

/**
 * Learning goals and reminders (owner, 26 Dec 2026), pure: how much time a report adds, streaks, whether a
 * reminder is due today, which course it is about, which milestones were reached and the words. Staff only;
 * the sweep (learning-sweep.ts) decides whether it may go at this moment (quiet hours, Pause, days off).
 */

export const GOAL_CHOICES = [10, 15, 20] as const;
export type GoalMinutes = (typeof GOAL_CHOICES)[number];
export const FREQUENCIES = ['SMART', 'DAILY', 'WEEKLY', 'OFF'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface LearningSettings {
  on: boolean;
  goalMinutes: GoalMinutes;
  frequency: Frequency;
  /** 'HH:MM', company time. */
  remindAt: string;
}
export const DEFAULT_SETTINGS: Readonly<LearningSettings> = Object.freeze({ on: true, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' });

/** Started by themselves counts once they finished a lesson or learned this long (opening a help link doesn't). */
export const STARTED_SECONDS = 300;
/** A day with less than this (and no lesson finished) is a day without learning. */
export const LEARNED_SECONDS = 60;
/** The most one report from the page may add; a PDF read in another tab may add its lesson's length. */
export const MAX_REPORT_SECONDS = 60;

export const FIRST_AFTER_WORKING_DAYS = 2;
export const EVERY_WORKING_DAYS = 3;
/** After this many reminders without learning: once a week. */
export const WEEKLY_AFTER = 3;

export const COURSE_STEPS = [25, 50, 75] as const;
export const STREAK_STEPS = [5, 10, 20] as const;

/**
 * The seconds a report adds: what the page counted, never more than `cap`, nor than the time that really passed since
 * the person's last report from any tab or device (so two at once count once). A clock that went back adds nothing.
 */
export function creditSeconds(reported: number, lastBeatAt: Date | null, now: Date, cap: number = MAX_REPORT_SECONDS): number {
  const wanted = Math.min(Math.max(0, Math.floor(reported)), cap);
  if (!lastBeatAt) return wanted;
  return Math.max(0, Math.min(wanted, Math.floor((now.getTime() - lastBeatAt.getTime()) / 1000)));
}

export interface LearningDay {
  day: string;
  seconds: number;
  lessons: number;
  /** The goal that day (null: turned off). */
  goalMinutes: number | null;
}

export const learnedOn = (d: Pick<LearningDay, 'seconds' | 'lessons'> | undefined): boolean => !!d && (d.seconds >= LEARNED_SECONDS || d.lessons > 0);
export const goalMet = (d: Pick<LearningDay, 'seconds' | 'goalMinutes'> | undefined): boolean => !!d && d.goalMinutes !== null && d.seconds >= d.goalMinutes * 60;
/** Enough for today: the goal met, or (goal off) any learning. */
export const enoughOn = (d: LearningDay | undefined): boolean => !!d && (d.goalMinutes === null ? learnedOn(d) : goalMet(d));

const STREAK_LOOK_BACK_DAYS = 400;

/**
 * Working days in a row on which that day's goal was met, up to today. Days off never break it (nor add to it); today
 * doesn't break it until it is over. `firstDay` names the run; `brokenOn` is the last working day the goal was missed: a run's
 * milestones are those told since then (null: the run is longer than the days read, from `from` on, so they went long ago).
 */
export function streakOf(days: ReadonlyMap<string, LearningDay>, today: string, cal: WorkCalendar, from = '0000-01-01'): { length: number; firstDay: string | null; brokenOn: string | null } {
  let length = 0;
  let firstDay: string | null = null;
  let brokenOn: string | null = null;
  for (let i = 0, d = today; i < STREAK_LOOK_BACK_DAYS && d >= from; i++, d = shiftDay(d, -1)) {
    if (!isWorkingDay(d, cal)) continue;
    if (goalMet(days.get(d))) {
      length++;
      firstDay = d;
    } else if (d !== today) {
      brokenOn = d;
      break;
    }
  }
  return { length, firstDay, brokenOn };
}

/** Is `today` the first working day of its week (weeks starting on `weekStart`, 0 Sunday … 6 Saturday)? */
export function firstWorkingDayOfWeek(today: string, weekStart: number, cal: WorkCalendar): boolean {
  if (!isWorkingDay(today, cal)) return false;
  const back = (weekdayOf(today) - weekStart + 7) % 7;
  for (let i = 1; i <= back; i++) if (isWorkingDay(shiftDay(today, -i), cal)) return false;
  return true;
}

export interface ReminderFacts {
  frequency: Frequency;
  today: string;
  /** Days away count from here at the earliest: the release day, or when they got their first unfinished course. */
  sinceDay: string;
  lastLearnedDay: string | null;
  lastReminderDay: string | null;
  /** Reminders since they last learned. */
  unanswered: number;
  enoughToday: boolean;
  weekStart: number;
}

const later = (a: string, b: string | null) => (b && b > a ? b : a);

/** Is a reminder due today (whatever the hour)? */
export function reminderDue(f: ReminderFacts, cal: WorkCalendar): boolean {
  if (f.frequency === 'OFF' || f.enoughToday || f.lastReminderDay === f.today || !isWorkingDay(f.today, cal)) return false;
  if (f.frequency === 'DAILY') return f.sinceDay < f.today;
  if (f.frequency === 'WEEKLY') return f.sinceDay < f.today && firstWorkingDayOfWeek(f.today, f.weekStart, cal);
  const base = later(f.sinceDay, f.lastLearnedDay);
  // Learning since the last reminder starts it over.
  if (!f.lastReminderDay || f.lastReminderDay <= base) return workingDaysBetween(base, f.today, cal) > FIRST_AFTER_WORKING_DAYS;
  if (f.unanswered >= WEEKLY_AFTER) return daysBetween(f.lastReminderDay, f.today) >= 7;
  return workingDaysBetween(f.lastReminderDay, f.today, cal) >= EVERY_WORKING_DAYS;
}

/** One unfinished course of a person. */
export interface LearningCourse {
  courseId: string;
  title: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'REVIEW' | 'RETAKE';
  progressPct: number;
  dueDay: string | null;
  overdue: boolean;
  lastActivityAt: Date | null;
  /** Where Continue goes. */
  next: { lessonId: string; title: string; minutes: number } | null;
  /** Changed lessons left (REVIEW). */
  reviewLeft: number;
}

/** Several unfinished courses make one reminder: the nearest due date, else the last one opened. */
export function pickCourse(list: readonly LearningCourse[]): LearningCourse | null {
  return (
    [...list].sort((a, b) => {
      if (a.dueDay !== b.dueDay) return !a.dueDay ? 1 : !b.dueDay ? -1 : a.dueDay < b.dueDay ? -1 : 1;
      return (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0) || a.courseId.localeCompare(b.courseId);
    })[0] ?? null
  );
}

/** The highest step reached, or null. */
export const highestStep = (steps: readonly number[], value: number): number | null => [...steps].reverse().find((s) => value >= s) ?? null;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A reminder's words. */
export function reminderWords(c: LearningCourse, f: { frequency: Frequency; daysAway: number | null; weekMinutes: number }): { title: string; body: string } {
  const next = c.next ? ` Next: ${c.next.title} (${Math.max(1, c.next.minutes)} min).` : '';
  const title = `Continue learning: ${c.title}`;
  if (c.status === 'REVIEW') return { title, body: `${plural(c.reviewLeft, 'changed lesson')} to review.${next}` };
  if (f.frequency === 'WEEKLY') return { title, body: `You learned for ${f.weekMinutes} min last week and are ${c.progressPct}% through.${next}` };
  if (f.daysAway !== null && f.daysAway >= 2 && c.progressPct > 0) return { title, body: `It has been ${plural(f.daysAway, 'day')}. You are ${c.progressPct}% through.${next}` };
  if (c.progressPct === 0) return { title, body: `A few minutes a day is enough to finish it.${next}` };
  return { title, body: `You are ${c.progressPct}% through.${next}` };
}

export function courseStepWords(title: string, step: number): { title: string; body: string } {
  if (step >= 75) return { title: `Well done: ${title}`, body: 'You are three quarters through. The finish is close.' };
  if (step >= 50) return { title: `Well done: ${title}`, body: 'You are halfway through. Keep going.' };
  return { title: `Well done: ${title}`, body: 'You have finished a quarter of the course.' };
}

export const streakWords = (days: number): { title: string; body: string } => ({
  title: `Well done: ${days} working days in a row`,
  body: `You met your daily learning goal ${days} working days in a row.`,
});

import { daysBetween, isWorkingDay, minutesOf, shiftDay, zonedClock, zonedInstant } from '../../lib/working-days';
import { decideDelivery, isQuiet, quietSpecFor, type DeliveryContext, type PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { CreateNotificationData } from '../notifications/notification-repository';
import { COURSE_STEPS, courseStepWords, enoughOn, highestStep, learnedOn, pickCourse, reminderDue, reminderWords, streakOf, streakWords, STREAK_STEPS } from './learning-rules';
import type { PersonCourses } from './learning-courses';
import { effective, NO_PREFS, type LearningStore } from './prisma-learning-store';

/**
 * Learning reminders and well-done messages (owner, 26 Dec 2026), every 15 minutes on one instance. At most ONE a person
 * a day, claimed before it is sent. Nothing is ever held for later: when a notice may not go at this moment (a day off,
 * quiet hours, Pause, the kind turned off) nothing is made. A well-done message found later — the next working morning —
 * still goes; a reminder whose time has passed doesn't. The first run only remembers the day and the milestones passed.
 */
export const LEARNING_REMINDER = 'LEARNING_REMINDER';
export const LEARNING_WELL_DONE = 'LEARNING_WELL_DONE';
export const LESSON_ENTITY = 'training-lesson';
export const lessonEntityId = (courseId: string, lessonId: string) => `${courseId}:${lessonId}`;

/** A reminder goes within this long of its time, else not that day. */
export const REMINDER_WINDOW_MINUTES = 120;
const LOOK_BACK_DAYS = 120;

/** May a learning notice go to this person now? */
export function mayTellNow(type: string, ctx: DeliveryContext, prefs: PersonDeliveryPrefs): boolean {
  const { day } = zonedClock(ctx.now, ctx.companyZone);
  if (!isWorkingDay(day, ctx.calendar)) return false;
  if (isQuiet(ctx.now, quietSpecFor(prefs, ctx))) return false;
  if (prefs.pauseUntil && new Date(prefs.pauseUntil).getTime() > ctx.now.getTime()) return false;
  return decideDelivery(type, prefs, ctx).bell;
}

export interface LearningSweepDeps {
  store: Pick<LearningStore, 'settings' | 'since' | 'setSince' | 'people' | 'days' | 'milestones' | 'recordMilestones' | 'dueNotices' | 'claimNotice' | 'reminded'>;
  /** Everyone with an unfinished course the goal is about. */
  unfinished(): Promise<Map<string, PersonCourses>>;
  person(userId: string, now: Date): Promise<{ ctx: DeliveryContext; prefs: PersonDeliveryPrefs; weekStart: number }>;
  notify(n: CreateNotificationData): Promise<unknown>;
  zone: string;
  now(): Date;
  stopping?(): boolean;
  logger?: { error(msg: string, ctx?: Record<string, unknown>): void; info?(msg: string, ctx?: Record<string, unknown>): void };
}

type Milestone = { scope: string; step: number; words: { title: string; body: string }; course: { courseId: string; lessonId: string | null } | null };

export function createLearningSweep(d: LearningSweepDeps) {
  async function run(): Promise<{ reminders: number; wellDone: number; recordedOnly: boolean }> {
    const none = { reminders: 0, wellDone: 0, recordedOnly: false };
    const settings = await d.store.settings();
    if (!settings.on) return none;
    const now = d.now();
    const { day: today, minutes } = zonedClock(now, d.zone);
    const since = await d.store.since();
    const all = await d.unfinished();
    const ids = [...all.keys()];

    if (!since) {
      const rows = [...all].flatMap(([userId, p]) => p.courses.filter((c) => c.status === 'IN_PROGRESS').flatMap((c) => COURSE_STEPS.filter((s) => c.progressPct >= s).map((step) => ({ userId, scope: c.courseId, step, state: 'RECORDED' as const }))));
      await d.store.recordMilestones(rows);
      await d.store.setSince(today);
      d.logger?.info?.('learning reminders started (first run records only)', { people: ids.length, milestones: rows.length });
      return { ...none, recordedOnly: true };
    }
    if (ids.length === 0) return none;

    const [rows, days, told, due] = await Promise.all([d.store.people(ids), d.store.days(ids, shiftDay(today, -LOOK_BACK_DAYS)), d.store.milestones(ids), d.store.dueNotices(ids, zonedInstant(today, '00:00', d.zone))]);
    let reminders = 0;
    let wellDone = 0;
    for (const [userId, mine] of all) {
      if (d.stopping?.()) break;
      try {
        const row = rows.get(userId) ?? { userId, ...NO_PREFS, lastReminderDay: null, unanswered: 0, lastNoticeDay: null };
        // A due-soon or overdue notice goes today: that is today's word about training.
        if (due.has(userId) || mine.courses.some((c) => c.dueDay === today)) continue;
        const myDays = days.get(userId) ?? new Map();
        const heard = mine.courses.filter((c) => !row.mutedCourses.includes(c.courseId));
        const { ctx, prefs, weekStart } = await d.person(userId, now);

        // ── Well done ──
        const fresh: Milestone[] = [];
        for (const c of heard) {
          if (c.status !== 'IN_PROGRESS') continue;
          const step = highestStep(COURSE_STEPS, c.progressPct);
          if (step && !told.has(`${userId}|${c.courseId}|${step}`)) fresh.push({ scope: c.courseId, step, words: courseStepWords(c.title, step), course: { courseId: c.courseId, lessonId: c.next?.lessonId ?? null } });
        }
        const streak = streakOf(myDays, today, ctx.calendar);
        const run = highestStep(STREAK_STEPS, streak.length);
        if (run && streak.firstDay && !told.has(`${userId}|streak:${streak.firstDay}|${run}`)) fresh.push({ scope: `streak:${streak.firstDay}`, step: run, words: streakWords(run), course: null });
        if (fresh.length && (!row.wellDone || mayTellNow(LEARNING_WELL_DONE, ctx, prefs))) {
          const first = fresh[0]!;
          const send = row.wellDone && row.lastNoticeDay !== today && (await d.store.claimNotice(userId, today, row.lastNoticeDay));
          // Every step up to the one reached is remembered, so a lower one never comes after it.
          await d.store.recordMilestones(
            fresh.flatMap((m) => (m.scope.startsWith('streak:') ? STREAK_STEPS : COURSE_STEPS).filter((s) => s <= m.step).map((step) => ({ userId, scope: m.scope, step, state: send && m === first && step === m.step ? ('SENT' as const) : ('DROPPED' as const) }))),
          );
          if (send) {
            const to = first.course;
            await d.notify({ userId, type: LEARNING_WELL_DONE, ...first.words, entityType: to?.lessonId ? LESSON_ENTITY : 'training-my', entityId: to?.lessonId ? lessonEntityId(to.courseId, to.lessonId) : null });
            wellDone++;
            continue;
          }
        }

        // ── A reminder ──
        if (row.lastNoticeDay === today || mine.courses.some((c) => c.overdue)) continue;
        const eff = effective(row, settings);
        const at = minutesOf(eff.remindAt);
        if (minutes < at || minutes >= at + REMINDER_WINDOW_MINUTES) continue;
        const course = pickCourse(heard);
        if (!course) continue;
        const learned = [...myDays.values()].filter(learnedOn).map((x) => x.day).sort();
        const lastLearnedDay = learned[learned.length - 1] ?? null;
        const todays = myDays.get(today);
        const facts = {
          frequency: eff.frequency,
          today,
          sinceDay: mine.sinceDay > since ? mine.sinceDay : since,
          lastLearnedDay,
          lastReminderDay: row.lastReminderDay,
          unanswered: row.unanswered,
          enoughToday: enoughOn(todays ? { ...todays, goalMinutes: eff.goalMinutes } : undefined),
          weekStart,
        };
        if (!reminderDue(facts, ctx.calendar) || !mayTellNow(LEARNING_REMINDER, ctx, prefs)) continue;
        if (!(await d.store.claimNotice(userId, today, row.lastNoticeDay))) continue;
        const answered = !row.lastReminderDay || (lastLearnedDay !== null && lastLearnedDay >= row.lastReminderDay) || facts.sinceDay >= row.lastReminderDay;
        await d.store.reminded(userId, today, answered ? 1 : row.unanswered + 1);
        const weekFrom = shiftDay(today, -7);
        const weekMinutes = Math.floor([...myDays.values()].filter((x) => x.day >= weekFrom && x.day < today).reduce((n, x) => n + x.seconds, 0) / 60);
        const words = reminderWords(course, { frequency: eff.frequency, daysAway: lastLearnedDay ? daysBetween(lastLearnedDay, today) : null, weekMinutes });
        await d.notify({ userId, type: LEARNING_REMINDER, ...words, entityType: course.next ? LESSON_ENTITY : 'training-course', entityId: course.next ? lessonEntityId(course.courseId, course.next.lessonId) : course.courseId });
        reminders++;
      } catch (err) {
        d.logger?.error('learning reminders: one person failed', { err: String((err as Error)?.message ?? err), userId });
      }
    }
    if (reminders || wellDone) d.logger?.info?.('Learning reminders sent', { reminders, wellDone });
    return { reminders, wellDone, recordedOnly: false };
  }
  return { run };
}

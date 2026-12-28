import { z } from 'zod';
import { HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { zonedDayKey } from '../../lib/due-date';
import { daysBetween, isWorkingDay, nextWorkingDay, shiftDay, weekdayOf, zonedInstant } from '../../lib/working-days';
import { isQuiet, quietSpecFor, type DeliveryContext, type PersonDeliveryPrefs } from '../notify-policy/delivery';
import { canLearn, reportScope } from '../training/training-access';
import { courseFacts, forbidden, type TrainingContext } from '../training/training-context';
import type { PersonRecord } from '../training/prisma-training-store';
import { personInReportScope, personMatches } from '../training/training-report-service';
import { unfinishedCourses } from './learning-courses';
import { FREQUENCIES, goalMet, learnedOn, streakOf, MAX_REPORT_SECONDS, type Frequency, type LearningDay, type LearningSettings } from './learning-rules';
import { effective, type LearningStore } from './prisma-learning-store';

/** A person's learning goal, time and reminders, the site's defaults, and the learning-time report. Staff only. */

export interface LearningView {
  on: boolean;
  /** Counted from this day (the release). */
  since: string | null;
  goalMinutes: number | null;
  frequency: Frequency;
  remindAt: string;
  wellDone: boolean;
  own: { goalMinutes: number | null; goalOff: boolean; frequency: Frequency | null; remindAt: string | null };
  defaults: Omit<LearningSettings, 'on'>;
  /** The reminder time is in the person's quiet hours: a reminder would never go. */
  timeIsQuiet: boolean;
  today: { seconds: number; met: boolean };
  /** This week, day by day. */
  week: { day: string; seconds: number; met: boolean; learned: boolean; working: boolean }[];
  streak: number;
  /** The unfinished courses the goal and the reminders are about. */
  courses: { id: string; title: string; muted: boolean }[];
}

export interface LearningTimeRow {
  userId: string;
  name: string;
  seconds: number;
  daysLearned: number;
  goalDays: number;
  lastLearnedDay: string | null;
}
export interface LearningTimeReport {
  from: string;
  to: string;
  since: string | null;
  scope: 'ALL' | 'COMPANIES' | 'TEAM';
  rows: LearningTimeRow[];
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 10:00.');
const goal = z.union([z.literal(10), z.literal(15), z.literal(20)]);
const prefsBody = z
  .object({ goalMinutes: goal.nullable(), goalOff: z.boolean(), frequency: z.enum(FREQUENCIES).nullable(), remindAt: time.nullable(), wellDone: z.boolean() })
  .partial()
  .strict();
const settingsBody = z.object({ on: z.boolean(), goalMinutes: goal, frequency: z.enum(FREQUENCIES), remindAt: time }).partial().strict();
const timeBody = z.object({ seconds: z.number().int().min(0).max(86_400) }).strict();
const dayKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a day like 2026-11-30.')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s, 'That day doesn’t exist.');
const blank = (v: unknown) => (v === '' || v === null ? undefined : v);
const filterId = z.preprocess(blank, z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional());
const reportQuery = z.object({ from: z.preprocess(blank, dayKey.optional()), to: z.preprocess(blank, dayKey.optional()), companyId: filterId, departmentId: filterId, userId: filterId });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const STREAK_DAYS = 400;

export interface LearningServiceDeps {
  ctx: TrainingContext;
  store: LearningStore;
  person(userId: string, now: Date): Promise<{ ctx: DeliveryContext; prefs: PersonDeliveryPrefs; weekStart: number }>;
  audit?(e: { userId: string; ip: string | null; action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }): Promise<void>;
}

export function createLearningService({ ctx, store, person, audit }: LearningServiceDeps) {
  const { prisma } = ctx;
  const today = () => zonedDayKey(ctx.clock(), ctx.timeZone);

  async function staff(userId: string): Promise<PersonRecord> {
    const p = await ctx.person(userId);
    if (!p || !p.active || p.client) throw new HttpError('Learning goals are for staff.', 'FORBIDDEN', 403);
    return p;
  }

  async function quietAt(userId: string, at: string): Promise<boolean> {
    const { ctx: c, prefs } = await person(userId, ctx.clock());
    return isQuiet(zonedInstant(nextWorkingDay(today(), c.calendar, { after: true }), at, ctx.timeZone), quietSpecFor(prefs, c));
  }

  async function view(userId: string): Promise<LearningView> {
    await staff(userId);
    const day = today();
    const [settings, since, row, days, mine, { ctx: c, weekStart }] = await Promise.all([
      store.settings(),
      store.since(),
      store.person(userId),
      store.days([userId], shiftDay(day, -STREAK_DAYS)),
      unfinishedCourses(ctx, store.courseSeconds, userId),
      person(userId, ctx.clock()),
    ]);
    const eff = effective(row, settings);
    const byDay = days.get(userId) ?? new Map<string, LearningDay>();
    const seen = byDay.get(day);
    const t = { day, lessons: 0, seconds: 0, ...seen, goalMinutes: eff.goalMinutes };
    const first = shiftDay(day, -((weekdayOf(day) - weekStart + 7) % 7));
    return {
      on: settings.on,
      since,
      ...eff,
      wellDone: row.wellDone,
      own: { goalMinutes: row.goalMinutes, goalOff: row.goalOff, frequency: row.frequency, remindAt: row.remindAt },
      defaults: { goalMinutes: settings.goalMinutes, frequency: settings.frequency, remindAt: settings.remindAt },
      timeIsQuiet: await quietAt(userId, eff.remindAt),
      today: { seconds: t.seconds, met: goalMet(t) },
      week: Array.from({ length: 7 }, (_, i) => shiftDay(first, i)).map((k) => {
        const d = k === day ? t : byDay.get(k);
        return { day: k, seconds: d?.seconds ?? 0, met: goalMet(d), learned: learnedOn(d), working: isWorkingDay(k, c.calendar) };
      }),
      streak: eff.goalMinutes === null ? 0 : streakOf(new Map(byDay).set(day, t), day, c.calendar).length,
      courses: (mine.get(userId)?.courses ?? []).map((x) => ({ id: x.courseId, title: x.title, muted: row.mutedCourses.includes(x.courseId) })),
    };
  }

  /** Everyone's learning time in a period, for the people the reader's Learning Hub reports cover (staff only). */
  async function timeReport(viewerId: string, raw: unknown): Promise<LearningTimeReport> {
    const viewer = await ctx.person(viewerId);
    const scope = viewer?.active ? reportScope(viewer) : null;
    if (!viewer || !scope) throw forbidden('Only Training managers, administrators and project managers can see Learning Hub reports.');
    const q = reportQuery.parse(raw ?? {});
    const to = q.to ?? (q.from && q.from > today() ? q.from : today());
    const from = q.from ?? shiftDay(to, -29);
    if (to < from) throw new ValidationError('The period’s first day must be before its last day.', { field: 'from' });
    if (daysBetween(from, to) > 366) throw new ValidationError('Choose a period of a year or less.', { field: 'to' });
    const people = [...(await ctx.people()).values()].filter((p) => p.active && !p.client && personInReportScope(scope, viewer, p) && personMatches(scope, viewer, p, q));
    const ids = people.map((p) => p.id);
    const [since, days, lessons, enrolled] = await Promise.all([
      store.since(),
      store.reportDays(ids, from, to),
      store.lessonDays(ids, from),
      prisma.trainingEnrolment.findMany({ where: { withdrawnAt: null, completedAt: null }, select: { userId: true }, distinct: ['userId'] }),
    ]);
    const open = new Set(enrolled.map((e) => e.userId));
    const rows: LearningTimeRow[] = [];
    const mine = new Map<string, typeof days>();
    for (const d of days) mine.set(d.userId, [...(mine.get(d.userId) ?? []), d]);
    for (const p of people) {
      const list = mine.get(p.id) ?? [];
      const learned = new Set([...list.filter((d) => learnedOn({ seconds: d.seconds, lessons: 0 })).map((d) => d.day), ...[...(lessons.get(p.id)?.keys() ?? [])].filter((d) => d <= to)]);
      if (!learned.size && !list.length && !open.has(p.id)) continue;
      rows.push({
        userId: p.id,
        name: p.name,
        seconds: list.reduce((n, d) => n + d.seconds, 0),
        daysLearned: learned.size,
        goalDays: list.filter((d) => goalMet(d)).length,
        lastLearnedDay: [...learned].sort().pop() ?? null,
      });
    }
    rows.sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name, 'en') || a.userId.localeCompare(b.userId));
    return { from, to, since, scope, rows };
  }

  return {
    view,
    async savePrefs(userId: string, body: unknown): Promise<LearningView> {
      await staff(userId);
      const input = prefsBody.parse(body ?? {});
      if (input.remindAt && (await quietAt(userId, input.remindAt))) throw new ValidationError('That time is in your quiet hours. Choose another time.', { field: 'remindAt' });
      const { goalMinutes, goalOff, frequency, remindAt, wellDone, mutedCourses } = await store.person(userId);
      const next = { goalMinutes, goalOff, frequency, remindAt, wellDone, mutedCourses, ...input };
      await store.savePrefs(userId, next);
      await store.setTodaysGoal(userId, today(), effective(next, await store.settings()).goalMinutes);
      return view(userId);
    },
    async muteCourse(userId: string, courseId: unknown, body: unknown): Promise<LearningView> {
      await staff(userId);
      const { muted } = z.object({ muted: z.boolean() }).strict().parse(body ?? {});
      if (typeof courseId !== 'string' || !ID.test(courseId) || !(await prisma.trainingCourse.count({ where: { id: courseId } }))) throw new NotFoundError('Course not found.');
      const { goalMinutes, goalOff, frequency, remindAt, wellDone, mutedCourses } = await store.person(userId);
      const rest = mutedCourses.filter((x) => x !== courseId);
      await store.savePrefs(userId, { goalMinutes, goalOff, frequency, remindAt, wellDone, mutedCourses: muted ? [...rest, courseId].slice(-200) : rest });
      return view(userId);
    },
    /** The lesson page's report: seconds it was open, visible and in use since its last one. */
    async addTime(userId: string, lessonId: unknown, body: unknown): Promise<{ seconds: number; met: boolean }> {
      const p = await staff(userId);
      const { seconds } = timeBody.parse(body ?? {});
      if (typeof lessonId !== 'string' || !ID.test(lessonId)) throw new NotFoundError('Lesson not found.');
      const lesson = await prisma.trainingLesson.findUnique({ where: { id: lessonId }, select: { kind: true, minutes: true, course: { select: { id: true, audience: true, moduleKey: true, roleKeys: true, companyIds: true, status: true } } } });
      if (!lesson || lesson.course.status !== 'PUBLISHED' || !canLearn(courseFacts(lesson.course), p)) throw new NotFoundError('Lesson not found.');
      const settings = await store.settings();
      const { goalMinutes } = effective(await store.person(userId), settings);
      const cap = lesson.kind === 'DOCUMENT' ? Math.max(MAX_REPORT_SECONDS, lesson.minutes * 60) : MAX_REPORT_SECONDS;
      if (settings.on) await store.addTime({ userId, courseId: lesson.course.id, reported: seconds, cap, now: ctx.clock(), goalMinutes });
      const day = today();
      const now = (await store.days([userId], day)).get(userId)?.get(day);
      return { seconds: now?.seconds ?? 0, met: goalMet(now) };
    },
    async settings(userId: string): Promise<LearningSettings> {
      if (!(await staff(userId)).admin) throw forbidden('Only administrators can do this.');
      return store.settings();
    },
    async saveSettings(userId: string, body: unknown, ip: string | null): Promise<LearningSettings> {
      if (!(await staff(userId)).admin) throw forbidden('Only administrators can do this.');
      const before = await store.settings();
      const next = { ...before, ...settingsBody.parse(body ?? {}) };
      await store.saveSettings(next);
      if (next.on && !before.on) await store.restart();
      await audit?.({ userId, ip, action: 'training.learning.update', entityId: null, oldValue: before, newValue: next });
      return next;
    },
    timeReport,
  };
}
export type LearningService = ReturnType<typeof createLearningService>;

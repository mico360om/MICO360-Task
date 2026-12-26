import type { PrismaClient } from '@prisma/client';
import { zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { creditSeconds, DEFAULT_SETTINGS, FREQUENCIES, GOAL_CHOICES, type Frequency, type GoalMinutes, type LearningDay, type LearningSettings } from './learning-rules';

/** Learning goals and reminders on the database: `learning_*` (prisma/schema.prisma) and two system settings. */

export const SETTINGS_KEY = 'training.learning';
/** The day the feature first ran on this site: days away count from it, minutes exist from it. */
export const SINCE_KEY = 'training.learningSince';
/** The day the reminders last started: the first run, or the first one after they were turned on again. */
export const STARTED_KEY = 'training.learningStarted';

export interface LearningPrefs {
  /** null: the site's default. */
  goalMinutes: GoalMinutes | null;
  goalOff: boolean;
  frequency: Frequency | null;
  remindAt: string | null;
  wellDone: boolean;
  mutedCourses: string[];
}
export interface PersonRow extends LearningPrefs {
  userId: string;
  lastReminderDay: string | null;
  unanswered: number;
  lastNoticeDay: string | null;
}

export const NO_PREFS: LearningPrefs = { goalMinutes: null, goalOff: false, frequency: null, remindAt: null, wellDone: true, mutedCourses: [] };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const goalOf = (v: unknown): GoalMinutes | null => ((GOAL_CHOICES as readonly unknown[]).includes(v) ? (v as GoalMinutes) : null);
const frequencyOf = (v: unknown): Frequency | null => ((FREQUENCIES as readonly unknown[]).includes(v) ? (v as Frequency) : null);
const timeOf = (v: unknown): string | null => (typeof v === 'string' && TIME.test(v) ? v : null);

export function normalizeSettings(raw: unknown): LearningSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    on: r.on !== false,
    goalMinutes: goalOf(r.goalMinutes) ?? DEFAULT_SETTINGS.goalMinutes,
    frequency: frequencyOf(r.frequency) ?? DEFAULT_SETTINGS.frequency,
    remindAt: timeOf(r.remindAt) ?? DEFAULT_SETTINGS.remindAt,
  };
}

/** What is in force for a person: their own choice, else the site's. */
export const effective = (p: LearningPrefs, s: LearningSettings) => ({
  goalMinutes: p.goalOff ? null : (p.goalMinutes ?? s.goalMinutes),
  frequency: p.frequency ?? s.frequency,
  remindAt: p.remindAt ?? s.remindAt,
});

function chunks<T>(list: readonly T[], size = 300): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function createPrismaLearningStore(prisma: PrismaClient, timeZone: string) {
  type Row = { userId: string; goalMinutes: number | null; goalOff: boolean; frequency: string | null; remindAt: string | null; wellDone: boolean; mutedCourses: unknown; lastReminderDay: string | null; unanswered: number; lastNoticeDay: string | null };
  const person = (r: Row): PersonRow => ({
    userId: r.userId,
    goalMinutes: goalOf(r.goalMinutes),
    goalOff: r.goalOff,
    frequency: frequencyOf(r.frequency),
    remindAt: timeOf(r.remindAt),
    wellDone: r.wellDone,
    mutedCourses: Array.isArray(r.mutedCourses) ? r.mutedCourses.filter((x): x is string => typeof x === 'string') : [],
    lastReminderDay: r.lastReminderDay,
    unanswered: r.unanswered,
    lastNoticeDay: r.lastNoticeDay,
  });
  const ensure = (userId: string) => prisma.learningPerson.createMany({ data: [{ userId }], skipDuplicates: true });

  /** Finished lessons per person and day since `from` (site days). */
  async function lessonDays(userIds: readonly string[], from: string): Promise<Map<string, Map<string, number>>> {
    const out = new Map<string, Map<string, number>>();
    for (const part of chunks(userIds)) {
      const rows = await prisma.trainingProgress.findMany({ where: { userId: { in: part }, doneAt: { gte: zonedStartOfDay(from, timeZone) } }, select: { userId: true, doneAt: true } });
      for (const r of rows) {
        const day = zonedDayKey(r.doneAt!, timeZone);
        const mine = out.get(r.userId) ?? new Map<string, number>();
        mine.set(day, (mine.get(day) ?? 0) + 1);
        out.set(r.userId, mine);
      }
    }
    return out;
  }

  return {
    async settings(): Promise<LearningSettings> {
      return normalizeSettings((await prisma.systemSetting.findUnique({ where: { key: SETTINGS_KEY } }))?.value);
    },
    async saveSettings(s: LearningSettings): Promise<void> {
      await prisma.systemSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: { ...s } }, update: { value: { ...s } } });
    },
    async since(): Promise<string | null> {
      const v = (await prisma.systemSetting.findUnique({ where: { key: SINCE_KEY } }))?.value;
      return typeof v === 'string' ? v : null;
    },
    async started(): Promise<string | null> {
      const v = (await prisma.systemSetting.findUnique({ where: { key: STARTED_KEY } }))?.value;
      return typeof v === 'string' ? v : null;
    },
    async start(day: string): Promise<void> {
      await prisma.systemSetting.createMany({ data: [SINCE_KEY, STARTED_KEY].map((key) => ({ key, value: day })), skipDuplicates: true });
    },
    /** Turned on again: the next run only remembers, like the very first one (nobody gets a burst). */
    async restart(): Promise<void> {
      await prisma.systemSetting.deleteMany({ where: { key: STARTED_KEY } });
    },
    /** The reminder times people chose for themselves. */
    async remindTimes(): Promise<string[]> {
      return (await prisma.learningPerson.findMany({ where: { remindAt: { not: null } }, select: { remindAt: true }, distinct: ['remindAt'] })).map((r) => timeOf(r.remindAt)).filter((x): x is string => x !== null);
    },
    async person(userId: string): Promise<PersonRow> {
      const r = await prisma.learningPerson.findUnique({ where: { userId } });
      return r ? person(r) : { userId, ...NO_PREFS, lastReminderDay: null, unanswered: 0, lastNoticeDay: null };
    },
    async people(userIds: readonly string[]): Promise<Map<string, PersonRow>> {
      const out = new Map<string, PersonRow>();
      for (const part of chunks(userIds)) for (const r of await prisma.learningPerson.findMany({ where: { userId: { in: part } } })) out.set(r.userId, person(r));
      return out;
    },
    async savePrefs(userId: string, p: LearningPrefs): Promise<void> {
      await ensure(userId);
      await prisma.learningPerson.updateMany({ where: { userId }, data: { ...p } });
    },
    /** Learning days since `from`, a finished lesson counted too, by person and day. */
    async days(userIds: readonly string[], from: string): Promise<Map<string, Map<string, LearningDay>>> {
      const out = new Map<string, Map<string, LearningDay>>();
      const mine = (id: string) => {
        let m = out.get(id);
        if (!m) out.set(id, (m = new Map()));
        return m;
      };
      for (const part of chunks(userIds)) {
        for (const r of await prisma.learningDay.findMany({ where: { userId: { in: part }, day: { gte: from } } })) mine(r.userId).set(r.day, { day: r.day, seconds: r.seconds, goalMinutes: r.goalMinutes, lessons: 0 });
      }
      for (const [id, byDay] of await lessonDays(userIds, from)) {
        for (const [day, lessons] of byDay) {
          const d = mine(id).get(day);
          if (d) d.lessons = lessons;
          else mine(id).set(day, { day, seconds: 0, goalMinutes: null, lessons });
        }
      }
      return out;
    },
    /** All the seconds a person learned in each course: `userId|courseId`. */
    async courseSeconds(userIds: readonly string[]): Promise<Map<string, number>> {
      const out = new Map<string, number>();
      for (const part of chunks(userIds)) {
        const rows = await prisma.learningCourseDay.groupBy({ by: ['userId', 'courseId'], where: { userId: { in: part } }, _sum: { seconds: true } });
        for (const r of rows) out.set(`${r.userId}|${r.courseId}`, r._sum.seconds ?? 0);
      }
      return out;
    },
    /** Adds a report's seconds to today (and the course's today); the seconds really added. */
    async addTime(i: { userId: string; courseId: string; reported: number; cap: number; now: Date; goalMinutes: number | null }): Promise<number> {
      const { userId, courseId, now } = i;
      await ensure(userId);
      const last = (await prisma.learningPerson.findUnique({ where: { userId }, select: { lastBeatAt: true } }))?.lastBeatAt ?? null;
      const seconds = creditSeconds(i.reported, last, now, i.cap);
      if (seconds <= 0) return 0;
      // Whoever moves the last report's time first has these seconds; the other tab's report adds nothing.
      const claimed = await prisma.learningPerson.updateMany({ where: { userId, lastBeatAt: last }, data: { lastBeatAt: now } });
      if (claimed.count !== 1) return 0;
      const day = zonedDayKey(now, timeZone);
      const add = { seconds: { increment: seconds } };
      if ((await prisma.learningDay.updateMany({ where: { userId, day }, data: { ...add, goalMinutes: i.goalMinutes } })).count === 0) {
        if ((await prisma.learningDay.createMany({ data: [{ userId, day, seconds, goalMinutes: i.goalMinutes }], skipDuplicates: true })).count === 0) await prisma.learningDay.updateMany({ where: { userId, day }, data: add });
      }
      if ((await prisma.learningCourseDay.updateMany({ where: { userId, courseId, day }, data: add })).count === 0) {
        if ((await prisma.learningCourseDay.createMany({ data: [{ userId, courseId, day, seconds }], skipDuplicates: true })).count === 0) await prisma.learningCourseDay.updateMany({ where: { userId, courseId, day }, data: add });
      }
      return seconds;
    },
    /** The goal changed: today is judged by the new one (past days keep theirs). */
    async setTodaysGoal(userId: string, day: string, goalMinutes: number | null): Promise<void> {
      await prisma.learningDay.updateMany({ where: { userId, day }, data: { goalMinutes } });
    },

    // ── The reminders ──
    /** Claims today's one learning notice (false: already used, or another server has it). */
    async claimNotice(userId: string, day: string, last: string | null): Promise<boolean> {
      await ensure(userId);
      return (await prisma.learningPerson.updateMany({ where: { userId, lastNoticeDay: last }, data: { lastNoticeDay: day } })).count === 1;
    },
    async reminded(userId: string, day: string, unanswered: number): Promise<void> {
      await prisma.learningPerson.updateMany({ where: { userId }, data: { lastReminderDay: day, unanswered } });
    },
    async milestones(userIds: readonly string[]): Promise<Set<string>> {
      const out = new Set<string>();
      for (const part of chunks(userIds)) for (const r of await prisma.learningMilestone.findMany({ where: { userId: { in: part } }, select: { userId: true, scope: true, step: true } })) out.add(`${r.userId}|${r.scope}|${r.step}`);
      return out;
    },
    async recordMilestones(rows: { userId: string; scope: string; step: number; state: 'SENT' | 'DROPPED' | 'RECORDED' }[]): Promise<void> {
      for (const part of chunks(rows)) if (part.length) await prisma.learningMilestone.createMany({ data: part, skipDuplicates: true });
    },
    /** Who got a due-soon or overdue notice about their own training since `from`. */
    async dueNotices(userIds: readonly string[], from: Date): Promise<Set<string>> {
      const out = new Set<string>();
      for (const part of chunks(userIds)) {
        const rows = await prisma.notification.findMany({ where: { userId: { in: part }, createdAt: { gte: from }, type: { in: ['TRAINING_DUE_SOON', 'TRAINING_OVERDUE'] }, entityType: 'training-course' }, select: { userId: true } });
        for (const r of rows) out.add(r.userId);
      }
      return out;
    },

    // ── The report ──
    async reportDays(userIds: readonly string[], from: string, to: string) {
      const out: { userId: string; day: string; seconds: number; goalMinutes: number | null }[] = [];
      for (const part of chunks(userIds)) out.push(...(await prisma.learningDay.findMany({ where: { userId: { in: part }, day: { gte: from, lte: to } } })));
      return out;
    },
    lessonDays,
  };
}
export type LearningStore = ReturnType<typeof createPrismaLearningStore>;

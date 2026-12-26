import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testPrisma } from './test-prisma';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { shiftDayKey, todayKey } from '../../src/lib/due-date';
import { trainingContext } from '../../src/modules/training/training-context';
import { createTrainingFileStore } from '../../src/modules/training/training-files';
import { DEFAULT_POLICY } from '../../src/modules/notify-policy/policy';
import type { PersonDeliveryPrefs } from '../../src/modules/notify-policy/delivery';
import { createPrismaLearningStore, SETTINGS_KEY, SINCE_KEY, STARTED_KEY } from '../../src/modules/learning/prisma-learning-store';
import { createLearningService } from '../../src/modules/learning/learning-service';
import { createLearningSweep } from '../../src/modules/learning/learning-sweep';
import { unfinishedCourses } from '../../src/modules/learning/learning-courses';

// Learning goals and reminders (owner, 26 Dec 2026) on a real database: who is asked, time counted once, one notice a
// day, nothing in quiet hours or during Pause, milestones once ever, and who may see the minutes.
const prisma = testPrisma(process.env.TEST_DATABASE_URL!);
const TZ = 'Asia/Muscat';
const T0 = todayKey(TZ);
const at = (days: number, hhmm = '10:05', sec = '00') => new Date(`${shiftDayKey(T0, days)}T${hhmm}:${sec}+04:00`);
const CAL = { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] };
let clock = at(0);
let prefs: Partial<PersonDeliveryPrefs> = {};
type Notice = { userId: string; type: string; title: string; body: string | null; entityType?: string | null; entityId?: string | null };
const sent: Notice[] = [];

const ctx = trainingContext({ prisma, files: createTrainingFileStore(join(mkdtempSync(join(tmpdir(), 'lg-')), 'f')), timeZone: TZ, appUrl: 'http://localhost', now: () => clock, notify: async () => undefined, rules: async () => ({ calendar: CAL, step1Days: 3, step2Days: 5 }) });
const store = createPrismaLearningStore(prisma, TZ);
const person = async (_id: string, now: Date) => ({ ctx: { now, policy: DEFAULT_POLICY, calendar: CAL, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ }, prefs: { muted: [], ...prefs } as PersonDeliveryPrefs, weekStart: 0 });
const service = createLearningService({ ctx, store, person });
let looked = 0;
let works = true;
const unfinished = () => {
  looked++;
  return unfinishedCourses(ctx, store.courseSeconds);
};
const sweep = createLearningSweep({ store, unfinished, anyoneWorks: async () => works, person, notify: async (n) => sent.push(n as Notice), zone: TZ, now: () => clock });

let w: CompanyWorld;
let who: string;
const courseIds: string[] = [];
const mine = () => sent.filter((n) => n.userId === who);
const run = async (when: Date) => {
  clock = when;
  sent.length = 0;
  await sweep.run();
  return mine();
};

async function course(lessons = 4, kind = 'GUIDE'): Promise<{ id: string; lessons: string[] }> {
  const c = await prisma.trainingCourse.create({ data: { title: `Course ${w.tag}`, moduleKey: 'tasks', status: 'PUBLISHED', publishedAt: new Date(), lessons: { create: Array.from({ length: lessons }, (_, i) => ({ kind, title: `Part ${i + 1}`, position: i, minutes: 3 })) } }, include: { lessons: { orderBy: { position: 'asc' } } } });
  courseIds.push(c.id);
  return { id: c.id, lessons: c.lessons.map((l) => l.id) };
}
async function give(courseId: string, dueDay: string | null = null, got = at(-10)): Promise<void> {
  const a = await prisma.trainingAssignment.create({ data: { courseId, targetKind: 'USER', targetId: who, dueDay } });
  await prisma.trainingAssignee.create({ data: { assignmentId: a.id, userId: who, courseId, dueDay, assignedAt: got } });
  await prisma.trainingEnrolment.create({ data: { userId: who, courseId, createdAt: got } });
}
const finish = async (courseId: string, lessonId: string, doneAt: Date) => {
  await prisma.trainingProgress.create({ data: { userId: who, courseId, lessonId, doneAt } });
  await prisma.trainingEnrolment.updateMany({ where: { userId: who, courseId }, data: { startedAt: doneAt, lastActivityAt: doneAt } });
};

async function clear() {
  for (const t of [prisma.learningPerson, prisma.learningDay, prisma.learningCourseDay, prisma.learningMilestone] as unknown as { deleteMany(a: object): Promise<unknown> }[]) await t.deleteMany({ where: { userId: who } });
  await prisma.systemSetting.deleteMany({ where: { key: { in: [SETTINGS_KEY, SINCE_KEY, STARTED_KEY] } } });
  const where = { courseId: { in: courseIds } };
  await prisma.trainingProgress.deleteMany({ where });
  await prisma.trainingEnrolment.deleteMany({ where });
  await prisma.trainingAssignee.deleteMany({ where });
  await prisma.trainingAssignment.deleteMany({ where });
  await prisma.trainingCourse.deleteMany({ where: { id: { in: courseIds } } });
  courseIds.length = 0;
}

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  who = w.people.ana;
});
beforeEach(async () => {
  await clear();
  prefs = {};
  works = true;
  clock = at(0);
  sent.length = 0;
});
afterAll(async () => {
  await clear();
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('learning time', () => {
  it('two tabs reporting together count once; the day keeps its goal', async () => {
    const c = await course();
    clock = at(0, '10:00');
    await service.addTime(who, c.lessons[0], { seconds: 30 });
    clock = at(0, '10:00', '30');
    await Promise.all([1, 2, 3].map(() => service.addTime(who, c.lessons[0], { seconds: 30 })));
    expect((await prisma.learningDay.findMany({ where: { userId: who } })).map((d) => [d.seconds, d.goalMinutes])).toEqual([[60, 10]]);
    expect((await store.courseSeconds([who])).get(`${who}|${c.id}`)).toBe(60);
  });
  it('past midnight counts for the new day; a PDF lesson may add its own length', async () => {
    const c = await course(1, 'DOCUMENT');
    clock = at(0, '23:59');
    await service.addTime(who, c.lessons[0], { seconds: 600 });
    clock = at(1, '00:10');
    await service.addTime(who, c.lessons[0], { seconds: 600 });
    expect((await prisma.learningDay.findMany({ where: { userId: who }, orderBy: { day: 'asc' } })).map((d) => d.seconds)).toEqual([180, 180]);
  });
  it('goal reached is said; the goal off is never met; nothing is counted while the feature is off', async () => {
    const c = await course();
    await prisma.learningDay.create({ data: { userId: who, day: T0, seconds: 590, goalMinutes: 10 } });
    expect(await service.addTime(who, c.lessons[0], { seconds: 10 })).toEqual({ seconds: 600, met: true });
    expect((await service.savePrefs(who, { goalOff: true })).today.met).toBe(false);
    await store.saveSettings({ on: false, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' });
    clock = at(0, '11:00');
    expect((await service.addTime(who, c.lessons[0], { seconds: 30 })).seconds).toBe(600);
  });
});

describe('who is asked', () => {
  const asked = async () => (await unfinishedCourses(ctx, store.courseSeconds)).get(who)?.courses.map((c) => c.courseId) ?? [];
  it('opening a lesson of an optional course is not starting it; five minutes, or a lesson finished, is', async () => {
    const c = await course();
    await prisma.trainingEnrolment.create({ data: { userId: who, courseId: c.id, selfStarted: true, startedAt: new Date() } });
    expect(await asked()).toEqual([]);
    await prisma.learningCourseDay.create({ data: { userId: who, courseId: c.id, day: T0, seconds: 300 } });
    expect(await asked()).toEqual([c.id]);
    await prisma.learningCourseDay.deleteMany({ where: { userId: who } });
    await finish(c.id, c.lessons[0]!, clock);
    expect(await asked()).toEqual([c.id]);
  });
  it('an assigned course at once; not one finished or withdrawn', async () => {
    const c = await course(1);
    await give(c.id);
    expect(await asked()).toEqual([c.id]);
    await prisma.trainingEnrolment.updateMany({ where: { userId: who, courseId: c.id }, data: { withdrawnAt: new Date() } });
    expect(await asked()).toEqual([]);
    await prisma.trainingEnrolment.updateMany({ where: { userId: who, courseId: c.id }, data: { withdrawnAt: null, completedAt: new Date() } });
    expect(await asked()).toEqual([]);
  });
});

describe('the reminders', () => {
  it('the first run sends nothing; then one after two days away, once, straight to the next lesson', async () => {
    const c = await course();
    await give(c.id);
    expect(await run(at(0))).toEqual([]);
    expect(await store.since()).toBe(T0);
    expect(await run(at(2))).toEqual([]);
    expect(await run(at(3, '09:50'))).toEqual([]);
    const got = await run(at(3));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: 'LEARNING_REMINDER', entityType: 'training-lesson', entityId: `${c.id}:${c.lessons[0]}` });
    expect(await run(at(3, '10:20'))).toEqual([]);
    expect(await run(at(5))).toEqual([]);
    expect(await run(at(6))).toHaveLength(1);
  });
  it('never in quiet hours, during Pause, when turned off, muted, overdue or due today; and not made up later', async () => {
    const c = await course();
    await give(c.id);
    await store.start(shiftDayKey(T0, -10));
    prefs = { quietHours: { mode: 'custom', start: '09:00', end: '12:30', daysOff: false } };
    expect(await run(at(0))).toEqual([]);
    expect(await run(at(0, '12:40'))).toEqual([]);
    prefs = { pauseUntil: at(1).toISOString() };
    expect(await run(at(0))).toEqual([]);
    prefs = { channels: { learning: { bell: false } } };
    expect(await run(at(0))).toEqual([]);
    prefs = {};
    await service.muteCourse(who, c.id, { muted: true });
    expect(await run(at(0))).toEqual([]);
    await service.muteCourse(who, c.id, { muted: false });
    await prisma.trainingAssignee.updateMany({ where: { courseId: c.id }, data: { dueDay: shiftDayKey(T0, -1) } });
    expect(await run(at(0))).toEqual([]);
    await prisma.trainingAssignee.updateMany({ where: { courseId: c.id }, data: { dueDay: T0 } });
    expect(await run(at(0))).toEqual([]);
    await prisma.trainingAssignee.updateMany({ where: { courseId: c.id }, data: { dueDay: null } });
    await service.savePrefs(who, { frequency: 'OFF' });
    expect(await run(at(0))).toEqual([]);
    await service.savePrefs(who, { frequency: null });
    expect(await run(at(0))).toHaveLength(1);
  });
  it('days away count from the day a course was given, reviewed or retaken, not from an old opening', async () => {
    const c = await course();
    await store.start(shiftDayKey(T0, -30));
    await give(c.id, null, at(-20));
    await prisma.trainingAssignee.updateMany({ where: { courseId: c.id }, data: { assignedAt: at(0, '09:00') } });
    expect(await run(at(0))).toEqual([]);
    expect(await run(at(2))).toEqual([]);
    expect(await run(at(3))).toHaveLength(1);
    const muted = await course();
    await give(muted.id, null, at(-25));
    await service.muteCourse(who, muted.id, { muted: true });
    await prisma.learningPerson.updateMany({ where: { userId: who }, data: { lastNoticeDay: null, lastReminderDay: null, unanswered: 0 } });
    expect(await run(at(1))).toEqual([]);
  });
  it('at night and on a day nobody works it doesn’t read a thing, unless somebody chose that hour', async () => {
    const c = await course();
    await give(c.id);
    await store.start(shiftDayKey(T0, -10));
    looked = 0;
    await run(at(0, '03:00'));
    works = false;
    await run(at(0));
    expect(looked).toBe(0);
    works = true;
    prefs = { quietHours: { mode: 'off' } as never };
    await service.savePrefs(who, { remindAt: '23:00' });
    expect(await run(at(0, '23:10'))).toHaveLength(1);
  });
  it('turned off and on again: no burst; days away count from that day', async () => {
    const c = await course(4);
    await give(c.id);
    await store.start(shiftDayKey(T0, -30));
    clock = at(0);
    await service.saveSettings(w.people.admin, { on: false }, null);
    await finish(c.id, c.lessons[0]!, at(-8));
    await service.saveSettings(w.people.admin, { on: true }, null);
    expect(await run(at(0))).toEqual([]);
    expect(await run(at(1))).toEqual([]);
    expect(await store.since()).toBe(shiftDayKey(T0, -30));
    expect(await run(at(3))).toHaveLength(1);
  });
  it('two servers at once send one', async () => {
    const c = await course();
    await give(c.id);
    await store.start(shiftDayKey(T0, -10));
    clock = at(0);
    await Promise.all([sweep.run(), sweep.run()]);
    expect(mine()).toHaveLength(1);
  });
});

describe('well done', () => {
  it('only the highest step, once ever, and never with a reminder the same day', async () => {
    const c = await course(4);
    await give(c.id);
    await store.start(shiftDayKey(T0, -10));
    await finish(c.id, c.lessons[0]!, at(-1));
    await finish(c.id, c.lessons[1]!, at(-1));
    expect(await run(at(0, '07:00'))).toEqual([]);
    const got = await run(at(0, '08:10'));
    expect(got.map((n) => n.type)).toEqual(['LEARNING_WELL_DONE']);
    expect(got[0]!.body).toContain('halfway');
    expect(await run(at(0))).toEqual([]);
    expect((await prisma.learningMilestone.findMany({ where: { userId: who }, orderBy: { step: 'asc' } })).map((m) => [m.step, m.state])).toEqual([[25, 'DROPPED'], [50, 'SENT']]);
  });
  it('what was passed before the update is remembered without a message', async () => {
    const c = await course(4);
    await give(c.id);
    await finish(c.id, c.lessons[0]!, at(-1));
    await run(at(0));
    expect(await run(at(1))).toEqual([]);
  });
  it('five working days in a row', async () => {
    const c = await course(50);
    await give(c.id);
    await store.start(shiftDayKey(T0, -10));
    for (let i = 1; i <= 5; i++) await prisma.learningDay.create({ data: { userId: who, day: shiftDayKey(T0, -i), seconds: 600, goalMinutes: 10 } });
    const got = await run(at(0, '08:10'));
    expect(got.map((n) => n.title)).toEqual(['Well done: 5 working days in a row']);
    expect(await run(at(1, '08:10'))).toEqual([]);
  });
});

describe('a very long run', () => {
  it('doesn’t say "20 days in a row" every day, nor again when its first day becomes a holiday', async () => {
    const c = await course(50);
    await give(c.id, null, at(-200));
    await store.start(shiftDayKey(T0, -200));
    await store.savePrefs(who, { goalMinutes: null, goalOff: false, frequency: 'OFF', remindAt: null, wellDone: true, mutedCourses: [] });
    await prisma.learningDay.createMany({ data: Array.from({ length: 160 }, (_, i) => ({ userId: who, day: shiftDayKey(T0, -i), seconds: 700, goalMinutes: 10 })) });
    expect(await run(at(0, '08:10'))).toEqual([]);
    await prisma.learningDay.deleteMany({ where: { userId: who, day: { lt: shiftDayKey(T0, -20) } } });
    expect(await run(at(0, '08:10'))).toHaveLength(1);
    await prisma.learningMilestone.updateMany({ where: { userId: who, scope: { startsWith: 'streak:' } }, data: { scope: `streak:${shiftDayKey(T0, -19)}` } });
    await prisma.learningPerson.updateMany({ where: { userId: who }, data: { lastNoticeDay: null } });
    expect(await run(at(0, '08:40'))).toEqual([]);
  });
});

describe('settings and the report', () => {
  it('a time in quiet hours is refused; a person’s own choice wins; only administrators change the site’s', async () => {
    await expect(service.savePrefs(who, { remindAt: '20:00' })).rejects.toThrow(/quiet hours/);
    expect((await service.savePrefs(who, { goalMinutes: 20 })).goalMinutes).toBe(20);
    await expect(service.saveSettings(who, { goalMinutes: 15 }, null)).rejects.toThrow(/administrators/);
    await service.saveSettings(w.people.admin, { goalMinutes: 15 }, null);
    expect((await service.view(who)).goalMinutes).toBe(20);
    expect((await service.savePrefs(who, { goalMinutes: null })).goalMinutes).toBe(15);
  });
  it('administrators see everyone’s minutes; an ordinary person none', async () => {
    await prisma.learningDay.create({ data: { userId: who, day: T0, seconds: 660, goalMinutes: 10 } });
    const r = await service.timeReport(w.people.admin, {});
    expect(r.rows.find((x) => x.userId === who)).toMatchObject({ seconds: 660, daysLearned: 1, goalDays: 1, lastLearnedDay: T0 });
    await expect(service.timeReport(who, {})).rejects.toThrow(/Only Training managers/);
  });
});

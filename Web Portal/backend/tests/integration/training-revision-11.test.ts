import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { trainingContext } from '../../src/modules/training/training-context';
import { createTrainingFileStore } from '../../src/modules/training/training-files';
import { createTrainingSync } from '../../src/modules/training/training-sync';
import { createTrainingLearner } from '../../src/modules/training/training-learner';
import { createTrainingStarter, LAUNCHED_KEY, STARTER_LOADED_KEY, STARTER_REVISION_KEY, starterAssetsDir } from '../../src/modules/training/training-starter';
import { STARTER_COURSES, STARTER_REVISION, USER_TRAINING_KEY } from '../../src/modules/training/starter/starter-courses';
import * as rev11 from '../../src/modules/training/starter/starter-rev11';
import type { StarterCourse, StarterLesson } from '../../src/modules/training/starter/starter-types';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Revision 11 of the built-in courses (23 Dec 2026: a lesson for each of the 43 planned videos, eleven new modules,
// Reports for company Managers too) reaching a site that has revision 10, with the shipped words under this file's own
// keys: nobody loses progress or a certificate. Someone who finished stays finished with the same certificate while
// the new lessons and modules wait for them; every lesson that was there keeps its id (the Appreciations guide too, in
// its new module); and a company Manager, who had no Reports module, has it now.
const url = process.env.TEST_DATABASE_URL!;
const prisma = testPrisma(url);
const tag = randomBytes(3).toString('hex');
const K = { staff: `starter:test-${tag}-r11`, client: `starter:test-${tag}-r11-client` };
const RECORD_KEY = `training.oneCourse.test-${tag}-r11`;

const filesDir = join(mkdtempSync(join(tmpdir(), 'tr11-')), 'training-files');
const files = createTrainingFileStore(filesDir);
const ctx = trainingContext({
  prisma,
  files,
  timeZone: 'Asia/Muscat',
  appUrl: 'http://localhost:5173',
  notify: async () => {},
  rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, step1Days: 3, step2Days: 5 }),
});
const learner = createTrainingLearner(ctx, createTrainingSync(ctx), { oneCourseKey: RECORD_KEY });

/** The shipped courses under this file's keys (and short-course keys nobody has). */
const shipped = (): StarterCourse[] =>
  STARTER_COURSES.map((c) => ({
    ...c,
    key: c.key === USER_TRAINING_KEY ? K.staff : K.client,
    ...(c.modules ? { modules: c.modules.map((m) => ({ ...m, ...(m.from ? { from: `${m.from}-${tag}` } : {}) })) } : {}),
  }));

const NEW_GUIDES = new Set(Object.values(rev11).flat().flatMap((x) => ('kind' in x && x.kind === 'GUIDE' ? [x.title] : [])));
const NEW_PROMPTS = new Set(Object.values(rev11).flat().flatMap((x) => ('prompt' in x ? [x.prompt] : [])));
/** The twelve modules and thirteen videos revision 10 had. */
const MODULES_10 = ['module:getting-started', 'module:tasks', 'module:board', 'module:projects', 'module:calendar', 'module:meetings', 'module:rooms', 'module:chat', 'module:mico-ai', 'module:reports', 'module:admin', 'module:rooms-admin'];
const VIDEOS_10 = [
  'Video: Getting started',
  'Video: Tasks',
  'Video: Kanban board',
  'Video: Projects',
  'Video: Calendar',
  'Video: Meetings start to finish',
  'Video: Meeting rooms',
  'Video: Chat',
  'Video: MICO AI',
  'Video: Reports and KPIs',
  'Video: Admin setup',
  'Video: Meeting rooms for administrators',
  'Video: Client portal',
];

/**
 * The same courses as revision 10 had them: without revision 11's modules, video slots, guides and questions; Reports
 * for administrators only; the Appreciations guide still in Admin settings.
 */
function revision10(): StarterCourse[] {
  return shipped().map((c) => {
    const lessons: StarterLesson[] = [];
    for (const l of c.lessons) {
      const moved = l.kind === 'GUIDE' && l.title === 'Appreciations';
      if (l.module && !MODULES_10.includes(l.module) && !moved) continue;
      if (l.kind === 'VIDEO' && !VIDEOS_10.includes(l.title)) continue;
      if (l.kind === 'GUIDE' && NEW_GUIDES.has(l.title)) continue;
      const one: StarterLesson = l.kind === 'QUIZ' ? { ...l, quiz: { ...l.quiz, questions: l.quiz.questions.filter((q) => !NEW_PROMPTS.has(q.prompt)) } } : l.kind === 'VIDEO' ? { ...l, videoUrl: null } : l;
      lessons.push(moved ? { ...one, module: 'module:admin' } : one);
    }
    // The course's lessons run module by module.
    const order = (l: StarterLesson) => (l.module ? MODULES_10.indexOf(l.module) : 0);
    const sortedLessons = lessons.map((l, i) => ({ l, i })).sort((a, b) => order(a.l) - order(b.l) || a.i - b.i).map((x) => x.l);
    return {
      ...c,
      lessons: sortedLessons,
      ...(c.modules ? { modules: c.modules.filter((m) => MODULES_10.includes(m.key)).map((m) => (m.key === 'module:reports' ? { ...m, roleKeys: ['admins'] } : m)) } : {}),
    };
  });
}

const warnings: string[] = [];
const starter = (courses: StarterCourse[], revision: number) =>
  createTrainingStarter({ prisma, files, courses, assetsDir: starterAssetsDir(), revision, userTrainingKey: K.staff, logger: { info() {}, warn: (msg) => void warnings.push(msg) } });

let w: CompanyWorld;
const extraUsers: string[] = [];
async function newPerson(name: string, roleName: 'EMPLOYEE' | 'MANAGER') {
  const r = await prisma.role.upsert({ where: { name: roleName }, create: { name: roleName }, update: {} });
  const u = await prisma.user.create({
    data: {
      email: `${name}.${tag}@world.test`,
      username: `${name}_${tag}`,
      passwordHash: 'x',
      firstName: name.charAt(0).toUpperCase() + name.slice(1),
      lastName: tag,
      roles: { create: { roleId: r.id } },
      primaryCompanyId: w.companies.A,
      companies: { create: { companyId: w.companies.A } },
    },
  });
  extraUsers.push(u.id);
  return u.id;
}

const courseRow = (key: string) =>
  prisma.trainingCourse.findUniqueOrThrow({ where: { starterKey: key }, include: { modules: { orderBy: { position: 'asc' } }, lessons: { orderBy: { position: 'asc' } } } });
const settingKeys = [LAUNCHED_KEY, STARTER_LOADED_KEY, STARTER_REVISION_KEY, RECORD_KEY];

/** Does every lesson of the person's modules that is still open (guides read, videos watched, quizzes passed). */
async function finishEverything(userId: string, courseId: string) {
  const d = await learner.course(userId, 'staff', courseId);
  const kinds = new Map((await prisma.trainingLesson.findMany({ where: { courseId }, select: { id: true, kind: true } })).map((l) => [l.id, l.kind]));
  for (const l of d.lessons) {
    if (l.done) continue;
    if (kinds.get(l.id) !== 'QUIZ') await learner.complete(userId, 'staff', l.id);
    if (kinds.get(l.id) === 'QUIZ') {
      const paper = await learner.startAttempt(userId, 'staff', l.id);
      const options = await prisma.trainingOption.findMany({ where: { questionId: { in: paper.questions.map((q) => q.id) }, correct: true }, orderBy: { position: 'asc' } });
      const answers = Object.fromEntries(paper.questions.map((q) => [q.id, options.filter((o) => o.questionId === q.id).map((o) => o.id)]));
      const result = await learner.submit(userId, 'staff', paper.id, { answers });
      expect(result.passed, `quiz ${l.title}`).toBe(true);
    }
  }
}

beforeAll(async () => {
  w = await buildCompanyWorld(prisma, tag);
  await prisma.systemSetting.deleteMany({ where: { key: { in: settingKeys } } });
}, 120_000);

afterAll(async () => {
  const courseIds = (await prisma.trainingCourse.findMany({ where: { starterKey: { in: Object.values(K) } }, select: { id: true } })).map((c) => c.id);
  const users = [...Object.values(w.people), ...extraUsers];
  const where = { OR: [{ courseId: { in: courseIds } }, { userId: { in: users } }] };
  await prisma.systemSetting.deleteMany({ where: { key: { in: settingKeys } } });
  await prisma.trainingModuleDone.deleteMany({ where });
  await prisma.trainingAttempt.deleteMany({ where });
  await prisma.trainingProgress.deleteMany({ where });
  await prisma.trainingEnrolment.deleteMany({ where });
  await prisma.trainingCertificate.deleteMany({ where });
  await prisma.trainingFile.deleteMany({ where: { courseId: { in: courseIds } } });
  await prisma.trainingCourse.deleteMany({ where: { id: { in: courseIds } } });
  await prisma.notification.deleteMany({ where: { userId: { in: extraUsers } } });
  await prisma.user.deleteMany({ where: { id: { in: extraUsers } } });
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
  rmSync(filesDir, { recursive: true, force: true });
}, 120_000);

describe('the built-in courses, revision 10 → 11 (the Learning Hub video plan)', () => {
  it('the revision is 22 (revision 11, one more video lesson, changes of words, the pictures, the videos, the board import, then the five new guides and four video lessons, and their videos), and the revision-10 shape used here has the twelve modules and thirteen videos', () => {
    expect(STARTER_REVISION).toBe(22);
    const [staff, client] = revision10();
    expect(staff!.modules!.map((m) => m.key)).toEqual(MODULES_10);
    expect([...staff!.lessons, ...client!.lessons].filter((l) => l.kind === 'VIDEO').map((l) => l.title)).toEqual(VIDEOS_10);
    expect(staff!.lessons.filter((l) => l.module === 'module:admin').map((l) => l.title)).toContain('Appreciations');
  });

  it('someone who finished keeps the finish and the certificate; old lessons keep their ids; the new lessons and modules wait; a Manager gets Reports', { timeout: 300_000 }, async () => {
    expect(await starter(revision10(), 10).run()).toEqual({ loaded: 2, skipped: 0, already: false });
    expect(warnings).toEqual([]);
    const before = await courseRow(K.staff);
    expect(before.modules).toHaveLength(12);
    const idBefore = new Map(before.lessons.map((l) => [`${l.kind}:${l.title}`, l.id]));

    // An employee finishes everything they see and has the certificate. A company Manager has no Reports module.
    const eve = await newPerson('eve', 'EMPLOYEE');
    const max = await newPerson('max', 'MANAGER');
    await finishEverything(eve, before.id);
    const finished = await learner.course(eve, 'staff', before.id);
    expect(finished.mine).toMatchObject({ status: 'COMPLETED', progressPct: 100, certificate: { status: 'VALID' } });
    const modulesThen = finished.modules.map((m) => m.title);
    expect(modulesThen).toEqual(expect.arrayContaining(['Getting started', 'Tasks', 'Kanban board', 'Projects', 'Calendar', 'Meetings & minutes', 'Chat', 'MICO AI']));
    expect(modulesThen).not.toContain('Reports');
    const certsThen = await prisma.trainingCertificate.findMany({ where: { userId: eve, courseId: before.id } });
    expect(certsThen).toHaveLength(1);
    const enrolThen = await prisma.trainingEnrolment.findFirstOrThrow({ where: { userId: eve, courseId: before.id } });
    const progressThen = await prisma.trainingProgress.findMany({ where: { userId: eve, courseId: before.id }, orderBy: { id: 'asc' } });
    const attemptsThen = await prisma.trainingAttempt.count({ where: { userId: eve, courseId: before.id } });
    expect((await learner.course(max, 'staff', before.id)).modules.map((m) => m.title)).not.toContain('Reports');

    // The site starts with revision 11.
    const out = await starter(shipped(), 11).run();
    expect(warnings).toEqual([]);
    expect(out).toMatchObject({ already: true, updated: 2 });
    const noted = (await prisma.systemSetting.findUniqueOrThrow({ where: { key: STARTER_REVISION_KEY } })).value as { revision: number };
    expect(noted.revision).toBe(11);

    // The same course, now as shipped: every module and lesson of the content, in its order and module.
    const after = await courseRow(K.staff);
    const content = STARTER_COURSES[0]!;
    expect(after.id).toBe(before.id);
    expect(after).toMatchObject({ status: 'PUBLISHED', version: 1, updatedById: null });
    expect(after.modules.map((m) => [m.starterKey, m.title, m.moduleKey, m.roleKeys, m.enabled])).toEqual(content.modules!.map((m) => [m.key, m.title, m.moduleKey, m.roleKeys ?? null, true]));
    expect(after.lessons.map((l) => l.title)).toEqual(content.lessons.map((l) => l.title));
    const keyOf = new Map(after.modules.map((m) => [m.id, m.starterKey]));
    expect(after.lessons.map((l) => keyOf.get(l.moduleId ?? ''))).toEqual(content.lessons.map((l) => l.module));
    expect(after.lessons.filter((l) => l.kind === 'VIDEO')).toHaveLength(46);
    // Every lesson that was there is the same row (so its progress, attempts and pasted video link stay).
    for (const [k, id] of idBefore) expect(after.lessons.find((l) => `${l.kind}:${l.title}` === k)?.id, k).toBe(id);
    const appreciations = after.lessons.find((l) => l.kind === 'GUIDE' && l.title === 'Appreciations')!;
    expect(keyOf.get(appreciations.moduleId ?? '')).toBe('module:appreciations');
    // The clients' course too: its second video slot and the shared-link guide.
    expect((await courseRow(K.client)).lessons.map((l) => l.title)).toEqual(STARTER_COURSES[1]!.lessons.map((l) => l.title));

    // Eve: nothing lost. Still finished at 100 % with the same certificate; her progress and attempts untouched.
    const now = await learner.course(eve, 'staff', after.id);
    expect(now.mine).toMatchObject({ status: 'COMPLETED', progressPct: 100, certificate: { status: 'VALID', id: certsThen[0]!.id } });
    const enrolNow = await prisma.trainingEnrolment.findFirstOrThrow({ where: { userId: eve, courseId: after.id } });
    expect(enrolNow.completedAt!.getTime()).toBe(enrolThen.completedAt!.getTime());
    expect((await prisma.trainingCertificate.findMany({ where: { userId: eve, courseId: after.id } })).map((c) => [c.id, c.revokedAt])).toEqual([[certsThen[0]!.id, null]]);
    expect(await prisma.trainingProgress.findMany({ where: { userId: eve, courseId: after.id }, orderBy: { id: 'asc' } })).toEqual(progressThen);
    expect(await prisma.trainingAttempt.count({ where: { userId: eve, courseId: after.id } })).toBe(attemptsThen);
    // The modules she had done stay done (also the ones that gained lessons); the new ones for all staff wait for her.
    const state = new Map(now.modules.map((m) => [m.title, m.status]));
    for (const title of modulesThen) expect(state.get(title), title).toBe('DONE');
    expect(state.get('Templates and inspections')).toBe('NOT_STARTED');
    expect(state.get('People')).toBe('NOT_STARTED');
    for (const title of ['Reports', 'For Managers', 'Running projects', 'Monthly reports', 'Room approvals', 'Appreciations', 'Managing the Learning Hub', 'Admin settings', 'Admin: notices and messages', 'Admin: monthly reports and AI', 'Admin: logs, space and backups'])
      expect(state.has(title), title).toBe(false);
    // The new guides are there to read, and (revision 17) every video of her modules to watch.
    const titles = now.lessons.map((l) => l.title);
    expect(titles).toEqual(expect.arrayContaining(['Your profile, language and look', 'Checklists and sub-items', 'Timeline and Workload', 'Start from a template', 'Departments and My performance']));
    expect(titles).toEqual(expect.arrayContaining(['Video: Getting started', 'Video: Tasks', 'Video: Your settings and notices', 'Video: Templates']));

    // The company Manager: Reports now, with Running projects and For Managers; never the administrators' modules.
    const forMax = (await learner.course(max, 'staff', after.id)).modules.map((m) => m.title);
    expect(forMax).toEqual(expect.arrayContaining(['Reports', 'Running projects', 'For Managers']));
    for (const title of ['Admin settings', 'Admin: notices and messages', 'Admin: monthly reports and AI', 'Admin: logs, space and backups', 'Appreciations', 'Managing the Learning Hub', 'Monthly reports']) expect(forMax, title).not.toContain(title);
    // An administrator sees every module (the three Meeting rooms ones only while rooms are on).
    const forAdmin = (await learner.course(w.people.admin, 'staff', after.id)).modules.map((m) => m.title);
    const always = content.modules!.filter((m) => m.moduleKey !== 'rooms').map((m) => m.title);
    expect(forAdmin.filter((t) => always.includes(t))).toEqual(always);

    // Eve reads the new lessons: finished again, the first certificate still hers.
    await finishEverything(eve, after.id);
    const again = await learner.course(eve, 'staff', after.id);
    expect(again.mine).toMatchObject({ status: 'COMPLETED', progressPct: 100 });
    expect(again.modules.every((m) => m.status === 'DONE')).toBe(true);
    const certsNow = await prisma.trainingCertificate.findMany({ where: { userId: eve, courseId: after.id } });
    expect(certsNow.map((c) => c.id)).toContain(certsThen[0]!.id);

    // A second start changes nothing.
    expect((await starter(shipped(), 11).run()).updated).toBeUndefined();
  });

  it('revision 22: the four video lessons without a link get their video; a link pasted before stays; the finish and the certificate stay', { timeout: 300_000 }, async () => {
    const four: Record<string, string> = {
      'Video: Project chat beside your work': 'Vhpjt0VQXJI',
      'Video: Tasks from Excel and from comments': '4AwAWON6LNI',
      'Video: Project photos and decisions': 'zsmyeBWs114',
      'Video: Learning goals and Ask about this course': '5YWFCLMnzrY',
    };
    // As revision 21 left them: no link. One has a link someone pasted.
    const course = await courseRow(K.staff);
    const pasted = 'Video: Project photos and decisions';
    for (const l of course.lessons.filter((x) => x.title in four)) {
      const link = l.title === pasted ? { videoProvider: 'YOUTUBE', videoId: 'aaaaaaaaaaa', videoHash: null, videoUrl: 'https://youtu.be/aaaaaaaaaaa' } : { videoProvider: null, videoId: null, videoHash: null, videoUrl: null };
      await prisma.trainingLesson.update({ where: { id: l.id }, data: { ...link, updatedAt: l.updatedAt } });
    }
    await prisma.systemSetting.update({ where: { key: STARTER_REVISION_KEY }, data: { value: { revision: 21, keys: Object.values(K) } } });
    const people = { courseId: course.id };
    const before = { done: await prisma.trainingProgress.findMany({ where: people, orderBy: { id: 'asc' } }), finished: await prisma.trainingEnrolment.findMany({ where: people, orderBy: { id: 'asc' }, select: { id: true, completedAt: true } }), certificates: await prisma.trainingCertificate.findMany({ where: people, orderBy: { id: 'asc' } }) };
    expect(before.certificates.length).toBeGreaterThan(0);
    const eve = before.certificates[0]!.userId;
    expect((await learner.course(eve, 'staff', course.id)).lessons.map((l) => l.title)).not.toContain('Video: Project chat beside your work');

    expect((await starter(shipped(), 22).run()).updated).toBe(2);
    expect(warnings).toEqual([]);
    const after = await courseRow(K.staff);
    for (const [title, id] of Object.entries(four)) {
      const l = after.lessons.find((x) => x.title === title)!;
      expect(l.id, title).toBe(course.lessons.find((x) => x.title === title)!.id);
      expect(l.videoId, title).toBe(title === pasted ? 'aaaaaaaaaaa' : id);
    }
    expect((await learner.course(eve, 'staff', course.id)).lessons.map((l) => l.title)).toContain('Video: Project chat beside your work');
    expect(await prisma.trainingProgress.findMany({ where: people, orderBy: { id: 'asc' } })).toEqual(before.done);
    expect(await prisma.trainingEnrolment.findMany({ where: people, orderBy: { id: 'asc' }, select: { id: true, completedAt: true } })).toEqual(before.finished);
    expect(await prisma.trainingCertificate.findMany({ where: people, orderBy: { id: 'asc' } })).toEqual(before.certificates);
  });
});

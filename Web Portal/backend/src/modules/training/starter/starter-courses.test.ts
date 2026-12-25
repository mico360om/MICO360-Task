import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { LEGACY_STARTER_KEYS, RETIRED_VIDEO_COURSES, SHORT_COURSE_MODULES, STARTER_COURSES, STARTER_REVISION, USER_TRAINING_KEY } from './starter-courses';
import type { StarterCourse, StarterLesson, StarterQuestion, StarterStep } from './starter-types';
import * as rev11 from './starter-rev11';
import { normalizeStarterCourse, pictureMimeOf } from '../training-starter';
import { checkTrainingUpload } from '../training-files';
import { LIMITS, MODULE_LABELS } from '../training-types';

/**
 * The shipped starter content, revision 3 (1.23.30): one staff course, "MICO360 Tasks User Training", with a module
 * for each part of the site (built from the eleven 1.23.27 short courses, duplicates removed), and the client guide,
 * which now gives a certificate. Each module opens with its video lesson (waiting for its link), every picture is
 * there (and nothing else is), quizzes are short single choice, and nothing would be cut on loading.
 */

const ASSETS = resolve(__dirname, '../../../../assets/training/starter');

const KEYS = ['starter:user-training', 'starter:portal'];

/**
 * The modules in the owner's order: key, title, feature, staff groups, the 1.23.27 short course it replaces (none: a
 * module added later — revision 7's two Meeting rooms modules, revision 11's eleven).
 */
const MODULES: [string, string, string, string[], string | undefined][] = [
  ['module:getting-started', 'Getting started', 'general', [], 'starter:getting-started'],
  ['module:tasks', 'Tasks', 'tasks', [], 'starter:tasks'],
  ['module:board', 'Kanban board', 'board', [], 'starter:board'],
  ['module:projects', 'Projects', 'projects', [], 'starter:projects'],
  ['module:templates-inspections', 'Templates and inspections', 'projects', [], undefined],
  ['module:calendar', 'Calendar', 'calendar', [], 'starter:calendar'],
  ['module:meetings', 'Meetings & minutes', 'meetings', [], 'starter:meetings'],
  ['module:rooms', 'Meeting rooms', 'rooms', [], undefined],
  ['module:chat', 'Chat', 'chat', [], 'starter:chat'],
  ['module:mico-ai', 'MICO AI', 'mico-ai', [], 'starter:mico-ai'],
  ['module:people', 'People', 'general', [], undefined],
  ['module:running-projects', 'Running projects', 'management', [], undefined],
  ['module:monthly-reports', 'Monthly reports', 'general', ['monthly-report-people', 'admins'], undefined],
  // Revision 11: no staff group — the 'reports' feature lets administrators and company Managers in (training-access).
  ['module:reports', 'Reports', 'reports', [], 'starter:reports'],
  ['module:for-managers', 'For Managers', 'general', ['managers', 'admins'], undefined],
  ['module:room-approvals', 'Room approvals', 'rooms', ['managers', 'admins'], undefined],
  ['module:appreciations', 'Appreciations', 'general', ['appreciation-managers', 'admins'], undefined],
  ['module:learning-hub', 'Managing the Learning Hub', 'training', ['training-managers', 'admins'], undefined],
  ['module:admin', 'Admin settings', 'admin', ['admins'], 'starter:admin'],
  ['module:admin-notices', 'Admin: notices and messages', 'admin', ['admins'], undefined],
  ['module:admin-reports-ai', 'Admin: monthly reports and AI', 'admin', ['admins'], undefined],
  ['module:admin-logs-backups', 'Admin: logs, space and backups', 'admin', ['admins'], undefined],
  ['module:rooms-admin', 'Meeting rooms for administrators', 'rooms', ['admins'], undefined],
];

/**
 * Revision 2 (1.23.27), frozen: each short course's lessons, in the old order. Every one keeps its title in its module,
 * so the conversion (and a starter update) finds it again and everyone's progress on it is kept.
 */
const REVISION_2: [string, string[]][] = [
  ['starter:getting-started', ['Video: Getting started', 'Find your way around', 'Quiz: Getting started']],
  ['starter:tasks', ['Video: Tasks', 'Find and add tasks', 'Work on a task', 'Quiz: Tasks']],
  ['starter:board', ['Video: Kanban board', 'Read the board', 'Move and add cards', 'Quiz: Kanban board']],
  ['starter:meetings', ['Video: Meetings start to finish', 'Plan a meeting', 'Run the meeting and send the minutes', 'Quiz: Meetings & minutes']],
  ['starter:calendar', ['Video: Calendar', 'Use the calendar', 'Quiz: Calendar']],
  ['starter:projects', ['Video: Projects', 'Find your projects', 'Start a new project', 'Quiz: Projects']],
  ['starter:reports', ['Video: Reports and KPIs', 'Read and export reports', 'Quiz: Reports']],
  ['starter:chat', ['Video: Chat', 'Talk with your team', 'Quiz: Chat']],
  ['starter:mico-ai', ['Video: MICO AI', 'Ask MICO AI', 'Quiz: MICO AI']],
  ['starter:admin', ['Video: Admin setup', 'Manage people', 'Company settings', 'Quiz: Admin settings']],
];

/** The twelve modules from before revision 11: their older lessons keep the rules they were written to. */
const OLDER_MODULES = [
  'module:getting-started',
  'module:tasks',
  'module:board',
  'module:projects',
  'module:calendar',
  'module:meetings',
  'module:rooms',
  'module:chat',
  'module:mico-ai',
  'module:reports',
  'module:admin',
  'module:rooms-admin',
];
/** Revision 11's guides (words only, no pictures yet) and quiz questions, wherever starter-courses.ts put them. */
const REV11_GUIDES = new Set(Object.values(rev11).flat().flatMap((x) => ('kind' in x && x.kind === 'GUIDE' ? [x.title] : [])));
const REV11_STEPS = new Set<StarterStep>(Object.values(rev11).flat().flatMap((x) => ('kind' in x && x.kind === 'GUIDE' ? x.steps : [])));
const REV11_QUESTIONS = new Set<StarterQuestion>(Object.values(rev11).flat().flatMap((x) => ('prompt' in x ? [x] : [])));

const words = (html: string) => html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;

const byKey = (key: string): StarterCourse => {
  const c = STARTER_COURSES.find((x) => x.key === key);
  if (!c) throw new Error(`no course ${key}`);
  return c;
};
const training = (): StarterCourse => byKey(USER_TRAINING_KEY);
const portal = (): StarterCourse => byKey('starter:portal');
const lessonsOf = (module: string): StarterLesson[] => training().lessons.filter((l) => l.module === module);
const guideSteps = (lessons: readonly StarterLesson[]): StarterStep[] => lessons.flatMap((l) => (l.kind === 'GUIDE' ? l.steps : []));
const steps = (c: StarterCourse): StarterStep[] => guideSteps(c.lessons);
const questions = (c: StarterCourse): StarterQuestion[] => c.lessons.flatMap((l) => (l.kind === 'QUIZ' ? l.quiz.questions : []));
const pictures = (c: StarterCourse): string[] => steps(c).flatMap((s) => (s.image ? [s.image] : []));
const referenced = new Set(STARTER_COURSES.flatMap((c) => [...pictures(c), ...(c.resources ?? []).map((r) => r.file)]));
const filesInFolder = readdirSync(ASSETS);

/** Every piece of rich text in a course (lesson introductions and step texts). */
const richTexts = (c: StarterCourse): { where: string; html: string }[] => [
  ...c.lessons.flatMap((l, i) => (l.body ? [{ where: `${c.key} lesson ${i + 1}`, html: l.body }] : [])),
  ...c.lessons.flatMap((l, i) => (l.kind === 'GUIDE' ? l.steps.map((s, j) => ({ where: `${c.key} lesson ${i + 1} step ${j + 1}`, html: s.body })) : [])),
];
/** All the words a learner can read in some lessons, as plain text (tags gone, &amp; read as &). */
const plain = (lessons: readonly StarterLesson[], extra: string[] = []): string =>
  [
    ...extra,
    ...lessons.flatMap((l) => [
      l.title,
      l.body ?? '',
      ...(l.kind === 'GUIDE' ? l.steps.flatMap((s) => [s.title, s.body, s.alt ?? '']) : []),
      ...(l.kind === 'QUIZ' ? l.quiz.questions.flatMap((q) => [q.prompt, q.explanation ?? '', ...q.options.flatMap((o) => [o.text, o.feedback ?? ''])]) : []),
    ]),
  ]
    .join('\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&');
const courseText = (c: StarterCourse) => plain(c.lessons, [c.title, c.summary, ...(c.modules ?? []).map((m) => m.title)]);

describe('starter content (revision 3–7): the two built-in courses', () => {
  it('revision 3: the combined staff course first (position -1), then the client guide; stable unique keys', () => {
    expect(STARTER_REVISION).toBe(13);
    expect(USER_TRAINING_KEY).toBe('starter:user-training');
    expect(STARTER_COURSES.map((c) => c.key)).toEqual(KEYS);
    expect(training().position).toBe(-1);
  });

  it('revision 9 (12 Dec 2026): two-step sign-in is for admins and Managers, in the sign-in and admin lessons', () => {
    const text = courseText(training());
    expect(text.split('Admins and Managers get a code by email when they sign in on a new browser.').length - 1).toBe(2);
    expect(text).not.toMatch(/Administrators also type an emailed code|administrators type a code we email/);
  });

  it('the 1.23.24 keys and the retired video courses stay as they are (older sites still have them)', () => {
    expect(LEGACY_STARTER_KEYS).toHaveLength(13);
    for (const [k] of REVISION_2.filter(([x]) => x !== 'starter:getting-started')) expect(LEGACY_STARTER_KEYS).toContain(k);
    expect(LEGACY_STARTER_KEYS).toContain('starter:portal');
    expect(RETIRED_VIDEO_COURSES).toEqual([
      { key: 'starter:video-tasks', into: 'starter:tasks' },
      { key: 'starter:video-meetings', into: 'starter:meetings' },
      { key: 'starter:video-minutes', into: 'starter:meetings' },
    ]);
  });

  it('MICO360 Tasks User Training: published, for staff, general, beginner, every lesson, a certificate that never expires', () => {
    expect(training()).toMatchObject({
      title: 'MICO360 Tasks User Training',
      summary: 'Everything you need to use MICO360 Tasks, one part at a time. You see the parts for your role; finish them all for your certificate.',
      moduleKey: 'general',
      audience: 'STAFF',
      difficulty: 'BEGINNER',
      status: 'PUBLISHED',
      completionRule: 'ALL_LESSONS',
      certificateOn: true,
      certificateMonths: null,
    });
    expect(training().roleKeys ?? []).toEqual([]);
  });

  it('the client guide (D1): for clients, the Client portal, its own certificate now (C3), no modules; nothing else changed', () => {
    expect(portal()).toMatchObject({ title: 'Client portal basics', audience: 'CLIENTS', moduleKey: 'portal', status: 'PUBLISHED', certificateOn: true, certificateMonths: null, completionRule: 'ALL_LESSONS' });
    expect(portal().modules ?? []).toEqual([]);
    expect(portal().lessons.every((l) => l.module === undefined)).toBe(true);
    // Revision 11: the second video slot and the guide for a project shared by a link (that one has a 6-digit code).
    expect(portal().lessons.map((l) => l.title)).toEqual(['Video: Client portal', 'Video: A project shared by link', 'Your project, tasks and minutes', 'A project shared by link', 'Quiz: Client portal']);
    expect(portal().lessons[2]!.was).toEqual(['Tasks, sign-off and minutes']);
    const older = portal().lessons.filter((l) => !REV11_GUIDES.has(l.title)).map((l) => (l.kind === 'QUIZ' ? { ...l, quiz: { ...l.quiz, questions: l.quiz.questions.filter((q) => !REV11_QUESTIONS.has(q)) } } : l));
    expect(JSON.stringify(older)).not.toMatch(/temporary password|6-digit code|Set my password/);
  });

  it('the modules in the owner’s order (ten, and the two Meeting rooms modules of revision 7), each with its feature, its staff groups and the short course it replaces', () => {
    expect((training().modules ?? []).map((m) => [m.key, m.title, m.moduleKey, m.roleKeys ?? [], m.from])).toEqual(MODULES);
    for (const m of training().modules ?? []) expect(MODULE_LABELS[m.moduleKey], m.key).toBeTruthy();
  });

  it('the conversion’s map: each 1.23.27 short course (in the old order) → its module', () => {
    expect(SHORT_COURSE_MODULES).toEqual(REVISION_2.map(([courseKey]) => ({ courseKey, module: MODULES.find((m) => m[4] === courseKey)![0] })));
  });

  it('every lesson belongs to a module of the course, module by module in the modules’ order', () => {
    const keys = (training().modules ?? []).map((m) => m.key);
    for (const l of training().lessons) expect(keys, l.title).toContain(l.module);
    // The modules' lessons are not interleaved: each module's lessons come together, in the modules' order.
    const runs = training().lessons.map((l) => l.module).filter((m, i, all) => i === 0 || all[i - 1] !== m);
    expect(runs).toEqual(keys);
  });

  it('every 1.23.27 lesson keeps its title, in its module and in its order (so a moved lesson keeps its id); titles are unique in the course', () => {
    for (const [courseKey, titles] of REVISION_2) {
      const module = SHORT_COURSE_MODULES.find((s) => s.courseKey === courseKey)!.module;
      // Revision 7 adds lessons beside them (before the quiz): the old ones are all still there, in the old order.
      expect(lessonsOf(module).map((l) => l.title).filter((t) => titles.includes(t)), module).toEqual(titles);
    }
    const all = training().lessons.map((l) => l.title);
    expect(new Set(all).size).toBe(all.length);
  });

  it('each module: its videos first (“Video: …”, no link yet, no words), then its guides, then one quiz; the older guides have 4–7 steps with pictures', () => {
    for (const [key] of MODULES) {
      const lessons = lessonsOf(key);
      const kinds = lessons.map((l) => l.kind);
      // Revision 11: a module holds every video of the plan that belongs to it (Room approvals has none: its video is
      // the Manager's desk one, in For Managers). Videos, then guides, then the quiz.
      const videos = lessons.filter((l) => l.kind === 'VIDEO');
      if (key !== 'module:room-approvals') expect(kinds[0], key).toBe('VIDEO');
      expect(kinds.slice(0, videos.length).every((k) => k === 'VIDEO'), key).toBe(true);
      for (const v of videos) {
        if (v.kind !== 'VIDEO') continue;
        expect(v.videoUrl).toBeNull();
        expect(v.body ?? '', key).toBe('');
        expect(v.title, key).toMatch(/^Video: /);
        expect(v.minutes, v.title).toBeGreaterThanOrEqual(1);
      }
      expect(kinds[kinds.length - 1], key).toBe('QUIZ');
      expect(kinds.filter((k) => k === 'QUIZ'), key).toHaveLength(1);
      const allGuides = lessons.filter((l) => l.kind === 'GUIDE');
      expect(allGuides.length, key).toBeGreaterThanOrEqual(1);
      expect(kinds.length, key).toBe(videos.length + allGuides.length + 1);
      // Revision 11's guides: 3–6 steps, 3–6 minutes, words only (their pictures come later).
      for (const g of allGuides.filter((l) => REV11_GUIDES.has(l.title))) {
        if (g.kind !== 'GUIDE') continue;
        expect(g.steps.length, `${key} ${g.title}`).toBeGreaterThanOrEqual(3);
        expect(g.steps.length, `${key} ${g.title}`).toBeLessThanOrEqual(6);
        expect(g.minutes, `${key} ${g.title}`).toBeGreaterThanOrEqual(3);
        expect(g.minutes, `${key} ${g.title}`).toBeLessThanOrEqual(6);
        expect(g.steps.some((s) => s.image || s.alt), `${key} ${g.title}`).toBe(false);
      }
      const guides = allGuides.filter((l) => !REV11_GUIDES.has(l.title));
      if (!OLDER_MODULES.includes(key) && key !== 'module:appreciations') expect(guides, key).toEqual([]);
      // Revision 7: a third guide where a module gained a new feature (Projects: import; Meetings: working together;
      // Admin settings: appreciations — in its own module since revision 11).
      expect(guides.length, key).toBeLessThanOrEqual(3);
      for (const g of guides) {
        if (g.kind !== 'GUIDE') continue;
        expect(g.steps.length, `${key} ${g.title}`).toBeGreaterThanOrEqual(4);
        expect(g.steps.length, `${key} ${g.title}`).toBeLessThanOrEqual(7);
        expect(g.minutes, `${key} ${g.title}`).toBeGreaterThanOrEqual(3);
        expect(g.minutes, `${key} ${g.title}`).toBeLessThanOrEqual(8);
        expect(g.steps.some((s) => s.image), `${key} ${g.title}`).toBe(true);
      }
      const st = guideSteps(lessons).filter((s) => !REV11_STEPS.has(s));
      expect(st.filter((s) => s.image).length * 2, key).toBeGreaterThanOrEqual(st.length - 2);
    }
  });

  /** The approved plan of 44 videos (23 Dec 2026; B6 split into B6 and C11 the same evening): its number → the lesson that holds the link, in the course's order. */
  const VIDEO_PLAN: [string, string, number][] = [
    ['A1', 'Video: Getting started', 2],
    ['A2', 'Video: Your Dashboard and My Priorities Today', 2],
    ['A3', 'Video: Your settings and notices', 2],
    ['A4', 'Video: Install the app and work without internet', 2],
    ['A21', 'Video: Activity and Notifications', 2],
    ['A5', 'Video: Tasks', 2],
    ['A6', 'Video: Tasks: checklists, blockers and reminders', 2],
    ['A7', 'Video: Tasks: tidy up', 2],
    ['A8', 'Video: Find things: search, Bookmarks and Starred', 2],
    ['A9', 'Video: Kanban board', 2],
    ['A10', 'Video: Projects', 2],
    ['A14', 'Video: Timeline and Workload', 2],
    ['A11', 'Video: Templates', 2],
    ['A12', 'Video: Inspections', 2],
    ['A13', 'Video: Calendar', 2],
    ['A15', 'Video: Meetings start to finish', 12],
    ['A16', 'Video: Meeting rooms', 2],
    ['A17', 'Video: Chat', 2],
    ['A18', 'Video: MICO AI', 2],
    ['A19', 'Video: AI helpers around the site', 2],
    ['A20', 'Video: People: Departments, My performance, Birthdays, Appreciations', 2],
    ['B1', 'Video: Run a project', 2],
    ['B2', 'Video: The Management page', 2],
    ['B4', 'Video: Monthly reports: write and submit', 2],
    ['B5', 'Video: Monthly reports: review and approve', 2],
    ['B6', 'Video: Management reports', 1],
    ['B3', 'Video: Reports and KPIs', 2],
    ['B7', 'Video: Automatic rules', 2],
    ['B8', 'Video: Manager’s desk: room approvals and birthdays', 2],
    ['B9', 'Video: Appreciations: send and schedule', 2],
    ['B10', 'Video: Manage the Learning Hub', 3],
    ['C1', 'Video: Admin setup', 3],
    ['C2', 'Video: Admin: companies, clients and guests', 3],
    ['C3', 'Video: System Settings tour', 3],
    ['C4', 'Video: Notification & Scheduling centre', 3],
    ['C7', 'Video: SMS, WhatsApp, Weather and the email log', 3],
    ['C5', 'Video: Monthly reports setup', 3],
    ['C11', 'Video: Build and send the management report', 2],
    ['C6', 'Video: AI Management', 2],
    ['C8', 'Video: Logs and space: Error Log, Audit Logs, System Usage', 2],
    ['C9', 'Video: Backups and restore', 2],
    ['C10', 'Video: Meeting rooms for administrators', 3],
    ['D1', 'Video: Client portal', 2],
    ['D2', 'Video: A project shared by link', 1],
  ];

  it('revisions 11 and 12: one video lesson for each of the plan’s 44 videos; the thirteen from before keep their titles; Meetings start to finish is the long one', () => {
    const videos = STARTER_COURSES.flatMap((c) => c.lessons.filter((l) => l.kind === 'VIDEO'));
    expect(videos.map((l) => l.title)).toEqual(VIDEO_PLAN.map(([, title]) => title));
    expect(new Set(VIDEO_PLAN.map(([n]) => n)).size).toBe(44);
    for (const [n, title, minutes] of VIDEO_PLAN) if (!BEFORE_11.includes(title)) expect(videos.find((l) => l.title === title)!.minutes, n).toBe(minutes);
    for (const title of BEFORE_11) expect(videos.map((l) => l.title), title).toContain(title);
    expect(lessonsOf('module:meetings')[0]!.minutes).toBe(12);
  });
  const BEFORE_11 = [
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

  it('revision 11: the Appreciations guide moved from Admin settings to the Appreciations module under the same title (so it keeps its id and everyone’s progress)', () => {
    expect(lessonsOf('module:admin').map((l) => l.title)).not.toContain('Appreciations');
    expect(lessonsOf('module:appreciations').map((l) => l.title)).toEqual(['Video: Appreciations: send and schedule', 'Appreciations', 'Schedule appreciations and use templates', 'Quiz: Appreciations']);
  });

  it('revision 11: every new guide and question is in a course (nothing written and left out)', () => {
    const inCourses = new Set(STARTER_COURSES.flatMap((c) => c.lessons.map((l) => l.title)));
    for (const title of REV11_GUIDES) expect(inCourses, title).toContain(title);
    const asked = new Set(STARTER_COURSES.flatMap((c) => questions(c)));
    for (const q of REV11_QUESTIONS) expect(asked.has(q), q.prompt).toBe(true);
    expect(REV11_GUIDES.size).toBe(39);
    expect(STARTER_COURSES.every((c) => c.lessons.length <= LIMITS.lessonsPerCourse)).toBe(true);
  });

  it('no step longer than 50 words (title included, give or take); no downloads', () => {
    for (const c of STARTER_COURSES) for (const s of steps(c)) expect(words(s.body) + words(s.title), `${c.key}: ${s.title}`).toBeLessThanOrEqual(56);
    for (const c of STARTER_COURSES) expect(c.resources ?? [], c.key).toEqual([]);
  });
});

describe('starter content revision 3: what the modules say', () => {
  it('Getting started: sign in, the Dashboard, the menu, search, notifications, settings and the Learning Hub; then (revision 7) notices, your calendar app and your devices', () => {
    expect(guideSteps(lessonsOf('module:getting-started')).filter((s) => !REV11_STEPS.has(s)).map((s) => s.title)).toEqual([
      'Sign in',
      'Your Dashboard',
      'The side menu',
      'Search',
      'Notifications',
      'Your settings',
      'The Learning Hub',
      'Notices on your phone',
      'Pause or quiet hours',
      'Your own calendar app',
      'Your devices',
    ]);
  });

  it('Getting started → The Learning Hub: the one course, the modules for your role, Continue, a certificate with a QR code; the tour', () => {
    const step = guideSteps(lessonsOf('module:getting-started')).find((s) => s.title === 'The Learning Hub')!;
    const text = plain([{ kind: 'GUIDE', title: '', minutes: 1, steps: [step] }]);
    for (const said of ['MICO360 Tasks User Training', 'your role', 'Continue', 'where you stopped', 'certificate', 'QR code', 'Tour of the site', 'account menu']) expect(text, said).toContain(said);
  });

  it('Getting started → Your settings names Calendar & dates (the week start and time zone, taken from Calendar)', () => {
    const step = guideSteps(lessonsOf('module:getting-started')).find((s) => s.title === 'Your settings')!;
    expect(step.body).toContain('<strong>Calendar &amp; dates</strong>');
    expect(step.body).toMatch(/week starts/);
    expect(step.body).toMatch(/time zone/);
  });

  it('removed as duplicates: Calendar’s week-and-time-zone step, the board’s “+ New task”, the Reports “for administrators” line', () => {
    expect(guideSteps(lessonsOf('module:calendar')).map((s) => s.title)).not.toContain('Your week and time zone');
    const column = guideSteps(lessonsOf('module:board')).find((s) => s.title === 'Add a task to a column')!;
    expect(column.body).not.toMatch(/New task/i);
    const reports = lessonsOf('module:reports').find((l) => l.title === 'Read and export reports')!;
    expect(reports.body ?? '').toBe('');
    expect(plain(lessonsOf('module:reports'))).not.toMatch(/Reports is for administrators/);
  });

  it('the week-start question moved from the Calendar quiz to the Getting started quiz', () => {
    const prompt = 'Where do you choose the day your week starts on?';
    expect(questions({ ...training(), lessons: lessonsOf('module:getting-started') }).map((q) => q.prompt)).toContain(prompt);
    expect(questions({ ...training(), lessons: lessonsOf('module:calendar') }).map((q) => q.prompt)).not.toContain(prompt);
  });

  it('Admin settings uses the 1.23.28 places: Third Party (Clients, Guest contacts), Companies in System Settings, the account menu', () => {
    const company = lessonsOf('module:admin').find((l) => l.title === 'Company settings')!;
    const text = plain([company]);
    for (const said of ['Third Party', 'Clients', 'Guest contacts', 'Companies', 'System Settings', 'Open Companies', 'AI Management', 'Audit Logs', 'Error Log', 'Recycle Bin', 'account menu']) expect(text, said).toContain(said);
    // The quiz names Audit Logs where it is now.
    const quiz = plain(lessonsOf('module:admin').filter((l) => l.kind === 'QUIZ'));
    expect(quiz).toMatch(/Audit Logs, in the account menu/);
  });

  it('the 1.23.28 labels appear: Third Party, Audit Logs, Error Log, Recycle Bin, Calendar & dates', () => {
    const text = courseText(training());
    for (const said of ['Third Party', 'Audit Logs', 'Error Log', 'Recycle Bin', 'Calendar & dates']) expect(text, said).toContain(said);
  });

  it('no real client name (never OXY) and never “short course”, in either course', () => {
    for (const c of STARTER_COURSES) {
      const text = courseText(c);
      expect(text, c.key).not.toMatch(/\bOXY\b/i);
      expect(text, c.key).not.toMatch(/short course/i);
    }
  });

  it('Meetings says what the site does (company time, Drafts, Create task from note, Save draft, the Sent log, Follow up)', () => {
    const text = JSON.stringify(lessonsOf('module:meetings'));
    for (const said of ['company time', 'Drafts', 'Create task from note', 'Save draft', 'Mark as final', '<strong>Sent</strong>', 'From meeting', 'completed by itself', 'Send to … people'])
      expect(text, said).toContain(said);
    expect(text).not.toMatch(/attach a file|time-zone picker|invited you in the bell/i);
  });

  it('Calendar, Chat and MICO AI say what the site shows (checked against the pictures)', () => {
    const calendar = JSON.stringify(lessonsOf('module:calendar'));
    for (const said of ['<strong>Day</strong>', '<strong>+ Task</strong>', 'Change dates']) expect(calendar, said).toContain(said);
    expect(calendar).not.toMatch(/Add a task on this day|Change date(?!s)/);
    expect(JSON.stringify(lessonsOf('module:chat'))).not.toMatch(/reaction, reply and more buttons/);
    expect(JSON.stringify(lessonsOf('module:mico-ai'))).not.toMatch(/How can I help, Omar/);
  });

  it('Chat uses the 1.23.29 words: + (New message) and its Search people… picker, in the step, its picture’s description and the quiz', () => {
    const step = guideSteps(lessonsOf('module:chat')).find((s) => s.title === 'Start a direct message')!;
    expect(step.body).toContain('<strong>+</strong> (<strong>New message</strong>)');
    expect(step.body).toContain('<strong>Search people…</strong>');
    expect(step.image).toBe('chat-direct.webp');
    expect(step.alt).toMatch(/New message/);
    expect(step.alt).toMatch(/Search people…/);
    const quiz = lessonsOf('module:chat').find((l) => l.kind === 'QUIZ')!;
    const q = quiz.kind === 'QUIZ' ? quiz.quiz.questions.find((x) => x.prompt === 'How do you start a direct message?')! : null;
    expect(q?.kind).toBe('SINGLE');
    expect(q?.options.filter((o) => o.correct).map((o) => o.text)).toEqual(['Click + (New message) next to Chat and pick the person']);
    expect(q?.explanation).toContain('Search people…');
    // The words the site used before 1.23.29 are gone from the whole course.
    expect(courseText(training())).not.toMatch(/Message a teammate|New direct message|Start one\b/);
  });

  it('Reports teaches who can open it where it is opened (the quiz asks “Who can open Reports?”)', () => {
    const open = guideSteps(lessonsOf('module:reports')).find((s) => s.title === 'Open Reports')!;
    // Revision 11: company Managers open Reports too (their own companies' projects).
    expect(open.body).toMatch(/<strong>Reports<\/strong> in the side menu \(only administrators and Managers see it\)/);
    const who = questions({ ...training(), lessons: lessonsOf('module:reports') }).find((q) => q.prompt === 'Who can open Reports?')!;
    expect(who.options.find((o) => o.correct)!.text).toBe('Administrators and Managers');
    const prompts = questions({ ...training(), lessons: lessonsOf('module:reports') }).map((q) => q.prompt);
    expect(prompts).toContain('Who can open Reports?');
  });
});

describe('starter content revision 3: quizzes', () => {
  it('each module: one quiz of 3–5 single-choice questions (at most one put-in-order) plus revision 11’s (1–3 more; 4–6 in a new module), pass mark 70, unlimited tries, shuffled, no time limit, no draw, no intro', () => {
    for (const [key] of MODULES) {
      const quizzes = lessonsOf(key).filter((l) => l.kind === 'QUIZ');
      expect(quizzes, key).toHaveLength(1);
      const l = quizzes[0]!;
      if (l.kind !== 'QUIZ') continue;
      expect(l.title, key).toMatch(/^Quiz: /);
      expect(l.body ?? '', key).toBe('');
      expect(l.quiz).toMatchObject({ passMark: 70, maxAttempts: null, shuffle: true, timeLimitMinutes: null, drawCount: null });
      const added = l.quiz.questions.filter((q) => REV11_QUESTIONS.has(q));
      const before = l.quiz.questions.length - added.length;
      if (OLDER_MODULES.includes(key)) {
        expect(before, key).toBeGreaterThanOrEqual(3);
        expect(before, key).toBeLessThanOrEqual(5);
        expect(added.length, key).toBeLessThanOrEqual(3);
        // The older questions first, in their order; the new ones after them.
        expect(l.quiz.questions.slice(before), key).toEqual(added);
        // Every older module that gained a guide gained a question or more.
        expect(added.length > 0, key).toBe(lessonsOf(key).some((x) => REV11_GUIDES.has(x.title)));
      } else {
        expect(before, key).toBe(0);
        expect(added.length, key).toBeGreaterThanOrEqual(4);
        expect(added.length, key).toBeLessThanOrEqual(6);
      }
      for (const q of added) expect(q.kind, q.prompt).toBe('SINGLE');
      for (const q of l.quiz.questions) expect(['SINGLE', 'ORDER'], `${key}: ${q.prompt}`).toContain(q.kind);
      expect(l.quiz.questions.filter((q) => q.kind === 'ORDER').length, key).toBeLessThanOrEqual(1);
    }
  });

  it('put-in-order is kept in two modules only (Meetings & minutes and Admin settings)', () => {
    const withOrder = MODULES.map(([key]) => key).filter((key) => questions({ ...training(), lessons: lessonsOf(key) }).some((q) => q.kind === 'ORDER'));
    expect(withOrder).toEqual(['module:meetings', 'module:admin']);
  });

  it('every question can be answered right: the right number of correct options for its kind', () => {
    for (const c of STARTER_COURSES) {
      for (const q of questions(c)) {
        const where = `${c.key}: ${q.prompt}`;
        const correct = q.options.filter((o) => o.correct).length;
        expect(new Set(q.options.map((o) => o.text)).size, where).toBe(q.options.length);
        expect(q.explanation, where).toBeTruthy();
        if (q.kind === 'TRUE_FALSE') {
          expect(q.options.map((o) => o.text), where).toEqual(['True', 'False']);
          expect(correct, where).toBe(1);
        } else if (q.kind === 'SINGLE') {
          expect(q.options.length, where).toBeGreaterThanOrEqual(3);
          expect(correct, where).toBe(1);
        } else if (q.kind === 'MULTIPLE') {
          expect(q.options.length, where).toBeGreaterThanOrEqual(3);
          expect(correct, where).toBeGreaterThanOrEqual(1);
          expect(correct, where).toBeLessThan(q.options.length);
        } else {
          expect(q.options.length, where).toBeGreaterThanOrEqual(2);
          expect(correct, where).toBe(q.options.length);
        }
      }
    }
  });

  it('wrong single-choice answers explain why (feedback on every wrong option)', () => {
    for (const c of STARTER_COURSES) {
      for (const q of questions(c).filter((x) => x.kind === 'SINGLE')) {
        for (const o of q.options.filter((x) => !x.correct)) expect(o.feedback, `${c.key}: ${q.prompt} / ${o.text}`).toBeTruthy();
      }
    }
  });

  it('question prompts are unique within each quiz', () => {
    for (const c of STARTER_COURSES) {
      for (const l of c.lessons) if (l.kind === 'QUIZ') expect(new Set(l.quiz.questions.map((q) => q.prompt)).size, l.title).toBe(l.quiz.questions.length);
    }
  });
});

describe('starter content revision 3: words', () => {
  it('fits every API limit, so loading cuts nothing (no warnings), and keeps every module and each lesson’s module', () => {
    for (const c of STARTER_COURSES) {
      expect([...c.title].length, c.key).toBeLessThanOrEqual(LIMITS.courseTitle);
      expect([...c.summary].length, c.key).toBeLessThanOrEqual(LIMITS.courseSummary);
      expect(c.lessons.length).toBeLessThanOrEqual(LIMITS.lessonsPerCourse);
      expect((c.modules ?? []).length).toBeLessThanOrEqual(LIMITS.modulesPerCourse);
      for (const m of c.modules ?? []) expect([...m.title].length, m.key).toBeLessThanOrEqual(LIMITS.moduleTitle);
      for (const l of c.lessons) {
        expect([...l.title].length, l.title).toBeLessThanOrEqual(LIMITS.lessonTitle);
        expect((l.body ?? '').length, l.title).toBeLessThanOrEqual(LIMITS.lessonBody);
        expect(l.minutes).toBeGreaterThanOrEqual(1);
        expect(l.minutes).toBeLessThanOrEqual(LIMITS.minutesMax);
      }
      for (const s of steps(c)) {
        expect([...s.title].length, s.title).toBeLessThanOrEqual(LIMITS.stepTitle);
        expect(s.body.length, s.title).toBeLessThanOrEqual(LIMITS.stepBody);
        if (s.alt !== undefined) expect([...s.alt].length, s.title).toBeLessThanOrEqual(LIMITS.imageAlt);
      }
      for (const q of questions(c)) {
        expect([...q.prompt].length, q.prompt).toBeLessThanOrEqual(LIMITS.questionPrompt);
        expect([...(q.explanation ?? '')].length, q.prompt).toBeLessThanOrEqual(LIMITS.questionExplanation);
        expect(q.options.length, q.prompt).toBeLessThanOrEqual(LIMITS.optionsPerQuestion);
        for (const o of q.options) {
          expect([...o.text].length, o.text).toBeLessThanOrEqual(LIMITS.optionText);
          expect([...(o.feedback ?? '')].length, o.text).toBeLessThanOrEqual(LIMITS.optionFeedback);
        }
      }
      const warnings: string[] = [];
      const normal = normalizeStarterCourse(c, (w) => warnings.push(w));
      expect(warnings, c.key).toEqual([]);
      expect(normal.modules ?? [], c.key).toEqual(c.modules ?? []);
      expect(normal.lessons.map((l) => l.module), c.key).toEqual(c.lessons.map((l) => l.module));
      // Cleaning keeps every word: nothing written here is dropped by the server's rich-text rules.
      for (const [i, l] of normal.lessons.entries()) {
        if (l.kind === 'GUIDE') l.steps.forEach((s, j) => expect(s.body, `${c.key} ${i}.${j}`).not.toBe(''));
      }
    }
  });

  it('rich text uses only <p>, <strong>, <em>, <ul>, <ol> and <li>, without attributes', () => {
    for (const c of STARTER_COURSES) {
      for (const { where, html } of richTexts(c)) {
        const tags = [...html.matchAll(/<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>/g)];
        expect(tags.length, where).toBeGreaterThan(0);
        for (const [whole, , name, rest] of tags) {
          expect(['p', 'strong', 'em', 'ul', 'ol', 'li'], `${where}: ${whole}`).toContain(name);
          expect(rest!.trim(), `${where}: ${whole}`).toBe('');
        }
        expect(html.startsWith('<p>') || html.startsWith('<ul>') || html.startsWith('<ol>'), where).toBe(true);
      }
    }
  });

  it('every picture has a description for screen readers, and steps without a picture have none', () => {
    for (const c of STARTER_COURSES) {
      for (const s of steps(c)) {
        if (s.image) expect((s.alt ?? '').trim().length, `${c.key}: ${s.title}`).toBeGreaterThan(15);
        else expect(s.alt, `${c.key}: ${s.title}`).toBeUndefined();
      }
    }
  });

  it('module titles are short and different; course titles are different', () => {
    const titles = (training().modules ?? []).map((m) => m.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(STARTER_COURSES.map((c) => c.title)).size).toBe(STARTER_COURSES.length);
  });
});

describe('starter content (revision 3, 4, 5): files', () => {
  it('every picture is in assets/training/starter (no step names a missing file)', () => {
    for (const f of referenced) expect(filesInFolder, f).toContain(f);
  });

  it('the folder holds the 89 pictures (48, 19 more in revision 5 and 22 more in revision 7), every one used, and nothing else (no PDFs, videos, audio or slides)', () => {
    expect(filesInFolder).toHaveLength(89);
    for (const f of filesInFolder) {
      expect(referenced.has(f), `${f} is not used by any starter course`).toBe(true);
      expect(extname(f), f).toBe('.webp');
    }
  });

  it('pictures are WebP, at most 1280 px wide and 120 KB each, 3 MB together — and pass the upload checks', async () => {
    let total = 0;
    for (const f of filesInFolder.filter((x) => x.endsWith('.webp'))) {
      const content = readFileSync(join(ASSETS, f));
      total += content.length;
      expect(content.length, f).toBeLessThanOrEqual(120 * 1024);
      expect(pictureMimeOf(f)).toBe('image/webp');
      expect(checkTrainingUpload({ filename: f, mimeType: 'image/webp', content }, 'IMAGE').mimeType).toBe('image/webp');
      const meta = await sharp(content).metadata();
      expect(meta.format, f).toBe('webp');
      expect(meta.width ?? 0, f).toBeLessThanOrEqual(1280);
    }
    expect(total).toBeLessThanOrEqual(3 * 1024 * 1024);
  });
});

/**
 * 1.23.33 (revision 4): the pictures were retaken on 1.23.32 with sample names only (owner rule 13 Nov: Contoso
 * Engineering, Fabrikam Logistics, Northwind Trading — the 1.23.27 pictures showed a real company as the sample client).
 * Every picture was checked by eye (recipe: .superpowers/lhq/starter/capture-starter.mjs); this keeps the files clean
 * for the release's word checks too.
 */
describe('starter content revision 4: the pictures', () => {
  it('no picture’s bytes read as a retired name (a release check greps the files: a random byte run must not trip it)', () => {
    const retired = ['oxy', 'gulf', 'pdo', 'acme', 'prolens'];
    for (const f of filesInFolder) {
      const text = readFileSync(join(ASSETS, f)).toString('latin1');
      for (const w of retired) expect(new RegExp(`(^|[^A-Za-z0-9_])${w}([^A-Za-z0-9_]|$)`, 'i').test(text), `${f} holds “${w}”`).toBe(false);
    }
  });

  it('the descriptions say what the retaken pictures show', () => {
    const alt = (image: string) => steps(training()).find((s) => s.image === image)?.alt ?? '';
    expect(alt('admin-settings.webp')).toMatch(/Companies/);
    expect(alt('calendar-filters.webp')).not.toMatch(/Show meetings/);
    expect(alt('start-notifications.webp')).not.toMatch(/mention/);
    expect(alt('projects-list.webp')).toMatch(/three project cards/);
    expect(alt('admin-edit-user.webp')).toMatch(/Training/);
  });
});

/**
 * 1.23.36 (revision 5): the steps that had no picture got one where a real screen exists (owner-approved lesson pages
 * design), taken on 1.23.33 as the person the course is for, sample names only (recipe:
 * .superpowers/lp/starter/capture-starter.mjs, `webp-new`). Titles, steps and ids are unchanged: only pictures were added.
 */
describe('starter content revision 5: pictures for the steps that had none', () => {
  const NEW_PICTURES: [string, string][] = [
    ['The Learning Hub', 'start-learning-hub.webp'],
    ['Filter and sort the list', 'tasks-filters.webp'],
    ['Tick off checklist steps', 'tasks-checklist.webp'],
    ['Read a card', 'board-card.webp'],
    ['Add a task to a column', 'board-add.webp'],
    ['Read a project card', 'projects-card.webp'],
    ['Add people and an agenda', 'meetings-people.webp'],
    ['End the meeting', 'meetings-end.webp'],
    ['Follow up', 'meetings-follow-up.webp'],
    ['Edit, delete or mute', 'chat-actions.webp'],
    ['Filter by project or person', 'reports-filter.webp'],
    ['Pick a period', 'reports-period.webp'],
    ['Export', 'reports-export.webp'],
    ['When someone leaves', 'admin-deactivate.webp'],
    ['Third Party and Companies', 'admin-clients.webp'],
    ['AI Management', 'admin-ai.webp'],
    ['Check what happened', 'admin-logs.webp'],
    ['Ask a question or share a file', 'portal-comment.webp'],
    ['Notices and your password', 'portal-notices.webp'],
  ];
  /**
   * Still without a picture, on purpose: the same screen as the step before (Fill in the details, Save it, One day at a
   * time, Name it, Choose the status…, Create it, Choose how they get in, Send a message, Find your chats again), an
   * action rather than a still screen (Use the keyboard, Move a task to another day), a list the browser draws itself
   * (Finish the task: the Status list), or an AI answer, which no picture ever shows.
   */
  const NO_PICTURE = [
    'Fill in the details',
    'Save it',
    'Finish the task',
    'One day at a time',
    'Use the keyboard',
    'Name it',
    'Choose the status, owner and team',
    'Create it',
    'Move a task to another day',
    'Send a message',
    'Check the answer',
    'Changes only when you confirm',
    'Find your chats again',
    'Choose how they get in',
    // Revision 7: words only — a setting with no screen of its own, the door screen's buttons (only on the room's
    // tablet), a dialog step already shown, or a step in another person's view.
    'Pause or quiet hours',
    'Start the import',
    'Changed your mind?',
    'Co-organizers',
    'Sign someone out',
    'Send one in three steps',
    'Appreciation managers',
    'What the person sees',
    'A room for a meeting',
    'End early or extend',
    'Book at the door',
    'Reports and the on/off switch',
  ];
  const all = () => STARTER_COURSES.flatMap((c) => steps(c));

  it('each of the 19 steps shows its new picture (one step each, a file of its own)', () => {
    for (const [title, image] of NEW_PICTURES) {
      const found = all().filter((s) => s.title === title);
      expect(found, title).toHaveLength(1);
      expect(found[0]!.image, title).toBe(image);
    }
    expect(new Set(NEW_PICTURES.map(([, image]) => image)).size).toBe(NEW_PICTURES.length);
    for (const [, image] of NEW_PICTURES) expect(all().filter((s) => s.image === image), image).toHaveLength(1);
  });

  it('only the steps with no distinct still screen are left without a picture', () => {
    // Revision 11's steps are words only for now (their pictures follow the new videos).
    expect(all().filter((s) => !s.image && !REV11_STEPS.has(s)).map((s) => s.title).sort()).toEqual([...NO_PICTURE].sort());
    expect(all().filter((s) => REV11_STEPS.has(s) && (s.image || s.alt))).toEqual([]);
  });

  it('the new descriptions say what the pictures show', () => {
    const alt = (image: string) => all().find((s) => s.image === image)?.alt ?? '';
    expect(alt('start-learning-hub.webp')).toMatch(/My learning/);
    expect(alt('start-learning-hub.webp')).toMatch(/Continue/);
    expect(alt('meetings-follow-up.webp')).toMatch(/From meeting/);
    expect(alt('admin-deactivate.webp')).toMatch(/Deactivate/);
    expect(alt('admin-logs.webp')).toMatch(/Audit Logs/);
    expect(alt('portal-notices.webp')).toMatch(/Change password/);
  });
});

/**
 * 1.24.5 (revision 6): "Change the columns" showed the Manage columns panel from before 1.23.37's compact table. Retaken
 * on v1.24.4 at the old file's size (recipe: .superpowers/s5/starter/capture-starter.mjs, `webp-fit`); the revision
 * brings it to sites whose built-in course nobody edited.
 */
describe('starter content revision 6: the Manage columns picture shows the compact table', () => {
  const OLD_PANEL_SHA256 = '39589cf05dacab1b0854d9955a776aee5f070515e9b4474f4d4667a79bfb5170';

  it('board-columns.webp is a new picture at the old one’s size (1280×597 WebP)', async () => {
    const content = readFileSync(join(ASSETS, 'board-columns.webp'));
    expect(createHash('sha256').update(content).digest('hex')).not.toBe(OLD_PANEL_SHA256);
    const meta = await sharp(content).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 1280, 597]);
  });

  it('its description says what the table shows: name, status, how many tasks, Visible, order, and Add a column', () => {
    const step = steps(training()).find((s) => s.image === 'board-columns.webp')!;
    expect(step.title).toBe('Change the columns');
    expect(step.alt).toMatch(/table/);
    expect(step.alt).toMatch(/how many tasks/);
    expect(step.alt).not.toMatch(/mapped status/);
  });
});

/**
 * 1.23.33 (revision 4): the full Learning Hub check read every lesson against the site of 1.23.32. Its words now say
 * what the site shows; the pictures were retaken with sample names only (owner rule 13 Nov: Contoso Engineering,
 * Fabrikam Logistics, Northwind Trading — never a real company).
 */
describe('starter content revision 4: the words match the site', () => {
  const stepOf = (module: string, title: string): StarterStep => {
    const s = guideSteps(lessonsOf(module)).find((x) => x.title === title);
    if (!s) throw new Error(`no step ${title}`);
    return s;
  };
  const quizOf = (module: string): StarterQuestion[] => lessonsOf(module).flatMap((l) => (l.kind === 'QUIZ' ? l.quiz.questions : []));

  it('Tasks: the details panel’s people are under Assigned (the New task window keeps Assignees)', () => {
    expect(stepOf('module:tasks', 'Change the status, priority or date').body).toContain('<strong>Assigned</strong>');
    expect(stepOf('module:tasks', 'Change the status, priority or date').body).not.toContain('Assignees');
    expect(stepOf('module:tasks', 'Fill in the details').body).toContain('<strong>Assignees</strong>');
  });

  it('Tasks: the project and column are filled in for you; the title is the one thing you must type', () => {
    expect(stepOf('module:tasks', 'Fill in the details').body).toMatch(/<strong>Column<\/strong>/);
    expect(stepOf('module:tasks', 'Fill in the details').body).toMatch(/only thing you must type/);
    const q = quizOf('module:tasks').find((x) => /what must you type/.test(x.prompt));
    expect(q?.options.filter((o) => o.correct).map((o) => o.text)).toEqual(['Only the task title']);
  });

  it('Your settings: the password is on Your profile, Settings holds notifications and Calendar & dates', () => {
    const s = stepOf('module:getting-started', 'Your settings');
    expect(s.body).toContain('<strong>Your profile</strong>');
    expect(s.body).toContain('<strong>Calendar &amp; dates</strong>');
    expect(s.body).not.toMatch(/Settings<\/strong> to change your profile, password/);
    expect(courseText(training())).not.toMatch(/password is changed in Settings/);
  });

  it('The Learning Hub step: the built-in course, and other courses your company may add', () => {
    const s = stepOf('module:getting-started', 'The Learning Hub');
    expect(s.body).not.toMatch(/has one course/);
    expect(s.body).toMatch(/other courses/);
  });

  it('Kanban: an overdue card shows a red Overdue badge', () => {
    expect(stepOf('module:board', 'Read a card').body).toContain('<strong>Overdue</strong>');
    expect(courseText(training())).not.toMatch(/A red date means/);
  });

  it('Projects: the status tabs start with All', () => {
    expect(stepOf('module:projects', 'Open Projects').body).toMatch(/<strong>All<\/strong>, <strong>Active<\/strong>/);
  });

  it('Calendar quiz: “On which day does a task show?” agrees with the step (a task with a start date is a bar); prompt and options kept', () => {
    const q = quizOf('module:calendar').find((x) => x.prompt === 'On which day does a task show on the calendar?')!;
    expect(q.options.map((o) => o.text)).toEqual(['On its due date', 'On the day it was created', 'On the first day of the month', 'Only on today']);
    expect(q.options[0]!.feedback).toMatch(/bar from its start to its due date/);
    expect(q.explanation).toMatch(/bar from its start to its due date/);
  });

  it('Calendar: a task with a start date is a bar, dragging moves its dates, Show picks meetings (not More filters)', () => {
    expect(stepOf('module:calendar', 'Open the calendar').body).toMatch(/start date/);
    const move = stepOf('module:calendar', 'Move a task to another day').body;
    expect(move).toMatch(/⚑/);
    expect(move).toMatch(/<strong>Undo<\/strong>/);
    const see = stepOf('module:calendar', 'Choose what you see');
    expect(see.body).toContain('<strong>Show</strong>');
    expect(see.body).not.toMatch(/completed tasks and meetings/);
    expect(see.alt).not.toMatch(/Show meetings/);
    expect(see.alt).toMatch(/Show tasks of archived projects/);
  });

  it('Admin settings: System Settings lists its cards in the page’s order, with Companies and the Error log; Training manager is taught', () => {
    const sys = stepOf('module:admin', 'System Settings');
    const order = ['Notification &amp; Scheduling', 'KPI targets', 'Companies', 'Task carry-forward', 'Weekly management summary', 'Accounts', 'Learning Hub', 'Daily email', 'Backups', 'Error log'];
    let at = -1;
    for (const w of order) {
      const i = sys.body.indexOf(w);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
    expect(sys.alt).toMatch(/Companies/);
    expect(stepOf('module:admin', 'Change an account').body).toContain('<strong>Training manager</strong>');
  });

  it('small facts: Chat’s badge leaves out muted and archived conversations; N opens a page’s own New…', () => {
    expect(courseText(training())).toMatch(/muted and archived conversations aren’t counted/);
    expect(stepOf('module:tasks', 'Start a new task').body).toMatch(/<strong>N<\/strong> on most pages/);
  });

  it('no real company or client name anywhere in the words (sample names only)', () => {
    for (const c of STARTER_COURSES) expect(courseText(c)).not.toMatch(/\b(gulf energy|oxy|pdo|petroleum development|occidental|prolens)\b/i);
  });
});

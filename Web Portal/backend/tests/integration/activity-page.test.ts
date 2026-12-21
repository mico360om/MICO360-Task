import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { testPrisma } from './test-prisma';

// Activity page (21 Dec 2026) on a real database: the period's figures, the tasks that changed in it, the list's older
// pages and the people to filter by — with the feed's own scope, through the real routes. Rows sit in 2032 (Muscat days).
const prisma = testPrisma();
let w: CompanyWorld;
let api: CompanyApp;
const PERIOD = 'from=2032-03-10&to=2032-03-16';
type Viewer = CompanyWorld['as']['ana'];
type Figures = { changes: number; tasks: number; created: number; completed: number; moved: number; assigned: number };
type TaskRow = { task: { id: string; key: string; status: { name: string; category: string }; project: { id: string }; assignees: { name: string }[]; archived: boolean }; changes: number; latest: { action: string; actor: { name: string } | null } };
type Tasks = { data: TaskRow[]; next: string | null; total: number };
type Feed = { data: { id: string; action: string; projectId: string }[]; next: string | null };
const figures = async (v: Viewer, q = '', h?: Record<string, string>) => (await api.get(v, `/activity/summary?${PERIOD}${q}`, h)) as Figures;
const tasksPage = async (v: Viewer, q = '', h?: Record<string, string>) => (await api.getRaw(v, `/activity/tasks?${PERIOD}${q}`, h)).json() as Tasks;
const feed = async (v: Viewer, q = '', h?: Record<string, string>) => (await api.getRaw(v, `/activity/feed?${q}`, h)).json() as Feed;
const f = (changes: number, tasks: number, created = 0, completed = 0, moved = 0, assigned = 0): Figures => ({ changes, tasks, created, completed, moved, assigned });
const none = f(0, 0);
let deletedTask = '';
let gone = '';

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  const { people, projects, tasks } = w;
  const columnOf = async (projectId: string) => (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId } })).id;
  deletedTask = (await prisma.task.create({ data: { key: `DEL${w.tag.toUpperCase()}-1`, title: 'Deleted', projectId: projects.PA, columnId: await columnOf(projects.PA), createdById: people.ana, deletedAt: new Date() } })).id;
  gone = (await prisma.project.create({ data: { code: `GN${w.tag.toUpperCase()}`, name: 'Deleted project', status: 'ACTIVE', createdById: people.admin, ownerId: people.ana, mainCompanyId: w.companies.A, companies: { create: { companyId: w.companies.A } }, deletedAt: new Date() } })).id;
  const line = (projectId: string, taskId: string | null, userId: string, action: string, iso: string, meta?: object) => ({ projectId, taskId, userId, action, createdAt: new Date(iso), ...(meta ? { meta } : {}) });
  await prisma.activity.createMany({
    data: [
      // PA: TA1 — created, completed, reopened, completed again as an approval; TA2 — assigned; a deleted task moved.
      line(projects.PA, tasks.TA1, people.ana, 'CREATED', '2032-03-09T20:00:00Z'), // 10 Mar 00:00 in Muscat: in
      line(projects.PA, tasks.TA1, people.ana, 'CREATED', '2032-03-09T19:59:59Z'), // 9 Mar: out
      line(projects.PA, tasks.TA1, people.ana, 'COMPLETED', '2032-03-11T08:00:00Z'),
      line(projects.PA, tasks.TA1, people.cat, 'REOPENED', '2032-03-12T08:00:00Z'),
      line(projects.PA, tasks.TA1, people.cat, 'APPROVED', '2032-03-13T08:00:00Z'),
      line(projects.PA, tasks.TA2, people.cat, 'ASSIGNED', '2032-03-14T08:00:00Z'),
      line(projects.PA, tasks.TA2, people.cat, 'UPDATED', '2032-03-14T08:00:00Z', { byRule: { id: 'r1', name: 'Nightly' } }),
      line(projects.PA, deletedTask, people.ana, 'MOVED', '2032-03-15T08:00:00Z'),
      line(projects.PA, null, people.admin, 'PROJECT_COMPANIES_CHANGED', '2032-03-15T09:00:00Z'),
      line(projects.PAB, tasks.TAB1, people.ben, 'MOVED', '2032-03-16T19:59:59Z'), // 16 Mar 23:59:59: in
      line(projects.PAB, tasks.TAB1, people.ben, 'MOVED', '2032-03-16T20:00:00Z'), // 17 Mar: out
      line(projects.PB, tasks.TB1, people.ben, 'MOVED', '2032-03-12T08:00:00Z'),
      line(projects.PC, tasks.TC1, people.gus, 'MOVED', '2032-03-12T08:00:00Z'),
      line(gone, null, people.ana, 'CREATED', '2032-03-12T08:00:00Z'),
      // A line kept in PA about a task that is in PB today: in the feed as ever, but its task is PB's to list.
      line(projects.PA, tasks.TB2, people.cat, 'MOVED', '2032-03-12T09:00:00Z'),
    ],
  });
  api = await buildCompanyApp(prisma);
});
afterAll(async () => {
  await api?.close();
  await prisma.activity.deleteMany({ where: { projectId: { in: [...Object.values(w.projects), gone] } } });
  await prisma.task.deleteMany({ where: { id: deletedTask } });
  await prisma.project.deleteMany({ where: { id: gone } });
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('figures for a period', () => {
  it('ana (PA and PAB): the company’s days; reopenings aren’t completions; a deleted task’s lines count, the task doesn’t', async () => {
    expect(await figures(w.as.ana)).toEqual(f(10, 3, 1, 2, 3, 1));
  });
  it('are as many as the feed has', async () => {
    for (const [v, h] of [[w.as.ana], [w.as.cat], [w.as.cat, { 'x-company-id': w.companies.B }], [w.as.admin, { 'x-company-id': w.companies.A }]] as [Viewer, Record<string, string>?][]) {
      expect((await feed(v, PERIOD, h)).data).toHaveLength((await figures(v, '', h)).changes);
    }
  });
  it('someone in two companies: both; with Beta picked, Beta’s only', async () => {
    expect(await figures(w.as.cat)).toMatchObject({ changes: 10, tasks: 4 }); // PA's 9 lines and PB's 1; TB2 is hers to see
    expect(await figures(w.as.cat, '', { 'x-company-id': w.companies.B })).toEqual(f(1, 1, 0, 0, 1, 0));
  });
  it('an administrator: every live project (Alpha picked: PA and PAB); nobody else’s for someone on no live project', async () => {
    expect(await figures(w.as.admin)).toMatchObject({ changes: 12, created: 1 });
    expect(await figures(w.as.admin, '', { 'x-company-id': w.companies.A })).toEqual(f(10, 3, 1, 2, 3, 1));
    expect(await figures(w.as.gus)).toEqual(none);
    expect(await figures(w.as.amy)).toEqual(none);
  });
  it('one project, one person (a rule’s line is nobody’s); a project she isn’t on is nothing', async () => {
    expect(await figures(w.as.ana, `&projectId=${w.projects.PAB}`)).toEqual(f(1, 1, 0, 0, 1, 0));
    expect(await figures(w.as.ana, `&userId=${w.people.cat}`)).toEqual(f(4, 2, 0, 1, 1, 1));
    expect(await figures(w.as.ana, `&projectId=${w.projects.PB}`)).toEqual(none);
  });
});

describe('the tasks that changed', () => {
  it('the latest change first, each once, with its changes and what it is now; never a deleted task or one in a hidden project', async () => {
    const page = await tasksPage(w.as.ana);
    expect(page.data.map((r) => [r.task.id, r.changes, r.latest.action])).toEqual([
      [w.tasks.TAB1, 1, 'MOVED'],
      [w.tasks.TA2, 2, expect.stringMatching(/ASSIGNED|UPDATED/)],
      [w.tasks.TA1, 4, 'APPROVED'],
    ]);
    expect(page).toMatchObject({ total: 3, next: null });
    expect(page.data[2]!.task).toMatchObject({ status: { name: 'To Do', category: 'TODO' }, project: { id: w.projects.PA }, archived: false, assignees: [{ name: `Ana Alpha ${w.tag}` }] });
  });
  it('is as many as the Tasks worked on figure, for each reader', async () => {
    for (const [v, h] of [[w.as.ana], [w.as.cat], [w.as.gus], [w.as.admin, { 'x-company-id': w.companies.A }]] as [Viewer, Record<string, string>?][]) {
      const page = await tasksPage(v, '', h);
      expect(page.total).toBe((await figures(v, '', h)).tasks);
      expect(page.data).toHaveLength(page.total);
    }
  });
  it('a kind and a person narrow the tasks, their counts and their latest change', async () => {
    const done = await tasksPage(w.as.ana, '&kind=COMPLETED');
    expect(done.data.map((r) => [r.task.id, r.changes, r.latest.action])).toEqual([[w.tasks.TA1, 3, 'APPROVED']]);
    const ana = await tasksPage(w.as.ana, `&userId=${w.people.ana}`);
    expect(ana.data.map((r) => [r.task.id, r.changes, r.latest.action])).toEqual([[w.tasks.TA1, 2, 'COMPLETED']]);
    expect((await feed(w.as.ana, `${PERIOD}&taskId=${w.tasks.TA1}&userId=${w.people.ana}`)).data.map((r) => r.action)).toEqual(['COMPLETED', 'CREATED']);
  });
  it('pages 25 at a time, no task twice or missed — even among changes at the same moment', async () => {
    const columnId = (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: w.projects.PAB } })).id;
    const ids = Array.from({ length: 60 }, (_, i) => `pg-${w.tag}-${String(i).padStart(2, '0')}`);
    await prisma.task.createMany({ data: ids.map((id, i) => ({ id, key: `PG${w.tag.toUpperCase()}-${i}`, title: `Page ${i}`, projectId: w.projects.PAB, columnId, createdById: w.people.ben })) });
    await prisma.activity.createMany({ data: ids.map((taskId, i) => ({ taskId, projectId: w.projects.PAB, userId: w.people.ben, action: 'CREATED', createdAt: new Date(Date.UTC(2032, 5, 1, 8, 0, i < 40 ? 0 : i)) })) });
    try {
      const seen: string[] = [];
      let cursor: string | null = null;
      const sizes: number[] = [];
      do {
        const page = (await api.getRaw(w.as.ana, `/activity/tasks?from=2032-06-01&to=2032-06-01${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).json() as Tasks;
        expect(page.total).toBe(60);
        sizes.push(page.data.length);
        seen.push(...page.data.map((r) => r.task.id));
        cursor = page.next;
      } while (cursor);
      expect(sizes).toEqual([25, 25, 10]);
      expect(new Set(seen).size).toBe(60);
      // The list, 50 at a time, the same way.
      const first = await feed(w.as.ana, 'from=2032-06-01&to=2032-06-01');
      const second = await feed(w.as.ana, `from=2032-06-01&to=2032-06-01&before=${first.next}`);
      expect([first.data.length, second.data.length, second.next]).toEqual([50, 10, null]);
      expect(new Set([...first.data, ...second.data].map((r) => r.id)).size).toBe(60);
    } finally {
      await prisma.activity.deleteMany({ where: { taskId: { in: ids } } });
      await prisma.task.deleteMany({ where: { id: { in: ids } } });
    }
  });
});

describe('people to filter by, and the calendar with the same filters', () => {
  it('names only who made changes she can see', async () => {
    // The last year, so lines of today (the 2032 ones are later still, and count).
    const people = (await api.get(w.as.ana, '/activity/people')) as { id: string; name: string }[];
    const ids = people.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([w.people.ana, w.people.cat, w.people.ben, w.people.admin]));
    expect(ids).not.toContain(w.people.gus);
    expect(await api.get(w.as.gus, '/activity/people')).toEqual([]);
  });
  it('a day’s count and its lines follow the project and the person', async () => {
    expect(await api.get(w.as.ana, `/activity?${PERIOD}&userId=${w.people.cat}&projectId=${w.projects.PA}`)).toEqual([{ day: '2032-03-12', count: 2 }, { day: '2032-03-13', count: 1 }, { day: '2032-03-14', count: 1 }]);
    const day = (await api.getRaw(w.as.ana, `/activity?day=2032-03-14&userId=${w.people.cat}`)).json() as Feed;
    expect(day.data.map((r) => r.action)).toEqual(['ASSIGNED']);
  });
});

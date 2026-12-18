import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportDataSource } from '../../src/modules/reports/prisma-report-data-source';
import { createReportService, type ReportDataSource, type ReportFilter } from '../../src/modules/reports/report-service';
import { cachedReportData } from '../../src/modules/reports/report-scope';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Speed (Dec 2026, audit fix 5): the reports now read only their scope (projects, person, period) from the database
// and share one read for 30 s. Every report, for every kind of viewer, must give exactly what reading every task gave.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RPS');
const TZ = 'Asia/Muscat';
const NOW = () => new Date('2026-12-18T08:00:00Z');

const source = createPrismaReportDataSource(prisma);
/** The old read: every task, whatever was asked (the figures were then filtered in memory). */
const everything: ReportDataSource = { getTasks: () => source.getTasks(), getUsers: () => source.getUsers() };

let P: Awaited<ReturnType<typeof w.project>>[] = [];
let people: { id: string }[] = [];

beforeAll(async () => {
  await w.clean();
  const owner = await w.user(true);
  people = [owner, await w.user(), await w.user(), await w.user()];
  P = [await w.project(owner.id, [people[1]!.id]), await w.project(owner.id, [people[2]!.id]), await w.project(owner.id, [people[1]!.id, people[3]!.id])];
  const at = (iso: string) => new Date(iso);
  let n = 0;
  // A spread of tasks across the period's edges: made before / inside / after, finished before / inside / never,
  // Done without a completion time, archived open and done, waiting for approval, several people each.
  const shapes: Array<{ col: 'todo' | 'doing' | 'done'; created: string; completed?: string; due?: string; archived?: boolean; approval?: boolean; who: number[] }> = [
    { col: 'todo', created: '2026-09-15T08:00:00Z', due: '2026-10-01T00:00:00Z', who: [1] },
    { col: 'doing', created: '2026-10-31T21:30:00Z', due: '2026-11-03T00:00:00Z', who: [1, 2] },
    { col: 'done', created: '2026-10-02T08:00:00Z', completed: '2026-10-31T19:59:00Z', due: '2026-10-30T00:00:00Z', who: [2] },
    { col: 'done', created: '2026-10-02T08:00:00Z', completed: '2026-10-31T20:01:00Z', due: '2026-11-02T00:00:00Z', who: [3] },
    { col: 'done', created: '2026-11-10T08:00:00Z', who: [1] }, // Done without a completion time
    { col: 'todo', created: '2026-11-30T20:30:00Z', due: '2026-12-01T00:00:00Z', who: [] },
    { col: 'todo', created: '2026-12-10T08:00:00Z', due: '2026-12-12T00:00:00Z', who: [3] },
    { col: 'doing', created: '2026-11-05T08:00:00Z', due: '2026-11-08T00:00:00Z', approval: true, who: [2] },
    { col: 'todo', created: '2026-11-05T08:00:00Z', due: '2026-11-09T00:00:00Z', archived: true, who: [1] },
    { col: 'done', created: '2026-11-05T08:00:00Z', completed: '2026-11-20T08:00:00Z', archived: true, who: [1, 3] },
    { col: 'done', created: '2026-08-05T08:00:00Z', completed: '2026-08-20T08:00:00Z', who: [2] },
    { col: 'todo', created: '2026-12-17T08:00:00Z', due: '2026-12-25T00:00:00Z', who: [1] },
  ];
  for (const p of P) {
    for (const s of shapes) {
      const t = await w.task(p.p.id, p.p.code, p[s.col].id, people[0]!.id, {
        title: `Report row ${++n}`,
        createdAt: at(s.created),
        ...(s.completed ? { completedAt: at(s.completed) } : {}),
        ...(s.due ? { dueDate: at(s.due) } : {}),
        ...(s.archived ? { archivedAt: at('2026-12-01T08:00:00Z'), archivedById: people[0]!.id } : {}),
        ...(s.approval ? { approvalRequestedAt: at('2026-11-07T08:00:00Z') } : {}),
      });
      for (const i of s.who) await prisma.taskAssignee.create({ data: { taskId: t.id, userId: people[i]!.id } });
    }
  }
});
afterAll(async () => {
  await w.clean();
  await prisma.$disconnect();
});

describe('reports read their scope from the database: the same figures for every viewer', () => {
  it('administrator, Manager (one company), "my projects only", project and person filters, periods, Include archived', async () => {
    const ids = () => P.map((p) => p.p.id);
    const viewers: Record<string, Pick<ReportFilter, 'projectIds' | 'peopleIds'>> = {
      administrator: {},
      'Manager of one company': { projectIds: [ids()[0]!, ids()[2]!], peopleIds: [people[1]!.id, people[3]!.id] },
      'my projects only': { projectIds: [ids()[1]!], peopleIds: [] },
      'no projects': { projectIds: [], peopleIds: [] },
    };
    const asks: ReportFilter[] = [
      {},
      { projectId: ids()[0]! },
      { userId: people[1]!.id },
      { projectId: ids()[2]!, userId: people[3]!.id },
      { from: '2026-11-01', to: '2026-11-30' },
      { from: '2026-11-01', to: '2026-11-30', includeArchived: true },
      { from: '2026-12-01', to: '2027-01-15', userId: people[1]!.id },
      { from: '2026-10-31', to: '2026-10-31' },
      { includeArchived: true },
    ];
    const old = createReportService({ data: everything, timeZone: TZ, now: NOW });
    const fresh = createReportService({ data: cachedReportData(source, { ttlMs: 30_000 }), timeZone: TZ, now: NOW });
    let compared = 0;
    for (const [who, scope] of Object.entries(viewers)) {
      for (const ask of asks) {
        const f = { ...scope, ...ask };
        const label = `${who} ${JSON.stringify(ask)}`;
        expect(await fresh.taskStatusReport(f), label).toEqual(await old.taskStatusReport(f));
        expect(await fresh.projectPerformanceReport(f), label).toEqual(await old.projectPerformanceReport(f));
        expect(await fresh.workloadReport(f), label).toEqual(await old.workloadReport(f));
        expect(await fresh.completionReport(f), label).toEqual(await old.completionReport(f));
        expect(await fresh.taskListReport(f), label).toEqual(await old.taskListReport(f));
        const range = { from: ask.from ?? '2026-11-19', to: ask.to ?? '2026-12-18' };
        expect(await fresh.timeSeriesReport({ ...f, ...range }), label).toEqual(await old.timeSeriesReport({ ...f, ...range }));
        compared += 6;
      }
    }
    expect(compared).toBe(4 * 9 * 6);
    // The world's own tasks are really in the figures (not two empty answers agreeing).
    const mine = await old.taskListReport({ projectIds: ids() });
    expect(mine.length).toBeGreaterThan(20);
  });

  it('the narrowed read is smaller than every task', async () => {
    const all = await source.getTasks();
    const one = await source.getTasks({ projectId: P[0]!.p.id, userId: people[1]!.id, createdBefore: new Date('2026-12-02T00:00:00Z'), doneSince: new Date('2026-10-31T00:00:00Z') });
    expect(one.length).toBeGreaterThan(0);
    expect(one.length).toBeLessThan(all.length);
    expect(one.every((t) => t.projectId === P[0]!.p.id && t.assigneeIds.includes(people[1]!.id))).toBe(true);
  });
});

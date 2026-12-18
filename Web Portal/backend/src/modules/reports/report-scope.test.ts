import { describe, it, expect } from 'vitest';
import { createReportService, type ReportDataSource, type ReportScope, type ReportTask } from './report-service';
import { cachedReportData } from './report-scope';

// Speed (Dec 2026, audit fix 5): each report call read every task in the system, then filtered. The service now
// tells the data source what it may narrow by (projects, person, the period) — a superset of what counts — and the
// page's calls share one read for a short while. The figures never change.
const T = (id: string, extra: Partial<ReportTask>): ReportTask => ({
  id, projectId: 'p1', projectName: 'Acme', columnCategory: 'TODO', createdAt: new Date('2026-11-01T08:00:00Z'), dueDate: null, completedAt: null, assigneeIds: [], key: id, title: id, ...extra,
});
const ALL: ReportTask[] = [
  T('a', { assigneeIds: ['u1'] }),
  T('b', { projectId: 'p2', projectName: 'Fabrikam', assigneeIds: ['u2'], dueDate: new Date('2026-11-05T00:00:00Z') }),
  T('c', { columnCategory: 'DONE', completedAt: new Date('2026-10-01T08:00:00Z'), assigneeIds: ['u1'] }),
  T('d', { createdAt: new Date('2026-12-15T08:00:00Z'), assigneeIds: ['u2'] }),
  T('e', { projectId: 'p3', projectName: 'Northwind', columnCategory: 'DONE', completedAt: new Date('2026-11-20T08:00:00Z') }),
];

function source(log: (ReportScope | undefined)[] = []): ReportDataSource {
  return {
    // A faithful narrowing: only what the scope rules out (the test checks the service never asks for less).
    async getTasks(scope) {
      log.push(scope);
      return ALL.filter(
        (t) =>
          (!scope?.projectIds || scope.projectIds.includes(t.projectId)) &&
          (!scope?.projectId || t.projectId === scope.projectId) &&
          (!scope?.userId || t.assigneeIds.includes(scope.userId)) &&
          (!scope?.createdBefore || t.createdAt < scope.createdBefore) &&
          (!scope?.doneSince || !t.completedAt || t.completedAt >= scope.doneSince),
      );
    },
    async getUsers() {
      return [{ id: 'u1', username: 'sam' }, { id: 'u2', username: 'lee' }];
    },
  };
}
const whole: ReportDataSource = { getTasks: async () => ALL, getUsers: source().getUsers };
const NOW = () => new Date('2026-12-18T08:00:00Z');

describe('reports narrow their read; the figures stay the same', () => {
  const filters = [
    {},
    { projectId: 'p1' },
    { userId: 'u1' },
    { projectIds: ['p1', 'p3'], peopleIds: ['u1'] },
    { projectIds: [] },
    { from: '2026-11-01', to: '2026-11-30' },
    { from: '2026-11-01', to: '2026-11-30', projectId: 'p1', includeArchived: true },
  ];
  it('every report gives the same answer from the narrowed read', async () => {
    const log: (ReportScope | undefined)[] = [];
    const narrowed = createReportService({ data: source(log), timeZone: 'Asia/Muscat', now: NOW });
    const old = createReportService({ data: whole, timeZone: 'Asia/Muscat', now: NOW });
    for (const f of filters) {
      expect(await narrowed.taskStatusReport(f), JSON.stringify(f)).toEqual(await old.taskStatusReport(f));
      expect(await narrowed.projectPerformanceReport(f)).toEqual(await old.projectPerformanceReport(f));
      expect(await narrowed.workloadReport(f)).toEqual(await old.workloadReport(f));
      expect(await narrowed.completionReport(f)).toEqual(await old.completionReport(f));
      expect(await narrowed.taskListReport(f)).toEqual(await old.taskListReport(f));
      expect(await narrowed.timeSeriesReport({ from: '2026-11-01', to: '2026-11-30', ...f })).toEqual(await old.timeSeriesReport({ from: '2026-11-01', to: '2026-11-30', ...f }));
    }
    // It did narrow: the project, the person and the period reached the data source.
    expect(log).toContainEqual(expect.objectContaining({ projectId: 'p1' }));
    expect(log).toContainEqual(expect.objectContaining({ userId: 'u1' }));
    expect(log).toContainEqual(expect.objectContaining({ projectIds: ['p1', 'p3'] }));
    expect(log.some((s) => s?.createdBefore instanceof Date && s.doneSince instanceof Date)).toBe(true);
  });
});

describe('cachedReportData: the page’s report calls share one read for a short while', () => {
  it('one read per scope within the time; concurrent calls share it; a new read after it', async () => {
    let clock = 0;
    const log: (ReportScope | undefined)[] = [];
    const cached = cachedReportData(source(log), { ttlMs: 30_000, now: () => clock });
    await Promise.all([cached.getTasks({ projectIds: ['p2', 'p1'] }), cached.getTasks({ projectIds: ['p1', 'p2'] }), cached.getTasks({ projectIds: ['p1', 'p2'] })]);
    expect(log).toHaveLength(1);
    await cached.getTasks({ projectIds: ['p1'] });
    expect(log).toHaveLength(2);
    clock = 29_000;
    await cached.getTasks({ projectIds: ['p1', 'p2'] });
    expect(log).toHaveLength(2);
    clock = 31_000;
    await cached.getTasks({ projectIds: ['p1', 'p2'] });
    expect(log).toHaveLength(3);
  });

  it('a change anywhere (clear) makes the next call read again — a page never shows figures from before a save', async () => {
    const log: (ReportScope | undefined)[] = [];
    const cached = cachedReportData(source(log), { ttlMs: 30_000, now: () => 0 });
    await cached.getTasks();
    await cached.getUsers();
    cached.clear();
    await cached.getTasks();
    expect(log).toHaveLength(2);
  });

  it('a failed read is not kept', async () => {
    let fail = true;
    let reads = 0;
    const cached = cachedReportData(
      { getTasks: async () => { reads++; if (fail) throw new Error('down'); return ALL; }, getUsers: async () => [] },
      { ttlMs: 30_000, now: () => 0 },
    );
    await expect(cached.getTasks()).rejects.toThrow('down');
    fail = false;
    expect(await cached.getTasks()).toHaveLength(ALL.length);
    expect(reads).toBe(2);
  });
});

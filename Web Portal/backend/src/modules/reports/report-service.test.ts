import { describe, it, expect } from 'vitest';
import { statusBreakdown, projectPerformance, userWorkload, completionStats, createReportService, applyReportFilter, type ReportTask } from './report-service';

const tasks: ReportTask[] = [
  { id: '1', projectId: 'p1', projectName: 'MICO', columnCategory: 'DONE', createdAt: new Date('2000-01-01'), dueDate: new Date('2000-01-01'), completedAt: new Date('2000-01-02'), assigneeIds: ['u1'] },
  { id: '2', projectId: 'p1', projectName: 'MICO', columnCategory: 'IN_PROGRESS', createdAt: new Date('2000-01-01'), dueDate: new Date('2000-01-01'), completedAt: null, assigneeIds: ['u1', 'u2'] },
  { id: '3', projectId: 'p2', projectName: 'RIG', columnCategory: 'TODO', createdAt: new Date('2000-01-01'), dueDate: new Date('2999-01-01'), completedAt: null, assigneeIds: ['u2'] },
];

describe('statusBreakdown', () => {
  it('counts tasks per column category', () => {
    expect(statusBreakdown(tasks)).toEqual({ DONE: 1, IN_PROGRESS: 1, TODO: 1 });
  });
});

describe('projectPerformance', () => {
  it('computes totals, overdue and completion % per project', () => {
    const perf = projectPerformance(tasks);
    const mico = perf.find((p) => p.projectId === 'p1')!;
    expect(mico.total).toBe(2);
    expect(mico.completed).toBe(1);
    expect(mico.overdue).toBe(1); // task 2: past due & not done
    expect(mico.completionPct).toBe(50);
  });

  it('treats a task completed outside the DONE column as done, not overdue', () => {
    // A task moved out of DONE via PUT can keep completedAt set while in a non-DONE column.
    // Reports must count it as completed and never overdue — matching My Tasks / task-filter.
    const t: ReportTask[] = [
      { id: '9', projectId: 'p9', projectName: 'X', columnCategory: 'IN_PROGRESS', createdAt: new Date('2000-01-01'), dueDate: new Date('2000-01-01'), completedAt: new Date('2000-02-01'), assigneeIds: [] },
    ];
    const perf = projectPerformance(t)[0]!;
    expect(perf.completed).toBe(1);
    expect(perf.overdue).toBe(0);
    expect(perf.completionPct).toBe(100);
  });
});

describe('projectPerformance — 1.23.5 completion by weight', () => {
  const t = (id: string, done: boolean, weight: number, byWeight: boolean): ReportTask => ({
    id,
    projectId: byWeight ? 'pw' : 'pc',
    projectName: byWeight ? 'Weighed' : 'Counted',
    columnCategory: done ? 'DONE' : 'TODO',
    createdAt: new Date('2000-01-01'),
    dueDate: null,
    completedAt: done ? new Date('2000-01-02') : null,
    assigneeIds: [],
    weight,
    byWeight,
  });

  it('a project counting by weight: finished weight ÷ total weight; counted projects as before', () => {
    const perf = projectPerformance([t('a', true, 8, true), t('b', false, 2, true), t('c', false, 10, true), t('d', true, 8, false), t('e', false, 1, false)]);
    expect(perf.find((p) => p.projectId === 'pw')).toMatchObject({ total: 3, completed: 1, completionPct: 40, completionBy: 'WEIGHT' });
    expect(perf.find((p) => p.projectId === 'pc')).toMatchObject({ total: 2, completed: 1, completionPct: 50, completionBy: 'COUNT' });
  });
});

describe('userWorkload', () => {
  it('counts assigned/completed/overdue per user', () => {
    const wl = userWorkload(tasks, [{ id: 'u1', username: 'ada' }, { id: 'u2', username: 'omar' }]);
    const ada = wl.find((w) => w.userId === 'u1')!;
    expect(ada.assigned).toBe(2);
    expect(ada.completed).toBe(1);
    expect(ada.overdue).toBe(1);
    const omar = wl.find((w) => w.userId === 'u2')!;
    expect(omar.assigned).toBe(2);
    expect(omar.overdue).toBe(1);
  });
});

describe('completionStats', () => {
  it('splits completed tasks into on-time vs late by completedAt vs dueDate', () => {
    const t: ReportTask[] = [
      { id: 'a', projectId: 'p', projectName: 'X', columnCategory: 'DONE', createdAt: new Date('2000-01-01'), dueDate: new Date('2000-01-10'), completedAt: new Date('2000-01-05'), assigneeIds: [] }, // on time
      { id: 'b', projectId: 'p', projectName: 'X', columnCategory: 'DONE', createdAt: new Date('2000-01-01'), dueDate: new Date('2000-01-10'), completedAt: new Date('2000-01-20'), assigneeIds: [] }, // late
      { id: 'c', projectId: 'p', projectName: 'X', columnCategory: 'DONE', createdAt: new Date('2000-01-01'), dueDate: null, completedAt: new Date('2000-01-05'), assigneeIds: [] }, // unclassified (no due date)
      { id: 'd', projectId: 'p', projectName: 'X', columnCategory: 'TODO', createdAt: new Date('2000-01-01'), dueDate: new Date('2999-01-01'), completedAt: null, assigneeIds: [] }, // not done
    ];
    const s = completionStats(t);
    expect(s.total).toBe(4);
    expect(s.completed).toBe(3);
    expect(s.onTime).toBe(1);
    expect(s.late).toBe(1);
    expect(s.unclassified).toBe(1);
    expect(s.onTimeRate).toBe(50); // 1 of 2 classifiable
  });
});

describe('due dates are company-time calendar days', () => {
  const tz = 'Asia/Muscat';
  const due = new Date('2026-09-30T00:00:00Z'); // due on the 30th (stored as UTC midnight = 04:00 Muscat)

  it('a task finished later on its due day is on time; the next day is late', () => {
    const t = (completedAt: string): ReportTask => ({ id: completedAt, projectId: 'p', projectName: 'X', columnCategory: 'DONE', createdAt: due, dueDate: due, completedAt: new Date(completedAt), assigneeIds: [] });
    const s = completionStats([t('2026-09-30T15:00:00Z'), t('2026-09-30T20:30:00Z')], tz); // 19:00 on the 30th / 00:30 on 1 Oct
    expect(s.onTime).toBe(1);
    expect(s.late).toBe(1);
  });

  it('a task due today is not overdue after 04:00', () => {
    const open: ReportTask = { id: 'o', projectId: 'p', projectName: 'X', columnCategory: 'TODO', createdAt: due, dueDate: due, completedAt: null, assigneeIds: ['u1'] };
    expect(projectPerformance([open], tz, new Date('2026-09-30T10:00:00Z'))[0]!.overdue).toBe(0);
    expect(projectPerformance([open], tz, new Date('2026-09-30T20:30:00Z'))[0]!.overdue).toBe(1);
    expect(userWorkload([open], [{ id: 'u1', username: 'ada' }], tz, new Date('2026-09-30T10:00:00Z'))[0]!.overdue).toBe(0);
  });
});

describe('a task waiting for approval is not overdue while it waits (owner, 30 Oct; ruling 45)', () => {
  const now = new Date('2026-10-30T06:00:00Z');
  const late = { id: 'w', projectId: 'p1', projectName: 'MICO', columnCategory: 'REVIEW', createdAt: new Date('2026-10-01'), dueDate: new Date('2026-10-20T00:00:00Z'), completedAt: null, assigneeIds: ['u1'] };
  const waiting: ReportTask = { ...late, approvalRequestedAt: new Date('2026-10-25T08:00:00Z') };

  it('leaves it out of the projects’ and the people’s overdue counts, and its row isn’t overdue', async () => {
    expect(projectPerformance([waiting], 'Asia/Muscat', now)[0]!.overdue).toBe(0);
    expect(userWorkload([waiting], [{ id: 'u1', username: 'ada' }], 'Asia/Muscat', now)[0]!.overdue).toBe(0);
    const svc = createReportService({ data: { async getTasks() { return [waiting]; }, async getUsers() { return []; } }, timeZone: 'Asia/Muscat', now: () => now });
    expect((await svc.taskListReport())[0]).toMatchObject({ overdue: false, done: false });
  });

  it('sent back (no longer waiting), it counts as overdue again', () => {
    expect(projectPerformance([{ ...late, approvalRequestedAt: null }], 'Asia/Muscat', now)[0]!.overdue).toBe(1);
    expect(userWorkload([late], [{ id: 'u1', username: 'ada' }], 'Asia/Muscat', now)[0]!.overdue).toBe(1);
  });
});

describe('applyReportFilter', () => {
  it('filters by project and by team member (assignee)', () => {
    expect(applyReportFilter(tasks, { projectId: 'p2' }).map((t) => t.id)).toEqual(['3']);
    expect(applyReportFilter(tasks, { userId: 'u1' }).map((t) => t.id)).toEqual(['1', '2']);
    expect(applyReportFilter(tasks, { projectId: 'p1', userId: 'u2' }).map((t) => t.id)).toEqual(['2']);
    expect(applyReportFilter(tasks, {})).toHaveLength(3);
  });

  it('keeps only a picked company’s projects (companies)', () => {
    expect(applyReportFilter(tasks, { projectIds: ['p2'] }).map((t) => t.id)).toEqual(['3']);
    expect(applyReportFilter(tasks, { projectIds: [] })).toEqual([]);
    expect(applyReportFilter(tasks, { projectIds: null })).toHaveLength(3);
    expect(applyReportFilter(tasks, { projectIds: ['p1'], userId: 'u2' }).map((t) => t.id)).toEqual(['2']);
  });
});

describe('ReportService', () => {
  const svc = () =>
    createReportService({
      data: { async getTasks() { return tasks; }, async getUsers() { return [{ id: 'u1', username: 'ada' }, { id: 'u2', username: 'omar' }]; } },
      timeZone: 'Asia/Muscat',
    });

  it('with a picked company, the workload rows are its people and whoever has a task there (companies)', async () => {
    const s = createReportService({
      data: { async getTasks() { return tasks; }, async getUsers() { return [{ id: 'u1', username: 'ada' }, { id: 'u2', username: 'omar' }, { id: 'u3', username: 'zara' }, { id: 'u4', username: 'yusuf' }]; } },
      timeZone: 'Asia/Muscat',
    });
    const people = (rows: { userId: string }[]) => rows.map((r) => r.userId).sort();
    // u4 belongs to the company; u1 and u2 have tasks in its projects; u3 has neither.
    expect(people(await s.workloadReport({ projectIds: ['p1'], peopleIds: ['u4'] }))).toEqual(['u1', 'u2', 'u4']);
    expect(people(await s.workloadReport({ projectIds: [], peopleIds: [] }))).toEqual([]);
    expect(people(await s.workloadReport({}))).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  it('produces reports from the data source', async () => {
    const s = svc();
    expect(await s.projectPerformanceReport()).toHaveLength(2);
    expect((await s.taskStatusReport()).DONE).toBe(1);
    expect(await s.workloadReport()).toHaveLength(2);
    expect((await s.completionReport()).completed).toBe(1);
  });

  it('applies the same project / team filters to every report', async () => {
    const s = svc();
    expect(await s.projectPerformanceReport({ projectId: 'p2' })).toEqual([expect.objectContaining({ projectId: 'p2', total: 1 })]);
    expect(await s.taskStatusReport({ projectId: 'p2' })).toEqual({ TODO: 1 });
    expect((await s.workloadReport({ userId: 'u2' })).map((w) => w.userId)).toEqual(['u2']);
    expect((await s.completionReport({ userId: 'u2' })).total).toBe(2);
  });

  it('names people in the workload report (full name, else username)', async () => {
    const s = createReportService({
      data: { async getTasks() { return tasks; }, async getUsers() { return [{ id: 'u1', username: 'ada', name: 'Ada Lovelace' }, { id: 'u2', username: 'omar' }]; } },
      timeZone: 'Asia/Muscat',
    });
    expect((await s.workloadReport()).map((w) => w.name)).toEqual(['Ada Lovelace', 'omar']);
  });

  it('lists the filtered tasks with readable details, open and soonest due first', async () => {
    const detailed: ReportTask[] = [
      { ...tasks[0]!, key: 'MICO-1', title: 'Write the plan', priority: 'HIGH', columnName: 'Done' },
      { ...tasks[1]!, key: 'MICO-2', title: 'مراجعة التقرير', priority: 'URGENT', columnName: 'In progress' },
      { ...tasks[2]!, key: 'RIG-1', title: 'Inspect rig', priority: 'NORMAL', columnName: 'To do' },
    ];
    const s = createReportService({
      data: { async getTasks() { return detailed; }, async getUsers() { return [{ id: 'u1', username: 'ada', name: 'Ada Lovelace' }, { id: 'u2', username: 'omar', name: 'Omar Ahmed' }]; } },
      timeZone: 'Asia/Muscat',
      now: () => new Date('2026-10-01T06:00:00Z'),
    });
    const rows = await s.taskListReport();
    expect(rows.map((r) => r.key)).toEqual(['MICO-2', 'RIG-1', 'MICO-1']);
    expect(rows[0]).toMatchObject({ title: 'مراجعة التقرير', projectName: 'MICO', status: 'In progress', category: 'IN_PROGRESS', priority: 'URGENT', assignees: ['Ada Lovelace', 'Omar Ahmed'], dueDate: '2000-01-01', overdue: true, done: false });
    expect(rows[2]).toMatchObject({ key: 'MICO-1', done: true, overdue: false, completedAt: new Date('2000-01-02') });
    expect((await s.taskListReport({ userId: 'u2' })).map((r) => r.key)).toEqual(['MICO-2', 'RIG-1']);
  });
});

describe('the time series follows the company week (company.weekStart)', () => {
  it('counts velocity in company weeks: Sunday until an administrator picks another day', async () => {
    const done: ReportTask = { id: 'a', projectId: 'p1', projectName: 'MICO', columnCategory: 'DONE', createdAt: new Date('2026-10-01T08:00:00Z'), dueDate: null, completedAt: new Date('2026-10-26T08:00:00Z'), assigneeIds: [] };
    const data = { async getTasks() { return [done]; }, async getUsers() { return []; } };
    const sunday = await createReportService({ data, timeZone: 'Asia/Muscat' }).timeSeriesReport({ from: '2026-10-20', to: '2026-10-27' });
    expect(sunday.velocity.map((v) => v.weekStart)).toEqual(['2026-10-18', '2026-10-25']);
    const monday = await createReportService({ data, timeZone: 'Asia/Muscat', weekStart: async () => 1 }).timeSeriesReport({ from: '2026-10-20', to: '2026-10-27' });
    expect(monday.velocity.map((v) => [v.weekStart, v.completed])).toEqual([['2026-10-19', 0], ['2026-10-26', 1]]);
  });
});

describe('a date range: every report counts the work in the period (owner, 16 Dec 2026)', () => {
  // Today: 16 Dec 2026 in Muscat. The range: this month (1–16 Dec).
  const now = new Date('2026-12-16T08:00:00Z');
  const at = (iso: string) => new Date(iso);
  const base = { projectName: 'Contoso Tower', priority: 'NORMAL' };
  const world: ReportTask[] = [
    // Carried over from November, still open and late.
    { ...base, id: 'carried', key: 'CT-1', projectId: 'p1', columnCategory: 'IN_PROGRESS', columnName: 'In progress', createdAt: at('2026-11-10T06:00:00Z'), dueDate: at('2026-12-05T00:00:00Z'), completedAt: null, assigneeIds: ['u1'] },
    // Finished in November: not in December's figures.
    { ...base, id: 'done-nov', key: 'CT-2', projectId: 'p1', columnCategory: 'DONE', columnName: 'Done', createdAt: at('2026-11-02T06:00:00Z'), dueDate: at('2026-11-20T00:00:00Z'), completedAt: at('2026-11-18T06:00:00Z'), assigneeIds: ['u1'] },
    // Made and finished in December, on time.
    { ...base, id: 'done-dec', key: 'CT-3', projectId: 'p1', columnCategory: 'DONE', columnName: 'Done', createdAt: at('2026-12-02T06:00:00Z'), dueDate: at('2026-12-10T00:00:00Z'), completedAt: at('2026-12-08T06:00:00Z'), assigneeIds: ['u2'] },
    // Made in December, open, not due yet.
    { ...base, id: 'new-dec', key: 'FB-1', projectId: 'p2', projectName: 'Fabrikam Depot', columnCategory: 'TODO', columnName: 'To do', createdAt: at('2026-12-12T06:00:00Z'), dueDate: at('2026-12-30T00:00:00Z'), completedAt: null, assigneeIds: ['u2'] },
  ];
  const svc = createReportService({
    data: { async getTasks() { return world; }, async getUsers() { return [{ id: 'u1', username: 'nora' }, { id: 'u2', username: 'sami' }]; } },
    timeZone: 'Asia/Muscat',
    now: () => now,
  });
  const dec = { from: '2026-12-01', to: '2026-12-16' };
  const nov = { from: '2026-11-01', to: '2026-11-30' };

  it('projects: open in the range (carried over included), completed inside it, overdue at its end', async () => {
    const rows = await svc.projectPerformanceReport(dec);
    expect(rows.find((r) => r.projectId === 'p1')).toMatchObject({ total: 2, completed: 1, overdue: 1, completionPct: 50 });
    expect(rows.find((r) => r.projectId === 'p2')).toMatchObject({ total: 1, completed: 0, overdue: 0 });
    // Last month: carried (open, due in Dec: not late then) and done-nov (finished then).
    expect(await svc.projectPerformanceReport(nov)).toEqual([expect.objectContaining({ projectId: 'p1', total: 2, completed: 1, overdue: 0 })]);
  });

  it('status, workload, completion and the task list count the same tasks', async () => {
    expect(await svc.taskStatusReport(dec)).toEqual({ IN_PROGRESS: 1, DONE: 1, TODO: 1 });
    const wl = await svc.workloadReport(dec);
    expect(wl.find((w) => w.userId === 'u1')).toMatchObject({ assigned: 1, completed: 0, overdue: 1 });
    expect(wl.find((w) => w.userId === 'u2')).toMatchObject({ assigned: 2, completed: 1, overdue: 0 });
    expect(await svc.completionReport(dec)).toMatchObject({ total: 3, completed: 1, onTime: 1, late: 0 });
    const list = await svc.taskListReport(dec);
    expect(list.map((r) => r.key).sort()).toEqual(['CT-1', 'CT-3', 'FB-1']);
    expect(list.find((r) => r.key === 'CT-1')).toMatchObject({ overdue: true });
  });

  it('the trend counts the same completions as the tiles', async () => {
    const series = await svc.timeSeriesReport(dec);
    expect(series.points.reduce((n, p) => n + p.completed, 0)).toBe((await svc.completionReport(dec)).completed);
    expect(series.points.at(-1)!.overdue).toBe((await svc.projectPerformanceReport(dec)).reduce((n, r) => n + r.overdue, 0));
  });

  it('without a range: all time, as before', async () => {
    expect((await svc.completionReport()).total).toBe(4);
    expect((await svc.projectPerformanceReport()).find((r) => r.projectId === 'p1')).toMatchObject({ total: 3, completed: 2 });
  });
});

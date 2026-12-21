import { describe, expect, it } from 'vitest';
import { createReportService, type ReportTask } from './report-service';

// Department Management: the Reports page's Departments tab counts groups of projects (each department's).
const at = (d: string) => new Date(`${d}T08:00:00Z`);
const task = (id: string, projectId: string, done: boolean, due: string | null, completed: string | null): ReportTask => ({
  id,
  projectId,
  projectName: projectId,
  columnCategory: done ? 'DONE' : 'TODO',
  createdAt: at('2026-12-01'),
  dueDate: due ? at(due) : null,
  completedAt: completed ? at(completed) : null,
  assigneeIds: [],
});
const tasks = [
  task('t1', 'pa', true, '2026-12-10', '2026-12-09'), // on time
  task('t2', 'pa', true, '2026-12-10', '2026-12-12'), // late
  task('t3', 'pa', false, '2026-12-15', null), // overdue
  task('t4', 'pb', false, null, null), // open
];
const svc = createReportService({ data: { getTasks: async () => tasks, getUsers: async () => [] }, timeZone: 'Asia/Muscat', now: () => at('2026-12-20') });

describe('department figures (Reports → Departments)', () => {
  it('per group of projects: open, overdue, done and the on-time rate, inside the filter’s scope', async () => {
    const out = await svc.groupFigures({}, new Map([['eng', new Set(['pa'])], ['ops', new Set(['pa', 'pb'])], ['empty', new Set<string>()]]));
    expect(out.get('eng')).toEqual({ total: 3, open: 1, overdue: 1, done: 2, onTimeRate: 50, activity: 0 });
    expect(out.get('ops')).toEqual({ total: 4, open: 2, overdue: 1, done: 2, onTimeRate: 50, activity: 0 });
    expect(out.get('empty')).toEqual({ total: 0, open: 0, overdue: 0, done: 0, onTimeRate: 0, activity: 0 });
    const scoped = await svc.groupFigures({ projectIds: ['pb'] }, new Map([['ops', new Set(['pa', 'pb'])]]));
    expect(scoped.get('ops')!.total).toBe(1); // a project outside the viewer's scope never counts
  });
});

describe('Department filter on every report', () => {
  const users = [
    { id: 'amal', username: 'amal' },
    { id: 'omar', username: 'omar' },
    { id: 'rana', username: 'rana' },
  ];
  const list = [
    { ...task('t1', 'pa', false, null, null), assigneeIds: ['amal'] },
    { ...task('t2', 'pb', false, null, null), assigneeIds: ['omar'] },
    { ...task('t3', 'pc', false, null, null), assigneeIds: ['rana'] },
  ];
  const s = createReportService({ data: { getTasks: async () => list, getUsers: async () => users }, timeZone: 'Asia/Muscat', now: () => at('2026-12-20') });

  it('"only" keeps the department’s projects and people; "except" leaves the others’ (No department)', async () => {
    const only = { departmentProjects: { only: ['pa'] }, departmentPeople: { only: ['amal'] } };
    expect((await s.projectPerformanceReport(only)).map((p) => p.projectId)).toEqual(['pa']);
    expect((await s.workloadReport(only)).map((u) => u.userId)).toEqual(['amal']);
    const except = { departmentProjects: { except: ['pa', 'pb'] }, departmentPeople: { except: ['amal', 'omar'] } };
    expect((await s.projectPerformanceReport(except)).map((p) => p.projectId)).toEqual(['pc']);
    expect((await s.workloadReport(except)).map((u) => u.userId)).toEqual(['rana']);
  });

  it('never widens a company pick: "only" is intersected with the pick’s projects', async () => {
    const out = await s.projectPerformanceReport({ projectIds: ['pb'], departmentProjects: { only: ['pa', 'pb'] } });
    expect(out.map((p) => p.projectId)).toEqual(['pb']);
  });
});

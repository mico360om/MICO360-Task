import { describe, expect, it } from 'vitest';
import { createReportService, type ActivityCount, type ActivityCountScope, type ReportDataSource, type ReportTask } from './report-service';
import { cachedReportData } from './report-scope';
import { ALL_SECTIONS, loadReportBundle, reportPdf, reportSheets } from './report-export';

// Activity count (owner, 21 Dec 2026): Admin → Reports shows how many changes the Activity page recorded — in all, per
// project, per person and per department — for the same period and filters as the rest of the report.
const task = (id: string, projectId: string, who: string[]): ReportTask => ({
  id, projectId, projectName: projectId, columnCategory: 'TODO', createdAt: new Date('2026-12-01T08:00:00Z'), dueDate: null, completedAt: null, assigneeIds: who,
});
const LINES: ActivityCount[] = [
  { projectId: 'pa', userId: 'amal', count: 5 },
  { projectId: 'pa', userId: 'omar', count: 2 },
  { projectId: 'pa', userId: null, count: 3 }, // an automatic rule's
  { projectId: 'pb', userId: 'amal', count: 4 },
  { projectId: null, userId: 'omar', count: 1 }, // outside any project
];
function world(log: ActivityCountScope[] = []): ReportDataSource {
  return {
    getTasks: async () => [task('t1', 'pa', ['amal']), task('t2', 'pb', ['omar'])],
    getUsers: async () => [{ id: 'amal', username: 'amal' }, { id: 'omar', username: 'omar' }],
    getActivity: async (scope) => {
      log.push(scope);
      return LINES.filter((l) => (!scope.projectIds || (l.projectId !== null && scope.projectIds.includes(l.projectId))) && (!scope.userId || l.userId === scope.userId));
    },
  };
}
const make = (log?: ActivityCountScope[]) => createReportService({ data: world(log), timeZone: 'Asia/Muscat', now: () => new Date('2026-12-20T08:00:00Z') });

describe('activity count', () => {
  it('in all, per project and per person; a rule’s changes are nobody’s', async () => {
    const svc = make();
    expect(await svc.activityReport()).toEqual({ total: 15 });
    expect((await svc.projectPerformanceReport()).map((p) => [p.projectId, p.activity])).toEqual([['pa', 10], ['pb', 4]]);
    expect((await svc.workloadReport()).map((w) => [w.userId, w.activity])).toEqual([['amal', 9], ['omar', 3]]);
  });

  it('asks for whole company days of the period, the last one included', async () => {
    const log: ActivityCountScope[] = [];
    await make(log).activityReport({ from: '2026-12-01', to: '2026-12-20' });
    expect(log).toEqual([{ from: new Date('2026-11-30T20:00:00Z'), before: new Date('2026-12-20T20:00:00Z') }]);
  });

  it('follows the project, person, access and department filters', async () => {
    const svc = make();
    expect(await svc.activityReport({ projectId: 'pa' })).toEqual({ total: 10 });
    expect(await svc.activityReport({ userId: 'amal' })).toEqual({ total: 9 });
    expect((await svc.workloadReport({ userId: 'amal' })).map((w) => w.activity)).toEqual([9]);
    expect(await svc.activityReport({ projectIds: ['pb'] })).toEqual({ total: 4 });
    expect(await svc.activityReport({ projectIds: ['pb'], projectId: 'pa' })).toEqual({ total: 0 }); // not theirs to see
    expect(await svc.activityReport({ projectIds: [] })).toEqual({ total: 0 });
    expect(await svc.activityReport({ departmentProjects: { only: ['pb'] } })).toEqual({ total: 4 });
    expect(await svc.activityReport({ departmentProjects: { except: ['pb'] } })).toEqual({ total: 10 }); // never what is outside a project
  });

  it('per department: its projects’ changes, inside the scope', async () => {
    const out = await make().groupFigures({ projectIds: ['pb'] }, new Map([['ops', new Set(['pa', 'pb'])]]));
    expect(out.get('ops')!.activity).toBe(4);
  });

  it('is read once for the page’s calls, and again after a change', async () => {
    const log: ActivityCountScope[] = [];
    const data = cachedReportData(world(log), { ttlMs: 30_000 });
    const svc = createReportService({ data });
    await Promise.all([svc.activityReport({ projectIds: ['pa', 'pb'] }), svc.projectPerformanceReport({ projectIds: ['pb', 'pa'] }), svc.workloadReport({ projectIds: ['pa', 'pb'] })]);
    expect(log).toHaveLength(1);
    data.clear();
    await svc.activityReport({ projectIds: ['pa', 'pb'] });
    expect(log).toHaveLength(2);
  });

  it('Excel has it in the summary, the projects and the people; Arabic too; the PDF builds', async () => {
    const range = { from: '2026-12-01', to: '2026-12-20' };
    const b = await loadReportBundle(make(), { filter: {}, ...range });
    const meta = { title: 'Tasks report', generatedAt: new Date('2026-12-20T08:00:00Z'), timeZone: 'Asia/Muscat', ...range };
    const [summary, , projects, people] = reportSheets(b, meta);
    expect(summary!.rows.at(-1)).toEqual(['Activity', 15]);
    expect(projects!.columns.at(-1)!.header).toBe('Activity');
    expect(projects!.rows.map((r) => r.at(-1))).toEqual([10, 4]);
    expect(people!.columns.at(-1)!.header).toBe('Activity');
    expect(people!.rows.map((r) => r.at(-1))).toEqual([9, 3]);
    expect(reportSheets(b, meta, ALL_SECTIONS, 'ar')[0]!.rows.at(-1)).toEqual(['النشاط', 15]);
    expect(reportPdf(b, meta).subarray(0, 5).toString()).toBe('%PDF-');
    expect(reportPdf(b, meta, ALL_SECTIONS, null, 'ar').subarray(0, 5).toString()).toBe('%PDF-');
  });
});

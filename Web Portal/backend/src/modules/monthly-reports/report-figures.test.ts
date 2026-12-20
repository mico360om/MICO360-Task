import { describe, expect, it } from 'vitest';
import { emptyCounters, type Counters } from '../kpis/kpi-calc';
import type { SnapshotRow } from '../kpis/kpi-stores';
import { createFiguresSource, figuresNote, liveSpan, stripFigures, type FigureParts, type KpiSpan } from './report-figures';

const counters = (over: Partial<Counters>): Counters => ({ ...emptyCounters(), ...over });

/** Fake parts: records what was asked; two projects (Contoso HQ, Fabrikam Depot) in two departments. */
function fakeParts(opts: { stored?: SnapshotRow[] } = {}) {
  const asked: { live: Array<{ ids: string[]; from: string; to: string }>; activity: Array<{ ids: string[]; from: string; to: string }> } = { live: [], activity: [] };
  const projects = [
    { id: 'p1', name: 'Contoso HQ', companyId: 'co' },
    { id: 'p2', name: 'Fabrikam Depot', companyId: 'co' },
  ];
  const parts: FigureParts = {
    async projects(ids) {
      return projects.filter((p) => ids.includes(p.id));
    },
    async live(ids, from, to) {
      asked.live.push({ ids, from, to });
      return new Map<string, KpiSpan>(ids.map((id) => [id, { counters: counters({ completed: 4, dueDone: 4, onTime: 3, openDue: 2, overdue: 1 }), progress: 1 }]));
    },
    async stored(ids, month) {
      return (opts.stored ?? []).filter((r) => ids.includes(r.projectId) && r.month === month);
    },
    async activity(ids, from, to) {
      asked.activity.push({ ids, from, to });
      return new Map(ids.map((id) => [id, { opened: 5, milestonesDue: 1, milestonesFinished: 1, meetingsHeld: 2, openActions: 3, inspectionsDone: 1, failedItems: 2 }]));
    },
    async health(ids) {
      return new Map(ids.map((id) => [id, { rag: id === 'p1' ? ('GREEN' as const) : ('RED' as const), reasons: [{ code: 'OVERDUE', text: 'Tasks are overdue' }], risks: [{ code: 'BLOCKED', text: `Blocked work in ${id}` }] }]));
    },
    async targets() {
      return [];
    },
    async customKpis(ids) {
      return ids.map((projectId) => ({ projectId, name: 'Safety incidents', unit: 'incidents', value: 0, target: 0, direction: 'LOWER' as const }));
    },
    async department(id) {
      // d1 links p1 twice (two links to one project) and p2 once.
      return id === 'd1' ? { companyId: 'co', projectIds: ['p1', 'p2', 'p1'] } : null;
    },
    async training() {
      return { completionPct: 75 };
    },
    async workload(_id, ids) {
      return { openTasks: ids.length * 10, people: 4 };
    },
  };
  return { parts, asked };
}

const row = (projectId: string, month: string, day: string, endDay: string, metrics: Record<string, number>): SnapshotRow => ({ projectId, userId: '', day, endDay, weekStart: day, month, metrics, rebuilt: false });

describe('monthly report figures', () => {
  it('live while the month is running: the month’s first day up to today', async () => {
    const { parts, asked } = fakeParts();
    const f = await createFiguresSource(parts, { timeZone: 'Asia/Muscat' }).projectMonth('p1', '2027-03', 'live', new Date('2027-03-21T08:00:00Z'));
    expect(asked.live).toEqual([{ ids: ['p1'], from: '2027-03-01', to: '2027-03-21' }]);
    expect(f!.tasks).toEqual({ opened: 5, finished: 4, overdue: 1, onTimePct: 75 });
    expect(f!.health).toEqual({ rag: 'GREEN', reasons: [{ code: 'OVERDUE', text: 'Tasks are overdue' }] });
    expect(f!.risks).toEqual([{ code: 'BLOCKED', text: 'Blocked work in p1' }]);
    expect(f!.meetings).toEqual({ held: 2, openActions: 3 });
    expect(f!.inspections).toEqual({ done: 1, failedItems: 2 });
    expect(f!.kpis.find((k) => k.metric === 'onTime')).toMatchObject({ value: 75 });
    expect(f!.kpis.some((k) => k.metric === 'blocked')).toBe(false);
    expect(f!.projectKpis).toEqual([{ name: 'Safety incidents', unit: 'incidents', value: 0, target: 0, direction: 'LOWER' }]);
    expect(f!.training).toBeUndefined();
  });

  it('on the 1st of the next month the live figures stop at the month’s last day', () => {
    expect(liveSpan('2027-03', '2027-04-01')).toEqual({ fromDay: '2027-03-01', toDay: '2027-03-31' });
  });

  it('from the snapshots once the month is over; a project without stored rows is counted live for the whole month', async () => {
    const stored = [row('p1', '2027-03', '2027-03-01', '2027-03-07', { completed: 2, dueDone: 2, onTime: 2, openDue: 5, overdue: 4 }), row('p1', '2027-03', '2027-03-29', '2027-03-31', { completed: 1, dueDone: 2, onTime: 0, openDue: 3, overdue: 0 })];
    const { parts, asked } = fakeParts({ stored });
    const src = createFiguresSource(parts, { timeZone: 'Asia/Muscat' });
    const p1 = await src.projectMonth('p1', '2027-03', 'snapshot', new Date('2027-04-03T08:00:00Z'));
    expect(asked.live).toEqual([]);
    expect(p1!.tasks).toEqual({ opened: 5, finished: 3, overdue: 0, onTimePct: 50 });
    expect(asked.activity.at(-1)).toMatchObject({ from: '2027-03-01', to: '2027-03-31' });
    const p2 = await src.projectMonth('p2', '2027-03', 'snapshot', new Date('2027-04-03T08:00:00Z'));
    expect(asked.live).toEqual([{ ids: ['p2'], from: '2027-03-01', to: '2027-03-31' }]);
    expect(p2!.tasks.finished).toBe(4);
  });

  it('a department sums its projects, each counted once, with health as counts per colour', async () => {
    const { parts, asked } = fakeParts();
    const f = await createFiguresSource(parts, { timeZone: 'Asia/Muscat' }).departmentMonth('d1', '2027-03', 'live', new Date('2027-03-21T08:00:00Z'));
    expect(asked.live[0]!.ids).toEqual(['p1', 'p2']);
    expect(f!.projects).toBe(2);
    expect(f!.tasks).toEqual({ opened: 10, finished: 8, overdue: 2, onTimePct: 75 });
    expect(f!.health).toEqual({ rag: null, reasons: [], counts: { GREEN: 1, AMBER: 0, RED: 1 } });
    expect(f!.risks.map((r) => r.project)).toEqual(['Contoso HQ', 'Fabrikam Depot']);
    expect(f!.projectKpis).toHaveLength(2);
    expect(f!.training).toEqual({ completionPct: 75 });
    expect(f!.workload).toEqual({ openTasks: 20, people: 4 });
  });

  it('no such department or project: null', async () => {
    const src = createFiguresSource(fakeParts().parts, { timeZone: 'Asia/Muscat' });
    expect(await src.departmentMonth('nope', '2027-03', 'live', new Date())).toBeNull();
    expect(await src.projectMonth('nope', '2027-03', 'live', new Date())).toBeNull();
  });

  it('training and workload are stripped unless the viewer is an administrator or a Training manager', async () => {
    const f = await createFiguresSource(fakeParts().parts, { timeZone: 'Asia/Muscat' }).departmentMonth('d1', '2027-03', 'live', new Date('2027-03-21T08:00:00Z'));
    const reviewer = stripFigures(f, { admin: false, trainingManager: false })!;
    expect('training' in reviewer || 'workload' in reviewer).toBe(false);
    expect(reviewer.tasks).toEqual(f!.tasks);
    expect(stripFigures(f, { admin: false, trainingManager: true })!.training).toEqual({ completionPct: 75 });
    expect(stripFigures(f, { admin: true, trainingManager: false })!.workload).toEqual({ openTasks: 20, people: 4 });
  });

  it('the note: running up to a day, as at a moment, or final', () => {
    const at = new Date('2027-04-03T08:00:00Z');
    expect(figuresNote({ month: '2027-03', figuresFinal: false, figuresAt: null }, 'live', '2027-03-21', at)).toEqual({ kind: 'running', upTo: '2027-03-21' });
    expect(figuresNote({ month: '2027-03', figuresFinal: false, figuresAt: null }, 'snapshot', '2027-04-03', at)).toEqual({ kind: 'asAt', at: at.toISOString() });
    expect(figuresNote({ month: '2027-03', figuresFinal: true, figuresAt: new Date('2027-04-02T05:00:00Z') }, 'snapshot', '2027-04-03', at)).toEqual({ kind: 'final', at: '2027-04-02T05:00:00.000Z' });
  });
});

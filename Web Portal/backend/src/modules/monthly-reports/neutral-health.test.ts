import { describe, expect, it } from 'vitest';
import { emptyCounters } from '../kpis/kpi-calc';
import { neutralHealth, type HealthDetailLike } from './neutral-health';
import { createPrismaFigureParts } from './prisma-report-figures-source';
import { createFiguresSource, type FigureParts, type KpiSpan } from './report-figures';

/** A health detail as the project health service gives it: its words name milestones, tasks and people. */
const detail = (rag = 'RED'): HealthDetailLike & { reasons: { code: string; text: string }[]; risks: { code: string; title: string; taskIds: string[] }[] } => ({
  rag,
  reasons: [
    { code: 'MILESTONE_LATE', text: 'Milestone “Handover of Tower B” is 3 days late' },
    { code: 'WORKLOAD', text: 'Amal Haddad holds 9 of 12 open tasks (75%)' },
    { code: 'LATE_TASKS', text: '3 late tasks' },
  ],
  risks: [
    { code: 'MILESTONE_LATE', title: 'Milestone “Handover of Tower B” is 3 days late', taskIds: ['t1'] },
    { code: 'MILESTONE_LATE', title: 'Milestone “Roof slab” is 1 day late', taskIds: [] },
    { code: 'WORKLOAD', title: 'Amal Haddad holds 75% of the open work', taskIds: ['t1', 't2'] },
    { code: 'OVERDUE', title: '3 tasks overdue by 10 days or more', taskIds: ['t1', 't2', 't3'] },
    { code: 'BLOCKED', title: 'Pour the Acme slab blocked for over 7 days', taskIds: ['t4'] },
  ],
});
const SECRETS = ['Handover of Tower B', 'Roof slab', 'Amal Haddad', 'Acme slab', 't1', 't4'];
const leaks = (x: unknown) => SECRETS.filter((s) => JSON.stringify(x).includes(s));

describe('neutral health words', () => {
  it('keeps the codes, counts the risks, drops the per-person workload risk and never names anything', () => {
    const h = neutralHealth(detail())!;
    expect(h.rag).toBe('RED');
    expect(h.reasons).toEqual([
      { code: 'MILESTONE_LATE', text: 'Milestones are late' },
      { code: 'WORKLOAD', text: 'Work is concentrated on one person' },
      { code: 'LATE_TASKS', text: 'Some tasks are late' },
    ]);
    expect(h.risks).toEqual([
      { code: 'MILESTONE_LATE', text: 'Late milestones: 2' },
      { code: 'OVERDUE', text: 'Tasks long overdue: 3' },
      { code: 'BLOCKED', text: 'Tasks blocked for over 7 days: 1' },
    ]);
    expect(leaks(h)).toEqual([]);
  });

  it('no mark: null', () => {
    expect(neutralHealth(null)).toBeNull();
    expect(neutralHealth({ ...detail(), rag: 'GREY' })).toBeNull();
  });

  it('the stored project and department figures hold no task title or person name', async () => {
    let running = 0;
    let most = 0;
    const real = createPrismaFigureParts({
      prisma: {} as never,
      timeZone: 'Asia/Muscat',
      kpi: {} as never,
      targets: {} as never,
      async health() {
        running += 1;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
        return detail() as never;
      },
    });
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const parts: FigureParts = {
      async projects(list) {
        return list.map((id) => ({ id, name: `Contoso ${id}`, companyId: 'co' }));
      },
      async live(list) {
        return new Map<string, KpiSpan>(list.map((id) => [id, { counters: emptyCounters(), progress: 0 }]));
      },
      async stored() {
        return [];
      },
      async activity(list) {
        return new Map(list.map((id) => [id, { opened: 0, milestonesDue: 0, milestonesFinished: 0, meetingsHeld: 0, openActions: 0, inspectionsDone: 0, failedItems: 0 }]));
      },
      health: real.health,
      async targets() {
        return [];
      },
      async customKpis() {
        return [];
      },
      async department() {
        return { companyId: 'co', projectIds: ids };
      },
      async training() {
        return { completionPct: 50 };
      },
      async workload() {
        return { openTasks: 4, people: 2 };
      },
    };
    const src = createFiguresSource(parts, { timeZone: 'Asia/Muscat' });
    const at = new Date('2027-03-21T08:00:00Z');
    const project = await src.projectMonth('p1', '2027-03', 'live', at);
    const department = await src.departmentMonth('d1', '2027-03', 'live', at);
    expect(project!.risks.length).toBeGreaterThan(0);
    expect(department!.risks.length).toBeGreaterThan(0);
    expect(leaks(project)).toEqual([]);
    expect(leaks(department)).toEqual([]);
    expect(most).toBeLessThanOrEqual(5); // a department's projects are read 5 at a time
    expect(most).toBeGreaterThan(1);
  });
});

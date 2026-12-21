import { describe, it, expect } from 'vitest';
import { buildContent, inputsHash, keyFigures, scopesOf, TEXT_EXCERPT } from './consolidate';
import type { ReportFigures } from './report-figures';
import type { ReportRow } from './report-store';
import type { TemplateSection } from './template-rules';

const SECTIONS: TemplateSection[] = [
  {
    id: 's1',
    title: 'Progress',
    fields: [
      { id: 'f_rev', type: 'MONEY', label: 'Revenue', required: false, target: 1100, better: 'HIGHER' },
      { id: 'f_inc', type: 'NUMBER', label: 'Incidents', required: false, better: 'LOWER' },
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
      { id: 'f_note', type: 'SHORT_TEXT', label: 'Note', required: false },
      { id: 'f_files', type: 'FILE', label: 'Photos', required: false },
    ],
  },
];

const figures = (over: Partial<ReportFigures> = {}): ReportFigures => ({
  tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 },
  milestones: { due: 2, finished: 1 },
  health: { rag: 'GREEN', reasons: [] },
  risks: [{ code: 'LATE_MILESTONES', text: 'Late milestones: 1' }],
  meetings: { held: 3, openActions: 2 },
  inspections: { done: 2, failedItems: 1 },
  kpis: [],
  projectKpis: [],
  ...over,
});

let n = 0;
const report = (over: Partial<ReportRow>): ReportRow => ({
  id: `r${++n}`,
  assignmentId: 'a1',
  targetKey: 'project:p1',
  kind: 'PROJECT',
  projectId: 'p1',
  departmentId: null,
  month: '2027-03',
  templateId: 'tpl',
  templateVersion: 1,
  structure: SECTIONS,
  lang: 'en',
  status: 'APPROVED',
  openedOn: '2027-03-20',
  dueOn: '2027-04-05',
  openedLate: false,
  answers: {},
  figures: figures(),
  figuresAt: null,
  figuresFinal: true,
  version: 3,
  lockedById: null,
  lockedUntil: null,
  submittedAt: null,
  submittedById: null,
  approvedAt: new Date('2027-04-03T08:00:00Z'),
  approvedById: 'rev',
  reopenCount: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const names = (entries: Record<string, string>, today = '2027-04-10') => ({ scope: 'Contoso', targets: new Map(Object.entries(entries)), today });

describe('scopesOf', () => {
  const projects = new Map([
    ['p1', ['co-c', 'co-f']],
    ['p2', ['co-c']],
  ]);
  const departments = new Map<string, string | null>([
    ['eng', 'co-c'],
    ['hr', null],
  ]);
  it('a project in two companies belongs to both and to all, once', () => {
    expect(scopesOf({ kind: 'PROJECT', projectId: 'p1', departmentId: null }, projects, departments)).toEqual(['company:co-c', 'company:co-f', 'all']);
    expect(scopesOf({ kind: 'PROJECT', projectId: 'p2', departmentId: null }, projects, departments)).toEqual(['company:co-c', 'all']);
  });
  it('a company department belongs to its company and all; a shared one to all only', () => {
    expect(scopesOf({ kind: 'DEPARTMENT', projectId: null, departmentId: 'eng' }, projects, departments)).toEqual(['company:co-c', 'all']);
    expect(scopesOf({ kind: 'DEPARTMENT', projectId: null, departmentId: 'hr' }, projects, departments)).toEqual(['all']);
  });
  it('a project with no active company is only in all', () => {
    expect(scopesOf({ kind: 'PROJECT', projectId: 'p9', departmentId: null }, projects, departments)).toEqual(['all']);
  });
});

describe('buildContent', () => {
  it('condenses approved reports, compares numbers with last month and lists what is missing', () => {
    const long = 'Contoso HQ handover. '.repeat(60);
    const mar = report({ id: 'mar', answers: { f_rev: 1200, f_inc: 4, f_done: `<p>${long}</p>`, f_note: 'Northwind visit', f_files: ['file1'] } });
    const feb = report({ id: 'feb', month: '2027-02', answers: { f_rev: 1000, f_inc: 2 } });
    const draft = report({ id: 'tower', targetKey: 'project:p2', projectId: 'p2', status: 'DRAFT', dueOn: '2027-04-05', figures: figures() });
    const dept = report({ id: 'dep', targetKey: 'department:eng', kind: 'DEPARTMENT', projectId: null, departmentId: 'eng', figures: figures({ training: { completionPct: 50 }, workload: { openTasks: 9, people: 3 }, projects: 2 }) });
    const c = buildContent('company:co-c', '2027-03', [mar, draft, dept], [feb], names({ 'project:p1': 'Contoso HQ', 'project:p2': 'Fabrikam Tower', 'department:eng': 'Engineering' }));

    expect(c.cover).toMatchObject({ scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', reports: 3, approved: 2, missing: 1 });
    expect(c.projects.map((p) => p.name)).toEqual(['Contoso HQ']);
    expect(c.departments.map((d) => d.name)).toEqual(['Engineering']);
    const [rev, inc] = c.projects[0]!.numbers;
    expect(rev).toMatchObject({ value: 1200, last: 1000, target: 1100, rag: 'green', change: 200, arrow: 'up', good: true });
    expect(inc).toMatchObject({ value: 4, last: 2, good: false });
    const texts = c.projects[0]!.texts;
    expect(texts.map((t) => t.fieldId)).toEqual(['f_done', 'f_note']);
    expect(texts[0]!.text.length).toBe(TEXT_EXCERPT);
    expect(texts[0]!.text).not.toContain('<p>');
    expect(texts[0]!.cut).toBe(true);
    expect(JSON.stringify(c)).not.toContain('file1');
    expect(c.missing).toEqual([{ target: { key: 'project:p2', kind: 'PROJECT', id: 'p2', name: 'Fabrikam Tower' }, reportId: 'tower', status: 'DRAFT', dueOn: '2027-04-05', overdue: true }]);
  });

  it('missing list: a reopened report is never flagged overdue (the same rule as the page, showsOverdue)', () => {
    const reopened = report({ id: 'back', targetKey: 'project:p2', projectId: 'p2', status: 'RETURNED', dueOn: '2027-04-05', reopenCount: 1 });
    const late = report({ id: 'late', targetKey: 'project:p3', projectId: 'p3', status: 'RETURNED', dueOn: '2027-04-05' });
    const c = buildContent('all', '2027-03', [reopened, late], [], names({}, '2027-04-20'));
    expect(c.missing.find((m) => m.reportId === 'back')!.overdue).toBe(false);
    expect(c.missing.find((m) => m.reportId === 'late')!.overdue).toBe(true);
  });

  it('never carries training or workload, and KPI tiles count project reports only, each project once', () => {
    const dept = report({ id: 'dep', targetKey: 'department:eng', kind: 'DEPARTMENT', projectId: null, departmentId: 'eng', figures: figures({ training: { completionPct: 50 }, workload: { openTasks: 9, people: 3 }, projects: 2 }) });
    const p1 = report({ id: 'p1r' });
    const p2 = report({ id: 'p2r', targetKey: 'project:p2', projectId: 'p2', figures: figures({ health: { rag: 'RED', reasons: [] } }) });
    const c = buildContent('all', '2027-03', [p1, p2, dept], [], names({ 'project:p1': 'Contoso HQ', 'project:p2': 'Fabrikam Tower', 'department:eng': 'Engineering' }));
    const text = JSON.stringify(c);
    expect(text).not.toContain('training');
    expect(text).not.toContain('workload');
    expect(text).not.toContain('completionPct');
    const tile = (k: string) => c.kpis.find((t) => t.key === k)!.value;
    expect(tile('projects')).toBe(2);
    expect(tile('departments')).toBe(1);
    expect(tile('tasksFinished')).toBe(10); // the department's own 5 are not added again
    expect(tile('healthGreen')).toBe(1);
    expect(tile('healthRed')).toBe(1);
    expect(c.monthOnMonth.find((r) => r.key === 'tasksFinished')).toMatchObject({ now: 10, last: null, change: null });
  });

  it('month-on-month compares with last month’s approved totals', () => {
    const c = buildContent('all', '2027-03', [report({ id: 'a' })], [report({ id: 'b', month: '2027-02', figures: figures({ tasks: { opened: 1, finished: 2, overdue: 3, onTimePct: null } }) }), report({ id: 'c', month: '2027-02', targetKey: 'project:p3', projectId: 'p3', status: 'DRAFT' })], names({}));
    expect(c.monthOnMonth.find((r) => r.key === 'tasksFinished')).toMatchObject({ now: 5, last: 2, change: 3, good: true });
    expect(c.monthOnMonth.find((r) => r.key === 'tasksOverdue')).toMatchObject({ now: 1, last: 3, change: -2, good: true });
  });

  it('keyFigures keeps known blocks only', () => {
    expect(keyFigures(null)).toBeNull();
    expect(keyFigures({ ...figures(), workload: { openTasks: 1, people: 1 }, extra: 'x' } as never)).not.toHaveProperty('extra');
  });
});

describe('inputsHash', () => {
  it('changes with approval, a save or a reopen, not with reports still being written or their order', () => {
    const a = report({ id: 'a' });
    const b = report({ id: 'b', status: 'DRAFT' });
    const h = inputsHash([a, b]);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(inputsHash([b, a])).toBe(h);
    expect(inputsHash([a, { ...b, version: 9 }])).toBe(h);
    expect(inputsHash([a, { ...b, status: 'APPROVED' }])).not.toBe(h);
    expect(inputsHash([{ ...a, reopenCount: 1 }, b])).not.toBe(h);
  });
});

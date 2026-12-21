import { describe, it, expect } from 'vitest';
import { buildContent } from './consolidate';
import { kpiChanges, problemWords, recurs, sameProblem } from './management-sections';
import type { ReportFigures } from './report-figures';
import type { ReportRow } from './report-store';
import { READY_KEYS, readyTemplate } from './ready-templates';
import type { TemplateSection } from './template-rules';
import { acceptSummary, plainSummary, summaryFacts } from './summary-ai';

const SECTIONS: TemplateSection[] = [
  { id: 's_achievements', title: 'Achievements', fields: [{ id: 'done', type: 'LONG_TEXT', label: 'Done', required: true }] },
  {
    id: 's_money',
    title: 'Money',
    goesTo: 'finance',
    fields: [
      { id: 'cost', type: 'MONEY', label: 'Cost', required: false, currency: 'OMR', better: 'LOWER' },
      { id: 'bills', type: 'TABLE', label: 'Bills', required: false, columns: [{ id: 'c1', label: 'Bill', type: 'text' }, { id: 'c2', label: 'Amount', type: 'number' }] },
    ],
  },
  { id: 's_challenges', title: 'Problems', fields: [{ id: 'prob', type: 'LONG_TEXT', label: 'Problems', required: false }] },
  { id: 's_own', title: 'Other', fields: [{ id: 'own', type: 'SHORT_TEXT', label: 'Own words', required: false }, { id: 'visit', type: 'NUMBER', label: 'Visits', required: false, target: 10 }] },
  { id: 's_none', title: 'Kept', goesTo: 'none', fields: [{ id: 'kept', type: 'SHORT_TEXT', label: 'Kept', required: false }] },
];
const figures: ReportFigures = {
  tasks: { opened: 4, finished: 5, overdue: 0, onTimePct: 80 },
  milestones: { due: 2, finished: 1 },
  health: { rag: 'GREEN', reasons: [] },
  risks: [],
  meetings: { held: 0, openActions: 0 },
  inspections: { done: 0, failedItems: 0 },
  kpis: [],
  projectKpis: [],
};
const report = (id: string, target: string, answers: Record<string, unknown>, over: Partial<ReportRow> = {}): ReportRow => {
  const [kind, tid] = target.split(':') as [string, string];
  return {
    id,
    assignmentId: 'a',
    targetKey: target,
    kind: kind === 'project' ? 'PROJECT' : 'DEPARTMENT',
    projectId: kind === 'project' ? tid : null,
    departmentId: kind === 'department' ? tid : null,
    month: '2027-03',
    templateId: 't',
    templateVersion: 1,
    structure: SECTIONS,
    lang: 'en',
    status: 'APPROVED',
    openedOn: '2027-03-20',
    dueOn: '2027-04-05',
    openedLate: false,
    answers,
    figures,
    figuresAt: null,
    figuresFinal: true,
    version: 1,
    lockedById: null,
    lockedUntil: null,
    submittedAt: null,
    submittedById: null,
    approvedAt: new Date('2027-04-03T08:00:00Z'),
    approvedById: 'x',
    reopenCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  } as ReportRow;
};
const TARGETS = new Map([['project:p1', 'Contoso HQ'], ['project:p2', 'Fabrikam Tower'], ['department:fin', 'Finance']]);
const build = (reports: ReportRow[], last: ReportRow[] = [], before: ReportRow[] = []) =>
  buildContent('all', '2027-03', reports, last, {
    scope: 'All companies',
    targets: TARGETS,
    today: '2027-04-10',
    companies: [{ id: 'co-c', name: 'Contoso' }, { id: 'co-f', name: 'Fabrikam' }],
    companiesOf: new Map(reports.map((r) => [r.id, r.projectId === 'p1' ? ['co-c'] : r.projectId === 'p2' ? ['co-f'] : []])),
    before,
  });

describe('the 12 sections', () => {
  it('each template section goes where it says; standard ones by id; a project’s achievements are its progress; the rest stays with its own report', () => {
    const c = build(
      [
        report('a', 'project:p1', { done: '<p>Level 3 handed over.</p>', cost: 900, bills: [{ c1: 'Steel', c2: 700 }, {}], own: 'Own words here', visit: 12, kept: 'Stays here' }),
        report('b', 'department:fin', { done: '<p>Books closed.</p>', prob: '<p>Late invoices from suppliers.</p>' }),
        report('c', 'project:p2', { done: '<p>Not approved words.</p>' }, { status: 'SUBMITTED' }),
      ],
      [report('a0', 'project:p1', { cost: 1000 }, { month: '2027-02' })],
    );
    const s = c.sections!;
    expect(s.projects!.map((e) => [e.name, e.fields[0]!.text])).toEqual([['Contoso HQ', 'Level 3 handed over.']]);
    expect(s.achievements!.map((e) => [e.name, e.fields[0]!.text])).toEqual([['Finance', 'Books closed.']]);
    expect(s.finance![0]!.fields[0]!.number).toMatchObject({ value: 900, last: 1000, change: -100, good: true, currency: 'OMR' });
    expect(s.finance![0]!.fields[1]!.table).toEqual({ columns: ['Bill', 'Amount'], rows: [['Steel', '700']], more: 0 });
    expect(s.challenges!.map((e) => e.name)).toEqual(['Finance']);
    expect(s.hr).toBeUndefined();
    // Not routed: only under the project itself.
    expect(JSON.stringify(s)).not.toMatch(/Own words here|Stays here/);
    expect(c.projects[0]!.texts.filter((t) => !t.routed).map((t) => t.text)).toEqual(['Own words here', 'Stays here']);
    expect(c.projects[0]!.numbers.filter((n) => !n.routed).map((n) => n.label)).toEqual(['Visits']);
    // Nothing from a report that isn't approved.
    expect(JSON.stringify(c)).not.toContain('Not approved words');
  });

  it('a matrix keeps its rows in the template’s order, leaves out the empty ones and never trusts a wrong cell', () => {
    const structure: TemplateSection[] = [
      { id: 's_x', title: 'Plan', goesTo: 'plans', fields: [{ id: 'mx', type: 'MATRIX', label: 'Who does what', required: false, rows: [{ id: 'buy', label: 'Purchasing' }, { id: 'site', label: 'Site' }, { id: 'pay', label: 'Invoices' }], columns: [{ id: 'pm', label: 'Manager', type: 'text' }, { id: 'lvl', label: 'Level', type: 'rating' }, { id: 'ok', label: 'Agreed', type: 'yesno' }] }] },
    ];
    const c = build([report('a', 'project:p1', { mx: { pay: { ok: false, lvl: 'PINK' }, buy: { pm: 'A', lvl: 'RED' } } }, { structure })]);
    expect(c.sections!.plans![0]!.fields[0]!.matrix).toEqual({
      columns: [{ label: 'Manager', kind: 'text' }, { label: 'Level', kind: 'rating' }, { label: 'Agreed', kind: 'yesno' }],
      rows: [{ label: 'Purchasing', cells: ['A', 'RED', null] }, { label: 'Invoices', cells: [null, null, false] }],
    });
    // The summary reads its words, not the names of the colours.
    expect(JSON.stringify(summaryFacts(c))).toContain('Purchasing: A');
    expect(JSON.stringify(summaryFacts(c))).not.toContain('RED');
    expect(build([report('a', 'project:p1', { mx: {} }, { structure })]).sections?.plans).toBeUndefined();
  });

  it('company-wise: one row each, shared departments in "All companies" only', () => {
    const reports = [report('a', 'project:p1', {}), report('b', 'project:p2', {}, { status: 'DRAFT' }), report('c', 'department:fin', {})];
    expect(build(reports).companies!.map((r) => [r.name, r.companyId, r.reports, r.approved, r.overdue, r.tasksFinished])).toEqual([
      ['Contoso', 'co-c', 1, 1, 0, 5],
      ['Fabrikam', 'co-f', 1, 0, 1, 0],
      ['', null, 1, 1, 0, 0],
    ]);
  });

  it('every ready-made template, English and Arabic, feeds the report without editing', () => {
    for (const lang of ['en', 'ar'] as const)
      for (const key of READY_KEYS) {
        const t = readyTemplate(key, lang);
        const words = t.sections.flatMap((s) => s.fields).filter((f) => f.type === 'LONG_TEXT' || f.type === 'SHORT_TEXT');
        const c = build([report('a', 'department:fin', Object.fromEntries(words.map((f) => [f.id, 'Contoso words'])), { structure: t.sections, lang })]);
        expect(Object.keys(c.sections!).length, `${key} ${lang}`).toBeGreaterThanOrEqual(3);
      }
  });
});

describe('significant KPI changes', () => {
  const change = (value: number, last: number | null, extra: object = {}) =>
    kpiChanges([
      { reportId: 'r', targetKey: 'project:p1', kind: 'PROJECT', id: 'p1', name: 'Contoso HQ', figures: null, texts: [], numbers: [{ fieldId: 'f', label: 'Cost', type: 'NUMBER', value, last, target: null, better: 'LOWER', rag: null, change: null, arrow: null, good: null, ...extra }] },
    ] as never);
  it('a fifth or more, or a missed target; nothing smaller', () => {
    expect(change(119, 100)).toEqual([]);
    expect(change(120, 100)).toMatchObject([{ pct: 20, missed: false }]);
    expect(change(80, 100)).toMatchObject([{ pct: -20 }]);
    expect(change(5, 0)).toMatchObject([{ pct: null }]);
    expect(change(5, null)).toEqual([]);
    expect(change(100, 100, { target: 90, rag: 'red' })).toMatchObject([{ missed: true, target: 90 }]);
  });
});

describe('recurring problems', () => {
  const prob = (id: string, target: string, month: string, text: string) => report(id, target, { prob: `<p>${text}</p>` }, { month });

  it('a very big month stays quick, and still finds what came back', () => {
    // 60 projects in each of three months, each with 200 different problems and one they share.
    const lines = (p: number, m: number) => ['Cement deliveries arrive late', ...Array.from({ length: 200 }, (_, i) => `alpha${p}x${i} beta${m}y${p}z${i} gamma${p}q${i} delta${i} epsilon${p}`)].join('</p><p>');
    const month = (key: string, m: number) => Array.from({ length: 60 }, (_, p) => prob(`r${m}-${p}`, `project:p${p}`, key, lines(p, m)));
    const [now, last, before] = [month('2027-03', 3), month('2027-02', 2), month('2027-01', 1)];
    const at = performance.now();
    const c = build(now, last, before);
    expect(performance.now() - at).toBeLessThan(3000);
    expect(c.recurring![0]).toMatchObject({ code: 'written', text: 'Cement deliveries arrive late' });
  });

  it('a report’s first 30 problems are compared', () => {
    const after = (n: number) => [...Array.from({ length: n }, (_, i) => `alpha${i} beta${i} gamma${i}`), 'Cement deliveries arrive late'].join('</p><p>');
    const found = (n: number) => build([prob('a', 'project:p1', '2027-03', after(n))], [prob('b', 'project:p1', '2027-02', 'Cement deliveries arrive late')]).recurring!.length;
    expect([found(29), found(30)]).toEqual([1, 0]);
  });

  it('the same words in two months, or in two projects in one month; each says where it came from', () => {
    const c = build(
      [prob('a', 'project:p1', '2027-03', 'Cement deliveries arrive late'), prob('b', 'project:p2', '2027-03', 'Lift permit refused by city')],
      [prob('a1', 'project:p1', '2027-02', 'Late deliveries of cement')],
      [prob('b2', 'project:p2', '2027-01', 'Parking is far away')],
    );
    expect(c.recurring).toHaveLength(1);
    expect(c.recurring![0]).toMatchObject({ code: 'written', text: 'Cement deliveries arrive late' });
    expect(c.recurring![0]!.places.map((p) => [p.name, p.month])).toEqual([['Contoso HQ', '2027-03'], ['Contoso HQ', '2027-02']]);
    const two = build([prob('a', 'project:p1', '2027-03', 'Cement deliveries arrive late'), prob('b', 'project:p2', '2027-03', 'Cement deliveries late again')]);
    expect(two.recurring![0]!.places.map((p) => p.name)).toEqual(['Contoso HQ', 'Fabrikam Tower']);
  });

  it('a problem that is over, or seen once, isn’t one; Arabic words match too', () => {
    expect(build([], [prob('a1', 'project:p1', '2027-02', 'Cement deliveries late')], [prob('a2', 'project:p1', '2027-01', 'Cement deliveries late')]).recurring).toEqual([]);
    expect(build([prob('a', 'project:p1', '2027-03', 'Cement deliveries late')]).recurring).toEqual([]);
    expect(sameProblem(problemWords('تأخر توريد الأسمنت'), problemWords('توريد الاسمنت تأخر مرة أخرى'))).toBe(true);
    expect(sameProblem(problemWords('Late cement'), problemWords('Late permits'))).toBe(false);
    expect(recurs([{ targetKey: 'a', kind: 'PROJECT', id: 'a', name: 'A', month: '2027-03' }], '2027-03')).toBe(false);
  });

  it('the AI may name one only with places the approved reports hold', () => {
    const f = summaryFacts(build([prob('a', 'project:p1', '2027-03', 'Cement deliveries arrive late'), report('b', 'project:p2', {}, { status: 'SUBMITTED' })], [prob('a1', 'project:p1', '2027-02', 'No cranes on the site')]));
    const mar = { kind: 'project', id: 'p1', month: '2027-03' };
    const feb = { kind: 'project', id: 'p1', month: '2027-02' };
    const say = (places: unknown, text = 'Supplies are late month after month.') => acceptSummary({ recurring: [{ text, kind: 'project', id: 'p1', places }] }, f).summary.recurring[0]!;
    expect(say([mar, feb])).toMatchObject({ text: 'Supplies are late month after month.', places: [{ name: 'Contoso HQ', month: '2027-03' }, { name: 'Contoso HQ', month: '2027-02' }] });
    const plain = plainSummary(f).recurring[0]!;
    // Once only, an unknown month, a report not approved, no places, an invented number: the plain line instead.
    expect(say([mar])).toEqual(plain);
    expect(say([mar, { ...mar, month: '2026-11' }])).toEqual(plain);
    expect(say([mar, { ...mar, id: 'p2' }])).toEqual(plain);
    expect(say(undefined)).toEqual(plain);
    expect(say([mar, feb], 'Late 77 times.')).toEqual(plain);
  });

  it('the AI may name a missing report only as missing, and never words the KPI changes', () => {
    const f = summaryFacts(build([report('a', 'project:p1', {}), report('b', 'project:p2', {}, { status: 'DRAFT' })]));
    const s = acceptSummary(
      {
        highlights: [{ text: 'Fabrikam Tower did well.', kind: 'project', id: 'p2' }],
        attention: [{ text: 'Ask Fabrikam Tower for its report.', kind: 'project', id: 'p2' }],
        kpiChanges: [{ text: 'Invented.', kind: 'project', id: 'p1' }],
      },
      f,
    ).summary;
    expect(JSON.stringify(s.highlights)).not.toContain('did well');
    expect(s.attention[0]!.text).toBe('Ask Fabrikam Tower for its report.');
    expect(s.kpiChanges).toEqual(plainSummary(f).kpiChanges);
  });
});

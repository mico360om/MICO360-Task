import { describe, it, expect } from 'vitest';
import { buildContent } from './consolidate';
import type { ReportFigures } from './report-figures';
import type { ReportRow } from './report-store';
import { acceptSummary, AI_PARTS, checkEditedSummary, plainSummary, SUMMARY_PARTS, SUMMARY_SCHEMA, summaryFacts, summaryFactsText, summaryHash, summarySystem } from './summary-ai';
import type { TemplateSection } from './template-rules';

const SECTIONS: TemplateSection[] = [
  {
    id: 's1',
    title: 'Progress',
    fields: [
      { id: 'f_rev', type: 'MONEY', label: 'Revenue', required: false, better: 'HIGHER' },
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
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
const report = (over: Partial<ReportRow>): ReportRow =>
  ({
    id: 'r',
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
    version: 1,
    lockedById: null,
    lockedUntil: null,
    submittedAt: null,
    submittedById: null,
    approvedAt: null,
    approvedById: null,
    reopenCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as ReportRow;

const content = buildContent(
  'company:co-c',
  '2027-03',
  [
    report({ id: 'hq', answers: { f_rev: 1200, f_done: '<p>Handover of level 3 done.</p>' } }),
    report({ id: 'tw', targetKey: 'project:p2', projectId: 'p2', figures: figures({ health: { rag: 'RED', reasons: [] }, tasks: { opened: 2, finished: 0, overdue: 6, onTimePct: null } }) }),
    report({ id: 'eng', targetKey: 'department:eng', kind: 'DEPARTMENT', projectId: null, departmentId: 'eng', status: 'DRAFT' }),
  ],
  [report({ id: 'feb', month: '2027-02', answers: { f_rev: 1000 } })],
  { scope: 'Contoso', targets: new Map([['project:p1', 'Contoso HQ'], ['project:p2', 'Fabrikam Tower'], ['department:eng', 'Engineering']]), today: '2027-04-10' },
);
const facts = summaryFacts(content);

describe('summary facts', () => {
  it('name every source and every number the AI may use', () => {
    expect(facts.sources.map((s) => `${s.kind}:${s.id}`).sort()).toEqual(['department:eng', 'project:p1', 'project:p2', 'scope:company:co-c']);
    const text = summaryFactsText(facts);
    expect(text).toContain('Contoso HQ');
    expect(text).toContain('1200');
    expect(text).toContain('Handover of level 3 done.');
    expect(text).toContain('Engineering');
  });
  it('the hash follows the facts and the language', () => {
    expect(summaryHash(facts, 'en')).toMatch(/^[0-9a-f]{64}$/);
    expect(summaryHash(facts, 'en')).toBe(summaryHash(summaryFacts(content), 'en'));
    expect(summaryHash(facts, 'ar')).not.toBe(summaryHash(facts, 'en'));
  });
});

describe('plainSummary', () => {
  it('fills every part, each item pointing at a known source', () => {
    const s = plainSummary(facts, 'en');
    for (const part of SUMMARY_PARTS) {
      expect(s[part].length, part).toBeGreaterThan(0);
      for (const item of s[part]) expect(facts.sources.some((x) => x.kind === item.source.kind && x.id === item.source.id && x.name === item.source.name)).toBe(true);
    }
    const all = JSON.stringify(s);
    expect(all).toContain('Fabrikam Tower');
    expect(s.delays.some((i) => i.source.id === 'eng')).toBe(true);
  });
  it('Arabic words', () => {
    const s = plainSummary(facts, 'ar');
    expect(JSON.stringify(s)).toMatch(/[؀-ۿ]/);
  });
});

describe('acceptSummary (Review Focus 5)', () => {
  const plain = plainSummary(facts, 'en');
  it('keeps checked AI items with the source’s real name', () => {
    const { summary, aiParts } = acceptSummary({ highlights: [{ text: 'Contoso HQ revenue reached 1200.', kind: 'project', id: 'p1' }] }, facts, 'en');
    expect(summary.highlights[0]).toEqual({ text: 'Contoso HQ revenue reached 1200.', source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } });
    expect(aiParts).toBe(1);
    // Parts the AI left out are the plain ones.
    expect(summary.risks).toEqual(plain.risks);
  });
  it('an invented number is replaced by the plain item', () => {
    const { summary, aiParts } = acceptSummary({ highlights: [{ text: 'Revenue rose 42%.', kind: 'project', id: 'p1' }] }, facts, 'en');
    expect(summary.highlights[0]).toEqual(plain.highlights[0]);
    expect(aiParts).toBe(0);
  });
  it('an unknown source is replaced by the plain item', () => {
    const { summary, aiParts } = acceptSummary({ highlights: [{ text: 'Acme Plaza did well.', kind: 'project', id: 'p-unknown' }], risks: [{ text: 'Odd.', kind: 'person', id: 'p1' }] }, facts, 'en');
    expect(summary.highlights[0]).toEqual(plain.highlights[0]);
    expect(summary.risks[0]).toEqual(plain.risks[0]);
    expect(aiParts).toBe(0);
  });
  it('mixes: good items stay, bad ones become the plain item at their place', () => {
    const { summary, aiParts } = acceptSummary(
      { challenges: [{ text: 'Fabrikam Tower has 6 overdue tasks.', kind: 'project', id: 'p2' }, { text: 'Costs went up by 300.', kind: 'scope', id: 'company:co-c' }] },
      facts,
      'en',
    );
    expect(summary.challenges[0]!.text).toBe('Fabrikam Tower has 6 overdue tasks.');
    if (plain.challenges[1]) expect(summary.challenges[1]).toEqual(plain.challenges[1]);
    else expect(summary.challenges).toHaveLength(1);
    expect(aiParts).toBe(1);
  });
  it('a number found only in a source’s id is not a figure the AI may use', () => {
    const c = buildContent('company:co-c', '2027-03', [report({ id: 'x', targetKey: 'project:p9876', projectId: 'p9876' })], [], { scope: 'Contoso', targets: new Map([['project:p9876', 'Acme Plaza']]), today: '2027-04-10' });
    const f = summaryFacts(c);
    expect(summaryFactsText(f)).toContain('project:p9876');
    expect(acceptSummary({ highlights: [{ text: 'Acme Plaza finished 9876 tasks.', kind: 'project', id: 'p9876' }] }, f, 'en').aiParts).toBe(0);
    expect(acceptSummary({ highlights: [{ text: 'Acme Plaza finished 5 tasks.', kind: 'project', id: 'p9876' }] }, f, 'en').aiParts).toBe(1);
  });
  it('garbage is all plain', () => {
    expect(acceptSummary({}, facts, 'en')).toEqual({ summary: plain, aiParts: 0 });
    expect(acceptSummary({ highlights: 'x' } as never, facts, 'en').summary).toEqual(plain);
  });
});

describe('checkEditedSummary', () => {
  it('takes an administrator’s words, with known sources only', () => {
    const edited = checkEditedSummary({ highlights: [{ text: '  Strong month at Contoso HQ.  ', source: { kind: 'project', id: 'p1' } }] }, facts);
    expect(edited.highlights).toEqual([{ text: 'Strong month at Contoso HQ.', source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } }]);
    expect(edited.risks).toEqual([]);
    expect(() => checkEditedSummary({ highlights: [{ text: 'x', source: { kind: 'project', id: 'nope' } }] }, facts)).toThrow();
    expect(() => checkEditedSummary({ highlights: [{ text: '', source: { kind: 'project', id: 'p1' } }] }, facts)).toThrow();
  });
});

describe('the AI’s instructions', () => {
  it('ask for JSON in the language, with a simple schema', () => {
    expect(summarySystem('ar')).toContain('Arabic');
    expect(Object.keys((SUMMARY_SCHEMA.schema as { properties: object }).properties)).toEqual([...AI_PARTS]);
  });
});

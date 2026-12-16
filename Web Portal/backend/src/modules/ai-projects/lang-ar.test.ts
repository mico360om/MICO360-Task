import { describe, expect, it } from 'vitest';
import { earlyWarnings, type WarningFacts, type WarningTask } from './early-warnings';
import { plainStatus, type StatusFacts } from './status-report';
import { tr } from './lang';

// Arabic version, stage E (Dec 2026): the plain (no-AI) project texts read their Arabic from the server's catalog
// (locales/ar/e-sentences.json), so the catalog check lists none of them as missing.

const task = (key: string, over: Partial<WarningTask> = {}): WarningTask => ({ id: `t-${key}`, key, title: `Task ${key}`, assigneeIds: ['sara'], category: 'TODO', slips: 0, quietDays: 1, ...over });
const wf = (over: Partial<WarningFacts> = {}): WarningFacts => ({ projectStatus: 'ACTIVE', idleDays: 0, managerIds: ['pm'], tasks: [], loads: [], ...over });
const nameOf = (id: string) => ({ sara: 'Sara Ali', pm: 'Hana PM' })[id] ?? id;

const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
  today: '2027-01-20',
  project: { id: 'p1', name: 'Northwind fit-out', code: 'NWF', number: null, status: 'ACTIVE', startDate: '2027-01-03', targetDate: '2027-02-11' },
  rag: 'AMBER',
  reasons: ['3 late tasks'],
  completion: { pct: 40, done: 8, total: 20, mode: 'COUNT' },
  open: 12,
  overdue: 3,
  timeUsedPct: 45,
  risks: [{ level: 'RED', title: '3 tasks overdue by 7 days or more', detail: 'The oldest, NWF-4, is 9 days late.' }],
  late: [{ key: 'NWF-4', title: 'Order glass', daysLate: 9, people: [] }],
  next: [{ key: 'NWF-9', title: 'Install doors', due: '2027-01-22', why: 'due soon' }],
  doneLately: [{ key: 'NWF-2', title: 'Site survey' }],
  ...over,
});

describe('AI for projects in Arabic (server catalog)', () => {
  it('early warnings', () => {
    const tasks = [task('NW-1', { slips: 2 }), task('NW-2', { slips: 1 }), task('NW-3', { slips: 1 })];
    const [w] = earlyWarnings(wf({ tasks }), nameOf, 'ar');
    expect(w!.title).toBe('تتكرر إزاحة مواعيد 3 مهام، جميعها مسندة إلى Sara Ali');
    expect(w!.detail).toBe('أُجّلت مواعيد استحقاقها 4 مرات خلال آخر 60 يومًا (NW-1, NW-2, NW-3).');
    const [idle] = earlyWarnings(wf({ idleDays: 11 }), nameOf, 'ar');
    expect(idle!.title).toBe('لا تحديثات منذ 11 يومًا');
    expect(earlyWarnings(wf({ idleDays: 11 }), nameOf)[0]!.title).toBe('No updates in 11 days');
  });

  it('the plain Team update, its risks and health reasons too', () => {
    const r = plainStatus(facts(), 'ar');
    expect(r.headline).toBe('مشروع Northwind fit-out معرّض للخطر: نسبة الإنجاز 40%، و3 مهام متأخرة، والموعد المستهدف 11 فبراير.');
    expect(r.risks).toEqual(['3 مهام متأخرة 7 أيام أو أكثر. أقدمها NWF-4، متأخرة 9 أيام.']);
    expect(r.late).toEqual(['NWF-4 Order glass — متأخرة 9 أيام (لا أحد)']);
    expect(r.nextSteps[0]).toContain('(تستحق قريبًا)');
    expect(plainStatus(facts({ risks: [] }), 'ar').risks).toEqual(['3 مهام متأخرة']);
    // English as before.
    const en = plainStatus(facts());
    expect(en.risks).toEqual(['3 tasks overdue by 7 days or more. The oldest, NWF-4, is 9 days late.']);
    expect(en.late).toEqual(['NWF-4 Order glass — 9 days late (no one)']);
    expect(en.nextSteps[0]).toContain('(due soon)');
  });

  it('a short word with two meanings sits under its own context', () => {
    expect(tr('ar').t('late', undefined, 'why')).toBe('متأخرة');
    expect(tr('ar').t('on track', undefined, 'rag')).toBe('في المسار الصحيح');
  });
});

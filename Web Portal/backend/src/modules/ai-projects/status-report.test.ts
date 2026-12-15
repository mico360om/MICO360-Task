import { describe, expect, it } from 'vitest';
import { numbersIn, onlyKnownNumbers, numberSet } from './numbers';
import { acceptStatus, checkedReport, plainStatus, statusFactsText, statusSystem, statusText, type StatusFacts } from './status-report';

const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
  today: '2027-01-20',
  project: { id: 'p1', name: 'Northwind fit-out', code: 'NWF', number: null, status: 'ACTIVE', startDate: '2027-01-03', targetDate: '2027-02-11' },
  rag: 'AMBER',
  reasons: ['3 tasks are late'],
  completion: { pct: 40, done: 8, total: 20, mode: 'COUNT' },
  open: 12,
  overdue: 3,
  timeUsedPct: 45,
  risks: [{ level: 'RED', title: '3 tasks overdue by 7 days or more', detail: 'The oldest, NWF-4, is 9 days late.' }],
  late: [{ key: 'NWF-4', title: 'Order glass', daysLate: 9, people: ['Sara Ali'] }],
  next: [{ key: 'NWF-9', title: 'Install doors', due: '2027-01-22', why: 'due soon' }],
  doneLately: [{ key: 'NWF-2', title: 'Site survey' }],
  ...over,
});

describe('numbers in AI wording', () => {
  it('reads Western and Arabic-Indic digits, decimals and leading zeros', () => {
    expect(numbersIn('NWF-04 is 9 days late, 40% done, ٣ tasks, 2.50 h')).toEqual(['4', '9', '40', '3', '2.5']);
  });
  it('accepts only numbers the facts hold', () => {
    const known = numberSet('3 tasks, 40%');
    expect(onlyKnownNumbers('Three, or 3 tasks — 40% done', known)).toBe(true);
    expect(onlyKnownNumbers('4 tasks late', known)).toBe(false);
  });
});

describe('Team update', () => {
  it('the plain version says the facts in fixed words', () => {
    const r = plainStatus(facts());
    expect(r.headline).toBe('Northwind fit-out is at risk: 40% done, 3 tasks late, target 11 Feb.');
    expect(r.progress).toContain('8 of 20 tasks finished (40%).');
    expect(r.progress).toContain('45% of the planned time is used.');
    expect(r.risks[0]).toContain('3 tasks overdue');
    expect(r.late).toEqual(['NWF-4 Order glass — 9 days late (Sara Ali)']);
    expect(r.nextSteps[0]).toBe('NWF-9 Install doors — due 22 Jan (due soon)');
  });

  it('every number of the plain version is in the facts the AI is given', () => {
    const known = numberSet(statusFactsText(facts()));
    const r = plainStatus(facts());
    for (const s of [r.headline, r.progress, ...r.risks, ...r.late, ...r.nextSteps]) expect(onlyKnownNumbers(s, known)).toBe(true);
  });

  it('keeps the AI parts that only use known numbers, and replaces the others with the plain part', () => {
    const f = facts();
    const { report, aiParts } = acceptStatus(
      {
        headline: 'Northwind is at risk at 40% done with 3 late tasks.',
        progress: 'About 55% of the time is gone.', // 55 is not a fact
        risks: ['NWF-4 has been waiting 9 days.'],
        late: ['NWF-4 Order glass is late — Sara Ali.'],
        nextSteps: ['Install the doors (NWF-9) by 22 January.'],
      },
      f,
    );
    expect(report.headline).toBe('Northwind is at risk at 40% done with 3 late tasks.');
    expect(report.progress).toBe(plainStatus(f).progress);
    expect(report.risks).toEqual(['NWF-4 has been waiting 9 days.']);
    expect(aiParts).toBe(4);
  });

  it('an empty or broken answer is all plain; an empty late list only when nothing is late', () => {
    const f = facts();
    expect(acceptStatus({}, f)).toEqual({ report: plainStatus(f), aiParts: 0 });
    expect(acceptStatus({ late: [] }, f).report.late).toEqual(plainStatus(f).late);
    expect(acceptStatus({ late: [] }, facts({ late: [] })).report.late).toEqual([]);
  });

  it('a report sent back for the PDF is checked again', () => {
    const f = facts();
    const sent = { ...plainStatus(f), headline: 'All 99 tasks are done!' };
    expect(checkedReport(sent, f).headline).toBe(plainStatus(f).headline);
  });

  it('Copy gives plain text marked for the team', () => {
    const text = statusText(plainStatus(facts()), facts());
    expect(text).toContain('Team update — Northwind fit-out (NWF) · 2027-01-20');
    expect(statusText(plainStatus(facts()), facts(), 'ar')).toContain('للفريق فقط');
    expect(text).toContain('For the team — not for clients.');
    expect(text).toContain('• NWF-4 Order glass');
  });

  it('asks for the viewer’s language, Western digits', () => {
    expect(statusSystem('ar')).toContain('Modern Standard Arabic');
    expect(statusSystem('ar')).toContain('Western digits');
    expect(statusSystem('en')).toContain('plain English');
  });

  it('keeps Arabic words as they are', () => {
    const f = facts({ project: { ...facts().project, name: 'مشروع نورثويند' } });
    expect(plainStatus(f).headline.startsWith('مشروع نورثويند')).toBe(true);
    expect(acceptStatus({ headline: 'المشروع متأخر: ٣ مهام' }, f).report.headline).toBe('المشروع متأخر: ٣ مهام');
  });
});

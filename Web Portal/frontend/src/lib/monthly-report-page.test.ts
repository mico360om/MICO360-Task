import { describe, it, expect, beforeEach } from 'vitest';
import type { FiguresNote, MonthlyReportDetail, ReportCan } from '../api/monthly-reports';
import { approveState, clearDraft, isPartMonth, draftToRestore, figureValue, figuresNoteText, readDraft, writeDraft } from './monthly-report-page';

const can = (over: Partial<ReportCan> = {}): ReportCan => ({ edit: false, submit: false, recall: false, startReview: false, comment: true, return: false, approve: false, reopen: false, approvalOpensOn: null, ...over });
const of = (status: MonthlyReportDetail['report']['status'], c: ReportCan) => ({ can: c, report: { status } as MonthlyReportDetail['report'] });

describe('the Approve button', () => {
  it('before day 2 of the next month: shown, disabled, “Approval opens on {date}.”', () => {
    const s = approveState(of('SUBMITTED', can({ return: true, approvalOpensOn: '2027-04-02' })));
    expect(s).toMatchObject({ show: true, enabled: false });
    expect(s.show && !s.enabled && s.reason).toMatch(/^Approval opens on .*2027.*\.$/);
  });

  it('from day 2: enabled', () => {
    expect(approveState(of('UNDER_REVIEW', can({ return: true, approve: true })))).toEqual({ show: true, enabled: true });
  });

  it('your own submission: someone else must approve it (administrators too)', () => {
    const s = approveState(of('SUBMITTED', can({ return: true, approveBlockedOwn: true, approvalOpensOn: '2027-04-02' })));
    expect(s).toEqual({ show: true, enabled: false, reason: 'You submitted this report, so someone else must approve it.' });
  });

  it('…and when nobody else could, it says an administrator must add a reviewer', () => {
    const s = approveState(of('SUBMITTED', can({ return: true, approveBlockedOwn: true, noOtherReviewer: true })));
    expect(s.show && !s.enabled && s.reason).toMatch(/someone else must approve it\. No other reviewer or administrator .* add a reviewer in Monthly reports setup\./);
  });

  it('nothing for a writer, or a report not waiting for review', () => {
    expect(approveState(of('SUBMITTED', can({ recall: true, approvalOpensOn: '2027-04-02' })))).toEqual({ show: false });
    expect(approveState(of('DRAFT', can({ return: false, approvalOpensOn: '2027-04-02' })))).toEqual({ show: false });
    expect(approveState(of('APPROVED', can({ reopen: true })))).toEqual({ show: false });
  });
});

describe('the copy kept in this browser', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips per person and report; something unreadable is nothing', () => {
    writeDraft('u1', 'r1', { version: 3, answers: { a: 'x' }, at: 5 });
    expect(readDraft('u1', 'r1')).toEqual({ version: 3, answers: { a: 'x' }, at: 5 });
    expect(readDraft('u2', 'r1')).toBeNull();
    clearDraft('u1', 'r1');
    expect(readDraft('u1', 'r1')).toBeNull();
    localStorage.setItem('mico360.u.u1.monthly-report.draft.r1', '{"version":"x"}');
    expect(readDraft('u1', 'r1')).toBeNull();
  });

  it('is put back only when typed on the server’s current copy and different from it', () => {
    const d = { version: 3, answers: { a: 'mine' }, at: 5 };
    expect(draftToRestore(d, { version: 3, answers: { a: 'theirs' } })).toBe(d);
    expect(draftToRestore(d, { version: 4, answers: { a: 'theirs' } })).toBeNull();
    expect(draftToRestore(d, { version: 3, answers: { a: 'mine' } })).toBeNull();
    expect(draftToRestore(null, { version: 3, answers: {} })).toBeNull();
  });
});

describe('figures', () => {
  it('the running month says so, with the day', () => {
    expect(figuresNoteText({ kind: 'running', upTo: '2027-03-20' })).toMatch(/^Month still running — figures up to .*20.*2027/);
  });
  it('reads one count of a block', () => {
    const f = { tasks: { opened: 4, finished: 3, overdue: 1, onTimePct: null } } as unknown as Parameters<typeof figureValue>[0];
    expect(figureValue(f, 'tasks', 'finished')).toBe(3);
    expect(figureValue(f, 'tasks', 'onTimePct')).toBeNull();
    expect(figureValue(null, 'tasks', 'finished')).toBeNull();
  });
});

describe('Part-month', () => {
  const base = (status: string, submittedAt: string | null, note: FiguresNote = { kind: 'final', at: '2027-04-02T00:00:00.000Z' }) =>
    ({ report: { month: '2027-03', status, submittedAt }, figuresNote: note }) as unknown as Pick<MonthlyReportDetail, 'report' | 'figuresNote'>;
  it('submitted before the 1st of the next month: yes, after the month ends too', () => {
    expect(isPartMonth(base('APPROVED', '2027-03-28T08:00:00.000Z'), 'Asia/Muscat')).toBe(true);
    expect(isPartMonth(base('UNDER_REVIEW', '2027-03-31T19:00:00.000Z'), 'Asia/Muscat')).toBe(true);
  });
  it('on or after the 1st on the company calendar: no', () => {
    expect(isPartMonth(base('APPROVED', '2027-03-31T21:00:00.000Z'), 'Asia/Muscat')).toBe(false);
    expect(isPartMonth(base('APPROVED', '2027-03-31T21:00:00.000Z'), 'UTC')).toBe(true);
  });
  it('drafts and returned reports: no; a waiting report in the running month: yes', () => {
    expect(isPartMonth(base('DRAFT', '2027-03-28T08:00:00.000Z'), 'UTC')).toBe(false);
    expect(isPartMonth(base('RETURNED', '2027-03-28T08:00:00.000Z'), 'UTC')).toBe(false);
    expect(isPartMonth(base('SUBMITTED', null, { kind: 'running', upTo: '2027-03-21' }), 'UTC')).toBe(true);
  });
});

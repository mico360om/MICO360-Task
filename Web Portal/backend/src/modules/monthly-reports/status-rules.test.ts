import { describe, expect, it } from 'vitest';
import type { WorkCalendar } from '../../lib/working-days';
import { ACTIONS, REPORT_STATUSES, allowed, approvalGate, commentMovesToReview, isOverdue, nextStatus, reminderKeys, showsOverdue, type Action, type ReminderReport, type ReportStatus } from './status-rules';

const CAL: WorkCalendar = { workingDays: [1, 2, 3, 4, 5], holidays: [] };
const who = (o: Partial<Parameters<typeof allowed>[1]> = {}) => ({ admin: false, submitter: false, reviewer: false, isOwnSubmission: false, ...o });

describe('transitions', () => {
  const legal: [Action, ReportStatus, ReportStatus][] = [
    ['save', 'PENDING', 'DRAFT'], ['save', 'DRAFT', 'DRAFT'], ['save', 'RETURNED', 'RETURNED'],
    ['submit', 'PENDING', 'SUBMITTED'], ['submit', 'DRAFT', 'SUBMITTED'], ['submit', 'RETURNED', 'SUBMITTED'],
    ['recall', 'SUBMITTED', 'DRAFT'], ['startReview', 'SUBMITTED', 'UNDER_REVIEW'],
    ['return', 'SUBMITTED', 'RETURNED'], ['return', 'UNDER_REVIEW', 'RETURNED'],
    ['approve', 'SUBMITTED', 'APPROVED'], ['approve', 'UNDER_REVIEW', 'APPROVED'], ['reopen', 'APPROVED', 'RETURNED'],
  ];
  it.each(legal)('%s from %s gives %s', (a, from, to) => expect(nextStatus(from, a)).toBe(to));
  it('refuses every other move (comment aside)', () => {
    const ok = new Set(legal.map(([a, f]) => `${a}:${f}`));
    for (const a of ACTIONS.filter((x) => x !== 'comment')) for (const s of REPORT_STATUSES) if (!ok.has(`${a}:${s}`)) expect(nextStatus(s, a), `${a} ${s}`).toBeNull();
  });
  it('a comment leaves the status alone', () => {
    for (const s of REPORT_STATUSES) expect(nextStatus(s, 'comment')).toBe(s);
  });
});

describe('who may', () => {
  it('submitters and admins save, submit, recall; reviewers do not', () => {
    for (const a of ['save', 'submit', 'recall'] as const) {
      expect(allowed(a, who({ submitter: true }))).toBe(true);
      expect(allowed(a, who({ admin: true }))).toBe(true);
      expect(allowed(a, who({ reviewer: true }))).toBe(false);
    }
  });
  it('reviewers and admins review; submitters do not', () => {
    for (const a of ['startReview', 'return', 'approve'] as const) {
      expect(allowed(a, who({ reviewer: true }))).toBe(true);
      expect(allowed(a, who({ submitter: true }))).toBe(false);
    }
  });
  it('own submission cannot be approved by anyone, administrators included', () => {
    expect(allowed('approve', who({ reviewer: true, submitter: true, isOwnSubmission: true }))).toBe(false);
    expect(allowed('approve', who({ admin: true, isOwnSubmission: true }))).toBe(false);
    expect(allowed('approve', who({ admin: true }))).toBe(true);
  });
  it('reopen is admin only; anyone involved may comment; outsiders may not', () => {
    expect(allowed('reopen', who({ reviewer: true }))).toBe(false);
    expect(allowed('reopen', who({ admin: true }))).toBe(true);
    expect(allowed('comment', who({ submitter: true }))).toBe(true);
    expect(allowed('comment', who())).toBe(false);
  });
  it('only a reviewer comment on a submitted report moves it to review', () => {
    expect(commentMovesToReview('SUBMITTED', who({ reviewer: true }))).toBe(true);
    expect(commentMovesToReview('SUBMITTED', who({ admin: true }))).toBe(true);
    expect(commentMovesToReview('SUBMITTED', who({ submitter: true }))).toBe(false);
    expect(commentMovesToReview('UNDER_REVIEW', who({ reviewer: true }))).toBe(false);
  });
  it('approval is refused before day 2 of the next month (30th, 1st) and open on the 2nd', () => {
    expect(approvalGate('2026-12', '2026-12-30')).toEqual({ ok: false, opensOn: '2027-01-02' });
    expect(approvalGate('2026-12', '2027-01-01')).toEqual({ ok: false, opensOn: '2027-01-02' });
    expect(approvalGate('2026-12', '2027-01-02')).toEqual({ ok: true });
  });
});

describe('overdue', () => {
  it('a reopened report is never flagged overdue', () => {
    expect(showsOverdue({ status: 'RETURNED', dueOn: '2027-01-05', reopenCount: 1 }, '2027-02-01')).toBe(false);
    expect(showsOverdue({ status: 'RETURNED', dueOn: '2027-01-05', reopenCount: 0 }, '2027-02-01')).toBe(true);
    expect(showsOverdue({ status: 'DRAFT', dueOn: '2027-01-05', reopenCount: 0 }, '2027-01-05')).toBe(false);
  });
  it('only owed statuses, only after the due day', () => {
    expect(isOverdue('DRAFT', '2027-01-05', '2027-01-06')).toBe(true);
    expect(isOverdue('DRAFT', '2027-01-05', '2027-01-05')).toBe(false);
    expect(isOverdue('SUBMITTED', '2027-01-05', '2027-02-01')).toBe(false);
    expect(isOverdue('RETURNED', '2027-01-05', '2027-01-09')).toBe(true);
  });
});

describe('reminders', () => {
  const base: ReminderReport = { id: 'r1', openedOn: '2026-12-20', dueOn: '2027-01-05', openedLate: false, status: 'DRAFT', submittedAt: null, submissionNo: 0 };
  const people = { submitters: ['s1', 's2'], reviewers: ['v1'] };
  const keys = (r: Partial<typeof base>, today: string, hourOk = true) => reminderKeys({ ...base, ...r }, today, CAL, people, hourOk).map((k) => k.key);

  it('open at opening, submitters only', () => {
    expect(keys({}, '2026-12-20')).toEqual(['np:mr:open:r1:s1', 'np:mr:open:r1:s2']);
  });
  it('due 3, 1 and 0 days before/at the due day', () => {
    expect(keys({}, '2027-01-02')).toEqual(['np:mr:due3:r1:s1', 'np:mr:due3:r1:s2']);
    expect(keys({}, '2027-01-04')).toEqual(['np:mr:due1:r1:s1', 'np:mr:due1:r1:s2']);
    expect(keys({}, '2027-01-05')).toEqual(['np:mr:due0:r1:s1', 'np:mr:due0:r1:s2']);
    expect(keys({}, '2027-01-03')).toEqual([]);
  });
  it('overdue once the day after, to submitters and reviewers', () => {
    const k = reminderKeys({ ...base }, '2027-01-06', CAL, people, true);
    expect(k.map((x) => x.key)).toEqual(['np:mr:over:r1:s1', 'np:mr:over:r1:s2', 'np:mr:over:r1:v1']);
    expect(k.every((x) => x.type === 'MONTHLY_REPORT_OVERDUE')).toBe(true);
  });
  it('weekly after that', () => {
    expect(keys({}, '2027-01-07')).toEqual([]);
    expect(keys({}, '2027-01-13')).toEqual(['np:mr:overw1:r1:s1', 'np:mr:overw1:r1:s2', 'np:mr:overw1:r1:v1']);
    expect(keys({}, '2027-01-20')[0]).toBe('np:mr:overw2:r1:s1');
  });
  it('no due or overdue reminders once submitted or approved', () => {
    expect(keys({ status: 'SUBMITTED', submittedAt: '2027-01-03' }, '2027-01-05')).toEqual([]);
    expect(keys({ status: 'APPROVED' }, '2027-01-06')).toEqual([]);
  });
  it('a report opened late gets only the open and due-day notices', () => {
    const late = { openedLate: true, openedOn: '2027-01-12' };
    expect(keys(late, '2027-01-12')).toEqual(['np:mr:open:r1:s1', 'np:mr:open:r1:s2']);
    expect(keys({ openedLate: true }, '2027-01-05').length).toBe(2);
    expect(keys({ openedLate: true }, '2027-01-02')).toEqual([]);
    expect(keys(late, '2027-01-13')).toEqual([]);
    expect(keys({ openedLate: true }, '2027-01-13')).toEqual([]);
  });
  it('a reopened report gets no overdue or weekly notices (like one opened late)', () => {
    const reopened = { status: 'RETURNED' as ReportStatus, reopenCount: 1 };
    expect(keys(reopened, '2027-01-06')).toEqual([]);
    expect(keys(reopened, '2027-01-13')).toEqual([]);
    expect(keys(reopened, '2027-03-03')).toEqual([]);
    expect(keys({ status: 'RETURNED' as ReportStatus, reopenCount: 0 }, '2027-01-13')[0]).toBe('np:mr:overw1:r1:s1');
  });
  it('the review-wait reminder still goes for a report opened late', () => {
    const sub = { status: 'SUBMITTED' as ReportStatus, submittedAt: '2027-01-12', submissionNo: 1, openedLate: true, openedOn: '2027-01-12' }; // Tuesday
    expect(keys(sub, '2027-01-18')).toEqual(['np:mr:wait:r1:1:v1']);
  });
  it('nothing before working hours', () => {
    expect(keys({}, '2027-01-05', false)).toEqual([]);
  });
  it('review waits after 3 working days, one key per submission, reviewers only', () => {
    const sub = { status: 'SUBMITTED' as ReportStatus, submittedAt: '2027-01-04', submissionNo: 2 }; // Monday
    expect(keys(sub, '2027-01-07')).toEqual([]); // 3 working days
    expect(keys(sub, '2027-01-08')).toEqual(['np:mr:wait:r1:2:v1']);
    expect(keys(sub, '2027-01-15')).toEqual(['np:mr:wait:r1:2:v1']);
    expect(keys({ ...sub, status: 'UNDER_REVIEW', submissionNo: 3 }, '2027-01-08')).toEqual(['np:mr:wait:r1:3:v1']);
    expect(reminderKeys({ ...base, ...sub, submittedAt: new Date('2027-01-04T09:00:00Z') }, '2027-01-08', CAL, people, true)[0]?.type).toBe('MONTHLY_REPORT_REVIEW_WAITING');
  });
});

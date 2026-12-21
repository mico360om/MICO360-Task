import { describe, it, expect, afterEach } from 'vitest';
import { setLanguage } from './i18n';
import { compareArrow, isOverdue, monthLabel, statusTone, statusWord, addMonths, fieldTypeLabel, autoBlockLabel, healthReasonText, riskText } from './monthly-reports';
import { FIELD_TYPES, AUTO_BLOCKS, REPORT_STATUSES } from '../api/monthly-reports';

describe('monthly reports: words and rules', () => {
  it('names every status in words, with a tone', () => {
    expect(statusWord('PENDING')).toBe('Pending');
    expect(statusWord('DRAFT')).toBe('Draft');
    expect(statusWord('SUBMITTED')).toBe('Submitted');
    expect(statusWord('UNDER_REVIEW')).toBe('Under review');
    expect(statusWord('RETURNED')).toBe('Returned');
    expect(statusWord('APPROVED')).toBe('Approved');
    for (const s of REPORT_STATUSES) expect(statusTone(s)).toMatch(/neutral|brand|success|warning|info|danger/);
    expect(statusTone('APPROVED')).toBe('success');
    expect(statusTone('RETURNED')).toBe('warning');
  });

  it('is overdue only while still owed and after the due day (as the server)', () => {
    expect(isOverdue('PENDING', '2027-02-05', '2027-02-06')).toBe(true);
    expect(isOverdue('DRAFT', '2027-02-05', '2027-02-06')).toBe(true);
    expect(isOverdue('RETURNED', '2027-02-05', '2027-02-06')).toBe(true);
    expect(isOverdue('DRAFT', '2027-02-05', '2027-02-05')).toBe(false);
    expect(isOverdue('SUBMITTED', '2027-02-05', '2027-03-01')).toBe(false);
    expect(isOverdue('UNDER_REVIEW', '2027-02-05', '2027-03-01')).toBe(false);
    expect(isOverdue('APPROVED', '2027-02-05', '2027-03-01')).toBe(false);
  });

  it('compares with last month: the arrow, and whether it is better', () => {
    expect(compareArrow(12, 10, 'HIGHER')).toEqual({ arrow: 'up', change: 2, good: true });
    expect(compareArrow(12, 10, 'LOWER')).toEqual({ arrow: 'up', change: 2, good: false });
    expect(compareArrow(8, 10, 'LOWER')).toEqual({ arrow: 'down', change: -2, good: true });
    expect(compareArrow(10, 10, 'HIGHER')).toEqual({ arrow: 'same', change: 0, good: null });
    expect(compareArrow(10, 7)).toEqual({ arrow: 'up', change: 3, good: null });
    expect(compareArrow(null, 7, 'HIGHER')).toEqual({ arrow: null, change: null, good: null });
    expect(compareArrow(0.3, 0.1).change).toBe(0.2);
  });

  it('writes a month in words, and steps months', () => {
    expect(monthLabel('2027-03')).toBe('March 2027');
    expect(monthLabel('nonsense')).toBe('nonsense');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
  });

  it('every field type and figures block has a name', () => {
    for (const f of FIELD_TYPES) expect(fieldTypeLabel(f)).not.toBe('');
    for (const b of AUTO_BLOCKS) expect(autoBlockLabel(b)).not.toBe('');
    expect(fieldTypeLabel('CHOICE')).toBe('Single choice');
  });
});

describe('monthly reports: health reasons and early warnings by code', () => {
  it('words each known code (the count read from the server’s words); an unknown code keeps the server’s text', () => {
    expect(healthReasonText({ code: 'MILESTONE_LATE', text: 'Milestones are late' })).toBe('Milestones are late');
    expect(healthReasonText({ code: 'SOMETHING_NEW', text: 'Server words' })).toBe('Server words');
    expect(riskText({ code: 'OVERDUE', text: 'Tasks long overdue: 12' })).toBe('Tasks long overdue: 12');
    expect(riskText({ code: 'NO_ACTIVITY', text: 'No recent activity' })).toBe('No recent activity');
    expect(riskText({ code: 'UNKNOWN', text: 'Needs attention' })).toBe('Needs attention');
    // A count code without a number in the text: the server’s words, never a "{count}" hole.
    expect(riskText({ code: 'BLOCKED', text: 'Blocked' })).toBe('Blocked');
  });

  afterEach(async () => {
    await setLanguage('en');
  });

  it('in Arabic: the Arabic wording by code, with the count', async () => {
    await setLanguage('ar');
    expect(healthReasonText({ code: 'MILESTONE_LATE', text: 'Milestones are late' })).toBe('هناك مراحل متأخرة');
    expect(riskText({ code: 'MILESTONE_LATE', text: 'Late milestones: 3' })).toMatch(/^المراحل المتأخرة: /);
    expect(riskText({ code: 'MILESTONE_LATE', text: 'Late milestones: 3' })).not.toMatch(/Late/);
    expect(riskText({ code: 'UNKNOWN', text: 'Needs attention' })).toBe('Needs attention');
  });
});

import { describe, expect, it } from 'vitest';
import { describeText, translateText } from '../../lib/server-i18n';
import { noticeIn, noticeKeys } from '../notifications/notice-text';
import { KIND_TYPES } from '../notify-policy/policy';
import { REPORT_NOTICE_TYPES, monthName, reportNotice, type ReportNoticeContext } from './report-words';

const arabic = /[؀-ۿ]/;
const ctx: ReportNoticeContext = { target: 'Northwind Tower', month: monthName('2027-03'), due: '5 April 2027', reason: 'Add the KPI comments', by: 'Amal Haddad' };
const without: ReportNoticeContext = { target: 'Northwind Tower', month: 'March 2027' };

describe('monthly report notices', () => {
  it('monthName: English and Arabic', () => {
    expect(monthName('2027-03')).toBe('March 2027');
    expect(monthName('2027-03', 'en')).toBe('March 2027');
    expect(monthName('2027-12', 'ar')).toBe('ديسمبر 2027');
    expect(monthName('nonsense')).toBe('nonsense');
  });

  it('the nine types are the policy kind’s types', () => {
    expect([...REPORT_NOTICE_TYPES]).toEqual([...KIND_TYPES.monthlyReports]);
  });

  it('every type, with and without the optional parts, is plain English naming the target and month', () => {
    for (const type of REPORT_NOTICE_TYPES) {
      for (const c of [ctx, without]) {
        const n = reportNotice(type, c);
        expect(n.title, type).toContain('Northwind Tower');
        expect(n.title, type).toContain('March 2027');
        expect(n.body, type).toContain('Northwind Tower');
        expect(`${n.title}${n.body}`, type).not.toMatch(/\{|undefined/);
      }
    }
    expect(reportNotice('MONTHLY_REPORT_OPEN', ctx)).toEqual({
      title: 'Monthly report open: Northwind Tower — March 2027',
      body: 'Please fill in the March 2027 report for Northwind Tower. It is due on 5 April 2027.',
    });
    expect(reportNotice('MONTHLY_REPORT_RETURNED', ctx).body).toContain('Add the KPI comments');
    expect(reportNotice('MONTHLY_REPORT_APPROVED', ctx).body).toContain('Amal Haddad');
    expect(reportNotice('MONTHLY_REPORT_REOPENED', ctx).body).toContain('Amal Haddad');
    expect(reportNotice('MANAGEMENT_REPORT_READY', ctx).body).toBe('The Northwind Tower management report for March 2027 is ready to read.');
  });

  it('every title and body has Arabic, keeping the target, the date, the reason and the name; the month is translated', () => {
    for (const type of REPORT_NOTICE_TYPES) {
      for (const c of [ctx, without]) {
        const n = reportNotice(type, c);
        for (const text of [n.title, n.body]) expect(describeText(text), `${type}: ${text}`).not.toBeNull();
        const ar = noticeIn({ ...n, textKeys: noticeKeys(n.title, n.body) }, 'ar');
        expect(ar.title, type).toMatch(arabic);
        expect(ar.title, type).toContain('Northwind Tower');
        expect(ar.title, type).toContain('مارس 2027');
        expect(ar.body, type).toMatch(arabic);
        expect(ar.body, type).toContain('Northwind Tower');
        expect(ar.body, type).toContain('مارس');
        expect(ar.body, type).not.toContain('March');
        if (c === ctx && ['MONTHLY_REPORT_OPEN', 'MONTHLY_REPORT_DUE', 'MONTHLY_REPORT_OVERDUE'].includes(type)) expect(ar.body, type).toContain('5 April 2027');
        if (c === ctx && type === 'MONTHLY_REPORT_RETURNED') expect(ar.body).toContain('Add the KPI comments');
        if (c === ctx && ['MONTHLY_REPORT_SUBMITTED', 'MONTHLY_REPORT_APPROVED', 'MONTHLY_REPORT_REOPENED'].includes(type)) expect(ar.body, type).toContain('Amal Haddad');
      }
    }
    expect(translateText(reportNotice('MONTHLY_REPORT_OVERDUE', without).title, 'ar')).toMatch(arabic);
  });
});

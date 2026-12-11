import { describe, expect, it } from 'vitest';
import { buildSmsText, gsmLength, isGsm7, smsFits, testSmsText, SMS_LIMIT } from './sms-text';

const base = { key: 'PMP-482', title: 'Pump check', dueDay: '2026-12-12', now: new Date('2026-12-11T08:00:00Z'), timeZone: 'Asia/Muscat', link: 'https://task.mico360.com/tasks/ckabc123' };

describe('SMS text', () => {
  it('says what, which task, when and where to open it', () => {
    expect(buildSmsText({ ...base, kind: 'ASSIGNED' })).toBe('MICO360 SUPER URGENT: #PMP-482 Pump check - due 12 Dec. https://task.mico360.com/tasks/ckabc123');
    expect(buildSmsText({ ...base, kind: 'BECAME' })).toBe('MICO360 SUPER URGENT: #PMP-482 Pump check - due 12 Dec. https://task.mico360.com/tasks/ckabc123');
    expect(buildSmsText({ ...base, kind: 'BEFORE' })).toMatch(/^MICO360 SUPER URGENT reminder: #PMP-482 Pump check - due 12 Dec\. https/);
    expect(buildSmsText({ ...base, kind: 'OVERDUE' })).toMatch(/^MICO360 SUPER URGENT, OVERDUE: #PMP-482 Pump check - was due 12 Dec\. https/);
  });

  it('says "no due date" and adds the year when it is not this year', () => {
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', dueDay: null })).toContain('Pump check - no due date. https');
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', dueDay: '2027-01-03' })).toContain('due 3 Jan 2027.');
  });

  it('tells GSM text from Unicode and counts extension characters twice', () => {
    expect(isGsm7('Hello @ £ é')).toBe(true);
    expect(isGsm7('—')).toBe(false);
    expect(isGsm7('فحص')).toBe(false);
    expect(gsmLength('a[b]')).toBe(6);
    expect(gsmLength('€')).toBe(2);
  });

  it('cuts a long English title so the message fits two SMS (306 GSM characters)', () => {
    const text = buildSmsText({ ...base, kind: 'BEFORE', title: 'Replace the main pump seal and check the pressure '.repeat(10) });
    expect(isGsm7(text)).toBe(true);
    expect(gsmLength(text)).toBeLessThanOrEqual(SMS_LIMIT.gsm);
    expect(gsmLength(text)).toBeGreaterThan(SMS_LIMIT.gsm - 5);
    expect(text).toContain('... - due 12 Dec. https://task.mico360.com/tasks/ckabc123');
    expect(smsFits(text)).toBe(true);
  });

  it('cuts an Arabic title so the message fits two Unicode SMS (134 characters)', () => {
    const text = buildSmsText({ ...base, kind: 'ASSIGNED', title: 'فحص المضخة الرئيسية واستبدال الختم '.repeat(8) });
    expect(isGsm7(text)).toBe(false);
    expect(text.length).toBeLessThanOrEqual(SMS_LIMIT.ucs2);
    expect(text.endsWith('https://task.mico360.com/tasks/ckabc123')).toBe(true);
    expect(smsFits(text)).toBe(true);
  });

  it('keeps a short Arabic title whole', () => {
    const text = buildSmsText({ ...base, kind: 'ASSIGNED', title: 'فحص المضخة' });
    expect(text).toContain('#PMP-482 فحص المضخة - due 12 Dec.');
  });

  it('turns a title onto one line', () => {
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', title: 'Pump\r\ncheck\t now' })).toContain('#PMP-482 Pump check now - due');
  });

  it('has a test message', () => {
    expect(testSmsText()).toBe('MICO360 Tasks: test message. SMS alerts for Super Urgent tasks can reach this phone.');
    expect(isGsm7(testSmsText())).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { parseTrackQuery, remindSkip, sortTrackRows, trackStatus, trackTotals } from './training-tracking';
import { personMatches, statusMatches } from './training-report-service';
import { courseReminderNotice } from './training-course-remind';
import { buildTrackingPdf, buildTrackingXlsx, trackingFileName } from './training-tracking-export';
import { planTrainingReminders } from './training-reminders';
import { deliverReminders } from './training-sweeps';
import { courseReminderEmail } from '../email/email-templates';
import { noticeIn, noticeKeys } from '../notifications/notice-text';
import type { PersonRecord } from './prisma-training-store';
import type { TrackRow } from './training-types';

// Learning Hub tracking (28 Dec 2026), the pure rules.
const row = (over: Partial<TrackRow> = {}): TrackRow => ({
  userId: 'u1', name: 'Ana', client: false, active: true, companies: ['Contoso'], department: null, courseId: 'c1', courseTitle: 'Safety', assigned: true, mandatory: true, status: 'IN_PROGRESS', again: null,
  overdue: false, progressPct: 50, lessonsDone: 1, lessonsLeft: 1, dueDay: null, daysLate: 0, lastActivityAt: null, lastReminded: null, skip: null, ...over,
});
const person = (over: Partial<PersonRecord>) => ({ id: 'p', companyIds: [], departmentId: null, ...over }) as PersonRecord;

describe('the list', () => {
  it('reads the filters, the search, the order and the page; blanks count as nothing', () => {
    expect(parseTrackQuery({ companyId: '', departmentId: 'd1', status: 'overdue', q: 'ana', sort: '', page: '3' })).toMatchObject({ departmentId: 'd1', status: 'overdue', q: 'ana', sort: 'attention', dir: 'asc', page: 3 });
    expect(() => parseTrackQuery({ status: 'nope' })).toThrow();
    expect(() => parseTrackQuery({ page: '0' })).toThrow();
    expect(() => parseTrackQuery({ sort: 'password' })).toThrow();
  });
  it('a review or a retake is "In progress", with a note', () => {
    expect(trackStatus('REVIEW')).toEqual({ status: 'IN_PROGRESS', again: 'REVIEW' });
    expect(trackStatus('RETAKE')).toEqual({ status: 'IN_PROGRESS', again: 'RETAKE' });
    expect(trackStatus('COMPLETED')).toEqual({ status: 'COMPLETED', again: null });
    expect(trackStatus('NOT_STARTED')).toEqual({ status: 'NOT_STARTED', again: null });
  });
  it('the Status filter', () => {
    const s = (status: string, assigned = true, overdue = false) => ({ status, assigned, overdue });
    expect(statusMatches(s('REVIEW'), 'in_progress')).toBe(true);
    expect(statusMatches(s('NOT_STARTED'), 'in_progress')).toBe(false);
    expect(statusMatches(s('NOT_STARTED', false), 'assigned')).toBe(false);
    expect(statusMatches(s('IN_PROGRESS', true, true), 'overdue')).toBe(true);
    expect(statusMatches(s('COMPLETED'), undefined)).toBe(true);
  });
  it('a company the reader may not see matches nobody', () => {
    const viewer = person({ companyIds: ['A'] });
    const p = person({ companyIds: ['A', 'B'], departmentId: 'd' });
    expect(personMatches('COMPANIES', viewer, p, { companyId: 'A' })).toBe(true);
    expect(personMatches('COMPANIES', viewer, p, { companyId: 'B' })).toBe(false);
    expect(personMatches('ALL', viewer, p, { companyId: 'B' })).toBe(true);
    expect(personMatches('ALL', viewer, p, { departmentId: 'x' })).toBe(false);
    expect(personMatches('ALL', viewer, p, { userId: 'other' })).toBe(false);
  });
  it('totals', () => {
    const t = trackTotals([row(), row({ userId: 'u2', status: 'COMPLETED' }), row({ courseId: 'c2', status: 'NOT_STARTED', overdue: true, assigned: false })]);
    expect(t).toEqual({ rows: 3, people: 2, assigned: 2, selfStarted: 1, notStarted: 1, inProgress: 1, completed: 1, overdue: 1, completionRate: 33 });
    expect(trackTotals([]).completionRate).toBeNull();
  });
  it('the most urgent first: overdue by days late, then the next due, finished last; empty values last either way', () => {
    const rows = [row({ name: 'Done', status: 'COMPLETED' }), row({ name: 'NoDate' }), row({ name: 'Soon', dueDay: '2026-12-30' }), row({ name: 'Late', overdue: true, daysLate: 9, dueDay: '2026-12-19' }), row({ name: 'Later', overdue: true, daysLate: 2, dueDay: '2026-12-26' })];
    expect(sortTrackRows(rows, 'attention', 'asc').map((r) => r.name)).toEqual(['Late', 'Later', 'Soon', 'NoDate', 'Done']);
    expect(sortTrackRows(rows, 'due', 'desc').map((r) => r.name)).toEqual(['Soon', 'Later', 'Late', 'Done', 'NoDate']);
    expect(sortTrackRows(rows, 'due', 'asc').map((r) => r.name)).toEqual(['Late', 'Later', 'Soon', 'Done', 'NoDate']);
  });
  it('who is skipped, and why', () => {
    const ok = { client: false, active: true, finished: false, assigned: true, open: true, self: false, today: false };
    expect(remindSkip(ok)).toBeNull();
    expect(remindSkip({ ...ok, finished: true })).toBe('completed');
    expect(remindSkip({ ...ok, assigned: false })).toBe('notAssigned');
    expect(remindSkip({ ...ok, client: true })).toBe('client');
    expect(remindSkip({ ...ok, active: false })).toBe('inactive');
    expect(remindSkip({ ...ok, open: false })).toBe('courseOff');
    expect(remindSkip({ ...ok, self: true })).toBe('self');
    expect(remindSkip({ ...ok, today: true })).toBe('today');
  });
});

describe('the words of a reminder', () => {
  const c = (courseTitle: string, dueDay: string | null = null, overdue = false) => ({ courseTitle, dueDay, overdue });
  const inArabic = (n: { title: string; body: string | null }) => noticeIn({ title: n.title, body: n.body, textKeys: noticeKeys(n.title, n.body) }, 'ar');
  it('one course, several, with and without a note', () => {
    expect(courseReminderNotice({ senderName: 'Sara', courses: [c('Safety', '2026-12-20', true)], note: null })).toEqual({ title: 'Reminder from Sara: finish “Safety”', body: 'It was due 20 Dec 2026.' });
    expect(courseReminderNotice({ senderName: 'Sara', courses: [c('Safety', '2026-12-30')], note: 'By\nThursday' }).body).toBe('It is due 30 Dec 2026. Note: By Thursday');
    expect(courseReminderNotice({ senderName: 'Sara', courses: [c('Safety')], note: null }).body).toBeNull();
    expect(courseReminderNotice({ senderName: 'Sara', courses: [c('A'), c('B')], note: null })).toEqual({ title: 'Reminder from Sara: 2 courses to finish', body: 'Courses: A, B.' });
  });
  it('an Arabic reader gets whole Arabic sentences', () => {
    const one = inArabic(courseReminderNotice({ senderName: 'Sara', courses: [c('Safety', '2026-12-20', true)], note: 'Thanks' }));
    expect(one.title).toContain('أكمل «Safety»');
    expect(one.body).toContain('كان موعدها');
    expect(one.body).toContain('ملاحظة: Thanks');
    const two = inArabic(courseReminderNotice({ senderName: 'Sara', courses: [c('A'), c('B')], note: null }));
    expect(two.title).toContain('عدد الدورات');
    expect(two.body).toBe('الدورات: A, B.');
  });
  it('the email names every course, in English and Arabic, and escapes what people typed', () => {
    const p = { senderName: 'Sara', courses: [c('Safety <b>', '2026-12-20', true), c('Meetings')], note: 'Please <script>', link: 'https://x.test/training' };
    const en = courseReminderEmail(p);
    expect(en.subject).toBe('Reminder: courses to finish (2)');
    expect(en.html).toContain('Safety &lt;b&gt;');
    expect(en.html).not.toContain('<script>');
    expect(en.text).toContain('Overdue: it was due 20 Dec 2026');
    expect(en.text).toContain('No due date');
    const ar = courseReminderEmail({ ...p, courses: [p.courses[0]!] }, { locale: 'ar' });
    expect(ar.subject).toContain('أكمل');
    expect(ar.text).not.toContain('Overdue');
  });
});

describe('automatic reminders of mandatory courses go by email', () => {
  const rules = () => ({ calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, step1Days: 3, step2Days: 5 });
  const e = { enrolmentId: 'e', userId: 'u', learnerName: 'Ana', courseId: 'c', courseTitle: 'Safety', client: false, dueDay: '2026-12-27', status: 'IN_PROGRESS' as const, companyId: null, reportsToId: 'boss', reportsToSeesReports: true, trainingManagerIds: [], adminIds: [] };
  it('the learner’s own notice of a mandatory course only — never the escalation, never an optional course', () => {
    const plan = (mandatory: boolean, today: string) => planTrainingReminders({ enrolments: [{ ...e, mandatory }], certificates: [], today, rulesOf: rules });
    expect(plan(true, '2026-12-27')[0]!.mandatoryCourse).toBe(true);
    expect(plan(false, '2026-12-27')[0]!.mandatoryCourse).toBeUndefined();
    const late = plan(true, '2026-12-30');
    expect(late.map((n) => [n.userId, n.mandatoryCourse])).toEqual([['u', true], ['boss', undefined]]);
  });
  it('the site’s switch decides, and each notice sent is noted', async () => {
    const notices = planTrainingReminders({ enrolments: [{ ...e, mandatory: true }], certificates: [], today: '2026-12-27', rulesOf: rules });
    for (const on of [true, false]) {
      const calls: unknown[][] = [];
      const noted: string[] = [];
      const seen = new Set<string>();
      const keys = { existing: async () => seen, addMany: async (k: string[]) => k.forEach((x) => seen.add(x)) };
      await deliverReminders(notices, { keys, notify: async (...a) => void calls.push(a), mandatoryEmails: on, onSent: async (n) => void noted.push(n.userId) });
      expect(calls).toHaveLength(1);
      expect((calls[0]![1] as { mandatoryCourse?: boolean }).mandatoryCourse).toBe(on ? true : undefined);
      expect(noted).toEqual(['u']);
    }
  });
  it('“Last reminded” only when something reached them: the app, or an email sent or waiting', async () => {
    const notices = planTrainingReminders({ enrolments: [{ ...e, mandatory: true }], certificates: [], today: '2026-12-27', rulesOf: rules });
    const noted = async (stored: unknown, email: string | null) => {
      const out: string[] = [];
      const keys = { existing: async () => new Set<string>(), addMany: async () => 1 };
      await deliverReminders(notices, { keys, notify: async (_n, o) => (o?.track?.(Promise.resolve({ email })), stored), onSent: async (n) => void out.push(n.userId) });
      return out.length;
    };
    expect(await noted({ id: 'n' }, 'OFF')).toBe(1);
    expect(await noted(null, 'SENT')).toBe(1);
    expect(await noted(null, 'HELD')).toBe(1);
    expect(await noted(null, 'OFF')).toBe(0);
    expect(await noted(null, 'FAILED')).toBe(0);
  });
  it('a key another server recorded a moment before is that server’s to send', async () => {
    const notices = planTrainingReminders({ enrolments: [{ ...e, mandatory: true }], certificates: [], today: '2026-12-27', rulesOf: rules });
    let calls = 0;
    const out = await deliverReminders(notices, { keys: { existing: async () => new Set<string>(), addMany: async () => 0 }, notify: async () => void calls++ });
    expect([calls, out]).toEqual([0, { sent: 0, fresh: 0 }]);
  });
});

describe('the files', () => {
  const input = { scope: 'ALL' as const, dates: 'got' as const, totals: trackTotals([row()]), rows: [row({ dueDay: '2026-12-20', overdue: true, daysLate: 8, lastActivityAt: '2026-12-21T10:00:00Z', lastReminded: { at: '2026-12-22T10:00:00Z', automatic: true } })], units: new Map([['u1|c1', [{ moduleTitle: 'Tasks', done: 1, left: 1, lessons: null }]]]) };
  const meta = { generatedBy: 'Sara', timeZone: 'Asia/Muscat', now: new Date('2026-12-28T08:00:00Z'), filters: ['Status: Overdue'] };
  it('an Excel workbook and a PDF, in both languages, also with no rows', () => {
    for (const lang of ['en', 'ar'] as const) {
      for (const i of [input, { ...input, rows: [], units: null }]) {
        expect(buildTrackingXlsx(i, { ...meta, lang }).subarray(0, 2).toString()).toBe('PK');
        expect(buildTrackingPdf(i, { ...meta, lang }).subarray(0, 5).toString()).toBe('%PDF-');
      }
    }
    expect(trackingFileName('pdf', '2026-12-28')).toBe('Learning Hub tracking 2026-12-28.pdf');
  });
});

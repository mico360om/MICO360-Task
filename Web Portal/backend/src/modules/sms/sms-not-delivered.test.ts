import { describe, expect, it } from 'vitest';
import { createSmsNotDeliveredAlerts, NOT_DELIVERED_WORDS } from './sms-not-delivered';
import type { SmsNotDeliveredDeps } from './sms-not-delivered';
import type { SmsRow } from './sms-store';
import { smsNotDeliveredEmail, type UrgentTaskDetails } from '../email/email-templates';

// Owner (12 Dec 2026): a Super Urgent SMS that wasn't delivered — the task's managers get a bell and the person an email.
function world(opts: { emailOn?: boolean; email?: string | null; active?: boolean; superUrgentById?: string | null } = {}, extra: { details?: SmsNotDeliveredDeps['details']; sendDetails?: SmsNotDeliveredDeps['email']['sendDetails'] } = {}) {
  const bells: { userId: string; title: string; taskId: string }[] = [];
  const emails: { to: string; heading: string; message: string; actionLink?: string }[] = [];
  const people = new Map([
    ['u1', { name: 'Sara Ali', email: opts.email === undefined ? 'sara@contoso.example' : opts.email, active: opts.active ?? true }],
    ['pm1', { name: 'Omar Said', email: 'omar@contoso.example', active: true }],
    ['pm2', { name: 'Old manager', email: 'old@contoso.example', active: false }],
    ['boss', { name: 'Huda Nasser', email: 'huda@contoso.example', active: true }],
  ]);
  const alerts = createSmsNotDeliveredAlerts({
    appUrl: 'https://task.example.com',
    task: async () => ({ key: 'ACME-7', title: 'Pump check', projectId: 'p1', superUrgentById: opts.superUrgentById === undefined ? 'boss' : opts.superUrgentById }),
    projectManagerIds: async () => ['pm1', 'pm2', 'u1'],
    person: async (id) => people.get(id) ?? null,
    notify: async (n) => void bells.push(n),
    email: { isConfigured: () => opts.emailOn ?? true, send: async (to, p) => void emails.push({ to, ...p }), sendDetails: extra.sendDetails },
    details: extra.details,
  });
  return { alerts, bells, emails };
}

const row = { id: 'r1', taskId: 't1', userId: 'u1', kind: 'BEFORE', text: 'MICO360 SUPER URGENT: #ACME-7 Pump check - due 15 Dec. https://task.example.com/tasks/t1' } as SmsRow;

const details: UrgentTaskDetails = {
  key: 'ACME-7', title: 'Pump check', projectName: 'Contoso Tower', status: 'In Progress', priority: 'SUPER_URGENT', startDay: '2026-12-20', dueDay: '2026-12-29', daysLeft: -2,
  progress: 40, assignees: ['Sara Ali', 'Omar Said'], projectManager: 'Huda Nasser', createdBy: 'Omar Said', checklist: { done: 1, total: 4 }, attachments: 3, description: 'Check <both> pumps.\nCall the site first.',
};

describe('the task’s details in the email (owner, 31 Dec 2026)', () => {
  const link = 'https://task.example.com/tasks/t1';
  const heading = NOT_DELIVERED_WORDS.emailHeading;

  it('the person gets the whole task instead of the SMS’s line', async () => {
    const sent: unknown[] = [];
    const w = world({}, { details: async () => details, sendDetails: async (to, p) => void sent.push({ to, ...p }) });
    expect((await w.alerts.notDelivered({ row, reason: 'x' })).emailed).toBe(true);
    expect(sent).toEqual([{ to: 'sara@contoso.example', heading, task: details, link }]);
    expect(w.emails).toEqual([]);
  });

  it('may no longer open the task, or the details can’t be read: the SMS’s own words, as before', async () => {
    for (const read of [async () => null, async () => Promise.reject(new Error('db'))]) {
      const w = world({}, { details: read, sendDetails: async () => expect.unreachable() });
      expect((await w.alerts.notDelivered({ row, reason: 'x' })).emailed).toBe(true);
      expect(w.emails[0]).toMatchObject({ message: row.text, actionLink: link });
    }
  });

  it('shows every detail, how late it is, and the description with its line breaks (never as markup)', () => {
    const { subject, html, text } = smsNotDeliveredEmail({ heading, task: details, link });
    expect(subject).toBe('SMS not delivered: ACME-7 Pump check');
    for (const s of ['Pump check', 'ACME-7', 'Project: Contoso Tower', 'Priority: Super Urgent', 'Status: In Progress', 'Start date: ', 'Due: ', '29 Dec 2026', 'Progress: 40%', 'Checklist: 1 of 4 done', 'Assigned to: Sara Ali, Omar Said', 'Project manager: Huda Nasser', 'Created by: Omar Said', 'Attachments: 3', 'This task is 2 days overdue.', link]) expect(text).toContain(s);
    expect(html).toContain('Check &lt;both&gt; pumps.<br>Call the site first.');
  });

  it('leaves out what the task doesn’t have; a long description is cut', () => {
    const bare = { ...details, startDay: null, dueDay: null, daysLeft: null, projectManager: null, checklist: { done: 0, total: 0 }, attachments: 0, description: null };
    const { text } = smsNotDeliveredEmail({ heading, task: bare, link });
    expect(text).toContain('Due: No due date');
    for (const s of ['Start date', 'Checklist', 'Attachments', 'Project manager', 'Description', 'overdue']) expect(text).not.toContain(s);
    const long = smsNotDeliveredEmail({ heading, task: { ...details, description: 'a'.repeat(3000) }, link }).text;
    expect(long).toContain(`${'a'.repeat(1000)}…`);
    expect(long).not.toContain('a'.repeat(1001));
  });

  it('due today, tomorrow or later; Arabic', () => {
    const say = (daysLeft: number) => smsNotDeliveredEmail({ heading, task: { ...details, daysLeft }, link }).text;
    expect(say(0)).toContain('This task is due today.');
    expect(say(1)).toContain('This task is due tomorrow.');
    expect(say(-1)).toContain('This task is 1 day overdue.');
    expect(say(5)).not.toContain('This task is');
    const ar = smsNotDeliveredEmail({ heading, task: details, link }, { locale: 'ar' });
    for (const s of ['لم تصلك رسالة SMS عاجلة جدًا', 'هذه المهمة متأخرة يومين.', 'أُنجز 1 من 4', 'مدير المشروع']) expect(ar.html).toContain(s);
    expect(ar.html).toContain('dir="rtl"');
    // Every label is Arabic: with Arabic words in the task itself, no English label is left.
    for (const l of ['Task', 'Reference', 'Project', 'Priority', 'Status', 'Start date', 'Due', 'Progress', 'Checklist', 'Assigned to', 'Project manager', 'Created by', 'Attachments', 'Description']) expect(ar.text).not.toMatch(new RegExp(`(^|- )${l}(:|$)`, 'm'));
    expect(smsNotDeliveredEmail({ heading, task: { ...details, dueDay: null, daysLeft: null }, link }, { locale: 'ar' }).text).not.toContain('No due date');
  });
});

describe('“not delivered” alerts', () => {
  it('bells the project managers and whoever made it Super Urgent (never the person, nor inactive people); emails the person', async () => {
    const w = world();
    const r = await w.alerts.notDelivered({ row, reason: 'No delivery report within 10 minutes.' });
    expect(r).toEqual({ told: 2, emailed: true });
    expect(w.bells.map((b) => b.userId).sort()).toEqual(['boss', 'pm1']);
    expect(w.bells[0]).toMatchObject({ title: 'SMS to Sara Ali about ACME-7 wasn’t delivered (No delivery report within 10 minutes).', taskId: 't1' });
    expect(w.emails).toEqual([
      { to: 'sara@contoso.example', heading: NOT_DELIVERED_WORDS.emailHeading, message: row.text, actionLabel: 'Open the task', actionLink: 'https://task.example.com/tasks/t1' },
    ]);
  });

  it('no email when email isn’t set up, the person has no address or isn’t active', async () => {
    for (const o of [{ emailOn: false }, { email: null }, { active: false }]) {
      const w = world(o);
      expect((await w.alerts.notDelivered({ row, reason: 'x' })).emailed).toBe(false);
      expect(w.emails).toEqual([]);
    }
  });

  it('the person who made it Super Urgent is told once even when also a manager, and not when they are the person', async () => {
    const w = world({ superUrgentById: 'pm1' });
    expect((await w.alerts.notDelivered({ row, reason: 'x' })).told).toBe(1);
    const self = world({ superUrgentById: 'u1' });
    expect((await self.alerts.notDelivered({ row, reason: 'x' })).told).toBe(1);
  });
});

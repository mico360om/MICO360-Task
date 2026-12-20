import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createNoticeEmails } from './policy-wiring';
import type { HoldRow } from './holds';

// Arabic version (Dec 2026): a notice's email and the held notices' email are written in the person's language
// (User.locale); English exactly as before.
type Params = { heading: string; message: string; items?: string[]; actionLabel?: string; actionLink?: string };

function setup(locale: string | null) {
  const sent: { to: string; params: Params }[] = [];
  const prisma = { user: { findFirst: async () => ({ email: 'sara@mico360.test', locale }) } } as unknown as PrismaClient;
  const emails = createNoticeEmails({ prisma, appUrl: 'https://task.example/', isConfigured: () => true, send: async (to, params) => void sent.push({ to, params }) });
  return { emails, sent };
}
const held = (title: string, body: string | null) => ({ title, body }) as unknown as HoldRow;

describe('notice emails in the reader’s language', () => {
  it('Arabic: the notice’s words, the list’s lead-in and the button in Arabic', async () => {
    const t = setup('ar');
    await t.emails.sendNotice('u1', { userId: 'u1', type: 'TASK_DIGEST', title: 'Test notice', body: 'This is how your notices look. There is nothing to do.\nSecond line', entityType: 'digest', entityId: 'd' });
    expect(t.sent[0]!.params).toEqual({
      heading: 'إشعار تجريبي',
      message: 'هذه تحتاج إلى انتباهك:',
      items: ['هكذا تظهر إشعاراتك. لا يلزمك فعل أي شيء.', 'Second line'],
      actionLabel: 'فتح',
      actionLink: 'https://task.example/notifications',
    });
  });

  it('Arabic: the held notices’ email', async () => {
    const t = setup('ar');
    await t.emails.sendBundle('u1', [held('Test notice', null), held('Something else', 'A body\nmore')]);
    expect(t.sent[0]!.params).toEqual({
      heading: 'إشعاران أثناء غيابك',
      message: 'وصلت هذه خارج ساعات عملك:',
      items: ['إشعار تجريبي', 'Something else — A body'],
      actionLabel: 'فتح الإشعارات',
      actionLink: 'https://task.example/notifications',
    });
  });

  it('English: exactly as before', async () => {
    const t = setup('en');
    await t.emails.sendNotice('u1', { userId: 'u1', type: 'TASK_DIGEST', title: 'Test notice', body: 'One\nTwo', entityType: 'task', entityId: 't1' });
    await t.emails.sendNotice('u1', { userId: 'u1', type: 'TASK_DIGEST', title: 'Only a title', body: null, entityType: null, entityId: null });
    await t.emails.sendBundle('u1', [held('A', 'a body\nmore'), held('B', null)]);
    expect(t.sent.map((s) => s.params)).toEqual([
      { heading: 'Test notice', message: 'These need your attention:', items: ['One', 'Two'], actionLabel: 'Open', actionLink: 'https://task.example/my-tasks?task=t1' },
      { heading: 'Only a title', message: 'Only a title', actionLabel: 'Open', actionLink: 'https://task.example/notifications' },
      { heading: '2 notices while you were away', message: 'These came in outside your working hours:', items: ['A — a body', 'B'], actionLabel: 'Open notifications', actionLink: 'https://task.example/notifications' },
    ]);
    // A person without a stored language reads English too.
    const none = setup(null);
    await none.emails.sendBundle('u1', [held('A', null)]);
    expect(none.sent[0]!.params.heading).toBe('A');
  });
});

describe('monthly report notice emails link to the report (20 Dec 2026)', () => {
  it('monthly-report and management-report open their own pages', async () => {
    const t = setup('en');
    await t.emails.sendNotice('u1', { userId: 'u1', type: 'MONTHLY_REPORT_OPEN', title: 'Monthly report open', body: null, entityType: 'monthly-report', entityId: 'r1' });
    await t.emails.sendNotice('u1', { userId: 'u1', type: 'MANAGEMENT_REPORT_READY', title: 'Management report ready', body: null, entityType: 'management-report', entityId: 'm1' });
    expect(t.sent.map((s) => s.params.actionLink)).toEqual(['https://task.example/monthly-reports/r1', 'https://task.example/management-reports/m1']);
  });
});

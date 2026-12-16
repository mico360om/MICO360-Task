import { describe, it, expect, vi } from 'vitest';
import * as T from './email-templates';
import { renderEmail } from './email-layout';
import { createEmailService } from './email-service';
import type { SendEmailInput, Transport } from './mailer';
import { createMeetingNotifyService } from '../meetings/meeting-notify-service';
import type { MeetingRecord } from '../meetings/meeting-repository';
import type { AttendeeRecord } from '../meetings/attendee-repository';
import type { Lang } from '../../lib/i18n-core';

/** Arabic letters. */
const arabic = /[؀-ۿ]/;
const AR = { locale: 'ar' as const };

const meeting: T.MeetingEmailParams = {
  title: 'Weekly review',
  whenLabel: 'Thursday 1 October 2026, 10:00 – 11:30 (GMT+4)',
  location: 'Room 2',
  onlineLink: 'https://teams.test/x',
  organizerName: 'Aisha',
  projectName: 'Rig',
  description: 'Agenda as written',
  link: 'https://app.test/meetings/1',
};

/** Every template, rendered with the given options. */
function every(opts?: T.TemplateOptions): Array<[string, T.EmailContent]> {
  return [
    ['otp', T.otpCodeEmail('123456', opts)],
    ['reset', T.passwordResetEmail('https://x.test/r', opts)],
    ['reset-admin', T.passwordResetEmail('https://x.test/r', { ...opts, byAdministrator: true })],
    ['sign-in', T.signInCodeEmail('1', { ...opts, kind: 'VERIFY_EMAIL', expiresInMinutes: 10 })],
    ['two-step', T.signInCodeEmail('1', { ...opts, kind: 'TWO_STEP', expiresInMinutes: 10 })],
    ['trusted', T.trustedBrowserEmail({ browser: 'Chrome on Windows', when: '14 Nov 10:12' }, opts)],
    ['changed', T.emailChangedEmail({ firstName: 'Sam', newEmailMasked: 's***@n.com' }, opts)],
    ['activation', T.accountActivationEmail('sam', 'https://x.test/a', opts)],
    ['welcome', T.welcomeEmail({ firstName: 'Sam', username: 'sam', setPasswordLink: 'https://x.test/s', expiresInDays: 3, androidAppUrl: 'https://x.test/a.apk', extensionUrl: 'https://x.test/e.zip' }, opts)],
    ['password-changed', T.passwordChangedEmail('sam', opts)],
    ['locked', T.accountLockedEmail('sam', 'https://x.test/r', opts)],
    ['invitation', T.invitationEmail({ inviterName: 'Aisha', orgName: 'Contoso', role: 'Member', acceptLink: 'https://x.test/i' }, opts)],
    ['assigned', T.taskAssignedEmail('Fix pump', 'K-1', opts)],
    ['mention', T.mentionEmail({ mentionedBy: 'Aisha', taskTitle: 'Fix pump', taskKey: 'K-1', snippet: 'hi', link: 'https://x.test/t' }, opts)],
    ['approval', T.approvalEmail({ itemName: 'N', itemType: 'Task', approverName: 'Aisha', link: 'https://x.test' }, opts)],
    ['rejection', T.rejectionEmail({ itemName: 'N', itemType: 'Task', reason: 'no', link: 'https://x.test' }, opts)],
    ['reminder', T.reminderEmail({ taskTitle: 'Fix pump', taskKey: 'K-1', dueDate: '1 Oct', link: 'https://x.test' }, opts)],
    ['report', T.reportReadyEmail({ reportName: 'R', period: 'Q3', downloadLink: 'https://x.test' }, opts)],
    ['alert', T.alertEmail({ title: 'Test alert', message: 'M', actionLabel: 'Open System Settings', actionLink: 'https://x.test' }, opts)],
    ['notification', T.genericNotificationEmail({ heading: '3 notices while you were away', message: 'These came in outside your working hours:', items: ['a'], actionLabel: 'Open notifications', actionLink: 'https://x.test' }, opts)],
    ['meeting-invite', T.meetingInviteEmail(meeting, opts)],
    ['meeting-reminder', T.meetingReminderEmail({ ...meeting, startsInLabel: 'starts in 15 minutes' }, opts)],
    ['meeting-cancelled', T.meetingCancelledEmail(meeting, opts)],
    ['meeting-minutes', T.meetingMinutesEmail({ ...meeting, project: { name: 'Rig Move', imageUrl: null, color: '#123456' } }, opts)],
    ['client-invitation', T.clientInvitationEmail({ clientName: 'C', sharedByName: 'S', projectName: 'P', link: 'https://x.test', email: 'c@x.test' }, opts)],
    ['client-reply', T.clientReplyEmail({ clientName: 'C', projectName: 'P', taskKey: 'K', taskTitle: 'T', reply: 'r', link: 'https://x.test' }, opts)],
    ['client-notice', T.clientNoticeEmail({ clientName: 'C', projectName: 'P', headline: 'Ready for your sign-off', lead: 'the project team has finished a task and asks you to sign it off (Accept, or Send back with a reason):', item: 'K-1 Fix', buttonLabel: 'Open the task', link: 'https://x.test', settingsLink: 'https://x.test/s' }, opts)],
    ['client-code', T.clientCodeEmail({ code: '1', projectName: 'P', expiresInMinutes: 5 }, opts)],
  ];
}

/** The <h1> heading's text. */
const headingOf = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1] ?? '';

describe('emails in Arabic', () => {
  it('every template: an Arabic subject and heading, right to left and right-aligned', () => {
    for (const [name, c] of every(AR)) {
      expect(c.subject, name).toMatch(arabic);
      expect(headingOf(c.html), name).toMatch(arabic);
      expect(c.html, name).toContain('<html lang="ar" dir="rtl"');
      expect(c.html, name).toContain('class="email-container" dir="rtl"');
      expect(c.html, name).toContain('dir="rtl" align="right"');
      expect(c.html, name).toContain('text-align:right');
      expect(c.html, name).toContain('Tahoma,Arial');
      expect(c.text, name).toContain('هذه رسالة آلية');
    }
  });

  it('English stays English: no right-to-left additions', () => {
    for (const [name, c] of every()) {
      expect(c.subject, name).not.toMatch(arabic);
      expect(c.html, name).toContain('<html lang="en" dir="ltr"');
      expect(c.html, name).not.toContain('dir="rtl"');
      expect(c.html, name).not.toContain('text-align:right');
      expect(c.html, name).not.toContain('Tahoma');
    }
    // A locale of 'en' is the same email as none.
    expect(T.otpCodeEmail('1', { locale: 'en' })).toEqual(T.otpCodeEmail('1'));
  });

  it('words and counts: plural forms, a value kept as written', () => {
    expect(T.otpCodeEmail('123456', { ...AR, expiresInMinutes: 1 }).text).toContain('دقيقة واحدة');
    expect(T.otpCodeEmail('123456', { ...AR, expiresInMinutes: 2 }).text).toContain('دقيقتين');
    expect(T.otpCodeEmail('123456', { ...AR, expiresInMinutes: 5 }).text).toContain('5 دقائق');
    expect(T.otpCodeEmail('123456', { expiresInMinutes: 1 }).text).toContain('It expires in 1 minute.');
    const welcome = T.welcomeEmail({ firstName: 'Sam', username: 'sam', setPasswordLink: 'https://x.test/s', expiresInDays: 1 }, AR);
    expect(welcome.text).toContain('مرحبًا Sam');
    expect(welcome.text).toContain('يوم واحد');
    // A meeting reminder's "starts in …" comes in as English and is matched against the catalog.
    expect(T.meetingReminderEmail({ ...meeting, startsInLabel: 'starts in 15 minutes' }, AR).text).toContain('يبدأ بعد 15 دقيقة');
    expect(T.meetingReminderEmail({ ...meeting, startsInLabel: 'starts tomorrow at 09:00' }, AR).subject).toBe('تذكير: Weekly review');
  });

  it('the "When" in the email’s language when one is given (whenLabels)', () => {
    const ar = T.meetingMinutesEmail({ ...meeting, whenLabels: { ar: 'الخميس، 1 أكتوبر 2026' } }, AR);
    expect(ar.text).toContain('الخميس، 1 أكتوبر 2026');
    const en = T.meetingMinutesEmail({ ...meeting, whenLabels: { ar: 'الخميس، 1 أكتوبر 2026' } });
    expect(en.text).toContain(meeting.whenLabel);
  });

  it('layout: callout border, list padding, chips and the project block mirrored', () => {
    const blocks = [
      { kind: 'callout' as const, text: 'c' },
      { kind: 'list' as const, items: ['a'] },
      { kind: 'chips' as const, items: [{ text: 'x', tone: 'danger' as const }] },
      { kind: 'project' as const, project: { name: 'P', href: 'https://x.test', details: [], chips: [] }, items: [{ title: 't', href: 'https://x.test', key: 'K', chips: [] }] },
    ];
    const ar = renderEmail({ preheader: 'p', heading: 'h', blocks, locale: 'ar' }).html;
    expect(ar).toContain('border-right:4px solid');
    expect(ar).not.toContain('border-left:4px');
    expect(ar).toContain('padding-left:0;padding-right:20px');
    expect(ar).toContain('margin:8px 0 0 2px');
    expect(ar).toContain('class="email-stack" width="90" align="left"');
    expect(ar).toContain('فتح المشروع');
    const en = renderEmail({ preheader: 'p', heading: 'h', blocks }).html;
    expect(en).toContain('border-left:4px solid');
    expect(en).toContain('class="email-stack" width="90" align="right"');
    expect(en).toContain('margin:8px 2px 0 0');
  });

  it('the notice email translates a notice sentence, its fixed words and items part by part', () => {
    const c = T.genericNotificationEmail(
      { heading: 'A task starts today', message: 'These need your attention:', items: ['A task starts today — MICO-1 Fix pump'], actionLabel: 'Open', actionLink: 'https://x.test' },
      AR,
    );
    expect(c.subject).toBe('تبدأ مهمة اليوم');
    expect(c.text).not.toContain('These need your attention:');
    expect(/<p class="email-text"[^>]*>([^<]*)<\/p>/.exec(c.html)?.[1]).toMatch(arabic);
    expect(c.text).toContain('  - تبدأ مهمة اليوم — MICO-1 Fix pump');
    expect(c.html).toContain('>فتح</a>');
    const bundle = T.genericNotificationEmail({ heading: '3 notices while you were away', message: 'These came in outside your working hours:', actionLabel: 'Open notifications', actionLink: 'https://x.test' }, AR);
    expect(bundle.subject).toMatch(arabic);
    expect(bundle.subject).toContain('3');
    expect(bundle.text).not.toContain('These came in outside your working hours:');
    // Words no catalog knows (someone's own) stay as written; English is untouched.
    expect(T.genericNotificationEmail({ heading: 'Pump room flooded', message: 'Call Sam' }, AR).subject).toBe('Pump room flooded');
    expect(T.genericNotificationEmail({ heading: 'A task starts today', message: 'x' }).subject).toBe('A task starts today');
  });
});

function fakeTransport(fail?: (to: string) => boolean) {
  const sent: SendEmailInput[] = [];
  const transport: Transport = {
    async send(input) {
      sent.push(input);
      if (fail?.(input.to)) return { ok: false, status: 400, error: 'refused' };
      return { ok: true, status: 200, messageId: 'mj-1' };
    },
  };
  return { transport, sent };
}

const langs: Record<string, Lang> = { 'sara@x.co': 'ar', 'omar@x.co': 'ar' };
const langOf = vi.fn(async (email: string): Promise<Lang> => langs[email.toLowerCase()] ?? 'en');

describe('email service: the recipient’s language', () => {
  it('looks up the language by address; the caller’s locale wins; no lookup = English', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, langOf });
    await svc.sendLoginCode('sara@x.co', '123456');
    await svc.sendLoginCode('ada@x.co', '123456');
    await svc.sendLoginCode('sara@x.co', '123456', { locale: 'en' });
    expect(sent[0]!.subject).toMatch(arabic);
    expect(sent[0]!.html).toContain('dir="rtl"');
    expect(sent[1]!.subject).toBe('Your MICO360 Tasks login code');
    expect(sent[2]!.subject).toBe('Your MICO360 Tasks login code');
    const plain = fakeTransport();
    await createEmailService({ transport: plain.transport }).sendLoginCode('sara@x.co', '123456');
    expect(plain.sent[0]!.subject).toBe('Your MICO360 Tasks login code');
    // A lookup that fails is English, never a lost email.
    const broken = fakeTransport();
    await createEmailService({ transport: broken.transport, langOf: async () => Promise.reject(new Error('db down')) }).sendNotification('sara@x.co', { heading: 'H', message: 'M' });
    expect(broken.sent[0]!.subject).toBe('H');
  });

  it('the minutes to several people: one email per language, each with its own lines', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, langOf });
    const pdf = { filename: 'm.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') };
    const r = await svc.sendMeetingMinutes({ to: [{ email: 'ada@x.co' }, { email: 'sara@x.co' }], cc: [{ email: 'omar@x.co' }, { email: 'ben@x.co' }] }, meeting, pdf);
    expect(r).toEqual({ suppressed: [] });
    expect(sent).toHaveLength(2);
    const [en, ar] = sent;
    expect(en!.subject).toBe('Minutes: Weekly review');
    expect(en!.toAll?.map((a) => a.email)).toEqual(['ada@x.co']);
    expect(en!.cc?.map((a) => a.email)).toEqual(['ben@x.co']);
    expect(ar!.subject).toBe('المحضر: Weekly review');
    expect(ar!.toAll?.map((a) => a.email)).toEqual(['sara@x.co']);
    expect(ar!.cc?.map((a) => a.email)).toEqual(['omar@x.co']);
    // Everyone of one language: one email, as before.
    sent.length = 0;
    await svc.sendMeetingMinutes({ to: [{ email: 'sara@x.co' }], cc: [{ email: 'omar@x.co' }] }, meeting, pdf);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(arabic);
  });

  it('one language’s minutes email failing while the other went: those addresses come back as failed', async () => {
    const { transport, sent } = fakeTransport((to) => to === 'sara@x.co');
    const svc = createEmailService({ transport, langOf });
    const pdf = { filename: 'm.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') };
    const r = await svc.sendMeetingMinutes({ to: [{ email: 'ada@x.co' }, { email: 'sara@x.co' }], cc: [] }, meeting, pdf);
    expect(sent).toHaveLength(2);
    expect(r).toEqual({ suppressed: [], failed: ['sara@x.co'] });
  });
});

describe('meeting emails: each recipient’s language', () => {
  const row: MeetingRecord = {
    id: 'm1', title: 'Sprint Review', description: null, category: null, status: 'SCHEDULED',
    projectId: null, organizerId: 'u1', location: 'Boardroom A', onlineLink: null,
    startAt: new Date('2026-10-01T06:00:00Z'), endAt: new Date('2026-10-01T07:00:00Z'), timeZone: 'Asia/Muscat',
    recurrenceRule: null, recurrenceParentId: null, templateId: null, transcript: null,
    invitesSentAt: null, reminderSentAt: null, createdById: 'u1', createdAt: new Date('2026-09-01T00:00:00Z'), updatedAt: new Date('2026-09-01T00:00:00Z'),
  } as MeetingRecord;
  const people: Record<string, { name: string; email: string }> = {
    u1: { name: 'Ada', email: 'ada@x.co' },
    u2: { name: 'Sara', email: 'sara@x.co' },
    u3: { name: 'Omar', email: 'omar@x.co' },
  };
  const attendee = (id: string, userId: string): AttendeeRecord =>
    ({ id, meetingId: 'm1', userId, externalName: null, externalEmail: null, role: 'REQUIRED', attendance: 'INVITED', response: 'PENDING', respondedAt: null, invitedAt: null, department: null, createdAt: new Date() }) as AttendeeRecord;

  function make(withLang: boolean) {
    const email = {
      sendMeetingInvite: vi.fn(async (_to: string, _p: T.MeetingEmailParams, _ics: unknown, _o?: T.TemplateOptions) => {}),
      sendMeetingCancelled: vi.fn(async (_to: string, _p: T.MeetingEmailParams, _ics: unknown, _o?: T.TemplateOptions) => {}),
      sendMeetingMinutes: vi.fn(async (_l: unknown, _p: T.MeetingEmailParams, _pdf: unknown) => ({ suppressed: [] as string[] })),
    };
    const svc = createMeetingNotifyService({
      meetings: { findById: async () => row, markInvitesSent: async () => {} },
      attendees: { listByMeeting: async () => [attendee('a2', 'u2'), attendee('a3', 'u3')], markInvited: async () => {} },
      email,
      resolveUser: async (id) => people[id] ?? null,
      appUrl: 'https://app.test',
      ...(withLang ? { langOf } : {}),
    });
    return { svc, email };
  }

  it('invitations: the "When" and the calendar file in each one’s language, one file per language', async () => {
    const { svc, email } = make(true);
    await svc.sendInvites('m1');
    const calls = email.sendMeetingInvite.mock.calls;
    const of = (to: string) => calls.find((c) => c[0] === to)!;
    expect(of('ada@x.co')[1].whenLabel).toBe('Thursday 1 October 2026, 10:00 – 11:00 (GMT+4)');
    expect(of('ada@x.co')[3]).toEqual({ locale: 'en' });
    expect(of('sara@x.co')[1].whenLabel).toContain('أكتوبر');
    expect(of('sara@x.co')[1].whenLabel).toContain('10:00 – 11:00 (GMT+4)');
    expect(of('sara@x.co')[3]).toEqual({ locale: 'ar' });
    // The Arabic file made once for both Arabic readers; the English one is another.
    expect(of('sara@x.co')[2]).toBe(of('omar@x.co')[2]);
    expect(of('sara@x.co')[2]).not.toBe(of('ada@x.co')[2]);
  });

  it('without a language lookup: every call exactly as before (no options, English)', async () => {
    const { svc, email } = make(false);
    await svc.sendInvites('m1');
    for (const c of email.sendMeetingInvite.mock.calls) {
      expect(c).toHaveLength(3);
      expect(c[1].whenLabel).toBe('Thursday 1 October 2026, 10:00 – 11:00 (GMT+4)');
    }
    await svc.sendCancellation('m1');
    for (const c of email.sendMeetingCancelled.mock.calls) expect(c).toHaveLength(3);
  });

  it('cancellations in each one’s language; the minutes carry the Arabic "When" for the email service', async () => {
    const { svc, email } = make(true);
    await svc.sendCancellation('m1');
    const sara = email.sendMeetingCancelled.mock.calls.find((c) => c[0] === 'sara@x.co')!;
    expect(sara[1].whenLabel).toContain('أكتوبر');
    expect(sara[3]).toEqual({ locale: 'ar' });
    await svc.sendMinutes('m1', Buffer.from('%PDF'));
    const params = email.sendMeetingMinutes.mock.calls[0]![1];
    expect(params.whenLabel).toBe('Thursday 1 October 2026, 10:00 – 11:00 (GMT+4)');
    expect(params.whenLabels?.ar).toContain('أكتوبر');
  });

  it('a minutes email failing for one language: those people are reported as failed', async () => {
    const { svc, email } = make(true);
    email.sendMeetingMinutes.mockResolvedValueOnce({ suppressed: [], failed: ['sara@x.co', 'omar@x.co'] } as never);
    const r = await svc.sendMinutes('m1', Buffer.from('%PDF'));
    expect(r.sent).toBe(1);
    expect(r.failed).toBe(2);
    expect(r.recipients.find((x) => x.email === 'sara@x.co')).toMatchObject({ ok: false, error: 'The mail server didn’t accept it.' });
  });
});

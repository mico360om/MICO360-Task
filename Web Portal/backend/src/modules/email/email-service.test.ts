import { describe, it, expect } from 'vitest';
import { createEmailService, type EmailLogEntry } from './email-service';
import { createMailjetTransport, type SendEmailInput, type SendResult, type Transport } from './mailer';
import { EmailDeliveryError, EmailNotConfiguredError } from './delivery-error';
import { decodeStoredEmail } from './email-retry';

function fakeTransport(result: SendResult | (() => never) = { ok: true, status: 200, messageId: 'mj-1' }) {
  const sent: SendEmailInput[] = [];
  const transport: Transport = {
    async send(input) {
      sent.push(input);
      if (typeof result === 'function') result();
      return result as SendResult;
    },
  };
  return { transport, sent };
}

function withLog() {
  const entries: EmailLogEntry[] = [];
  return { entries, log: { async record(e: EmailLogEntry) { entries.push(e); } } };
}

describe('EmailService', () => {
  it('sendLoginCode emails the OTP code and logs it as SENT', async () => {
    const { transport, sent } = fakeTransport();
    const { log, entries } = withLog();
    await createEmailService({ transport, log }).sendLoginCode('ada@x.co', '123456');
    expect(sent[0]!.to).toBe('ada@x.co');
    expect(sent[0]!.html).toContain('123456');
    expect(entries).toEqual([{ toAddress: 'ada@x.co', template: 'otp', subject: sent[0]!.subject, status: 'SENT', providerMessageId: 'mj-1' }]);
  });

  it('sendTaskAssigned emails the task key', async () => {
    const { transport, sent } = fakeTransport();
    await createEmailService({ transport }).sendTaskAssigned('ada@x.co', 'Prepare report', 'MICO-1');
    expect(sent[0]!.html).toContain('MICO-1');
  });

  it('does not email a suppressed address (no error) for ordinary mail', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, isSuppressed: async (email) => email === 'bounced@x.co' });
    await expect(svc.sendTaskAssigned('bounced@x.co', 'T', 'K-1')).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
    await svc.sendTaskAssigned('ok@x.co', 'T', 'K-1');
    expect(sent).toHaveLength(1);
  });

  it('never silently suppresses sign-in mail (login codes, reset links)', async () => {
    const { transport, sent } = fakeTransport();
    const warnings: string[] = [];
    const svc = createEmailService({
      transport,
      isSuppressed: async () => true,
      logger: { info() {}, warn: (msg) => void warnings.push(msg) },
    });
    await svc.sendLoginCode('bounced@x.co', '123456');
    await svc.sendPasswordReset('bounced@x.co', 'https://app/reset?token=x');
    expect(sent).toHaveLength(2);
    expect(warnings).toHaveLength(2);
  });

  it('throws EmailDeliveryError and logs FAILED when the provider answers non-2xx', async () => {
    const { transport } = fakeTransport({ ok: false, status: 401, error: 'API key authentication/authorization failure' });
    const { log, entries } = withLog();
    const err = await createEmailService({ transport, log }).sendLoginCode('ada@x.co', '123456').catch((e) => e);
    expect(err).toBeInstanceOf(EmailDeliveryError);
    expect(err.status).toBe(401);
    expect(err.recipient).toBe('ada@x.co');
    expect(entries[0]).toMatchObject({ status: 'FAILED', template: 'otp', error: 'The mail service refused our sign-in. Check the Mailjet keys.' });
  });

  it('throws EmailDeliveryError and logs FAILED when the transport throws (network down)', async () => {
    const { transport } = fakeTransport(() => {
      throw new TypeError('fetch failed');
    });
    const { log, entries } = withLog();
    await expect(createEmailService({ transport, log }).sendNotification('ada@x.co', { heading: 'h', message: 'm' })).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(entries[0]).toMatchObject({ status: 'FAILED', error: 'The mail service couldn’t be reached.' });
  });

  it('throws EmailNotConfiguredError when no Mailjet keys are set', async () => {
    const transport = createMailjetTransport({ apiKey: '', secretKey: '', from: 'x@y.z' });
    const svc = createEmailService({ transport });
    expect(svc.isConfigured()).toBe(false);
    await expect(svc.sendLoginCode('ada@x.co', '1')).rejects.toBeInstanceOf(EmailNotConfiguredError);
  });

  it('reports configured when keys are present', () => {
    const transport = createMailjetTransport({ apiKey: 'k', secretKey: 's', from: 'x@y.z' });
    expect(createEmailService({ transport }).isConfigured()).toBe(true);
  });

  it('still throws the delivery error when writing the log fails', async () => {
    const { transport } = fakeTransport({ ok: false, status: 500 });
    const svc = createEmailService({ transport, log: { async record() { throw new Error('db down'); } } });
    await expect(svc.sendWelcome('ada@x.co', { firstName: 'Ada', username: 'ada', setPasswordLink: 'https://app.test/reset?token=t1&welcome=1', expiresInDays: 7 })).rejects.toBeInstanceOf(EmailDeliveryError);
  });
});

describe('EmailService.sendWelcome (an administrator’s welcome email)', () => {
  const welcome = { firstName: 'Ada', username: 'ada', setPasswordLink: 'https://app.test/reset?token=t1&welcome=1', expiresInDays: 7 };

  it('sends the set-password email, logged as "welcome" without the link, and says it went', async () => {
    const { transport, sent } = fakeTransport();
    const { log, entries } = withLog();
    const svc = createEmailService({ transport, log });
    expect(await svc.sendWelcome('ada@x.co', welcome)).toBe('sent');
    expect(sent[0]).toMatchObject({ to: 'ada@x.co', subject: expect.stringMatching(/set your password/) });
    expect(sent[0]!.text).toContain('https://app.test/reset?token=t1&welcome=1');
    expect(entries).toEqual([{ toAddress: 'ada@x.co', template: 'welcome', subject: sent[0]!.subject, status: 'SENT', providerMessageId: 'mj-1' }]);
    expect(JSON.stringify(entries)).not.toContain('t1');
  });

  it('never goes to a blocked address (after a bounce or spam complaint): it says so instead', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, isSuppressed: async (email) => email === 'bounced@x.co' });
    expect(await svc.isBlocked('bounced@x.co')).toBe(true);
    expect(await svc.isBlocked('ada@x.co')).toBe(false);
    expect(await svc.sendWelcome('bounced@x.co', welcome)).toBe('suppressed');
    expect(sent).toEqual([]);
  });

  it('nothing is blocked when the server keeps no list of blocked addresses', async () => {
    expect(await createEmailService({ transport: fakeTransport().transport }).isBlocked('ada@x.co')).toBe(false);
  });
});

describe('EmailService.sendPrepared (an email already built, e.g. the daily task emails)', () => {
  it('sends it as it is and logs it under its template', async () => {
    const { transport, sent } = fakeTransport();
    const { log, entries } = withLog();
    await createEmailService({ transport, log }).sendPrepared('daily-pending', 'ada@x.co', { subject: 'Your pending tasks: 2', html: '<p>h</p>', text: 't' });
    expect(sent[0]).toMatchObject({ to: 'ada@x.co', subject: 'Your pending tasks: 2', html: '<p>h</p>', text: 't' });
    expect(entries).toEqual([{ toAddress: 'ada@x.co', template: 'daily-pending', subject: 'Your pending tasks: 2', status: 'SENT', providerMessageId: 'mj-1' }]);
  });

  it('says whether it went or the address is blocked (after a bounce or spam complaint), so the caller never counts that as sent', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, isSuppressed: async (email) => email === 'bounced@x.co' });
    const content = { subject: 's', html: 'h', text: 't' };
    expect(await svc.sendPrepared('daily-pending', 'ada@x.co', content)).toBe('sent');
    expect(await svc.sendPrepared('daily-pending', 'bounced@x.co', content)).toBe('suppressed');
    expect(sent.map((m) => m.to)).toEqual(['ada@x.co']);
  });

  it('throws when it can’t be delivered, so the caller can try again', async () => {
    const { transport } = fakeTransport({ ok: false, status: 503, error: 'busy' });
    await expect(createEmailService({ transport }).sendPrepared('daily-pending', 'ada@x.co', { subject: 's', html: 'h', text: 't' })).rejects.toBeInstanceOf(EmailDeliveryError);
  });

  it('goes out under a company’s sender name when given one; otherwise none is set (companies)', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport });
    await svc.sendPrepared('daily-pending', 'ada@x.co', { subject: 's', html: 'h', text: 't' }, { fromName: 'Beta Team' });
    await svc.sendPrepared('daily-pending', 'ada@x.co', { subject: 's', html: 'h', text: 't' });
    expect(sent[0]!.fromName).toBe('Beta Team');
    expect('fromName' in sent[1]!).toBe(false);
  });
});

describe('EmailService.sendMeetingMinutes (one email, real To and Cc lines)', () => {
  const meeting = { title: 'Review', whenLabel: 'Mon 2 Nov 2026, 10:00', link: 'https://app.test/meetings/m1' };
  const pdf = { filename: 'minutes-review.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') };
  const lines = {
    to: [{ email: 'ada@x.co', name: 'Ada Lovelace' }, { email: 'ben@x.co', name: 'Ben' }],
    cc: [{ email: 'cy@y.co', name: null }],
  };

  it('sends ONE email to every To and Cc address, the PDF attached, and logs a SENT row per address with its own message id', async () => {
    const { transport, sent } = fakeTransport({ ok: true, status: 200, messageId: 'mj-1', messageIds: { 'ada@x.co': 'mj-1', 'ben@x.co': 'mj-2', 'cy@y.co': 'mj-3' } });
    const { log, entries } = withLog();
    expect(await createEmailService({ transport, log }).sendMeetingMinutes(lines, meeting, pdf)).toEqual({ suppressed: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ada@x.co', toAll: lines.to, cc: lines.cc, attachments: [pdf] });
    expect(sent[0]!.subject).toMatch(/Review/);
    expect(entries.map((e) => [e.toAddress, e.status, e.providerMessageId, e.template])).toEqual([
      ['ada@x.co', 'SENT', 'mj-1', 'meeting-minutes'],
      ['ben@x.co', 'SENT', 'mj-2', 'meeting-minutes'],
      ['cy@y.co', 'SENT', 'mj-3', 'meeting-minutes'],
    ]);
  });

  it('leaves a blocked address out of the email and says so; with every To address blocked, the Cc line becomes the To line', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, isSuppressed: async (email) => email !== 'cy@y.co' });
    expect(await svc.sendMeetingMinutes(lines, meeting, pdf)).toEqual({ suppressed: ['ada@x.co', 'ben@x.co'] });
    expect(sent[0]).toMatchObject({ to: 'cy@y.co', toAll: [{ email: 'cy@y.co', name: null }], cc: [] });
  });

  it('sends nothing when every address is blocked', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport, isSuppressed: async () => true });
    expect(await svc.sendMeetingMinutes(lines, meeting, pdf)).toEqual({ suppressed: ['ada@x.co', 'ben@x.co', 'cy@y.co'] });
    expect(sent).toEqual([]);
  });

  it('a refused email fails for every address on it (FAILED rows), and throws', async () => {
    const { transport } = fakeTransport({ ok: false, status: 400, error: 'Invalid email' });
    const { log, entries } = withLog();
    await expect(createEmailService({ transport, log }).sendMeetingMinutes(lines, meeting, pdf)).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(entries.map((e) => [e.toAddress, e.status])).toEqual([['ada@x.co', 'FAILED'], ['ben@x.co', 'FAILED'], ['cy@y.co', 'FAILED']]);
  });

  it('throws EmailNotConfiguredError without a mail provider', async () => {
    const transport = createMailjetTransport({ apiKey: '', secretKey: '', from: 'x@y.z' });
    await expect(createEmailService({ transport }).sendMeetingMinutes(lines, meeting, pdf)).rejects.toBeInstanceOf(EmailNotConfiguredError);
  });
});

describe('EmailService: a company’s brand on every email (companies)', () => {
  const welcome = { firstName: 'Ada', username: 'ada', setPasswordLink: 'https://app.test/reset?token=t1&welcome=1', expiresInDays: 7 };
  const opts = { brand: { companyName: 'Beta LLC' }, fromName: 'Beta Team' };

  it('each kind of email takes the company’s name and sender name from its options', async () => {
    const { transport, sent } = fakeTransport();
    const svc = createEmailService({ transport });
    const ics = { filename: 'invite.ics', contentType: 'text/calendar', content: Buffer.from('x') };
    const meeting = { title: 'Review', whenLabel: 'Mon 2 Nov 2026, 10:00', link: 'https://app.test/meetings/m1' };
    await svc.sendLoginCode('ada@x.co', '123456', { expiresInMinutes: 10, ...opts });
    await svc.sendPasswordReset('ada@x.co', 'https://app.test/reset?token=t', opts);
    await svc.sendWelcome('ada@x.co', welcome, opts);
    await svc.sendMention('ada@x.co', { mentionedBy: 'Ben', taskKey: 'PB-1', taskTitle: 'T', snippet: 's', link: 'https://app.test/t' }, opts);
    await svc.sendMeetingInvite('ada@x.co', meeting, ics, opts);
    await svc.sendMeetingCancelled('ada@x.co', meeting, ics, opts);
    await svc.sendMeetingMinutes({ to: [{ email: 'ada@x.co' }], cc: [] }, meeting, { filename: 'm.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }, opts);
    await svc.sendMeetingReminder('ada@x.co', { ...meeting, startsInLabel: 'in 15 minutes' }, opts);
    await svc.sendClientInvitation('ada@x.co', { clientName: 'Cli', sharedByName: 'Ben', projectName: 'P', link: 'https://app.test/client/x', email: 'ada@x.co' }, opts);
    await svc.sendClientCode('ada@x.co', { code: '123456', projectName: 'P', expiresInMinutes: 10 }, opts);
    expect(sent).toHaveLength(10);
    for (const m of sent) {
      expect(m.fromName, m.subject).toBe('Beta Team');
      expect(m.html, m.subject).toContain('Beta LLC');
    }
  });

  it('without options nothing about the sender changes', async () => {
    const { transport, sent } = fakeTransport();
    await createEmailService({ transport }).sendWelcome('ada@x.co', welcome);
    expect('fromName' in sent[0]!).toBe(false);
  });
});

// Failed emails tried again (owner, 12 Dec 2026): a temporary failure waits in the email log with its rendered copy,
// and the caller sees no error; a permanent one, or an email with a secret link or code, fails as before.
describe('EmailService: temporary failures wait to be tried again', () => {
  const NOW = new Date('2026-12-19T08:00:00.000Z');
  function keepingLog(fail = false) {
    const entries: EmailLogEntry[] = [];
    return { entries, log: { keepsContent: true, async record(e: EmailLogEntry) { if (fail) throw new Error('db down'); entries.push(e); } } };
  }
  const ics = { filename: 'invite.ics', contentType: 'text/calendar', content: Buffer.from('BEGIN:VCALENDAR') };
  const meeting = { title: 'Site walk', whenLabel: 'Sun 20 Dec, 10:00' };

  it('a Mailjet 5xx is queued: no error for the caller, and the row says when it is tried again', async () => {
    const { transport } = fakeTransport({ ok: false, status: 503, error: 'Service Unavailable' });
    const { log, entries } = keepingLog();
    await expect(createEmailService({ transport, log, now: () => NOW }).sendTaskAssigned('ada@contoso.test', 'Pour slab', 'ACME-7')).resolves.toBeUndefined();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ toAddress: 'ada@contoso.test', template: 'task-assigned', status: 'QUEUED', attempts: 1, nextAttemptAt: new Date(NOW.getTime() + 60_000), error: 'The mail service had a problem (HTTP 503).' });
    expect(decodeStoredEmail(entries[0]!.payload)!.html).toContain('ACME-7');
  });

  it('a network failure is queued with its attachment', async () => {
    const { transport } = fakeTransport(() => {
      throw new TypeError('fetch failed');
    });
    const { log, entries } = keepingLog();
    await createEmailService({ transport, log, now: () => NOW }).sendMeetingInvite('ada@contoso.test', meeting, ics);
    expect(entries[0]).toMatchObject({ status: 'QUEUED', error: 'The mail service couldn’t be reached.' });
    expect(decodeStoredEmail(entries[0]!.payload)!.attachments![0]!.content.toString()).toBe('BEGIN:VCALENDAR');
  });

  it('a permanent failure throws as before, and keeps the copy so an administrator can Send again', async () => {
    const { transport } = fakeTransport({ ok: false, status: 400, error: 'Invalid email address' });
    const { log, entries } = keepingLog();
    await expect(createEmailService({ transport, log, now: () => NOW }).sendTaskAssigned('bad@', 'T', 'K-1')).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(entries[0]).toMatchObject({ status: 'FAILED', error: 'The mail service refused it: Invalid email address' });
    expect(entries[0]!.payload).toBeTruthy();
  });

  it('emails with a secret link or code are never stored or queued: they fail at once', async () => {
    const { transport } = fakeTransport({ ok: false, status: 503 });
    const { log, entries } = keepingLog();
    const svc = createEmailService({ transport, log, now: () => NOW });
    await expect(svc.sendLoginCode('ada@contoso.test', '123456')).rejects.toBeInstanceOf(EmailDeliveryError);
    await expect(svc.sendPasswordReset('ada@contoso.test', 'https://app.test/reset?token=secret')).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(entries.map((e) => e.status)).toEqual(['FAILED', 'FAILED']);
    expect(entries.every((e) => e.payload === undefined)).toBe(true);
  });

  it('the daily task emails, the minutes and meeting reminders keep their own retry: they still throw and store nothing', async () => {
    const { transport } = fakeTransport({ ok: false, status: 503 });
    const { log, entries } = keepingLog();
    const svc = createEmailService({ transport, log, now: () => NOW });
    await expect(svc.sendPrepared('daily-pending', 'ada@contoso.test', { subject: 's', html: '<p>h</p>', text: 't' })).rejects.toBeInstanceOf(EmailDeliveryError);
    await expect(svc.sendMeetingMinutes({ to: [{ email: 'ada@contoso.test' }], cc: [] }, meeting, ics)).rejects.toBeInstanceOf(EmailDeliveryError);
    await expect(svc.sendMeetingReminder('ada@contoso.test', { ...meeting, startsInLabel: 'in 15 minutes' })).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(entries.every((e) => e.status === 'FAILED' && e.payload === undefined)).toBe(true);
  });

  it('when the queue can’t be written, the caller still hears it wasn’t sent', async () => {
    const { transport } = fakeTransport({ ok: false, status: 503 });
    const { log } = keepingLog(true);
    await expect(createEmailService({ transport, log, now: () => NOW }).sendTaskAssigned('ada@contoso.test', 'T', 'K-1')).rejects.toBeInstanceOf(EmailDeliveryError);
  });
});

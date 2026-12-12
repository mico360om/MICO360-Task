import { describe, it, expect } from 'vitest';
import {
  classifyFailure,
  createEmailRetrier,
  decodeStoredEmail,
  encodeStoredEmail,
  MAX_EMAIL_ATTEMPTS,
  retryAt,
  RETRY_DELAYS_MINUTES,
  type EmailRetryStore,
  type QueuedEmail,
  type RetrySettle,
} from './email-retry';
import { EmailNotConfiguredError } from './delivery-error';
import type { SendEmailInput, SendResult, Transport } from './mailer';

const T0 = new Date('2026-12-19T08:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

/** An in-memory email log holding queued and failed rows, with the same claim rules as the database store. */
function memoryStore(rows: (QueuedEmail & { claimedAt?: Date | null; providerMessageId?: string | null })[]) {
  const all = rows.map((r) => ({ claimedAt: null as Date | null, providerMessageId: null as string | null, ...r }));
  const store: EmailRetryStore = {
    async due(now, limit) {
      return all.filter((r) => r.status === 'QUEUED' && r.nextAttemptAt && r.nextAttemptAt <= now).slice(0, limit);
    },
    async claim(id, at, staleBefore) {
      const r = all.find((x) => x.id === id && x.status === 'QUEUED' && (!x.claimedAt || x.claimedAt < staleBefore));
      if (!r) return false;
      r.claimedAt = at;
      return true;
    },
    async claimForResend(id, at, staleBefore) {
      const r = all.find((x) => x.id === id && x.status === 'FAILED' && x.payload && (!x.claimedAt || x.claimedAt < staleBefore));
      if (!r) return null;
      r.claimedAt = at;
      return { ...r };
    },
    async settle(id, claimedAt, patch: RetrySettle) {
      const r = all.find((x) => x.id === id && x.claimedAt?.getTime() === claimedAt.getTime());
      if (!r) return false;
      Object.assign(r, patch, { claimedAt: null });
      return true;
    },
  };
  return { store, all };
}

function transportOf(results: (SendResult | Error)[]) {
  const sent: SendEmailInput[] = [];
  const transport: Transport = {
    async send(input) {
      sent.push(input);
      const r = results.shift() ?? { ok: true, status: 200, messageId: 'mj-x' };
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { transport, sent };
}

const payload = encodeStoredEmail({ subject: 'Task assigned', html: '<p>Hi</p>', text: 'Hi', attachments: [{ filename: 'invite.ics', contentType: 'text/calendar', content: Buffer.from('BEGIN:VCALENDAR') }], fromName: 'Contoso' });
const queued = (extra: Partial<QueuedEmail> = {}): QueuedEmail => ({ id: 'e1', toAddress: 'ada@contoso.test', template: 'task-assigned', subject: 'Task assigned', status: 'QUEUED', attempts: 1, nextAttemptAt: min(1), payload, ...extra });

describe('what is worth trying again', () => {
  it('network trouble, a timeout, Mailjet 429 and 5xx are temporary', () => {
    expect(classifyFailure({ thrown: new TypeError('fetch failed') }).kind).toBe('temporary');
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    expect(classifyFailure({ thrown: timeout })).toEqual({ kind: 'temporary', reason: 'The mail service didn’t answer in time.' });
    expect(classifyFailure({ status: 429 })).toEqual({ kind: 'temporary', reason: 'The mail service asked us to slow down (too many emails at once).' });
    expect(classifyFailure({ status: 503, error: 'Service Unavailable' })).toEqual({ kind: 'temporary', reason: 'The mail service had a problem (HTTP 503).' });
  });

  it('a refused email (400, 401, a bad address) and missing keys are permanent', () => {
    expect(classifyFailure({ status: 400, error: 'Invalid email address "x@"' })).toEqual({ kind: 'permanent', reason: 'The mail service refused it: Invalid email address "x@"' });
    expect(classifyFailure({ status: 401 })).toEqual({ kind: 'permanent', reason: 'The mail service refused our sign-in. Check the Mailjet keys.' });
    expect(classifyFailure({ status: 200, error: 'Recipient address is not valid' }).kind).toBe('permanent');
    expect(classifyFailure({ thrown: new EmailNotConfiguredError('ada@contoso.test') })).toEqual({ kind: 'permanent', reason: 'Email sending is not configured.' });
  });

  it('tries again after 1, 5, 30 and 120 minutes, then stops', () => {
    expect(RETRY_DELAYS_MINUTES).toEqual([1, 5, 30, 120]);
    expect(MAX_EMAIL_ATTEMPTS).toBe(5);
    expect([1, 2, 3, 4].map((tries) => retryAt(tries, T0))).toEqual([min(1), min(5), min(30), min(120)]);
    expect(retryAt(5, T0)).toBeNull();
  });

  it('keeps the rendered email (attachments too) and reads it back', () => {
    const back = decodeStoredEmail(payload)!;
    expect(back).toMatchObject({ subject: 'Task assigned', html: '<p>Hi</p>', text: 'Hi', fromName: 'Contoso' });
    expect(back.attachments![0]!.content.toString()).toBe('BEGIN:VCALENDAR');
    expect(decodeStoredEmail('not json')).toBeNull();
  });
});

describe('the retry sweep', () => {
  it('sends a due email once and marks it Sent, clearing the stored copy', async () => {
    const { store, all } = memoryStore([queued()]);
    const { transport, sent } = transportOf([{ ok: true, status: 200, messageId: 'mj-9' }]);
    const r = await createEmailRetrier({ transport, store, now: () => min(1) }).run();
    expect(r).toEqual({ sent: 1, waiting: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ada@contoso.test', subject: 'Task assigned', html: '<p>Hi</p>', fromName: 'Contoso' });
    expect(sent[0]!.attachments![0]!.filename).toBe('invite.ics');
    expect(all[0]).toMatchObject({ status: 'SENT', attempts: 2, nextAttemptAt: null, payload: null, error: null, providerMessageId: 'mj-9' });
  });

  it('leaves an email that is not due yet', async () => {
    const { store } = memoryStore([queued({ nextAttemptAt: min(5) })]);
    const { transport, sent } = transportOf([]);
    await createEmailRetrier({ transport, store, now: () => min(1) }).run();
    expect(sent).toHaveLength(0);
  });

  it('waits longer after each temporary failure, and gives up after the fifth try with a plain reason', async () => {
    const { store, all } = memoryStore([queued()]);
    const { transport, sent } = transportOf([{ ok: false, status: 503 }, { ok: false, status: 503 }, new TypeError('fetch failed'), { ok: false, status: 429 }]);
    let now = min(1);
    const retrier = createEmailRetrier({ transport, store, now: () => now });
    await retrier.run();
    expect(all[0]).toMatchObject({ status: 'QUEUED', attempts: 2, nextAttemptAt: new Date(min(1).getTime() + 5 * 60_000) });
    now = all[0]!.nextAttemptAt!;
    await retrier.run();
    expect(all[0]).toMatchObject({ status: 'QUEUED', attempts: 3 });
    expect(all[0]!.nextAttemptAt!.getTime() - now.getTime()).toBe(30 * 60_000);
    now = all[0]!.nextAttemptAt!;
    await retrier.run();
    expect(all[0]).toMatchObject({ status: 'QUEUED', attempts: 4, error: 'The mail service couldn’t be reached.' });
    expect(all[0]!.nextAttemptAt!.getTime() - now.getTime()).toBe(120 * 60_000);
    now = all[0]!.nextAttemptAt!;
    const last = await retrier.run();
    expect(last).toEqual({ sent: 0, waiting: 0, failed: 1 });
    expect(sent).toHaveLength(4);
    expect(all[0]).toMatchObject({ status: 'FAILED', attempts: 5, nextAttemptAt: null, error: 'Gave up after 5 tries. Last problem: The mail service asked us to slow down (too many emails at once).' });
    // The copy stays, so an administrator can Send again.
    expect(all[0]!.payload).toBe(payload);
  });

  it('a permanent failure on a retry fails at once', async () => {
    const { store, all } = memoryStore([queued()]);
    const { transport } = transportOf([{ ok: false, status: 400, error: 'Invalid address' }]);
    await createEmailRetrier({ transport, store, now: () => min(1) }).run();
    expect(all[0]).toMatchObject({ status: 'FAILED', attempts: 2, error: 'The mail service refused it: Invalid address' });
  });

  it('two sweeps at the same moment send the email only once (the claim)', async () => {
    const { store } = memoryStore([queued()]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const sent: string[] = [];
    const transport: Transport = {
      async send(input) {
        sent.push(input.to);
        await gate;
        return { ok: true, status: 200 };
      },
    };
    const a = createEmailRetrier({ transport, store, now: () => min(1) }).run();
    const b = createEmailRetrier({ transport, store, now: () => min(1) }).run();
    await new Promise((r) => setTimeout(r, 10));
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(sent).toHaveLength(1);
    expect(ra.sent + rb.sent).toBe(1);
  });

  it('does not send to an address that bounced meanwhile', async () => {
    const { store, all } = memoryStore([queued()]);
    const { transport, sent } = transportOf([]);
    await createEmailRetrier({ transport, store, isSuppressed: async () => true, now: () => min(1) }).run();
    expect(sent).toHaveLength(0);
    expect(all[0]).toMatchObject({ status: 'FAILED', error: 'Not sent: this address bounced or marked our email as spam.' });
  });
});

describe('Send again (an administrator, on a failed email)', () => {
  it('sends a failed email now', async () => {
    const { store, all } = memoryStore([queued({ status: 'FAILED', attempts: 5, nextAttemptAt: null })]);
    const { transport, sent } = transportOf([{ ok: true, status: 200, messageId: 'mj-2' }]);
    const r = await createEmailRetrier({ transport, store, now: () => min(300) }).resend('e1');
    expect(r).toEqual({ status: 'SENT', reason: null });
    expect(sent).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: 'SENT', payload: null });
  });

  it('a temporary failure starts the waits again', async () => {
    const { store, all } = memoryStore([queued({ status: 'FAILED', attempts: 5, nextAttemptAt: null })]);
    const { transport } = transportOf([{ ok: false, status: 502 }]);
    const r = await createEmailRetrier({ transport, store, now: () => min(300) }).resend('e1');
    expect(r).toEqual({ status: 'QUEUED', reason: 'The mail service had a problem (HTTP 502).' });
    expect(all[0]).toMatchObject({ status: 'QUEUED', attempts: 1, nextAttemptAt: min(301) });
  });

  it('refuses a row with nothing stored to send (null)', async () => {
    const { store } = memoryStore([queued({ status: 'FAILED', payload: null })]);
    const { transport, sent } = transportOf([]);
    expect(await createEmailRetrier({ transport, store, now: () => min(3) }).resend('e1')).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

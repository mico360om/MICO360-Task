import { EmailNotConfiguredError } from './delivery-error';
import type { EmailAttachment, SendResult, Transport } from './mailer';

/**
 * Failed emails tried again (owner, 12 Dec 2026). A send that fails for a temporary reason (the network, a
 * timeout, Mailjet 429 or 5xx) waits in the email log (status QUEUED, "Waiting to retry") with its rendered
 * content; a sweep tries it again after 1, 5, 30 and 120 minutes, then marks it FAILED with a plain reason.
 * A permanent failure (400, 401, a bad address, no keys) fails at once. Emails with a secret link or code are
 * never stored or tried again (they expire, and a secret must not sit in the database).
 */
export const RETRY_DELAYS_MINUTES = [1, 5, 30, 120] as const;
/** The first try and one per wait. */
export const MAX_EMAIL_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1;
/** A claim older than this (a server stopped mid-send) may be taken again. */
export const EMAIL_CLAIM_STALE_MS = 10 * 60_000;
const SWEEP_BATCH = 25;

export type FailureKind = 'temporary' | 'permanent';
export interface FailureVerdict {
  kind: FailureKind;
  /** Plain words for the email log. */
  reason: string;
}

export const EMAIL_RETRY_WORDS = {
  timeout: 'The mail service didn’t answer in time.',
  unreachable: 'The mail service couldn’t be reached.',
  slowDown: 'The mail service asked us to slow down (too many emails at once).',
  serverProblem: (status: number) => `The mail service had a problem (HTTP ${status}).`,
  signIn: 'The mail service refused our sign-in. Check the Mailjet keys.',
  refused: (detail: string) => `The mail service refused it: ${detail}`,
  notConfigured: 'Email sending is not configured.',
  blocked: 'Not sent: this address bounced or marked our email as spam.',
  nothingStored: 'There is no copy of this email to send again.',
  gaveUp: (reason: string) => `Gave up after ${MAX_EMAIL_ATTEMPTS} tries. Last problem: ${reason}`,
} as const;

/** Whether a failed send is worth trying again, and why it failed in plain words. */
export function classifyFailure(f: { thrown: unknown } | { status: number; error?: string }): FailureVerdict {
  if ('thrown' in f) {
    if (f.thrown instanceof EmailNotConfiguredError) return { kind: 'permanent', reason: EMAIL_RETRY_WORDS.notConfigured };
    const name = f.thrown instanceof Error ? f.thrown.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'temporary', reason: EMAIL_RETRY_WORDS.timeout };
    return { kind: 'temporary', reason: EMAIL_RETRY_WORDS.unreachable };
  }
  const { status } = f;
  if (status === 429) return { kind: 'temporary', reason: EMAIL_RETRY_WORDS.slowDown };
  if (status >= 500 || status === 0) return { kind: 'temporary', reason: EMAIL_RETRY_WORDS.serverProblem(status) };
  if (status === 401 || status === 403) return { kind: 'permanent', reason: EMAIL_RETRY_WORDS.signIn };
  return { kind: 'permanent', reason: EMAIL_RETRY_WORDS.refused(f.error?.trim() || `HTTP ${status}`) };
}

/** When to try again after `tries` tries (null: no more). */
export function retryAt(tries: number, now: Date): Date | null {
  const wait = RETRY_DELAYS_MINUTES[tries - 1];
  return wait === undefined ? null : new Date(now.getTime() + wait * 60_000);
}

/** What a retry or Send again needs: the rendered email. Never a provider secret. */
export interface StoredEmail {
  subject: string;
  html: string;
  text?: string;
  attachments?: EmailAttachment[];
  fromName?: string;
  /** Sign-in and account mail: sent even to an address that bounced before. */
  essential?: boolean;
}

export function encodeStoredEmail(e: StoredEmail): string {
  return JSON.stringify({
    subject: e.subject,
    html: e.html,
    ...(e.text ? { text: e.text } : {}),
    ...(e.attachments?.length ? { attachments: e.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, base64: a.content.toString('base64') })) } : {}),
    ...(e.fromName ? { fromName: e.fromName } : {}),
    ...(e.essential ? { essential: true } : {}),
  });
}

export function decodeStoredEmail(raw: string | null | undefined): StoredEmail | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { subject?: unknown; html?: unknown; text?: unknown; fromName?: unknown; essential?: unknown; attachments?: { filename: string; contentType: string; base64: string }[] };
    if (typeof v.subject !== 'string' || typeof v.html !== 'string') return null;
    return {
      subject: v.subject,
      html: v.html,
      ...(typeof v.text === 'string' ? { text: v.text } : {}),
      ...(Array.isArray(v.attachments) && v.attachments.length
        ? { attachments: v.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.base64, 'base64') })) }
        : {}),
      ...(typeof v.fromName === 'string' ? { fromName: v.fromName } : {}),
      ...(v.essential === true ? { essential: true } : {}),
    };
  } catch {
    return null;
  }
}

/** An email log row the sweep or Send again works on. */
export interface QueuedEmail {
  id: string;
  toAddress: string;
  template: string;
  subject: string;
  status: 'QUEUED' | 'FAILED' | 'SENT';
  /** Tries so far. */
  attempts: number;
  nextAttemptAt: Date | null;
  payload: string | null;
}

export interface RetrySettle {
  status: 'SENT' | 'QUEUED' | 'FAILED';
  attempts: number;
  nextAttemptAt: Date | null;
  error: string | null;
  providerMessageId?: string | null;
  /** null clears the stored copy (once sent). */
  payload?: null;
}

export interface EmailRetryStore {
  /** Waiting rows whose time has come, oldest first. */
  due(now: Date, limit: number): Promise<QueuedEmail[]>;
  /** One conditional update: of two sweeps only one takes a waiting row (unclaimed, or claimed before `staleBefore`). */
  claim(id: string, at: Date, staleBefore: Date): Promise<boolean>;
  /** Send again: takes a FAILED row that has a stored copy; null when there is none to take. */
  claimForResend(id: string, at: Date, staleBefore: Date): Promise<QueuedEmail | null>;
  /** Writes the outcome, only while the claim made at `claimedAt` still holds; the claim is let go. */
  settle(id: string, claimedAt: Date, patch: RetrySettle): Promise<boolean>;
}

export interface EmailRetrierDeps {
  transport: Transport;
  store: EmailRetryStore;
  isSuppressed?: (email: string) => Promise<boolean>;
  logger?: { info(msg: string, ctx?: Record<string, unknown>): void; warn(msg: string, ctx?: Record<string, unknown>): void };
  now?: () => Date;
}

export interface RetryOutcome {
  status: 'SENT' | 'QUEUED' | 'FAILED';
  reason: string | null;
}

export function createEmailRetrier({ transport, store, isSuppressed, logger, now = () => new Date() }: EmailRetrierDeps) {
  /** One try of a claimed row; `tries` counts this one. */
  async function attempt(row: QueuedEmail, claimedAt: Date, tries: number): Promise<RetryOutcome> {
    const fail = async (reason: string): Promise<RetryOutcome> => {
      await store.settle(row.id, claimedAt, { status: 'FAILED', attempts: tries, nextAttemptAt: null, error: reason });
      logger?.warn('email retry: failed for good', { id: row.id, template: row.template, reason });
      return { status: 'FAILED', reason };
    };
    const email = decodeStoredEmail(row.payload);
    if (!email) return fail(EMAIL_RETRY_WORDS.nothingStored);
    if (transport.configured === false) return fail(EMAIL_RETRY_WORDS.notConfigured);
    if (!email.essential && isSuppressed && (await isSuppressed(row.toAddress))) return fail(EMAIL_RETRY_WORDS.blocked);

    let verdict: FailureVerdict;
    let result: SendResult | null = null;
    try {
      result = await transport.send({
        to: row.toAddress,
        subject: email.subject,
        html: email.html,
        ...(email.text ? { text: email.text } : {}),
        ...(email.attachments?.length ? { attachments: email.attachments } : {}),
        ...(email.fromName ? { fromName: email.fromName } : {}),
      });
      verdict = result.ok ? { kind: 'temporary', reason: '' } : classifyFailure({ status: result.status, error: result.error });
    } catch (err) {
      verdict = classifyFailure({ thrown: err });
    }
    if (result?.ok) {
      await store.settle(row.id, claimedAt, { status: 'SENT', attempts: tries, nextAttemptAt: null, error: null, providerMessageId: result.messageId ?? null, payload: null });
      logger?.info('email retry: sent', { id: row.id, template: row.template, tries });
      return { status: 'SENT', reason: null };
    }
    if (verdict.kind === 'permanent') return fail(verdict.reason);
    const next = retryAt(tries, now());
    if (!next) return fail(EMAIL_RETRY_WORDS.gaveUp(verdict.reason));
    await store.settle(row.id, claimedAt, { status: 'QUEUED', attempts: tries, nextAttemptAt: next, error: verdict.reason });
    return { status: 'QUEUED', reason: verdict.reason };
  }

  return {
    /** Sends the waiting emails whose time has come (one sweep; the jobs scheduler runs it every minute). */
    async run(): Promise<{ sent: number; waiting: number; failed: number }> {
      const out = { sent: 0, waiting: 0, failed: 0 };
      const at = now();
      for (const row of await store.due(at, SWEEP_BATCH)) {
        const claimedAt = now();
        if (!(await store.claim(row.id, claimedAt, new Date(claimedAt.getTime() - EMAIL_CLAIM_STALE_MS)))) continue;
        const r = await attempt(row, claimedAt, row.attempts + 1);
        if (r.status === 'SENT') out.sent++;
        else if (r.status === 'QUEUED') out.waiting++;
        else out.failed++;
      }
      return out;
    },
    /** Send again (an administrator): a FAILED email with a stored copy, now; a temporary failure starts the waits again. Null: nothing to send. */
    async resend(id: string): Promise<RetryOutcome | null> {
      const claimedAt = now();
      const row = await store.claimForResend(id, claimedAt, new Date(claimedAt.getTime() - EMAIL_CLAIM_STALE_MS));
      if (!row) return null;
      return attempt(row, claimedAt, 1);
    },
  };
}

export type EmailRetrier = ReturnType<typeof createEmailRetrier>;

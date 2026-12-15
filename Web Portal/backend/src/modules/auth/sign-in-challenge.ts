import { randomUUID } from 'node:crypto';
import { codeMatches, generateSignInCode, hashChallengeToken, hashSignInCode, maskEmail, newChallengeToken } from '../../lib/sign-in-code';
import type { TemplateOptions } from '../email/email-templates';
import { CodeNotSentError, SignInExpiredError, TooManyCodesError, TooManyWrongCodesError, WrongCodeError } from './errors';

/** More SMS (12 Dec 2026): "We sent your code by email because SMS isn't available right now." */
export const CODE_BY_EMAIL_INSTEAD = 'We sent your code by email because SMS isn’t available right now.';

/**
 * Onboarding: ONE reusable sign-in challenge — the password was right, a 6-digit code goes to the
 * account's email address, and the code finishes the sign-in. Today it confirms an email address
 * (VERIFY_EMAIL); two-step sign-in for administrators (1.24) is its own kind, TWO_STEP, and reuses everything here.
 *
 * Rules: a code is 6 digits, lives 10 minutes from its send, works once, and is compared in constant
 * time (lib/sign-in-code). A challenge lives 30 minutes at most and dies after 5 wrong codes; an account
 * gets at most 10 wrong codes an hour across challenges, one code a minute and 5 an hour. Signing in
 * again while a challenge is open reuses it — a new token, the same code, no new email — so a double
 * click or a reload never voids the code already in the inbox. Codes and tokens are never logged.
 */
export type ChallengeKind = 'VERIFY_EMAIL' | 'TWO_STEP';

/** 1.24: why a code was refused, for the two-step audit log (never the code itself). */
export type ChallengeFailure = 'wrong-code' | 'too-many-wrong-codes';
export interface VerifyOptions {
  /** Told who typed a wrong code (or ran out of tries) on a live challenge; it can't change the answer. */
  onFailure?: (who: { userId: string; kind: ChallengeKind }, reason: ChallengeFailure) => Promise<unknown> | unknown;
}

export interface ChallengeRow {
  id: string;
  userId: string;
  kind: ChallengeKind;
  tokenHash: string;
  codeHash: string;
  /** The address the code went to: an email change ends the challenge. */
  sentTo: string;
  /** More SMS: the masked number the newest code went to by SMS; null: by email. */
  sentVia: string | null;
  attempts: number;
  sends: number;
  lastSentAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface SignInChallengeStore {
  /** The newest open (unused, unexpired) challenge of this kind for the person to this address. */
  findOpen(userId: string, kind: ChallengeKind, sentTo: string, now: Date): Promise<ChallengeRow | null>;
  create(row: Omit<ChallengeRow, 'attempts' | 'consumedAt' | 'sentVia'> & { sentVia?: string | null }): Promise<void>;
  /** A new sign-in while it is open: it answers to a new token (the old one stops). False if it ended meanwhile. */
  rotateToken(id: string, tokenHash: string): Promise<boolean>;
  findByTokenHash(tokenHash: string): Promise<ChallengeRow | null>;
  /** A new code went: its hash and times, sends + 1. Only while unused. */
  recordSend(id: string, send: { codeHash: string; at: Date; expiresAt: Date }): Promise<boolean>;
  /** More SMS: how the newest code went — the masked number, or null for email (not a send: the limits don't count it). */
  setSentVia(id: string, sentVia: string | null): Promise<void>;
  /** Codes sent to the person since `since` (every send of every challenge last sent since then). */
  sendsSince(userId: string, since: Date): Promise<number>;
  /** Wrong codes the person typed in challenges made since `since`. */
  failuresSince(userId: string, since: Date): Promise<number>;
  /** Count a guess: attempts + 1 while attempts < max and unused. False when it has run out. */
  claimAttempt(id: string, max: number): Promise<boolean>;
  /** Mark it used (and un-count the right guess). False if it was already used. */
  consume(id: string, at: Date): Promise<boolean>;
  /** End it unused (its email didn't go, or its wrong codes ran out); the wrong-code count stays. */
  end(id: string, at: Date): Promise<void>;
  /** End every open challenge of the person (their email changed, the account stopped). */
  endAll(userId: string, at: Date): Promise<void>;
}

export interface ChallengeMailer {
  /** False when no mail provider is configured at all. */
  isConfigured(): boolean;
  sendSignInCode(email: string, code: string, opts: { kind: ChallengeKind; expiresInMinutes: number } & TemplateOptions): Promise<unknown>;
}

/** More SMS (12 Dec 2026): sends a two-step code by SMS when the person chose SMS and SMS can take it now (sms-signin). */
export interface ChallengeSms {
  deliver(userId: string, code: string, minutes: number): Promise<{ by: 'sms'; to: string } | { by: 'email'; fallback: boolean }>;
}

export interface SignInChallengeDeps {
  store: SignInChallengeStore;
  mailer: ChallengeMailer;
  /** More SMS: the two-step code by SMS (left out: always by email). */
  sms?: ChallengeSms;
  /** The server's secret the codes are keyed with (never a code itself). */
  key: string;
  now?: () => Date;
  logger?: { warn(msg: string, ctx?: Record<string, unknown>): void };
  /** Companies: the person's company brand on the email. */
  emailOptions?: (userId: string) => Promise<TemplateOptions | undefined>;
}

/** What the website is told about a challenge (never the code; the token only when it is new). */
export interface ChallengeView {
  /**
   * 1.24: the website offers "Trust this browser for 30 days" under the code (an administrator's two-step
   * sign-in). Set by the sign-in route, never by the challenge itself.
   */
  trustOffered?: boolean;
  /** The secret the website sends back with the code (or to ask for another). */
  token: string;
  kind: ChallengeKind;
  /** "a•••@acme.com", or the masked number ("+968 ••••4567") when it went by SMS. */
  sentTo: string;
  /** More SMS: how the code went. */
  sentBy?: 'email' | 'sms';
  /** More SMS: said on the code screen ("We sent your code by email because SMS isn't available right now."). */
  notice?: string | null;
  /** False when signing in again reused the open challenge: the code already sent still works. */
  codeSent: boolean;
  /** When another code may be asked for (ISO). */
  resendAt: string;
  /** When the newest code stops working (ISO). */
  expiresAt: string;
}

export interface ResendResult {
  codeSent: boolean;
  /** More SMS: how the new code went, where, and a note when SMS couldn't take it. */
  sentBy?: 'email' | 'sms';
  sentTo?: string;
  notice?: string | null;
  resendAt: string;
  expiresAt: string;
  /** When nothing was sent (asked within the minute): the seconds to wait. */
  retryAfterSeconds?: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const CODE_TTL_MS = 10 * MINUTE;
export const CHALLENGE_MAX_LIFE_MS = 30 * MINUTE;
export const RESEND_GAP_MS = MINUTE;
export const WRONG_CODES_PER_CHALLENGE = 5;
export const WRONG_CODES_PER_HOUR = 10;
export const CODES_PER_HOUR = 5;

export function createSignInChallenges(deps: SignInChallengeDeps) {
  const now = deps.now ?? (() => new Date());
  const { store, key } = deps;
  if (!key) throw new Error('sign-in challenges need a key');

  const iso = (d: Date) => d.toISOString();
  const resendAtOf = (row: Pick<ChallengeRow, 'lastSentAt'>) => new Date(row.lastSentAt.getTime() + RESEND_GAP_MS);
  const codeExpiry = (at: Date, createdAt: Date) => new Date(Math.min(at.getTime() + CODE_TTL_MS, createdAt.getTime() + CHALLENGE_MAX_LIFE_MS));
  const isOpen = (row: ChallengeRow, at: Date) => row.consumedAt === null && row.expiresAt.getTime() > at.getTime();

  async function underHourlyLimit(userId: string, at: Date): Promise<boolean> {
    return (await store.sendsSince(userId, new Date(at.getTime() - HOUR))) < CODES_PER_HOUR;
  }

  /**
   * A two-step code by SMS when the person chose it and SMS can take it (More SMS, 12 Dec 2026); otherwise, or for
   * any other kind, by email. A failure is only its words in the log (never the code), and an error for the caller.
   */
  async function send(row: Pick<ChallengeRow, 'userId' | 'kind' | 'sentTo'>, code: string): Promise<{ sentVia: string | null; notice: string | null }> {
    if (row.kind === 'TWO_STEP' && deps.sms) {
      const d = await deps.sms.deliver(row.userId, code, CODE_TTL_MS / MINUTE).catch(() => ({ by: 'email' as const, fallback: true }));
      if (d.by === 'sms') return { sentVia: d.to, notice: null };
      await email(row, code);
      return { sentVia: null, notice: d.fallback ? CODE_BY_EMAIL_INSTEAD : null };
    }
    await email(row, code);
    return { sentVia: null, notice: null };
  }

  async function email(row: Pick<ChallengeRow, 'userId' | 'kind' | 'sentTo'>, code: string): Promise<void> {
    const brand = await deps.emailOptions?.(row.userId).catch(() => undefined);
    try {
      await deps.mailer.sendSignInCode(row.sentTo, code, { kind: row.kind, expiresInMinutes: CODE_TTL_MS / MINUTE, ...brand });
    } catch (err) {
      deps.logger?.warn('sign-in code could not be sent', { userId: row.userId, error: err instanceof Error ? err.message : String(err) });
      throw new CodeNotSentError();
    }
  }

  /**
   * The password was right and this sign-in needs a code: email one (or reuse the open challenge, whose
   * code is already in the inbox). Throws TooManyCodesError past the hourly allowance, CodeNotSentError
   * when the email can't go (the challenge is then ended: no one could finish it).
   */
  async function start(user: { id: string; email: string }, kind: ChallengeKind): Promise<ChallengeView> {
    const at = now();
    const sentTo = user.email.trim();
    const { token, tokenHash } = newChallengeToken();
    const open = await store.findOpen(user.id, kind, sentTo, at);
    // One whose wrong codes ran out is ended, and a fresh one starts (within the hourly allowances).
    if (open && open.attempts >= WRONG_CODES_PER_CHALLENGE) await store.end(open.id, at);
    else if (open && isOpen(open, at) && (await store.rotateToken(open.id, tokenHash))) {
      return { token, kind, sentTo: open.sentVia ?? maskEmail(sentTo), sentBy: open.sentVia ? 'sms' : 'email', codeSent: false, resendAt: iso(resendAtOf(open)), expiresAt: iso(open.expiresAt) };
    }
    if (!(await underHourlyLimit(user.id, at))) throw new TooManyCodesError();
    const id = randomUUID();
    const code = generateSignInCode();
    const row = { id, userId: user.id, kind, tokenHash, codeHash: hashSignInCode(code, key, id), sentTo, sends: 1, lastSentAt: at, expiresAt: codeExpiry(at, at), createdAt: at };
    await store.create(row);
    let via: { sentVia: string | null; notice: string | null };
    try {
      via = await send(row, code);
    } catch (err) {
      await store.end(id, at).catch(() => undefined);
      throw err;
    }
    // The number it went to, masked (re-sending the same row's code keeps it: recordSend).
    if (via.sentVia) await store.setSentVia(id, via.sentVia).catch(() => undefined);
    return { token, kind, sentTo: via.sentVia ?? maskEmail(sentTo), sentBy: via.sentVia ? 'sms' : 'email', notice: via.notice, codeSent: true, resendAt: iso(resendAtOf(row)), expiresAt: iso(row.expiresAt) };
  }

  async function openByToken(token: string, at: Date): Promise<ChallengeRow> {
    const row = await store.findByTokenHash(hashChallengeToken(token));
    if (!row || !isOpen(row, at)) throw new SignInExpiredError();
    return row;
  }

  /** "Send another code": a new code (the earlier one stops), at most one a minute and 5 an hour. */
  async function resend(token: string, opts: { onSent?: (who: { userId: string; kind: ChallengeKind }) => Promise<unknown> | unknown } = {}): Promise<ResendResult> {
    const at = now();
    const row = await openByToken(token, at);
    // Its wrong codes ran out: no new code can help — sign in again for a fresh one.
    if (row.attempts >= WRONG_CODES_PER_CHALLENGE) throw new TooManyWrongCodesError();
    const resendAt = resendAtOf(row);
    if (resendAt.getTime() > at.getTime()) {
      return { codeSent: false, resendAt: iso(resendAt), expiresAt: iso(row.expiresAt), retryAfterSeconds: Math.max(1, Math.ceil((resendAt.getTime() - at.getTime()) / 1000)) };
    }
    if (row.createdAt.getTime() + CHALLENGE_MAX_LIFE_MS <= at.getTime()) throw new SignInExpiredError();
    if (!(await underHourlyLimit(row.userId, at))) throw new TooManyCodesError();
    const code = generateSignInCode();
    const expiresAt = codeExpiry(at, row.createdAt);
    if (!(await store.recordSend(row.id, { codeHash: hashSignInCode(code, key, row.id), at, expiresAt }))) throw new SignInExpiredError();
    const via = await send(row, code);
    await store.setSentVia(row.id, via.sentVia).catch(() => undefined);
    try {
      await opts.onSent?.({ userId: row.userId, kind: row.kind });
    } catch {
      // Bookkeeping only (1.24: the two-step audit row): the code has gone.
    }
    return { codeSent: true, sentBy: via.sentVia ? 'sms' : 'email', sentTo: via.sentVia ?? maskEmail(row.sentTo), notice: via.notice, resendAt: iso(new Date(at.getTime() + RESEND_GAP_MS)), expiresAt: iso(expiresAt) };
  }

  /**
   * The code for this challenge: right → the challenge is used up and its person and kind come back
   * (the caller finishes the sign-in). Every guess is counted before it is compared.
   */
  async function verify(token: string, code: string, opts: VerifyOptions = {}): Promise<{ userId: string; kind: ChallengeKind; sentTo: string }> {
    const at = now();
    const row = await store.findByTokenHash(hashChallengeToken(token));
    if (!row || !isOpen(row, at)) {
      // The same work as a real comparison, so a dead token answers as fast as a live one.
      codeMatches(code, '0'.repeat(64), key, 'none');
      throw new SignInExpiredError();
    }
    const failed = async (reason: ChallengeFailure, error: Error): Promise<never> => {
      try {
        await opts.onFailure?.({ userId: row.userId, kind: row.kind }, reason);
      } catch {
        // Bookkeeping only: the answer stays the refusal.
      }
      throw error;
    };
    if ((await store.failuresSince(row.userId, new Date(at.getTime() - HOUR))) >= WRONG_CODES_PER_HOUR) {
      return failed('too-many-wrong-codes', new TooManyWrongCodesError('Too many wrong codes in the last hour. Try again later, or ask your administrator for help.'));
    }
    if (!(await store.claimAttempt(row.id, WRONG_CODES_PER_CHALLENGE))) {
      // A double click: the other request used the code up after this one read it — the sign-in is over, not "too many".
      const now2 = await store.findByTokenHash(hashChallengeToken(token));
      if (!now2 || !isOpen(now2, at)) throw new SignInExpiredError();
      return failed('too-many-wrong-codes', new TooManyWrongCodesError());
    }
    if (!codeMatches(code, row.codeHash, key, row.id)) return failed('wrong-code', new WrongCodeError());
    if (!(await store.consume(row.id, at))) throw new SignInExpiredError();
    return { userId: row.userId, kind: row.kind, sentTo: row.sentTo };
  }

  /** End the person's open challenges (their email changed, their account stopped). */
  async function endAll(userId: string): Promise<void> {
    await store.endAll(userId, now());
  }

  const isConfigured = () => deps.mailer.isConfigured();

  return { start, resend, verify, endAll, isConfigured };
}

export type SignInChallenges = ReturnType<typeof createSignInChallenges>;

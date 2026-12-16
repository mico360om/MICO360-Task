import { generateResetToken } from '../../lib/reset-token';
import { HttpError } from '../../lib/http-errors';
import type { DeliveryResult } from '../email/email-service';
import type { TemplateOptions, WelcomeEmailParams } from '../email/email-templates';
import type { UserRepository, UserSummary } from './user-repository';
import { isClientRoles } from '../clients/client-kind';
import type { Lang } from '../../lib/i18n-core';

/** Where welcome links are kept: hashed, single use, with their own expiry (7 days). */
export interface WelcomeTokenStore {
  /** Store a new link. It doesn't end the earlier ones yet: the email may still fail. Returns its id. */
  create(data: { userId: string; tokenHash: string; expiresAt: Date; createdAt?: Date }): Promise<string>;
  /** 1.23.6: how many links were made for the person since then (each send makes one). */
  countSince?(userId: string, since: Date): Promise<number>;
  /** The new link's email went: the person's earlier unused welcome links stop working. */
  replaceEarlier(userId: string, keepId: string): Promise<void>;
  /** The email couldn't be sent: this link never works (the earlier one, if any, still does). */
  discard(id: string): Promise<void>;
}

export interface WelcomeMailer {
  /** False when no mail provider is configured, so nothing can be sent. */
  isConfigured(): boolean;
  /** True when emails to the address are blocked (it bounced or was marked as spam). */
  isBlocked(email: string): Promise<boolean>;
  sendWelcome(email: string, params: WelcomeEmailParams, opts?: TemplateOptions): Promise<DeliveryResult>;
}

/** Why a person didn't get a welcome email. */
export type WelcomeRefusal =
  | 'NOT_FOUND'
  | 'ACCOUNT_INACTIVE'
  | 'ACCOUNT_SUSPENDED'
  | 'ACCOUNT_LOCKED'
  | 'NO_EMAIL'
  | 'EMAIL_BLOCKED'
  | 'TOO_SOON'
  | 'DAILY_LIMIT'
  | 'DELIVERY_FAILED'
  | 'SERVER_ERROR';

/** Each reason as a clause that finishes "Not sent: …" (the website builds its sentences from these). */
/** 1.23.6: at most this many invitations to one person in any 24 hours (each one is in the audit log). */
export const WELCOME_DAILY_LIMIT = 5;

export const WELCOME_REFUSAL_WHY: Record<WelcomeRefusal, string> = {
  NOT_FOUND: 'the account no longer exists',
  ACCOUNT_INACTIVE: 'the account is inactive',
  ACCOUNT_SUSPENDED: 'the account is suspended',
  ACCOUNT_LOCKED: 'the account is locked after too many failed sign-in attempts (unlock it first)',
  NO_EMAIL: 'the account has no email address',
  EMAIL_BLOCKED: 'emails to this address are blocked (it bounced or was marked as spam)',
  TOO_SOON: 'a welcome email was sent to them less than a minute ago',
  DAILY_LIMIT: `it has gone to them ${WELCOME_DAILY_LIMIT} times in the last 24 hours (try again tomorrow)`,
  DELIVERY_FAILED: 'the email couldn’t be delivered (try again later)',
  SERVER_ERROR: 'something went wrong on the server (try again)',
};

export interface WelcomeSendOptions {
  /**
   * Called as soon as a person's email has gone (before the next person is tried), so the audit log
   * is complete even if the rest of a batch never finishes. Its errors are logged, never thrown.
   */
  onSent?: (outcome: WelcomeOutcome) => void | Promise<void>;
  /** 1.23.6: this invitation's link lasts these days (1, 3, 7 or 14); absent: System Settings' (7). */
  days?: number;
}

/** What happened for one person. Never carries the link. */
export interface WelcomeOutcome {
  userId: string;
  /** Null when the account no longer exists. */
  username: string | null;
  name: string | null;
  email: string | null;
  sent: boolean;
  /** When it went (ISO), for a sent email. */
  sentAt?: string;
  /** 1.23.6: when its link stops working (ISO), for a sent email. */
  expiresAt?: string;
  /** Onboarding: they had been invited before (this one replaced that link). */
  resent?: boolean;
  reason?: WelcomeRefusal;
  why?: string;
}

export interface WelcomeServiceDeps {
  users: Pick<UserRepository, 'findById' | 'markWelcomeSent'>;
  tokens: WelcomeTokenStore;
  mailer: WelcomeMailer;
  /** The website's address: the link opens its set-password (reset) page. */
  appUrl: string;
  /** The site's app downloads for the email, read at send time (null: the site doesn't offer it). */
  downloads?: () => { androidAppUrl: string | null; extensionUrl: string | null };
  /** How long a welcome link works. Default 7 days. */
  ttlSeconds?: number;
  /** 1.23.6: System Settings → Accounts, "Invitation links last" (days); wins over ttlSeconds. */
  defaultDays?: () => Promise<number>;
  /**
   * 1.23.6: one way in — an unused temporary password stops (and any sign-in half-way through with it)
   * before an invitation goes. If that fails, no invitation goes.
   */
  endTemporaryPassword?: (userId: string) => Promise<void>;
  /** One welcome email per person this often, so a double click never sends two. Default a minute. */
  resendGapMs?: number;
  /** People emailed at once by sendMany. Default 4. */
  concurrency?: number;
  logger?: { warn(msg: string, ctx?: Record<string, unknown>): void };
  now?: () => Date;
  /** Companies: the person's company brand on the email (their primary company's name, logo and sender name). */
  emailOptions?: (userId: string) => Promise<TemplateOptions | undefined>;
  /** Arabic version (Dec 2026): the person's language — their welcome email is written in it. Absent: English. */
  langOf?: (userId: string) => Promise<Lang>;
}

/** Email isn't set up on this server: nothing can be sent (the same words as the daily emails). */
export class WelcomeEmailUnavailableError extends HttpError {
  constructor() {
    super(
      'Email isn’t set up on this server yet, so no welcome email can be sent. An administrator needs to add the email (Mailjet) keys.',
      'EMAIL_NOT_CONFIGURED',
      503,
    );
  }
}

const WEEK_SECONDS = 7 * 24 * 3600;
const DAY_MS = 24 * 3600 * 1000;
/** The lifetimes an invitation may have (System Settings and the forms offer these). */
const INVITATION_DAYS = new Set([1, 3, 7, 14]);
const displayName = (u: UserSummary) => `${u.firstName} ${u.lastName}`.trim() || u.username;

/**
 * Welcome emails, sent only when an administrator asks: a "Set your password" link (a single-use,
 * hashed token on the password-reset page, valid 7 days). The person's current password keeps working
 * until they use it; sending again replaces the earlier link once the new one has gone.
 */
/** The email's options in the person's language: Arabic adds `locale` (right to left); English is left exactly as it was. */
export function withLang(opts: TemplateOptions | undefined, lang: Lang): TemplateOptions | undefined {
  return lang === 'ar' ? { ...(opts ?? {}), locale: 'ar' } : opts;
}

export function createWelcomeService(deps: WelcomeServiceDeps) {
  const langFor = async (userId: string): Promise<Lang> => (deps.langOf ? deps.langOf(userId).catch((): Lang => 'en') : 'en');
  const now = deps.now ?? (() => new Date());
  const ttlSeconds = deps.ttlSeconds ?? WEEK_SECONDS;
  const resendGapMs = deps.resendGapMs ?? 60_000;
  const concurrency = Math.max(1, deps.concurrency ?? 4);
  const appUrl = deps.appUrl.replace(/\/+$/, '');
  // People being sent to right now: a second send meanwhile is "too soon" (the database can't see it yet).
  const inFlight = new Set<string>();

  const isConfigured = () => deps.mailer.isConfigured();

  function refused(userId: string, user: UserSummary | null, reason: WelcomeRefusal): WelcomeOutcome {
    return {
      userId,
      username: user?.username ?? null,
      name: user ? displayName(user) : null,
      email: user?.email ?? null,
      sent: false,
      reason,
      why: WELCOME_REFUSAL_WHY[reason],
    };
  }

  /** Why this person can't have one now, or null. */
  function refusalFor(user: UserSummary, at: Date): WelcomeRefusal | null {
    if (user.status === 'INACTIVE') return 'ACCOUNT_INACTIVE';
    if (user.status === 'SUSPENDED') return 'ACCOUNT_SUSPENDED';
    if (user.status !== 'ACTIVE') return 'ACCOUNT_INACTIVE';
    if (user.locked) return 'ACCOUNT_LOCKED';
    if (!user.email.trim() || !user.email.includes('@')) return 'NO_EMAIL';
    if (user.welcomeSentAt && at.getTime() - user.welcomeSentAt.getTime() < resendGapMs) return 'TOO_SOON';
    return null;
  }

  /** The link's life: the days asked for this invitation, else System Settings' (else ttlSeconds, 7 days). */
  async function lifetimeSeconds(days: number | undefined): Promise<number> {
    if (days !== undefined && INVITATION_DAYS.has(days)) return days * 86_400;
    if (deps.defaultDays) {
      const d = await deps.defaultDays().catch(() => undefined);
      if (d !== undefined && INVITATION_DAYS.has(d)) return d * 86_400;
    }
    return ttlSeconds;
  }

  /** Log a problem that doesn't change the answer (only the error's words: never a link). */
  const warn = (msg: string, userId: string, err: unknown) =>
    deps.logger?.warn(msg, { userId, error: err instanceof Error ? err.message : String(err) });

  async function deliver(user: UserSummary, at: Date, opts: WelcomeSendOptions): Promise<WelcomeOutcome> {
    const reason = refusalFor(user, at);
    if (reason) return refused(user.id, user, reason);
    const email = user.email.trim();
    if (await deps.mailer.isBlocked(email)) return refused(user.id, user, 'EMAIL_BLOCKED');

    // 1.23.6: at most five a day to one person (each send made a link, kept until it ends).
    if (deps.tokens.countSince && (await deps.tokens.countSince(user.id, new Date(at.getTime() - DAY_MS))) >= WELCOME_DAILY_LIMIT) {
      return refused(user.id, user, 'DAILY_LIMIT');
    }
    if (user.mustChangePassword && deps.endTemporaryPassword) {
      try {
        await deps.endTemporaryPassword(user.id);
      } catch (err) {
        warn('could not end a temporary password before an invitation', user.id, err);
        return refused(user.id, user, 'SERVER_ERROR');
      }
    }
    const lifeSeconds = await lifetimeSeconds(opts.days);
    const expiresAt = new Date(at.getTime() + lifeSeconds * 1000);
    const { token, tokenHash } = generateResetToken();
    const linkId = await deps.tokens.create({ userId: user.id, tokenHash, expiresAt, createdAt: at });
    const discard = async () => {
      try {
        await deps.tokens.discard(linkId);
      } catch (err) {
        warn('could not cancel an unsent welcome link', user.id, err);
      }
    };
    // 1.23: a client account signs in to the Client portal on the website only — no staff apps.
    const client = isClientRoles(user.roles);
    const apps = client ? { androidAppUrl: null, extensionUrl: null } : (deps.downloads?.() ?? { androidAppUrl: null, extensionUrl: null });
    let result: DeliveryResult;
    try {
      const params: WelcomeEmailParams = {
        firstName: user.firstName,
        username: user.username,
        setPasswordLink: `${appUrl}/reset?token=${token}&welcome=1`,
        expiresInDays: Math.round(lifeSeconds / 86_400),
        androidAppUrl: apps.androidAppUrl,
        extensionUrl: apps.extensionUrl,
        ...(client ? { client: true } : {}),
      };
      // A brand that can't be read never stops the email: it goes with the site's brand.
      const brand = withLang(await deps.emailOptions?.(user.id).catch(() => undefined), await langFor(user.id));
      result = brand ? await deps.mailer.sendWelcome(email, params, brand) : await deps.mailer.sendWelcome(email, params);
    } catch (err) {
      await discard();
      // Only the provider's words: never the link.
      warn('welcome email could not be sent', user.id, err);
      return refused(user.id, user, 'DELIVERY_FAILED');
    }
    if (result === 'suppressed') {
      await discard();
      return refused(user.id, user, 'EMAIL_BLOCKED');
    }

    // The email has gone: from here on it counts as sent, whatever the bookkeeping does. Calling it
    // "not sent" would invite a second email a minute later that replaces this link.
    const resent = !!(user.invitedAt ?? user.welcomeSentAt);
    const sent: WelcomeOutcome = {
      userId: user.id,
      username: user.username,
      name: displayName(user),
      email,
      sent: true,
      sentAt: at.toISOString(),
      expiresAt: expiresAt.toISOString(),
      ...(resent ? { resent } : {}),
    };
    try {
      await deps.tokens.replaceEarlier(user.id, linkId);
    } catch (err) {
      warn('could not end earlier welcome links', user.id, err);
    }
    try {
      await deps.users.markWelcomeSent(user.id, at);
    } catch (err) {
      warn('could not record when the welcome email went', user.id, err);
    }
    try {
      await opts.onSent?.(sent);
    } catch (err) {
      warn('could not record the welcome email in the audit log', user.id, err);
    }
    return sent;
  }

  async function sendOne(userId: string, opts: WelcomeSendOptions): Promise<WelcomeOutcome> {
    // Claimed before anything is read: a second send that starts meanwhile is "too soon", however
    // slowly its own read of the person comes back (the database can't see the first one yet).
    if (inFlight.has(userId)) {
      const user = await deps.users.findById(userId).catch(() => null);
      return refused(userId, user, 'TOO_SOON');
    }
    inFlight.add(userId);
    let user: UserSummary | null = null;
    try {
      user = await deps.users.findById(userId);
      if (!user) return refused(userId, null, 'NOT_FOUND');
      return await deliver(user, now(), opts);
    } catch (err) {
      // Anything unexpected (the database, say) is this person's answer, not the whole request's.
      warn('welcome email failed', userId, err);
      return refused(userId, user, 'SERVER_ERROR');
    } finally {
      inFlight.delete(userId);
    }
  }

  /** Email one person (an administrator asked). Refusals and failures are answers, not errors. */
  async function send(userId: string, opts: WelcomeSendOptions = {}): Promise<WelcomeOutcome> {
    if (!isConfigured()) throw new WelcomeEmailUnavailableError();
    return sendOne(userId, opts);
  }

  /** Email several people (each once, a few at a time), in the order asked; each says if it went. */
  async function sendMany(userIds: string[], opts: WelcomeSendOptions = {}): Promise<WelcomeOutcome[]> {
    if (!isConfigured()) throw new WelcomeEmailUnavailableError();
    const ids = [...new Set(userIds)];
    const out: WelcomeOutcome[] = new Array(ids.length);
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const i = next++;
        out[i] = await sendOne(ids[i]!, opts);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
    return out;
  }

  return { isConfigured, send, sendMany };
}

export type WelcomeService = ReturnType<typeof createWelcomeService>;

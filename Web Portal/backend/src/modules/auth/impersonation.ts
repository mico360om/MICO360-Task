import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError, NotFoundError } from '../../lib/http-errors';
import { isLocked } from '../../lib/lockout';
import type { ActingAdmin, TokenService } from './token-service';
import type { AuthGuard } from './auth-guard';

/**
 * Sign in as (owner, 12 Dec 2026): an administrator can sign in as anyone (other administrators too) from User &
 * Profile Management, for one hour, with full access. Everything done then is the person's (the app behaves as for
 * them, and the usual notices go to others) and every row it writes also keeps the administrator (lib/acted-by):
 * the Audit log shows "Admin X as User Y". The person is not told.
 *
 * How the session works:
 * - POST /admin/users/:id/impersonate (administrators, 10 an hour each) gives the website a separate session for
 *   the person: its tokens carry `actBy` (the administrator), `actVer` (their token version) and `actEnd` (one
 *   hour from now). Renewals rotate it but never past `actEnd`. Its refresh tokens are stored as 'impersonation',
 *   so the person's Your devices never lists it.
 * - Every request of that session (auth-guard) checks the administrator too: still active, still an administrator,
 *   same token version — a deactivated (or demoted, or signed-out-everywhere) administrator's session stops at once.
 * - The administrator's own session is kept by the website itself: it puts the administrator's refresh token aside
 *   (where it already was) and never sends it while signed in as the person; "Back to my account" renews with it.
 *   We chose that over a server-made "return token": a return token would be one more bearer credential with the
 *   administrator's full power, while the kept refresh token is the same one the browser already held, still ended
 *   by Log out, Your devices, a password change or a deactivation like any other.
 * - POST /auth/impersonation/end (the person's refresh token) ends the session at once (its access tokens too) and
 *   writes `user.impersonate.end`. Log out while signed in as someone does the same (the website then goes back to
 *   the administrator's own account).
 */

export const IMPERSONATION_WORDS = {
  notAllowed: 'Not allowed while signed in as someone else.',
  websiteOnly: 'Sign in as works on the website only.',
  signInAgain: 'Your own session has ended. Sign in again, then try once more.',
  ended: 'Your time signed in as someone else has ended.',
  self: 'You can’t sign in as yourself.',
  inactive: (name: string) => `${name}’s account isn’t active, so you can’t sign in as them.`,
  unverified: (name: string) => `${name} hasn’t confirmed their email address yet, so you can’t sign in as them.`,
  locked: (name: string) => `${name}’s account is locked after too many wrong passwords. Unlock it first.`,
  cancelled: (name: string) => `${name}’s invitation was cancelled, so you can’t sign in as them.`,
} as const;

/** The longest a Sign in as session lasts (seconds). A shorter one can be set for tests (IMPERSONATION_SECONDS). */
export const IMPERSONATION_MAX_SECONDS = 3600;

/** The lifetime from the server's settings: 30 seconds to one hour; anything else (or nothing) is one hour. */
export function impersonationSeconds(raw: string | undefined): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 30 && n <= IMPERSONATION_MAX_SECONDS ? n : IMPERSONATION_MAX_SECONDS;
}

/** 403 IMPERSONATION_NOT_ALLOWED: something only the person themselves may do. */
export class ImpersonationNotAllowedError extends HttpError {
  constructor() {
    super(IMPERSONATION_WORDS.notAllowed, 'IMPERSONATION_NOT_ALLOWED', 403);
  }
}

/**
 * Routes refused while signed in as someone (route keys as the route table writes them): the person's password,
 * two-step and trusted browsers, Your devices, phone and browser notices, their private calendar link and room PIN,
 * the installed app's offline copy, another Sign in as, Remove personal data, and their stars.
 */
export const IMPERSONATION_BLOCKED: ReadonlySet<string> = new Set([
  'POST /users/me/password',
  'GET /auth/two-step',
  'POST /auth/two-step/forget',
  // 1.39.0: Send my sign-in code by Email / SMS (feat/sms-more).
  'PUT /auth/two-step/code-by',
  'GET /users/me/devices',
  'POST /users/me/devices/:id/sign-out',
  'POST /users/me/devices/sign-out-others',
  'POST /web-push/subscriptions',
  'POST /web-push/subscriptions/remove',
  'POST /device-tokens',
  'DELETE /device-tokens/:token',
  'GET /users/me/calendar-feed',
  'POST /users/me/calendar-feed',
  'DELETE /users/me/calendar-feed',
  'POST /users/me/room-pin',
  'DELETE /users/me/room-pin',
  'GET /offline/snapshot',
  'POST /admin/users/:id/impersonate',
  'POST /users/:id/personal-data/remove',
  // Starred items (21 Dec 2026): seen while signed in as someone, changed only by them.
  'PUT /starred/projects/:id',
  'DELETE /starred/projects/:id',
  'PUT /starred/tasks/:id',
  'DELETE /starred/tasks/:id',
  // Complete your profile (21 Dec 2026): the window and what it saves are the person's own.
  'POST /users/me/profile-setup/shown',
  'PUT /users/me/profile-setup/birthday-declined',
  'PUT /users/me/profile-setup/designation',
  'PUT /sms/me/phone',
]);

/**
 * Administrator routes refused when they would change the person's own account (signed in as another
 * administrator): their email and details, password, verification, sessions, status or the account itself.
 */
export const IMPERSONATION_BLOCKED_FOR_SELF: ReadonlySet<string> = new Set([
  'PUT /users/:id',
  'POST /users/:id/password',
  'POST /users/:id/password-reset-email',
  'POST /users/:id/email-verified',
  'PATCH /users/:id/status',
  'DELETE /users/:id',
  'POST /users/:id/devices/:deviceId/sign-out',
  'POST /users/:id/devices/sign-out-all',
]);

/** The one central check (auth-guard), for a request of a Sign in as session. */
export function assertImpersonationMayCall(key: string, params: Record<string, unknown> | undefined, userId: string): void {
  if (IMPERSONATION_BLOCKED.has(key)) throw new ImpersonationNotAllowedError();
  if (IMPERSONATION_BLOCKED_FOR_SELF.has(key) && params?.id === userId) throw new ImpersonationNotAllowedError();
}

/** The account an administrator wants to sign in as. */
export interface ImpersonationTarget {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  roles: string[];
  tokenVersion: number;
  /** ACTIVE / INACTIVE / SUSPENDED. */
  status: string;
  deleted: boolean;
  emailVerifiedAt: Date | null;
  lockedUntil: Date | null;
  invitationCancelledAt: Date | null;
}

export const targetName = (t: Pick<ImpersonationTarget, 'firstName' | 'lastName' | 'username'>): string => `${t.firstName} ${t.lastName}`.trim() || t.username;

/** Why an administrator can't sign in as this account (plain words), or null: they can. */
export function whyNotImpersonate(target: ImpersonationTarget, adminId: string, now: Date = new Date()): string | null {
  const name = targetName(target);
  if (target.id === adminId) return IMPERSONATION_WORDS.self;
  if (target.deleted || target.status !== 'ACTIVE') return IMPERSONATION_WORDS.inactive(name);
  if (target.invitationCancelledAt) return IMPERSONATION_WORDS.cancelled(name);
  if (!target.emailVerifiedAt) return IMPERSONATION_WORDS.unverified(name);
  if (isLocked(target.lockedUntil, now)) return IMPERSONATION_WORDS.locked(name);
  return null;
}

export interface ImpersonationRouteDeps {
  guard: AuthGuard;
  tokenService: TokenService;
  /** The account by id (a deleted one too), or null. */
  targets: (id: string) => Promise<ImpersonationTarget | null>;
  /** The administrator by id: their name, roles and token version (null: gone). */
  admins: (id: string) => Promise<{ id: string; name: string; roles: string[]; tokenVersion: number; active: boolean } | null>;
  /** Ended sessions (Your devices' table): a Sign in as session that ended is refused at once, its access tokens too. */
  endedSessions: { end(familyId: string, userId: string, at: Date): Promise<void>; isEnded(familyId: string): Promise<boolean> };
  audit?: { record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
  /** Seconds a session lasts (impersonationSeconds). Default one hour. */
  seconds?: number;
  /** The website's own address (APP_URL): a request from a page there counts as the website's. */
  websiteOrigin?: string | null;
  /** Starts per administrator per hour. Default 10. */
  startsPerHour?: number;
  now?: () => Date;
}

const startBody = z.object({ refreshToken: z.string().min(1).max(2000), acceptChallenge: z.boolean().optional() });
const endBody = z.object({ refreshToken: z.string().min(1).max(2000), reason: z.enum(['back', 'signed-out', 'time-up']).optional() });
const clientOf = (req: FastifyRequest) => ({ userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null, ip: req.ip ?? null });

/** Is this administrator still able to stand behind a Sign in as session (active, an administrator, same token version)? */
export async function actingAdminStillValid(act: ActingAdmin, admins: ImpersonationRouteDeps['admins']): Promise<boolean> {
  const admin = await admins(act.adminId).catch(() => null);
  return !!admin && admin.active && admin.roles.includes('ADMIN') && admin.tokenVersion === act.adminVer;
}

export function createImpersonationEnder(deps: Pick<ImpersonationRouteDeps, 'tokenService' | 'endedSessions' | 'audit' | 'guard' | 'now'>) {
  const now = deps.now ?? (() => new Date());
  /**
   * End a Sign in as session from one of its refresh tokens (an expired one too). Null: not such a session.
   * The end is written once: a second call for an ended session changes nothing.
   */
  return async function endImpersonation(refreshToken: string, reason: 'back' | 'signed-out' | 'time-up', ip: string | null): Promise<{ ended: boolean } | null> {
    const found = deps.tokenService.impersonationOf(refreshToken);
    if (!found) return null;
    const { act, sid, userId } = found;
    const already = await deps.endedSessions.isEnded(sid);
    await deps.tokenService.endSession(refreshToken).catch(() => undefined);
    if (already) return { ended: false };
    const at = now();
    await deps.endedSessions.end(sid, userId, at);
    deps.guard.forgetSession(sid);
    await deps.audit
      ?.record({ userId: act.adminId, ip, module: 'users', action: 'user.impersonate.end', entityId: userId, newValue: { reason: at >= act.endsAt ? 'time-up' : reason, session: sid } })
      .catch(() => undefined);
    return { ended: true };
  };
}

export async function registerImpersonationRoutes(app: FastifyInstance, deps: ImpersonationRouteDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const seconds = deps.seconds ?? IMPERSONATION_MAX_SECONDS;
  const endImpersonation = createImpersonationEnder(deps);
  const adminOf = (req: FastifyRequest): string => {
    const header = req.headers.authorization;
    try {
      const claims = header?.startsWith('Bearer ') ? deps.tokenService.verifyAccess(header.slice(7).trim()) : null;
      return claims?.sub ? `impersonate:${claims.sub}` : `impersonate-ip:${req.ip}`;
    } catch {
      return `impersonate-ip:${req.ip}`;
    }
  };

  app.post(
    '/admin/users/:id/impersonate',
    {
      preHandler: deps.guard.requireRoles('ADMIN'),
      config: { rateLimit: { max: deps.startsPerHour ?? 10, timeWindow: '1 hour', keyGenerator: adminOf } },
    },
    async (req, reply) => {
      const admin = req.user!;
      // No chains: a Sign in as session can't start another (the guard refuses the route too).
      if (admin.actedBy) throw new ImpersonationNotAllowedError();
      const { refreshToken, acceptChallenge } = startBody.parse(req.body);
      // Website only: the website says so (as it does for its renewals), or the request comes from its own address.
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
      if (acceptChallenge !== true && !(deps.websiteOrigin && origin === deps.websiteOrigin)) {
        throw new HttpError(IMPERSONATION_WORDS.websiteOnly, 'WEBSITE_ONLY', 403);
      }
      // A real website session of this administrator: its live refresh token (checked, not spent). An
      // administrator's website session always passed two-step when two-step is on (sign-in asks for the code
      // or a browser trusted after one; every older session was ended when two-step started: admin-sign-out-once),
      // and the Android app and the extension never hold one.
      if ((await deps.tokenService.sessionOwner(refreshToken)) !== admin.id) {
        throw new HttpError(IMPERSONATION_WORDS.signInAgain, 'SESSION_REQUIRED', 403);
      }
      const { id } = req.params as { id: string };
      const target = await deps.targets(id);
      if (!target) throw new NotFoundError('That person wasn’t found.');
      const why = whyNotImpersonate(target, admin.id, now());
      if (why) throw new HttpError(why, 'IMPERSONATION_NOT_OFFERED', 409);
      const startedAt = now();
      const endsAt = new Date(startedAt.getTime() + seconds * 1000);
      const act: ActingAdmin = { adminId: admin.id, adminVer: admin.ver ?? 0, endsAt };
      const tokens = await deps.tokenService.issueImpersonationTokens({ id: target.id, roles: target.roles, tokenVersion: target.tokenVersion }, act, { client: clientOf(req) });
      const adminRow = await deps.admins(admin.id).catch(() => null);
      await deps.audit
        ?.record({
          userId: admin.id,
          ip: req.ip ?? null,
          module: 'users',
          action: 'user.impersonate.start',
          entityId: target.id,
          newValue: { target: { id: target.id, username: target.username, name: targetName(target) }, endsAt: endsAt.toISOString(), session: tokens.familyId },
        })
        .catch(() => undefined);
      return reply.send({
        data: {
          user: { id: target.id, email: target.email, username: target.username, roles: target.roles, avatarUrl: target.avatarUrl, firstName: target.firstName, lastName: target.lastName },
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          impersonation: {
            startedAt: startedAt.toISOString(),
            endsAt: endsAt.toISOString(),
            admin: { id: admin.id, name: adminRow?.name ?? null },
            target: { id: target.id, name: targetName(target), username: target.username },
          },
        },
      });
    },
  );

  // "Back to my account" (and the hour running out, and Log out while signed in as someone): the session ends at
  // once. Takes the session's refresh token, so it works after its access token expired. Always 200.
  app.post('/auth/impersonation/end', async (req, reply) => {
    const { refreshToken, reason } = endBody.parse(req.body);
    const out = await endImpersonation(refreshToken, reason ?? 'back', req.ip ?? null);
    return reply.send({ data: { ok: true, ended: out?.ended === true } });
  });
}

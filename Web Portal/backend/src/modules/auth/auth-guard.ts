import type { FastifyReply, FastifyRequest } from 'fastify';
import { actingAdminOf, type ActingAdmin, type TokenService } from './token-service';
import { markActedBy } from '../../lib/acted-by';
import { assertImpersonationMayCall, IMPERSONATION_WORDS } from './impersonation';
import { ForbiddenError, UnauthorizedError } from './errors';
import { HttpError } from '../../lib/http-errors';
import { CLIENT_WORDS, isClientRoles } from '../clients/client-kind';
import { clientMayCall, routeKeyOf, staffMayCall } from '../clients/client-route-table';
import { assertManagerView, inManagerView, type ManagerViewLookup } from './manager-view';
import { requestTimingStorage } from '../../lib/request-timing';
import { assertCompanyManagerMayCall } from './company-manager';

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * `managerView`: an administrator with Manager View on (manager-view.ts). `ver`: the session's token
     * version, already checked against the account (1.23.29: file links are signed with it).
     */
    /** `actedBy` (Sign in as, 12 Dec 2026): the administrator signed in as this person for this session. */
    user?: { id: string; roles: string[]; managerView?: boolean; ver?: number; sid?: string; actedBy?: string };
  }
}

/** The live account state an access token is checked against. */
export interface UserState {
  tokenVersion: number;
  /** ACTIVE and not deleted. */
  active: boolean;
  roles: string[];
  /** Manager View (users.managerView): only an administrator's counts. */
  managerView?: boolean;
}

export type UserStateLookup = (userId: string) => Promise<UserState | null>;

export interface AuthGuardOptions {
  /**
   * When provided, every request is checked against the user's current state: tokens whose `ver`
   * is stale, or whose user is gone / not ACTIVE, get 401, and role checks use the CURRENT roles
   * (a demotion takes effect at once instead of when the token expires).
   */
  userState?: UserStateLookup;
  /** How long a looked-up state is reused in-process. Default 10 seconds. */
  cacheTtlMs?: number;
  /** Most accounts remembered at once (the oldest goes first). Default 10,000. */
  cacheMaxEntries?: number;
  now?: () => number;
  /**
   * Manager View's project-settings rule (does this person run the project). Absent: an administrator in
   * Manager View is refused every project-settings route (fails closed).
   */
  managerView?: ManagerViewLookup;
  /**
   * 1.28 Your devices: has this sign-in (the access token's `sid`, its refresh-token family) been ended from
   * the devices list? Asked for tokens that carry one; the answer is kept `cacheTtlMs` (forgetSession drops it).
   * A failed lookup refuses the request and is not remembered.
   */
  sessionEnded?: (sid: string) => Promise<boolean>;
}

const MAX_CACHE_ENTRIES = 10_000;

/**
 * 1.34.2 (live Error log, 10 Dec 2026): the account reads are shared by the requests that arrive together (one
 * read for a page's burst), so only the request that started a read had its wait counted as the database's
 * ("the server took 11.3 s · in the database 1.3 s" for the others). Each request waiting on one counts it now
 * (a request's database time counts overlapping waits once: lib/request-timing).
 */
function asDatabaseTime<T>(work: Promise<T>): Promise<T> {
  const end = requestTimingStorage.getStore()?.dbCall();
  return end ? work.finally(end) : work;
}

/**
 * 1.23 Client accounts, deny by default: a client's session may be used only on the Client portal and
 * the few reviewed routes of client-route-table.ts; a staff session never on the portal. Asked on every
 * signed-in request from the route's own pattern, after the CURRENT roles are known.
 */
function assertRouteFor(req: FastifyRequest, roles: readonly string[]): void {
  const key = routeKeyOf(req.method, req.routeOptions?.url ?? req.url);
  if (isClientRoles(roles)) {
    if (!clientMayCall(key)) throw new HttpError(CLIENT_WORDS.notAllowed, 'CLIENT_NOT_ALLOWED', 403);
  } else if (!staffMayCall(key)) {
    throw new HttpError(CLIENT_WORDS.clientsOnly, 'CLIENTS_ONLY', 403);
  }
  // Manager role (owner, 10 Dec 2026): a company Manager is refused every administrator-only route unless it is
  // reviewed open to them (company-manager.ts COMPANY_MANAGER_OPEN) — one central check, from the CURRENT roles.
  assertCompanyManagerMayCall(key, roles);
}

/** Route guards for JWT auth (T2.2) and role-based access control (T2.4). */
export function createAuthGuard(tokenService: TokenService, opts: AuthGuardOptions = {}) {
  const { userState, cacheTtlMs = 10_000, now = () => Date.now(), managerView: managerViewLookup, cacheMaxEntries = MAX_CACHE_ENTRIES } = opts;
  const cache = new Map<string, { at: number; state: Promise<UserState | null> }>();
  const endedCache = new Map<string, { at: number; ended: Promise<boolean> }>();

  /** 1.28: has this sign-in been ended (cached briefly, like the account state)? */
  function sessionIsEnded(sid: string | undefined): Promise<boolean> {
    if (!sid || !opts.sessionEnded) return Promise.resolve(false);
    const hit = endedCache.get(sid);
    if (hit && now() - hit.at < cacheTtlMs) return hit.ended;
    const ended = opts.sessionEnded(sid);
    endedCache.delete(sid);
    while (endedCache.size >= cacheMaxEntries) endedCache.delete(endedCache.keys().next().value!);
    endedCache.set(sid, { at: now(), ended });
    ended.catch(() => endedCache.delete(sid));
    return ended;
  }
  const sidOf = (claims: { sid?: unknown }): string | undefined => (typeof claims.sid === 'string' && claims.sid ? claims.sid : undefined);

  /** Remember an account; when full, the oldest goes (1.23.29 review: never everyone's at once). */
  function remember(userId: string, state: Promise<UserState | null>): void {
    cache.delete(userId);
    while (cache.size >= cacheMaxEntries) cache.delete(cache.keys().next().value!);
    cache.set(userId, { at: now(), state });
    state.catch(() => cache.delete(userId));
  }

  function lookup(userId: string, fresh: boolean): Promise<UserState | null> {
    const hit = cache.get(userId);
    if (!fresh && hit && now() - hit.at < cacheTtlMs) return hit.state;
    const state = userState!(userId);
    remember(userId, state);
    return state;
  }

  /** The account state a token's version and person are checked against (cached; re-read for a newer token). */
  async function currentState(userId: string, ver: number): Promise<UserState | null> {
    let state = await lookup(userId, false);
    // Versions only grow, so a token NEWER than the cached state means the cache is stale (e.g. a
    // fresh session right after a password change) — re-read before deciding.
    if (state && ver > state.tokenVersion) state = await lookup(userId, true);
    return state && state.active && state.tokenVersion === ver ? state : null;
  }

  /**
   * Sign in as (12 Dec 2026): a session an administrator started as someone stands only while that administrator
   * does — still active, still an administrator, the same token version (a password change, deactivation or
   * "sign out everywhere" ends it) — and only until its hour is up. Without live account state: its hour only.
   */
  async function actingAdminValid(act: ActingAdmin): Promise<boolean> {
    if (act.endsAt.getTime() <= now()) return false;
    if (!userState) return true;
    const admin = await currentState(act.adminId, act.adminVer);
    return !!admin && admin.roles.includes('ADMIN');
  }

  /** The access token's claims, or null (no bearer token, a bad signature, expired, not an access token). */
  function accessClaims(req: FastifyRequest) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return null;
    try {
      const claims = tokenService.verifyAccess(header.slice('Bearer '.length).trim());
      return claims.sub && claims.type === 'access' ? claims : null;
    } catch {
      return null;
    }
  }

  /**
   * Review fix #3 (13 Nov 2026): is the request's session still current — a valid access token whose
   * account is active and whose token version is the account's — by the same check and the same cache
   * as `authenticate`, without the route's own rules. The repeated-request hook asks it before it answers
   * from its store. Without live account state: a valid access token.
   */
  async function sessionCurrent(req: FastifyRequest): Promise<boolean> {
    const claims = accessClaims(req);
    if (!claims) return false;
    if (await sessionIsEnded(sidOf(claims)).catch(() => true)) return false;
    const act = actingAdminOf(claims);
    if (act && !(await actingAdminValid(act).catch(() => false))) return false;
    if (!userState) return true;
    return (await currentState(claims.sub!, typeof claims.ver === 'number' ? claims.ver : 0)) !== null;
  }

  async function authenticate(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw new UnauthorizedError();

    const token = header.slice('Bearer '.length).trim();
    let claims;
    try {
      claims = tokenService.verifyAccess(token);
    } catch {
      throw new UnauthorizedError('Invalid or expired token.');
    }
    if (!claims.sub || claims.type !== 'access') throw new UnauthorizedError();
    const tokenRoles = Array.isArray(claims.roles) ? (claims.roles as string[]) : [];

    const ver = typeof claims.ver === 'number' ? claims.ver : 0;
    const sid = sidOf(claims);
    // 1.28 Your devices: a sign-in ended from the devices list is refused at once, not when its token expires.
    if (await asDatabaseTime(sessionIsEnded(sid))) throw new UnauthorizedError('You were signed out on this device. Please sign in again.');
    const act = actingAdminOf(claims);
    if (act && !(await asDatabaseTime(actingAdminValid(act)))) throw new UnauthorizedError(IMPERSONATION_WORDS.ended);
    if (!userState) {
      req.user = { id: claims.sub, roles: tokenRoles, ver, ...(sid ? { sid } : {}), ...(act ? { actedBy: act.adminId } : {}) };
      actingChecks(req, act);
      assertRouteFor(req, tokenRoles);
      return;
    }

    const state = await asDatabaseTime(currentState(claims.sub, ver));
    if (!state) {
      throw new UnauthorizedError('Your session has ended. Please sign in again.');
    }
    const managerView = inManagerView({ roles: state.roles, managerView: state.managerView });
    req.user = { id: claims.sub, roles: state.roles, ver, ...(sid ? { sid } : {}), ...(managerView ? { managerView: true } : {}), ...(act ? { actedBy: act.adminId } : {}) };
    actingChecks(req, act);
    assertRouteFor(req, state.roles);
    // Manager View: the one central check (manager-view.ts) — admin pages refused, project settings only for
    // a project they run, everything else as an administrator.
    if (managerView) {
      const key = routeKeyOf(req.method, req.routeOptions?.url ?? req.url);
      await assertManagerView({ key, userId: claims.sub, params: req.params as Record<string, unknown> | undefined }, managerViewLookup);
    }
  }

  /**
   * Sign in as: everything this request writes keeps the administrator (lib/acted-by), and what only the person
   * may do is refused (impersonation.ts IMPERSONATION_BLOCKED).
   */
  function actingChecks(req: FastifyRequest, act: ActingAdmin | null): void {
    if (!act) return;
    markActedBy(req, act.adminId);
    assertImpersonationMayCall(routeKeyOf(req.method, req.routeOptions?.url ?? req.url), req.params as Record<string, unknown> | undefined, req.user!.id);
  }

  function requireRoles(...roles: string[]) {
    return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
      await authenticate(req, reply);
      const userRoles = req.user?.roles ?? [];
      if (!roles.some((r) => userRoles.includes(r))) throw new ForbiddenError();
    };
  }

  /** Drop a cached user state so the next request re-reads it (same-process revocations). */
  function forgetUser(userId: string): void {
    cache.delete(userId);
  }

  /** After a Restore replaced the data: nothing remembered about anyone or any sign-in still holds. */
  function forgetEveryone(): void {
    cache.clear();
    endedCache.clear();
  }

  /** 1.28: drop what is known of a sign-in so the next request asks again (it was just ended here). */
  function forgetSession(sid: string): void {
    endedCache.delete(sid);
  }

  /**
   * 1.23.29 private file links: an account's live state (active, token version, roles) for the file route,
   * through the same short cache as every request (`fresh`: read it again now). Null without live account
   * state — a link can't be checked then, so it is refused.
   */
  async function accountState(userId: string, opts: { fresh?: boolean } = {}): Promise<UserState | null> {
    if (!userState) return null;
    const hit = cache.get(userId);
    if (opts.fresh !== true && hit && now() - hit.at < cacheTtlMs) return hit.state;
    // One read for a burst (a page of pictures): the read in flight is shared. A link can name anyone, so an
    // account that doesn't exist is forgotten as soon as that's known (review, 1.23.29): made-up ids can't
    // crowd real sessions out of this shared cache, and nothing stale stays for an account that's gone.
    const state = userState(userId);
    remember(userId, state);
    const found = await state;
    if (!found && cache.get(userId)?.state === state) cache.delete(userId);
    return found;
  }

  return { authenticate, requireRoles, forgetUser, forgetEveryone, forgetSession, sessionCurrent, accountState };
}

export type AuthGuard = ReturnType<typeof createAuthGuard>;

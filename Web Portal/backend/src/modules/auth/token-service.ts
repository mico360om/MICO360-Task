import { createHash, randomUUID } from 'node:crypto';
import { signToken, verifyToken, verifyTokenSignature, type TokenClaims } from '../../lib/tokens';

/** Outcome of atomically spending a refresh token. */
export type RotateResult =
  | { status: 'rotated'; userId: string; familyId: string | null }
  /**
   * Already spent (rotated / logged out / revoked) and not yet expired. `signedOut`: its session was
   * ended by Log out (review fix N2) — a late copy is refused plainly, never treated as theft.
   */
  | { status: 'reused'; userId: string; familyId: string | null; revokedAt: Date; successorEnc?: string | null; signedOut?: boolean }
  | { status: 'invalid' };

/** Persistence port for refresh tokens (Prisma-backed in prod, in-memory in tests). */
export interface RefreshTokenStore {
  /**
   * `familyId` groups every token rotated from one sign-in; `purpose` marks a fingerprint key; `client` is
   * where it came from (1.28 Your devices: browser and address, each at most 191 characters).
   */
  save(userId: string, tokenHash: string, expiresAt: Date, familyId?: string, purpose?: RefreshPurpose, client?: SessionClient): Promise<void>;
  /** Resolve a token hash to its owner iff it is still live (not expired, not revoked). */
  findValid(tokenHash: string): Promise<{ userId: string } | null>;
  /** Revoke a single token (logout). Idempotent. */
  revoke(tokenHash: string): Promise<void>;
  /** Revoke every live token for a user (logout-everywhere / password change). */
  revokeAllForUser(userId: string): Promise<void>;
  /**
   * Spend a live token in one conditional write (revokedAt = now only if still unrevoked), so two
   * concurrent refreshes can't both succeed. Stores without it fall back to find + revoke.
   */
  rotate?(tokenHash: string, now: Date): Promise<RotateResult>;
  /** Revoke every live token in a rotation family (refresh-token reuse → likely theft). */
  revokeFamily?(familyId: string): Promise<void>;
  /**
   * Remember (sealed) the token a spent one was rotated to, so a lost reply can be retried. Never over a
   * sign-out mark (`endSession`): a renewal finishing after a logout must still see it.
   */
  setSuccessor?(tokenHash: string, successorEnc: string): Promise<void>;
  /**
   * Log out (review fixes #4 and N2): end the session this token belongs to — every session token of its
   * rotation family is revoked (one a renewal made a moment ago too) and marked signed out, so a late
   * copy is refused plainly. Fingerprint keys are never touched (their families are their own); a
   * fingerprint key presented here ends that key alone. Unknown token: nothing.
   */
  endSession?(tokenHash: string, at: Date): Promise<void>;
  /** Was this token's session ended by Log out (endSession)? */
  signedOut?(tokenHash: string): Promise<boolean>;
  /** Revoke every live fingerprint key of a user (their session was stolen). */
  revokeBiometricKeys?(userId: string): Promise<void>;
  /** Move the end of a user's live fingerprint keys on to `expiresAt` (never back, never reviving one). */
  extendBiometricKeys?(userId: string, expiresAt: Date, now: Date): Promise<void>;
}

/**
 * What a stored refresh token is besides a person's own session: 'biometric' a phone's fingerprint key;
 * 'impersonation' (Sign in as, 12 Dec 2026) a session an administrator started as someone — never listed in the
 * person's Your devices, and its end is fixed when it starts.
 */
export type RefreshPurpose = 'biometric' | 'impersonation';

/** Sign in as: who started the session as the person, their token version then, and its hard end. */
export interface ActingAdmin {
  adminId: string;
  adminVer: number;
  endsAt: Date;
}

/** 1.28 Your devices: where a sign-in came from (the request's user agent and address). */
export interface SessionClient {
  userAgent?: string | null;
  ip?: string | null;
}

/** The stored columns are VARCHAR(191): longer text is cut, never refused. */
export function clientColumns(client: SessionClient | undefined): { userAgent: string | null; ip: string | null } {
  const cut = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 191) : null);
  return { userAgent: cut(client?.userAgent), ip: cut(client?.ip) };
}

export interface TokenUser {
  id: string;
  roles: string[];
  /** The user's current tokenVersion (embedded as `ver`). Defaults to 0. */
  tokenVersion?: number;
}

export interface TokenServiceDeps {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: number;
  refreshTtl: number;
  refreshStore: RefreshTokenStore;
  /**
   * A token spent less than this long ago is answered with a plain 401 instead of being treated
   * as theft — two tabs refreshing with the same token at once must not end the session. Default 10s.
   */
  reuseGraceMs?: number;
  /**
   * Seals the token a refresh was rotated to (the app's secret box). With it, a phone whose refresh
   * reply was lost can present the spent token again and get that same successor back.
   */
  box?: { encrypt(plain: string): string; decrypt(sealed: string): string };
  /** How long a spent token may be presented again to get its unused successor back. Default 2 minutes. */
  replayWindowMs?: number;
  now?: () => Date;
}

export type RefreshOutcome =
  | { ok: true; userId: string; familyId: string | undefined; replay?: { refreshToken: string }; act?: ActingAdmin }
  | { ok: false; reason: 'invalid' | 'superseded' | 'reused' | 'signed-out' };

/** The longest a fingerprint key's JWT is signed for (a year); its stored end slides (issueBiometricKey). */
const BIOMETRIC_KEY_MAX_TTL = 365 * 24 * 3600;

/** Sign in as: the acting administrator a token's claims name, or null (a person's own session). */
export function actingAdminOf(claims: TokenClaims): ActingAdmin | null {
  if (typeof claims.actBy !== 'string' || !claims.actBy || typeof claims.actEnd !== 'number') return null;
  return { adminId: claims.actBy, adminVer: typeof claims.actVer === 'number' ? claims.actVer : 0, endsAt: new Date(claims.actEnd * 1000) };
}

const actClaims = (act: ActingAdmin) => ({ actBy: act.adminId, actVer: act.adminVer, actEnd: Math.floor(act.endsAt.getTime() / 1000) });

/** Hash a refresh token for storage — we never persist the raw token. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createTokenService({
  accessSecret,
  refreshSecret,
  accessTtl,
  refreshTtl,
  refreshStore,
  reuseGraceMs = 10_000,
  box,
  replayWindowMs = 120_000,
  now = () => new Date(),
}: TokenServiceDeps) {
  /** Issue an access + refresh pair. Pass the spent token's `familyId` when rotating. */
  async function issueTokens(user: TokenUser, opts: { familyId?: string; client?: SessionClient } = {}): Promise<{ accessToken: string; refreshToken: string }> {
    // 1.28: the sign-in's family is decided first so its access token can name it (sid).
    const familyId = opts.familyId ?? randomUUID();
    const accessToken = issueAccessToken(user, familyId);
    const refreshToken = signToken({ sub: user.id, type: 'refresh', jti: randomUUID() }, refreshSecret, refreshTtl);
    const at = now();
    const expiresAt = new Date(at.getTime() + refreshTtl * 1000);
    await refreshStore.save(user.id, hashRefreshToken(refreshToken), expiresAt, familyId, undefined, opts.client);
    // The person is using the app: their fingerprint keys last another refreshTtl from now.
    try {
      await refreshStore.extendBiometricKeys?.(user.id, expiresAt, at);
    } catch {
      // Best effort: a key that isn't moved on still works until its current end.
    }
    return { accessToken, refreshToken };
  }

  /**
   * An access token alone (a replayed refresh hands back the stored refresh token with a fresh one). Sign in as:
   * with `act`, it names the administrator and never lives past the session's end.
   */
  function issueAccessToken(user: TokenUser, sid?: string, act?: ActingAdmin): string {
    const claims = { sub: user.id, type: 'access', roles: user.roles, ver: user.tokenVersion ?? 0, ...(sid ? { sid } : {}), ...(act ? actClaims(act) : {}) };
    return signToken(claims, accessSecret, act ? Math.min(accessTtl, secondsLeft(act)) : accessTtl);
  }

  /** Whole seconds until a Sign in as session ends (at least 1: an ended one is refused before this is asked). */
  function secondsLeft(act: ActingAdmin): number {
    return Math.max(1, Math.floor((act.endsAt.getTime() - now().getTime()) / 1000));
  }

  /**
   * Sign in as (12 Dec 2026): a session for `user` started by an administrator. Its own rotation family, stored
   * as 'impersonation' (never in the person's Your devices; no fingerprint key is ever moved on by it), and it
   * ends at `act.endsAt` whatever happens: renewals rotate it (familyId) but never past that moment.
   */
  async function issueImpersonationTokens(user: TokenUser, act: ActingAdmin, opts: { familyId?: string; client?: SessionClient } = {}): Promise<{ accessToken: string; refreshToken: string; familyId: string }> {
    if (act.endsAt.getTime() <= now().getTime()) throw new Error('This Sign in as session has ended.');
    const familyId = opts.familyId ?? randomUUID();
    const accessToken = issueAccessToken(user, familyId, act);
    const refreshToken = signToken({ sub: user.id, type: 'refresh', jti: randomUUID(), sid: familyId, ...actClaims(act) }, refreshSecret, Math.min(refreshTtl, secondsLeft(act)));
    await refreshStore.save(user.id, hashRefreshToken(refreshToken), act.endsAt, familyId, 'impersonation', opts.client);
    return { accessToken, refreshToken, familyId };
  }

  /** Remember what a spent token was rotated to, sealed, so a lost reply can be retried. */
  async function recordSuccessor(spentToken: string, successorRefreshToken: string): Promise<void> {
    if (!box || !refreshStore.setSuccessor) return;
    await refreshStore.setSuccessor(hashRefreshToken(spentToken), box.encrypt(successorRefreshToken));
  }

  /** The unused successor of a token spent moments ago, or null. */
  async function replayableSuccessor(result: Extract<RotateResult, { status: 'reused' }>, at: Date): Promise<string | null> {
    if (!box || !result.successorEnc || at.getTime() - result.revokedAt.getTime() >= replayWindowMs) return null;
    let successor: string;
    try {
      successor = box.decrypt(result.successorEnc);
    } catch {
      return null;
    }
    // Only while the successor is still unused and unrevoked (not rotated on, logged out, or ended
    // by a password change) — otherwise this is a replay of an old token.
    const live = await refreshStore.findValid(hashRefreshToken(successor));
    return live && live.userId === result.userId ? successor : null;
  }

  function verifyAccess(token: string): TokenClaims {
    return verifyToken(token, accessSecret);
  }

  /** Verify a refresh token's signature/expiry and that it is actually a refresh token. */
  function verifyRefresh(token: string): TokenClaims {
    const claims = verifyToken(token, refreshSecret);
    if (claims.type !== 'refresh') throw new Error('Not a refresh token');
    return claims;
  }

  /**
   * Offline app (Task 14): whose session refresh token this is, when this server signed it — expired, revoked,
   * rotated away or not. Null for a bad signature, another kind of token or a fingerprint key. Grants nothing:
   * only for telling a refused renewal whether the account itself is disabled or removed.
   */
  function refreshTokenSubject(token: string): string | null {
    try {
      const claims = verifyTokenSignature(token, refreshSecret);
      if (claims.type !== 'refresh' || claims.purpose === 'biometric' || typeof claims.sub !== 'string' || !claims.sub) return null;
      return claims.sub;
    } catch {
      return null;
    }
  }

  /**
   * Sign in as: the person, session and administrator of a Sign in as refresh token this server signed — expired or
   * not (ending a session that just timed out is still ending it). Null for any other token. Grants nothing.
   */
  function impersonationOf(refreshToken: string): { userId: string; sid: string; act: ActingAdmin } | null {
    try {
      const claims = verifyTokenSignature(refreshToken, refreshSecret);
      const act = actingAdminOf(claims);
      if (claims.type !== 'refresh' || !act || typeof claims.sub !== 'string' || typeof claims.sid !== 'string' || !claims.sid) return null;
      return { userId: claims.sub, sid: claims.sid, act };
    } catch {
      return null;
    }
  }

  /** Is this refresh token still live in the store? (Catches revoked / rotated-away / reused tokens.) */
  async function refreshTokenValid(token: string): Promise<boolean> {
    return (await refreshStore.findValid(hashRefreshToken(token))) !== null;
  }

  /**
   * A fingerprint sign-in key for a phone: a refresh token marked `purpose: 'biometric'`, in a
   * rotation family of its own. It never refreshes a session (so nothing spends it); it only signs
   * in through verifyBiometricKey. A password change or an admin reset revokes it like any token.
   * `keyId` (the stored hash, not a secret) lets the phone cancel it without reading it.
   *
   * It lasts `refreshTtl` (30 days) from the person's last use of the app: every sign-in and refresh
   * moves its stored end on (issueTokens), so the JWT itself is signed for a year at most.
   */
  async function issueBiometricKey(user: TokenUser, client?: SessionClient): Promise<{ key: string; keyId: string }> {
    const key = signToken({ sub: user.id, type: 'refresh', jti: randomUUID(), purpose: 'biometric' }, refreshSecret, Math.max(refreshTtl, BIOMETRIC_KEY_MAX_TTL));
    const keyId = hashRefreshToken(key);
    const expiresAt = new Date(now().getTime() + refreshTtl * 1000);
    await refreshStore.save(user.id, keyId, expiresAt, randomUUID(), 'biometric', client);
    return { key, keyId };
  }

  /** Cancel one of this person's fingerprint keys by its id (turned off, or replaced on the phone). */
  async function revokeBiometricKey(userId: string, keyId: string): Promise<void> {
    const live = await refreshStore.findValid(keyId);
    if (live && live.userId === userId) await refreshStore.revoke(keyId);
  }

  /** The person a live session refresh token belongs to (not a fingerprint key), or null. Spends nothing. */
  async function sessionOwner(refreshToken: string): Promise<string | null> {
    let claims: TokenClaims;
    try {
      claims = verifyRefresh(refreshToken);
    } catch {
      return null;
    }
    // Sign in as: a session started as someone never makes a fingerprint key (nor cancels one) for them.
    if (claims.purpose === 'biometric' || !claims.sub || actingAdminOf(claims)) return null;
    const live = await refreshStore.findValid(hashRefreshToken(refreshToken));
    return live && live.userId === claims.sub ? live.userId : null;
  }

  /** The owner of a live fingerprint sign-in key, or null (not a key, revoked, expired, junk). */
  async function verifyBiometricKey(key: string): Promise<{ userId: string } | null> {
    let claims: TokenClaims;
    try {
      claims = verifyRefresh(key);
    } catch {
      return null;
    }
    if (claims.purpose !== 'biometric' || !claims.sub) return null;
    const live = await refreshStore.findValid(hashRefreshToken(key));
    return live && live.userId === claims.sub ? { userId: live.userId } : null;
  }

  /**
   * Spend a refresh token for rotation (XP-04). Exactly one caller can spend a given token.
   * Presenting a token that was already spent more than `reuseGraceMs` ago means a copy is in
   * someone else's hands, so the whole rotation family is revoked; inside the grace window it is
   * just a concurrent refresh (another tab) and only this request fails.
   */
  async function rotateRefreshToken(token: string): Promise<RefreshOutcome> {
    let claims: TokenClaims;
    try {
      claims = verifyRefresh(token);
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    // A fingerprint sign-in key never refreshes a session (see issueBiometricKey).
    if (claims.purpose === 'biometric') return { ok: false, reason: 'invalid' };
    // Sign in as: the session's administrator rides along on every renewal (the store keeps no claims).
    const act = actingAdminOf(claims) ?? undefined;
    if (act && act.endsAt.getTime() <= now().getTime()) return { ok: false, reason: 'invalid' };
    const hash = hashRefreshToken(token);

    if (!refreshStore.rotate) {
      const live = await refreshStore.findValid(hash);
      if (!live || live.userId !== claims.sub) return { ok: false, reason: 'invalid' };
      await refreshStore.revoke(hash);
      return { ok: true, userId: live.userId, familyId: undefined, ...(act ? { act } : {}) };
    }

    const at = now();
    const result = await refreshStore.rotate(hash, at);
    if (result.status === 'invalid' || result.userId !== claims.sub) return { ok: false, reason: 'invalid' };
    if (result.status === 'rotated') return { ok: true, userId: result.userId, familyId: result.familyId ?? undefined, ...(act ? { act } : {}) };

    // Logged out (review fix N2): a renewal or another tab arriving late — not a stolen copy.
    if (result.signedOut) return { ok: false, reason: 'signed-out' };
    const successor = await replayableSuccessor(result, at);
    if (successor) return { ok: true, userId: result.userId, familyId: result.familyId ?? undefined, replay: { refreshToken: successor }, ...(act ? { act } : {}) };
    if (at.getTime() - result.revokedAt.getTime() < reuseGraceMs) return { ok: false, reason: 'superseded' };
    if (result.familyId && refreshStore.revokeFamily) {
      await refreshStore.revokeFamily(result.familyId);
      // A thief with the session could have made a fingerprint key with it: cancel those too.
      await refreshStore.revokeBiometricKeys?.(result.userId);
    } else await refreshStore.revokeAllForUser(result.userId); // tokens from before families existed
    return { ok: false, reason: 'reused' };
  }

  /** Revoke a single refresh token. */
  async function revokeRefreshToken(token: string): Promise<void> {
    await refreshStore.revoke(hashRefreshToken(token));
  }

  /**
   * Server-side logout (review fixes #4 and N2): the whole session the token belongs to ends, even when
   * the token was already rotated by a renewal that raced the logout; a late copy of any of its tokens
   * is then a plain refusal, so the person's fingerprint keys stay. A store without sessions: the token alone.
   */
  async function endSession(token: string): Promise<void> {
    const hash = hashRefreshToken(token);
    if (refreshStore.endSession) await refreshStore.endSession(hash, now());
    else await refreshStore.revoke(hash);
  }

  /**
   * After a renewal issued its new pair: remember the successor (a lost reply can be retried) and make
   * sure no logout ended the session meanwhile — one that landed between the spend and the new token
   * would otherwise miss it. False: it did; the new token is ended too and the renewal must be refused.
   */
  async function completeRotation(spentToken: string, successorRefreshToken: string): Promise<boolean> {
    await recordSuccessor(spentToken, successorRefreshToken);
    if (!refreshStore.signedOut || !(await refreshStore.signedOut(hashRefreshToken(spentToken)))) return true;
    await endSession(successorRefreshToken);
    return false;
  }

  /** Revoke every refresh token for a user (logout-everywhere / after a password change). */
  async function revokeAllForUser(userId: string): Promise<void> {
    await refreshStore.revokeAllForUser(userId);
  }

  return {
    issueTokens,
    issueAccessToken,
    issueImpersonationTokens,
    recordSuccessor,
    issueBiometricKey,
    verifyBiometricKey,
    revokeBiometricKey,
    sessionOwner,
    verifyAccess,
    verifyRefresh,
    refreshTokenSubject,
    impersonationOf,
    refreshTokenValid,
    rotateRefreshToken,
    revokeRefreshToken,
    endSession,
    completeRotation,
    revokeAllForUser,
  };
}

export type TokenService = ReturnType<typeof createTokenService>;

import { randomBytes } from 'node:crypto';
import type { AddressLocks } from '../../lib/address-locks';
import { hashPassword, verifyPassword } from '../../lib/password';
import { isLocked, recordFailure } from '../../lib/lockout';
import type { AuthUser, AuthUserRepository } from './user-repository';
import { AccountInactiveError, AccountLockedError, InvalidCredentialsError } from './errors';

export interface AuthServiceDeps {
  users: AuthUserRepository;
  maxAttempts: number;
  /** Length of the first lock in minutes; each further failure doubles it (T2.11). Default 15. */
  lockMinutes?: number;
  now?: () => Date;
  logger?: { warn(msg: string, ctx?: Record<string, unknown>): void };
  /**
   * Security audit 1.51.1: failures counted per address first (see lib/address-locks). With it, the whole account
   * locks only after `accountMaxAttempts` failures from all addresses together (default: maxAttempts).
   */
  addressLocks?: AddressLocks;
  accountMaxAttempts?: number;
}

/** The public user shape returned by sign-in and refresh. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  username: string;
  roles: string[];
  avatarUrl: string | null;
}

/** An authenticated user plus the token version its access tokens must carry. */
export interface SessionUser extends AuthenticatedUser {
  tokenVersion: number;
}

export function toPublicUser(u: AuthenticatedUser): AuthenticatedUser {
  return { id: u.id, email: u.email, username: u.username, roles: u.roles, avatarUrl: u.avatarUrl };
}

function toSessionUser(user: AuthUser): SessionUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    roles: user.roles ?? [],
    avatarUrl: user.avatarUrl ?? null,
    tokenVersion: user.tokenVersion ?? 0,
  };
}

// A real bcrypt hash to compare against when the identifier is unknown, so unknown and known
// accounts take the same time to answer (no user enumeration by timing).
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(18).toString('base64')));

export function createAuthService({ users, maxAttempts, lockMinutes = 15, now = () => new Date(), logger, addressLocks, accountMaxAttempts }: AuthServiceDeps) {
  /**
   * Authenticate by email OR username + password (T2.2) with a time-limited lockout (T2.11).
   * Whether an account is inactive is only revealed after the correct password.
   */
  async function login(identifier: string, password: string, from?: string): Promise<SessionUser> {
    const at = now();
    // 1.51.1: the address that guessed is held first; the whole account only after many more failures.
    const byAddress = addressLocks && from ? addressLocks : null;
    const accountMax = byAddress ? (accountMaxAttempts ?? maxAttempts) : maxAttempts;
    const held = byAddress?.lockedUntil(from!, identifier);
    if (held) throw new AccountLockedError(held, at);
    const user = await users.findByIdentifier(identifier);
    if (!user) {
      await verifyPassword(password, await getDummyHash());
      // An unknown name counts and locks exactly as a real one, so the answers don't tell which names exist.
      const locked = byAddress?.fail(from!, identifier);
      if (locked) throw new AccountLockedError(locked, at);
      throw new InvalidCredentialsError();
    }
    // While locked, no guess is evaluated — otherwise the lock would still answer "right/wrong".
    if (isLocked(user.lockedUntil, at)) throw new AccountLockedError(user.lockedUntil, at);

    // Count the attempt as failed up front (and lock pre-emptively on the last allowed one), so
    // a burst of parallel guesses can't all pass the check above; a correct password clears it.
    const failure = recordFailure({ attempts: user.failedLoginAttempts, max: accountMax, lockMinutes, now: at });
    const claimed = await users.applyFailedAttempt(user.id, failure.attempts, failure.lockedUntil, user.failedLoginAttempts);
    if (claimed === false) throw new InvalidCredentialsError(); // a concurrent attempt got there first

    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      const locked = byAddress?.fail(from!, identifier) ?? null;
      if (failure.lockedUntil) throw new AccountLockedError(failure.lockedUntil, at);
      if (locked) throw new AccountLockedError(locked, at);
      throw new InvalidCredentialsError();
    }
    byAddress?.clear(from!, identifier);

    await users.resetFailedAttempts(user.id);
    if (user.status !== 'ACTIVE') throw new AccountInactiveError();
    return toSessionUser(user);
  }

  /**
   * Resolve the current user for a token refresh (A2.1). The caller has already verified the
   * refresh token; this re-checks the account still exists and is active. The password lockout
   * is deliberately not checked: it guards password guessing, and someone else's failed guesses
   * must not end the owner's existing session.
   */
  async function getUserForSession(userId: string): Promise<SessionUser> {
    const user = await users.findById(userId);
    if (!user) throw new InvalidCredentialsError();
    if (user.status !== 'ACTIVE') throw new AccountInactiveError();
    return toSessionUser(user);
  }

  /**
   * A sign-in succeeded (password, emailed code or fingerprint): remember when, for User
   * Management's "Last sign-in". Bookkeeping only, so a failed write never fails the sign-in.
   */
  async function recordSignIn(userId: string): Promise<void> {
    try {
      await users.recordSignIn?.(userId, now());
    } catch (err) {
      logger?.warn('could not record the sign-in time', { userId, err });
    }
  }

  return { login, getUserForSession, recordSignIn };
}

export type AuthService = ReturnType<typeof createAuthService>;

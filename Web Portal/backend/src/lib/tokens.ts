import jwt, { type JwtPayload } from 'jsonwebtoken';

export type TokenClaims = JwtPayload & {
  sub?: string;
  type?: 'access' | 'refresh';
  /** Refresh tokens: 'biometric' marks a fingerprint sign-in key (it never refreshes a session). */
  purpose?: 'biometric';
  /** Access tokens: the user's tokenVersion when issued; a bump revokes every older token. */
  ver?: number;
  /** 1.28 Access tokens: the sign-in (refresh-token family) they belong to — Your devices ends it at once. */
  sid?: string;
  /**
   * Sign in as (12 Dec 2026), access and refresh tokens of a session an administrator started as someone else:
   * `actBy` the administrator's id, `actVer` their token version then, `actEnd` the session's hard end (seconds
   * since 1970 — one hour after it started; a renewal never moves it).
   */
  actBy?: string;
  actVer?: number;
  actEnd?: number;
};

/** Sign a JWT with an expiry given in seconds from now. */
export function signToken(payload: object, secret: string, ttlSeconds: number): string {
  return jwt.sign(payload, secret, { expiresIn: ttlSeconds, algorithm: 'HS256' });
}

/**
 * Verify a JWT's signature only, accepting an expired one (offline app, Task 14: a refused renewal may still say
 * whether the account is gone). Throws if the signature is invalid. Never use it to grant anything.
 */
export function verifyTokenSignature(token: string, secret: string): TokenClaims {
  return jwt.verify(token, secret, { algorithms: ['HS256'], ignoreExpiration: true }) as TokenClaims;
}

/** Verify a JWT; throws if the signature is invalid or the token has expired. */
export function verifyToken(token: string, secret: string): TokenClaims {
  return jwt.verify(token, secret, { algorithms: ['HS256'] }) as TokenClaims;
}

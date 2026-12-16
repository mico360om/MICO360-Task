import { useSyncExternalStore } from 'react';
import { t, plural } from './i18n';
import type { AuthUser } from '../stores/auth-store';

/**
 * Sign in as (owner, 12 Dec 2026): an administrator signed in as someone else for up to an hour.
 *
 * While it lasts, the page's session IS the person's (their tokens, in the usual place), and this record says who
 * is really there: the administrator's own refresh token and details, kept aside to come back with "Back to my
 * account" without signing in again (the server's reasons for keeping it here, not a return token: see
 * backend modules/auth/impersonation.ts). It lives in the same storage as the session (localStorage for "Keep me
 * signed in", else this window's sessionStorage), so the other tabs on that session know too. It is small and
 * imported by the first script (the bar, the offline switch and Log out read it); the work of starting and
 * ending is in impersonation-actions.ts, loaded when used.
 */
export interface Impersonation {
  /** The person signed in as. */
  target: { id: string; name: string; username: string };
  /** The administrator: name (for the bar's words), details and the refresh token to come back with. */
  admin: { name: string | null; user: AuthUser; refreshToken: string; remember: boolean };
  startedAt: string;
  /** The hour's end (the server's): the bar counts down to it, then the page goes back by itself. */
  endsAt: string;
}

export const IMPERSONATION_KEY = 'mico360.impersonation';

function stores(): Storage[] {
  const out: Storage[] = [];
  try {
    out.push(localStorage);
  } catch {
    /* unavailable */
  }
  try {
    out.push(sessionStorage);
  } catch {
    /* unavailable */
  }
  return out;
}

function isImpersonation(v: unknown): v is Impersonation {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<Impersonation>;
  return (
    !!r.target && typeof r.target.id === 'string' && typeof r.target.name === 'string' &&
    !!r.admin && typeof r.admin.refreshToken === 'string' && !!r.admin.user && typeof r.admin.user.id === 'string' &&
    typeof r.endsAt === 'string' && !Number.isNaN(Date.parse(r.endsAt))
  );
}

let cachedRaw: string | null | undefined;
let cached: Impersonation | null = null;

/** The current Sign in as, or null (a person's own session). */
export function readImpersonation(): Impersonation | null {
  let raw: string | null = null;
  for (const s of stores()) {
    try {
      raw = s.getItem(IMPERSONATION_KEY);
    } catch {
      raw = null;
    }
    if (raw) break;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    cached = isImpersonation(parsed) ? parsed : null;
  } catch {
    cached = null;
  }
  return cached;
}

/** Is an administrator signed in as someone on this page now? */
export function isImpersonating(): boolean {
  return readImpersonation() !== null;
}

const listeners = new Set<() => void>();
const notify = () => {
  for (const l of [...listeners]) l();
};

/** Keep the record (in the storage the session lives in) — before the person's session is put in place. */
export function saveImpersonation(info: Impersonation): void {
  forgetImpersonation();
  try {
    (info.admin.remember ? localStorage : sessionStorage).setItem(IMPERSONATION_KEY, JSON.stringify(info));
  } catch {
    /* storage unavailable: the in-page session still works; the bar can't show */
  }
  notify();
}

/** The record goes (back in the administrator's account, or their session is over). */
export function forgetImpersonation(): void {
  for (const s of stores()) {
    try {
      s.removeItem(IMPERSONATION_KEY);
    } catch {
      /* ignore */
    }
  }
  notify();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === IMPERSONATION_KEY) cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

/** The current Sign in as, kept up to date (another tab starting or ending it too). */
export function useImpersonation(): Impersonation | null {
  return useSyncExternalStore(subscribe, readImpersonation, () => null);
}

/** "52 min left" / "1 min left" / "less than a minute left". */
export function timeLeftText(endsAt: string, now: number = Date.now()): string {
  const ms = Date.parse(endsAt) - now;
  if (ms < 60_000) return t('less than a minute left');
  const min = Math.floor(ms / 60_000);
  return plural(min, { one: '{count} min left', other: '{count} min left' });
}

/**
 * Why an administrator can't sign in as this account now (plain words), or null: they can. The server checks the
 * same (and has the last word).
 */
export function signInAsBlocked(
  user: { id: string; status: string; emailVerifiedAt?: string | null; locked?: boolean; invitationCancelledAt?: string | null },
  meId: string | null | undefined,
  impersonating: boolean,
): string | null {
  if (impersonating) return t('Not available while signed in as someone else.');
  if (user.id === meId) return t('You can’t sign in as yourself.');
  if (user.status !== 'ACTIVE') return t('Only active accounts.');
  if (user.invitationCancelledAt) return t('Their invitation was cancelled.');
  if (!user.emailVerifiedAt) return t('They haven’t confirmed their email address yet.');
  if (user.locked) return t('Their account is locked. Unlock it first.');
  return null;
}

/** A word to show once the page has loaded again (back in your own account, or the hour ran out). */
export const IMPERSONATION_NOTICE_KEY = 'mico360.impersonation.notice';

/**
 * Another window renewed the administrator's own session while this one is signed in as someone (a window-only
 * session is shared between the windows): the refresh token kept aside follows, so "Back to my account" never
 * spends an old one.
 */
export function keepAdminSession(session: { user: { id: string }; refreshToken: string }): void {
  const info = readImpersonation();
  if (!info || info.admin.user.id !== session.user.id || info.admin.refreshToken === session.refreshToken) return;
  saveImpersonation({ ...info, admin: { ...info.admin, refreshToken: session.refreshToken } });
}

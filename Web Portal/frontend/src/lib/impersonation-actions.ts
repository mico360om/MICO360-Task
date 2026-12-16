import { apiClient, apiBaseUrl } from '../api/client';
import { ApiError } from './api-client';
import { t } from './i18n';
import { useAuthStore, type AuthUser, type Session } from '../stores/auth-store';
import { forgetImpersonation, IMPERSONATION_NOTICE_KEY, readImpersonation, saveImpersonation, type Impersonation } from './impersonation';

/**
 * Sign in as (owner, 12 Dec 2026): starting and ending it on this page. Loaded only when used (the Users page's
 * "Sign in as", the red bar's "Back to my account", the hour running out, Log out while signed in as someone).
 * Both directions finish with a full page load, so nothing of one account (cached lists, live connection, open
 * dialogs) stays on screen for the other.
 */

/** Web Locks name the tabs share for spending the session's refresh token (api/client.ts uses the same). */
const REFRESH_LOCK = 'mico360-auth-refresh';
type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManagerLike }).locks : undefined;
  return locks && typeof locks.request === 'function' ? (locks.request(REFRESH_LOCK, fn) as Promise<T>) : fn();
}

interface StartReply {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  impersonation: { startedAt: string; endsAt: string; admin: { id: string; name: string | null }; target: { id: string; name: string; username: string } };
}

/** Where the page goes after a start or an end (a full load). Replaced in tests. */
export const navigation = { go: (path: string) => window.location.assign(path) };

/**
 * Sign in as this person: the server gives a separate session for them; the administrator's own refresh token is
 * put aside (never sent while signed in as them), and the page opens again as them.
 */
export async function startImpersonation(targetId: string): Promise<void> {
  const ask = async () => {
    const own = useAuthStore.getState();
    if (!own.refreshToken) throw new ApiError(403, 'SESSION_REQUIRED', t('Your own session has ended. Sign in again, then try once more.'));
    const r = await apiClient.post<{ data: StartReply }>(`/admin/users/${encodeURIComponent(targetId)}/impersonate`, { refreshToken: own.refreshToken, acceptChallenge: true });
    return { reply: r.data, own };
  };
  let out: Awaited<ReturnType<typeof ask>>;
  try {
    out = await ask();
  } catch (err) {
    // The session was renewed while asking (its refresh token moved on): once more with the new one.
    if (err instanceof ApiError && err.code === 'SESSION_REQUIRED') out = await ask();
    else throw err;
  }
  const { reply, own } = out;
  const info: Impersonation = {
    target: reply.impersonation.target,
    admin: { name: reply.impersonation.admin.name, user: own.user!, refreshToken: own.refreshToken!, remember: own.remember },
    startedAt: reply.impersonation.startedAt,
    endsAt: reply.impersonation.endsAt,
  };
  // The record first: a tab that sees the new session in storage then also sees whose it really is.
  saveImpersonation(info);
  useAuthStore.getState().setSession({ user: reply.user, accessToken: reply.accessToken, refreshToken: reply.refreshToken }, { remember: own.remember });
  navigation.go('/');
}

export type EndReason = 'back' | 'signed-out' | 'time-up' | 'expired';

const NOTICES: Record<EndReason, (name: string) => string> = {
  back: () => t('You’re back in your own account.'),
  'signed-out': () => t('You’re back in your own account.'),
  'time-up': (name) => t('Your hour signed in as {name} has ended. You’re back in your own account.', { name }),
  expired: (name) => t('Your time signed in as {name} has ended. You’re back in your own account.', { name }),
};

let ending: Promise<void> | null = null;

/**
 * Back to the administrator's own account: the server ends the session as the person at once (and writes it in
 * the audit log), then the kept refresh token renews the administrator's own session. If that has ended too
 * (signed out elsewhere, deactivated), they are signed out here.
 */
export function returnToAdmin(reason: EndReason): Promise<void> {
  ending ??= withLock(() => endNow(reason)).finally(() => {
    ending = null;
  });
  return ending;
}

async function endNow(reason: EndReason): Promise<void> {
  const info = readImpersonation();
  // Another tab already came back (it held the lock first): this one follows its session.
  if (!info) {
    navigation.go('/');
    return;
  }
  const held = useAuthStore.getState();
  const serverReason = reason === 'expired' ? (Date.parse(info.endsAt) <= Date.now() ? 'time-up' : 'back') : reason;
  if (held.refreshToken) {
    await fetch(`${apiBaseUrl}/auth/impersonation/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: held.refreshToken, reason: serverReason }),
      keepalive: true,
    }).catch(() => undefined);
  }
  let session: Session | null = null;
  try {
    const res = await fetch(`${apiBaseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: info.admin.refreshToken, acceptChallenge: true }),
    });
    const data = res.ok ? ((await res.json()) as { data?: Partial<Session> } | null)?.data : null;
    if (data && typeof data.accessToken === 'string' && typeof data.refreshToken === 'string' && data.user && data.user.id === info.admin.user.id) {
      session = { user: { ...info.admin.user, ...data.user }, accessToken: data.accessToken, refreshToken: data.refreshToken };
    }
  } catch {
    session = null;
  }
  forgetImpersonation();
  if (!session) {
    // The administrator's own session is over too: an ordinary sign-out (the record is gone, so it isn't caught again).
    useAuthStore.getState().logout('expired');
    navigation.go('/login');
    return;
  }
  try {
    sessionStorage.setItem(IMPERSONATION_NOTICE_KEY, NOTICES[reason](info.target.name));
  } catch {
    /* no notice then */
  }
  useAuthStore.getState().setSession(session, { remember: info.admin.remember });
  navigation.go(reason === 'back' ? '/admin/users' : '/');
}

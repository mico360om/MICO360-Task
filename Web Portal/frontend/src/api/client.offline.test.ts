import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const lockMocks = vi.hoisted(() => ({ noteAccountGone: vi.fn(), offlineSignedOut: vi.fn(async (_userId: string, _reason: string) => {}) }));
vi.mock('../lib/offline/lock', async (orig) => ({ ...(await orig<typeof import('../lib/offline/lock')>()), ...lockMocks }));

import { refreshSession } from './client';
import { useAuthStore } from '../stores/auth-store';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
const user = { id: 'u1', email: 'a@x.test', username: 'ada', roles: [] as string[] };

beforeEach(() => {
  useAuthStore.getState().logout('remote');
  localStorage.clear();
  sessionStorage.clear();
  useAuthStore.getState().setSession({ user, accessToken: 'at1', refreshToken: 'rt1' }, { remember: true });
  lockMocks.noteAccountGone.mockClear();
  lockMocks.offlineSignedOut.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Task 14: an account disabled or removed (the refresh answer) drops its offline copy', () => {
  it.each([
    ['disabled (403 ACCOUNT_INACTIVE)', 403, 'ACCOUNT_INACTIVE'],
    ['removed (401 INVALID_CREDENTIALS)', 401, 'INVALID_CREDENTIALS'],
  ])('%s: signed out, and the copy is marked for dropping', async (_l, status, code) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code, message: 'x' } }, status)));
    expect(await refreshSession()).toBe(false);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(lockMocks.noteAccountGone).toHaveBeenCalledWith('u1');
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledWith('u1', 'expired');
    // marked before the sign-out reached the offline copy
    const goneAt = lockMocks.noteAccountGone.mock.invocationCallOrder[0]!;
    const expiredAt = lockMocks.offlineSignedOut.mock.invocationCallOrder[lockMocks.offlineSignedOut.mock.calls.findIndex((c) => c[1] === 'expired')]!;
    expect({ goneAt, expiredAt, gone: lockMocks.noteAccountGone.mock.calls, out: lockMocks.offlineSignedOut.mock.calls, before: goneAt < expiredAt }).toMatchObject({ before: true });
  });

  it('an expired refresh token (401 INVALID_REFRESH_TOKEN) only ends the session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'INVALID_REFRESH_TOKEN' } }, 401)));
    expect(await refreshSession()).toBe(false);
    expect(lockMocks.noteAccountGone).not.toHaveBeenCalled();
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledWith('u1', 'expired');
  });

  it('a sign-out on purpose tells the offline copy ("user")', () => {
    useAuthStore.getState().logout('user');
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledWith('u1', 'user');
  });
});

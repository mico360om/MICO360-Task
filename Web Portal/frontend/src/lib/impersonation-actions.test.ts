import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { navigation, returnToAdmin, startImpersonation } from './impersonation-actions';
import { readImpersonation, saveImpersonation, IMPERSONATION_NOTICE_KEY } from './impersonation';
import { useAuthStore } from '../stores/auth-store';

// Sign in as (12 Dec 2026): starting keeps the administrator's own refresh token aside and opens the page as the
// person; coming back ends the session at the server, renews the administrator's own and opens the page as them.
const admin = { id: 'admin1', email: 'amal@acme.test', username: 'amal', roles: ['ADMIN'] };
const salim = { id: 'salim', email: 'salim@acme.test', username: 'salim', roles: ['EMPLOYEE'] };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let calls: Array<{ url: string; body: Record<string, unknown> | null; auth: string | null }>;
const go = vi.fn();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  calls = [];
  go.mockClear();
  navigation.go = go;
  useAuthStore.getState().setSession({ user: admin, accessToken: 'admin-at', refreshToken: 'admin-rt' }, { remember: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ isAuthenticated: false, user: null, accessToken: null, refreshToken: null });
});

function stubFetch(answer: (url: string, body: Record<string, unknown> | null) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const headers = new Headers(init?.headers);
    calls.push({ url, body, auth: headers.get('Authorization') });
    return answer(url, body);
  }));
}

describe('starting', () => {
  it('sends the administrator’s own refresh token, keeps it aside and opens the page as the person', async () => {
    stubFetch((url) =>
      url.endsWith('/admin/users/salim/impersonate')
        ? json(200, { data: { user: salim, accessToken: 'p-at', refreshToken: 'p-rt', impersonation: { startedAt: '2026-12-12T08:00:00Z', endsAt: '2026-12-12T09:00:00Z', admin: { id: 'admin1', name: 'Amal Admin' }, target: { id: 'salim', name: 'Salim Contoso', username: 'salim' } } } })
        : json(404, {}),
    );
    await startImpersonation('salim');
    expect(calls[0]!.body).toEqual({ refreshToken: 'admin-rt', acceptChallenge: true });
    expect(calls[0]!.auth).toBe('Bearer admin-at');
    const s = useAuthStore.getState();
    expect(s.user?.id).toBe('salim');
    expect(s.refreshToken).toBe('p-rt');
    expect(readImpersonation()).toMatchObject({ target: { name: 'Salim Contoso' }, admin: { refreshToken: 'admin-rt', user: { id: 'admin1' } } });
    expect(go).toHaveBeenCalledWith('/');
  });

  it('a refusal leaves everything as it was', async () => {
    stubFetch(() => json(409, { error: { code: 'IMPERSONATION_NOT_OFFERED', message: 'Salim’s account isn’t active.' } }));
    await expect(startImpersonation('salim')).rejects.toMatchObject({ message: 'Salim’s account isn’t active.' });
    expect(useAuthStore.getState().user?.id).toBe('admin1');
    expect(readImpersonation()).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });
});

describe('coming back', () => {
  beforeEach(() => {
    saveImpersonation({
      target: { id: 'salim', name: 'Salim Contoso', username: 'salim' },
      admin: { name: 'Amal Admin', user: admin, refreshToken: 'admin-rt', remember: true },
      startedAt: '2026-12-12T08:00:00Z',
      endsAt: new Date(Date.now() + 600_000).toISOString(),
    });
    useAuthStore.getState().setSession({ user: salim, accessToken: 'p-at', refreshToken: 'p-rt' }, { remember: true });
  });

  it('ends the session as the person, then renews the administrator’s own (with a notice)', async () => {
    stubFetch((url, body) =>
      url.endsWith('/auth/impersonation/end')
        ? json(200, { data: { ok: true } })
        : url.endsWith('/auth/refresh') && body?.refreshToken === 'admin-rt'
          ? json(200, { data: { user: admin, accessToken: 'admin-at-2', refreshToken: 'admin-rt-2' } })
          : json(401, {}),
    );
    await returnToAdmin('back');
    expect(calls.map((c) => c.url.replace(/^.*\/api\/v1/, ''))).toEqual(['/auth/impersonation/end', '/auth/refresh']);
    expect(calls[0]!.body).toEqual({ refreshToken: 'p-rt', reason: 'back' });
    expect(useAuthStore.getState().user?.id).toBe('admin1');
    expect(useAuthStore.getState().refreshToken).toBe('admin-rt-2');
    expect(readImpersonation()).toBeNull();
    expect(sessionStorage.getItem(IMPERSONATION_NOTICE_KEY)).toBe('You’re back in your own account.');
    expect(go).toHaveBeenCalledWith('/admin/users');
  });

  it('the hour ran out: says so', async () => {
    stubFetch((url) => (url.endsWith('/auth/refresh') ? json(200, { data: { user: admin, accessToken: 'a2', refreshToken: 'r2' } }) : json(200, { data: { ok: true } })));
    await returnToAdmin('time-up');
    expect(sessionStorage.getItem(IMPERSONATION_NOTICE_KEY)).toBe('Your hour signed in as Salim Contoso has ended. You’re back in your own account.');
  });

  it('the administrator’s own session is over too: signed out (not caught again)', async () => {
    stubFetch(() => json(401, { error: { code: 'INVALID_REFRESH_TOKEN' } }));
    await returnToAdmin('back');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(readImpersonation()).toBeNull();
    expect(go).toHaveBeenCalledWith('/login');
  });
});

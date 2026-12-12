import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { ImpersonationBar, ImpersonationNotice } from './ImpersonationBar';
import { forgetImpersonation, saveImpersonation, IMPERSONATION_NOTICE_KEY } from '../../lib/impersonation';
import { useAuthStore } from '../../stores/auth-store';

const returnToAdmin = vi.fn(async (_reason: string) => {});
vi.mock('../../lib/impersonation-actions', () => ({ returnToAdmin: (r: string) => returnToAdmin(r) }));

// Sign in as (12 Dec 2026): the red bar on every page while an administrator is signed in as someone.
function signedInAsSalim(endsInMs: number) {
  useAuthStore.setState({ isAuthenticated: true, user: { id: 'salim', email: 's@acme.test', username: 'salim', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  saveImpersonation({
    target: { id: 'salim', name: 'Salim Contoso', username: 'salim' },
    admin: { name: 'Amal Admin', user: { id: 'admin1', email: 'a@acme.test', username: 'amal', roles: ['ADMIN'] }, refreshToken: 'admin-rt', remember: true },
    startedAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + endsInMs).toISOString(),
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  returnToAdmin.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  forgetImpersonation();
  useAuthStore.setState({ isAuthenticated: false, user: null, accessToken: null, refreshToken: null });
});

describe('the Sign in as bar', () => {
  it('is not there for a person’s own session', () => {
    useAuthStore.setState({ isAuthenticated: true });
    render(<ImpersonationBar />);
    expect(screen.queryByRole('region', { name: 'Signed in as someone else' })).toBeNull();
    expect(document.documentElement.hasAttribute('data-impersonating')).toBe(false);
  });

  it('says who, that everything is recorded and the time left — and moves the page down', () => {
    signedInAsSalim(52 * 60_000 + 30_000);
    render(<ImpersonationBar />);
    const bar = screen.getByRole('region', { name: 'Signed in as someone else' });
    expect(bar.textContent).toContain('You are signed in as Salim Contoso (@salim). Everything you do is recorded.');
    expect(bar.textContent).toContain('52 min left');
    expect(document.documentElement.hasAttribute('data-impersonating')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--impersonation-bar')).toMatch(/px$/);
  });

  it('“Back to my account” goes back', async () => {
    signedInAsSalim(30 * 60_000);
    render(<ImpersonationBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to my account' }));
    await vi.waitFor(() => expect(returnToAdmin).toHaveBeenCalledWith('back'));
    expect(screen.getByRole('button', { name: 'Going back…' })).toBeDisabled();
  });

  it('goes back by itself when the hour is up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
    signedInAsSalim(2_000);
    render(<ImpersonationBar />);
    expect(returnToAdmin).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(2_100);
    });
    vi.useRealTimers();
    await vi.waitFor(() => expect(returnToAdmin).toHaveBeenCalledWith('time-up'));
  });
});

describe('the notice after coming back', () => {
  it('is said once', () => {
    sessionStorage.setItem(IMPERSONATION_NOTICE_KEY, 'You’re back in your own account.');
    const { unmount } = render(<ImpersonationNotice />);
    expect(screen.getByRole('status').textContent).toContain('You’re back in your own account.');
    unmount();
    render(<ImpersonationNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mode = vi.hoisted(() => ({ value: 'tab' as 'tab' | 'installed' }));
vi.mock('./offline/mode', () => ({ offlineMode: () => mode.value, useOfflineMode: () => mode.value }));
// The offline database code can't be loaded.
vi.mock('./offline/db', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

import { useAuthStore } from '../stores/auth-store';
import { offlineUnsentCount, useSignOut } from './useSignOut';
import { SignOutWarning } from '../components/SignOutWarning';

function SignOutButton() {
  const { signOut, unsent, cancel } = useSignOut();
  return (
    <div>
      <button type="button" onClick={() => signOut()}>
        Sign out
      </button>
      {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} /> : null}
    </div>
  );
}

// Hardening: when the offline database can't be read, the count is unknown — never "nothing waiting".
describe('sign-out when the offline database code is missing', () => {
  it('offlineUnsentCount: unknown (null), not 0', async () => {
    expect(await offlineUnsentCount('u1')).toBeNull();
    expect(await offlineUnsentCount('u1', { list: () => Promise.reject(new Error('x')) })).toBeNull();
    // Known: still a number.
    expect(await offlineUnsentCount('u1', { list: async () => [] })).toBe(0);
  });

  it('asks first: "Some changes may not have been sent. Sign out anyway?"', async () => {
    useAuthStore.setState({ isAuthenticated: true, user: { id: 'u1', email: 'a@x.test', username: 'ada', roles: [] } } as never);
    const logout = vi.fn();
    useAuthStore.setState({ logout } as never);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Some changes may not have been sent. Sign out anyway?')).toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();
  });

  it('a known count keeps its exact words', () => {
    mode.value = 'installed';
    render(<SignOutWarning unsent={2} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText("2 changes haven't been sent. Sign out anyway?")).toBeInTheDocument();
    mode.value = 'tab';
  });
});

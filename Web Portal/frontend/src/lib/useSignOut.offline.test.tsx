import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mode = vi.hoisted(() => ({ value: 'installed' as 'tab' | 'installed' }));
vi.mock('./offline/mode', () => ({ offlineMode: () => mode.value, useOfflineMode: () => mode.value }));
const session = vi.hoisted(() => ({ items: [] as unknown[], userId: 'u1', gate: null as Promise<void> | null }));
vi.mock('./offline/sync', async (orig) => ({
  ...(await orig<typeof import('./offline/sync')>()),
  currentOfflineSession: () => ({
    userId: session.userId,
    outbox: {
      list: async () => {
        if (session.gate) await session.gate;
        return session.items;
      },
    },
  }),
}));
const lockMocks = vi.hoisted(() => ({ offlineSignedOut: vi.fn(async () => {}) }));
vi.mock('./offline/lock', async (orig) => ({ ...(await orig<typeof import('./offline/lock')>()), ...lockMocks }));

import { useAuthStore } from '../stores/auth-store';
import { useSignOut, offlineUnsentCount } from './useSignOut';
import { SignOutWarning } from '../components/SignOutWarning';
import { localStorageQueueStore } from './offline-queue';

function SignOutButton() {
  const { signOut, unsent, cancel } = useSignOut();
  return (
    <div>
      <button type="button" onClick={() => signOut()}>Sign out</button>
      {unsent ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} /> : null}
    </div>
  );
}

const user = { id: 'u1', email: 'a@x.test', username: 'ada', roles: [] as string[] };

describe('sign-out in the installed app (Task 14)', () => {
  beforeEach(() => {
    localStorage.clear();
    mode.value = 'installed';
    session.items = [];
    session.userId = 'u1';
    session.gate = null;
    lockMocks.offlineSignedOut.mockClear();
    useAuthStore.getState().setSession({ user, accessToken: 'a', refreshToken: 'r' }, { remember: true });
  });

  it('sign-out drops database and asks when unsent', async () => {
    session.items = [{ id: 'o1' }, { id: 'o2' }];
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("2 changes haven't been sent. Sign out anyway?");
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out anyway' }));
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledWith('u1', 'user');
  });

  it('counts the old localStorage queue too (what the Sync panel reads), and Cancel keeps the person signed in', async () => {
    session.items = [{ id: 'o1' }];
    localStorageQueueStore.write([{ id: 'q1', ownerId: 'u1', kind: 'task.create', payload: {}, queuedAt: 1 }]);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/^2 changes haven't been sent\. Sign out anyway\?/);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(lockMocks.offlineSignedOut).not.toHaveBeenCalled();
  });

  it('nothing waiting: signs out at once and the copy is dropped', async () => {
    render(<SignOutButton />);
    await act(async () => {
      screen.getByRole('button', { name: 'Sign out' }).click();
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledWith('u1', 'user');
  });

  it('one change: singular words', () => {
    render(<SignOutWarning unsent={1} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent("1 change hasn't been sent. Sign out anyway?");
  });

  it('offlineUnsentCount reads a closed session’s database for this person only', async () => {
    const store = { all: async () => [{ id: 'x' }, { id: 'y' }, { id: 'z' }] };
    const deps = { session: () => null, list: async () => ['u1'], openStore: async () => store as never };
    expect(await offlineUnsentCount('u1', deps)).toBe(3);
    expect(await offlineUnsentCount('u2', deps)).toBe(0);
    expect(await offlineUnsentCount('u1', { ...deps, session: () => ({ userId: 'u1', outbox: { list: async () => [1] } }) as never })).toBe(1);
  });

  it('M2: a late count never brings the warning back after Cancel', async () => {
    let release: () => void = () => {};
    session.gate = new Promise<void>((r) => (release = r));
    session.items = [{ id: 'o1' }];
    localStorageQueueStore.write([{ id: 'q1', ownerId: 'u1', kind: 'task.create', payload: {}, queuedAt: 1 }]);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('M2: a late count after "Sign out anyway" changes nothing (signed out once)', async () => {
    let release: () => void = () => {};
    session.gate = new Promise<void>((r) => (release = r));
    session.items = [{ id: 'o1' }];
    localStorageQueueStore.write([{ id: 'q1', ownerId: 'u1', kind: 'task.create', payload: {}, queuedAt: 1 }]);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out anyway' }));
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(lockMocks.offlineSignedOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

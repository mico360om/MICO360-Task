import { describe, it, expect, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { useAuthStore } from '../../stores/auth-store';
import { useOfflineLockStore } from '../../lib/offline/lock';

function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<p>Cached tasks: Pump check</p>} />
        </Route>
        <Route path="/login" element={<p>Sign in</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('the locked offline copy (Task 14)', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'a', refreshToken: 'r' });
    useOfflineLockStore.setState({ locked: false });
  });

  it('while locked the person sees the locked screen and nothing cached', () => {
    useOfflineLockStore.setState({ locked: true });
    renderAt();
    expect(screen.getByText('Your offline copy is locked — connect to the internet to keep working.')).toBeInTheDocument();
    expect(screen.queryByText(/Pump check/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('unlocked: the page as usual', () => {
    renderAt();
    expect(screen.getByText(/Pump check/)).toBeInTheDocument();
  });
});

describe('M4: the locked screen can sign out (with the same confirm)', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'a', refreshToken: 'r' });
    useOfflineLockStore.setState({ locked: true });
  });

  it('Sign out on the locked screen signs out when nothing is waiting', async () => {
    renderAt();
    await act(async () => {
      screen.getByRole('button', { name: 'Sign out' }).click();
    });
    // The offline database's count comes from code loaded on first use: wait for it (a busy test run can be slow).
    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(false));
    expect(await screen.findByText('Sign in')).toBeInTheDocument();
  });

  it('asks first when changes are waiting', async () => {
    localStorage.setItem('mico360.syncQueue', JSON.stringify([{ id: 'q1', ownerId: 'u1', kind: 'task.create', payload: {}, queuedAt: 1 }]));
    renderAt();
    await act(async () => {
      screen.getByRole('button', { name: 'Sign out' }).click();
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/1 change/);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    localStorage.removeItem('mico360.syncQueue');
  });
});

// Final review (I5, owner: "Keep inspections open"): inspections still open as in 1.35 while the copy is locked; with
// no copy at all the screen asks to connect once.
describe('locked or no copy: inspections stay open; the no-copy words', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'a', refreshToken: 'r' });
  });
  const at = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<p>Cached tasks: Pump check</p>} />
            <Route path="/inspections" element={<p>Inspections list</p>} />
            <Route path="/inspections/:id" element={<p>Inspection checklist</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

  it('locked: /inspections and an inspection open as before', () => {
    useOfflineLockStore.setState({ locked: true, noCopy: false });
    at('/inspections');
    expect(screen.getByText('Inspections list')).toBeInTheDocument();
    cleanup();
    at('/inspections/i1');
    expect(screen.getByText('Inspection checklist')).toBeInTheDocument();
  });

  it('no copy yet: "Connect to the internet once to get your offline copy", never "locked"', () => {
    useOfflineLockStore.setState({ locked: true, noCopy: true });
    at('/dashboard');
    expect(screen.getByText('Connect to the internet once to get your offline copy.')).toBeInTheDocument();
    expect(screen.queryByText(/locked/i)).toBeNull();
    expect(screen.queryByText(/Pump check/)).toBeNull();
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

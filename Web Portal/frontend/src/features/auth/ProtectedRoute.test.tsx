import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { ProtectedRoute, returnPathFrom } from './ProtectedRoute';
import { useAuthStore } from '../../stores/auth-store';

function LoginProbe() {
  const location = useLocation();
  return <div>Login page · return to {returnPathFrom(location.state)}</div>;
}

function renderAt(path = '/app') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/app" element={<div>Secret dashboard</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useAuthStore.getState().logout('remote');
  useAuthStore.setState({ endedBy: null, endedUserId: null });
});

describe('ProtectedRoute', () => {
  it('redirects unauthenticated users to /login', () => {
    renderAt('/app');
    expect(screen.getByText(/Login page/)).toBeInTheDocument();
    expect(screen.queryByText('Secret dashboard')).not.toBeInTheDocument();
  });

  it('renders protected content when authenticated', () => {
    useAuthStore.getState().setSession({
      user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] },
      accessToken: 'at',
      refreshToken: 'rt',
    });
    renderAt('/app');
    expect(screen.getByText('Secret dashboard')).toBeInTheDocument();
  });

  it('keeps the requested page (a deep link) as the return path through sign-in', () => {
    renderAt('/app?task=t9');
    expect(screen.getByText('Login page · return to /app?task=t9')).toBeInTheDocument();
  });

  it('forgets the page after an explicit log out', () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
    useAuthStore.getState().logout('user');
    renderAt('/app');
    expect(screen.getByText('Login page · return to /dashboard')).toBeInTheDocument();
  });
});

describe('returnPathFrom', () => {
  it('only honours same-app paths', () => {
    expect(returnPathFrom({ from: { pathname: '/projects/p1', search: '?task=t1', hash: '' } })).toBe('/projects/p1?task=t1');
    expect(returnPathFrom({ from: { pathname: '//evil.example', search: '', hash: '' } })).toBe('/dashboard');
    expect(returnPathFrom({ from: { pathname: '/login', search: '', hash: '' } })).toBe('/dashboard');
    expect(returnPathFrom(null)).toBe('/dashboard');
  });
});

describe('1.34.1 (review 7 Dec 2026, row 30): a shared PC', () => {
  function LoginAs({ userId }: { userId: string }) {
    const location = useLocation();
    return <div>Login page · return to {returnPathFrom(location.state, userId)}</div>;
  }
  function renderLoginAs(userId: string, path = '/app?q=salary') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginAs userId={userId} />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/app" element={<div>Secret dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  }

  it('the next person to sign in after a session ran out starts on the dashboard, not on the last person’s page', () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
    useAuthStore.getState().logout('expired');
    renderLoginAs('u2');
    expect(screen.getByText('Login page · return to /dashboard')).toBeInTheDocument();
  });

  it('the same person signing back in returns to their page', () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
    useAuthStore.getState().logout('expired');
    renderLoginAs('u1');
    expect(screen.getByText('Login page · return to /app?q=salary')).toBeInTheDocument();
  });

  it('a deep link opened while nobody was signed in still works for whoever signs in', () => {
    renderLoginAs('u2', '/app?task=t9');
    expect(screen.getByText('Login page · return to /app?task=t9')).toBeInTheDocument();
  });
});

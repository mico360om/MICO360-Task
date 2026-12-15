import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from './SettingsPage';
import { useAuthStore } from '../stores/auth-store';

// 1.22: the Notifications page's "Notification settings" link goes to /settings#notifications —
// My settings v2: it opens the Notifications category (its card first, at the top).
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'ada@x.co', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => json({ data: String(url).includes('/notifications/preferences') ? { muted: [] } : [] })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

function renderAt(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>
        <SettingsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Settings → Notifications from a link', () => {
  it('#notifications opens the Notifications category with its card', async () => {
    renderAt('/settings#notifications');
    expect(screen.getByRole('heading', { level: 2, name: 'Notifications' })).toBeInTheDocument();
    const card = screen.getByRole('heading', { name: 'What reaches you' }).closest('section')!;
    expect(card).toHaveAttribute('id', 'notifications');
  });

  it('#calendar-feed opens Calendar & time and brings that card into view', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    }) as never;
    renderAt('/settings#calendar-feed');
    await waitFor(() => expect(scrolled.some((el) => el.getAttribute('data-setting') === 'calendar-feed')).toBe(true), { timeout: 2000 });
  });

  it('without it, the page opens at the top', async () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy as never;
    renderAt('/settings');
    await screen.findByRole('heading', { level: 2, name: 'Profile' });
    await new Promise((r) => setTimeout(r, 400));
    expect(spy).not.toHaveBeenCalled();
  });
});

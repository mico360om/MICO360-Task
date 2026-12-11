import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccountSettings } from './AccountSettings';
import { useAuthStore } from '../../stores/auth-store';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
let puts: Array<{ url: string; value: unknown }> = [];
let stored: Record<string, unknown> = {};

function signIn(roles: string[]) {
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles }, accessToken: 'at', refreshToken: 'rt' });
}

beforeEach(() => {
  puts = [];
  stored = {};
  signIn(['ADMIN']);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PUT') {
        const { value } = JSON.parse(String(init.body)) as { value: unknown };
        const key = decodeURIComponent(u.split('/system-settings/')[1]!);
        puts.push({ url: u, value });
        stored[key] = value;
        return json({ data: { key, value } });
      }
      return json({ data: Object.entries(stored).map(([key, value]) => ({ key, value })) });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AccountSettings />
    </QueryClientProvider>,
  );
}

describe('System Settings → Installed app (Task 14)', () => {
  it('shows the switch (on by default) and the limit (7 days by default) in the brief’s words', async () => {
    renderIt();
    expect(screen.getByRole('heading', { name: 'Installed app' })).toBeInTheDocument();
    const sw = await screen.findByRole('switch', { name: 'Allow offline use in the installed app' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toHaveAttribute('aria-checked', 'true');
    const limit = screen.getByRole('combobox', { name: 'Offline copy may be used for' });
    expect(limit).toHaveValue('7');
    expect([...(limit as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['1 day', '7 days', '14 days', '30 days', 'No limit']);
  });

  it('an administrator turns it off and picks No limit (saved as offline.enabled / offline.maxDays = 0)', async () => {
    renderIt();
    const sw = await screen.findByRole('switch', { name: 'Allow offline use in the installed app' });
    await waitFor(() => expect(sw).toBeEnabled());
    await userEvent.click(sw);
    await waitFor(() => expect(puts).toContainEqual({ url: expect.stringContaining('/system-settings/offline.enabled'), value: false }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Allow offline use in the installed app' })).toHaveAttribute('aria-checked', 'false'));
    const limit = screen.getByRole('combobox', { name: 'Offline copy may be used for' });
    await waitFor(() => expect(limit).toBeEnabled());
    await userEvent.selectOptions(limit, 'No limit');
    await waitFor(() => expect(puts).toContainEqual({ url: expect.stringContaining('/system-settings/offline.maxDays'), value: 0 }));
  });

  it('only administrators can change it', async () => {
    signIn(['MANAGER']);
    stored = { 'offline.enabled': true, 'offline.maxDays': 14 };
    renderIt();
    const sw = await screen.findByRole('switch', { name: 'Allow offline use in the installed app' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Offline copy may be used for' })).toHaveValue('14'));
    expect(sw).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Offline copy may be used for' })).toBeDisabled();
  });
});

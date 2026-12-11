import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { ProfileMenu } from './ProfileMenu';
import { useAuthStore } from '../stores/auth-store';
import { useSyncPanel } from './offline/sync-panel-store';

function show() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200, headers: { 'content-type': 'application/json' } })));
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] } as never, accessToken: 'a1', refreshToken: 'r1' });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ProfileMenu />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  useSyncPanel.setState({ open: false });
});
afterEach(() => {
  env.mode = 'tab';
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

describe('the account menu’s Sync item (Task 15)', () => {
  it('the installed app: “Sync” opens the Sync panel and closes the menu', async () => {
    env.mode = 'installed';
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sync' }));
    expect(useSyncPanel.getState().open).toBe(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('a normal tab: no Sync item (unchanged)', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Sync' })).not.toBeInTheDocument();
  });
});

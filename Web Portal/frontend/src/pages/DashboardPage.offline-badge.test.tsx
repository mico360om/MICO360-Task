import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, render, screen } from '@testing-library/react';
const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { DashboardPage } from './DashboardPage';
import { useAuthStore } from '../stores/auth-store';
import { resetOfflineSyncState, useOfflineSyncState } from '../lib/offline/sync-state';

// Offline app (12 Dec 2026): the Dashboard's "Offline ready" badge, beside the greeting, in the installed app only.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function device(installed: boolean): void {
  env.mode = installed ? 'installed' : 'tab';
}

beforeEach(() => {
  resetOfflineSyncState();
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async () => json({ data: [] })));
  useOfflineSyncState.setState({ lastSyncAt: new Date().toISOString() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetOfflineSyncState();
  useAuthStore.getState().logout();
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the Dashboard’s "Offline ready" badge', () => {
  it('the installed app: shown in the welcome band, after the greeting', async () => {
    device(true);
    renderPage();
    const b = await screen.findByRole('button', { name: /^Offline ready · synced/ });
    const welcome = screen.getByRole('heading', { level: 1 });
    expect(welcome.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a normal browser tab: nothing', async () => {
    device(false);
    renderPage();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(document.querySelector('[data-offline-ready]')).toBeNull();
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

// Offline app, fix round 2 (minors): the search's Move command says Needs internet; opening a notification offline
// doesn't try to mark it read (so no "Needs internet" notice on a plain link tap).
const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { GlobalSearch } from '../GlobalSearch';
import { useOpenNotification } from '../../lib/notification-links';
import { createAppQueryClient } from '../../lib/query-client';
import { NeedsInternetNotice } from './NeedsInternetNotice';
import type { ApiNotification } from '../../api/notifications';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const installedOffline = () => {
  env.mode = 'installed';
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
};

describe('fix round 2', () => {
  it('the search’s “move MICO-7 to Review” command says Needs internet offline and doesn’t run', async () => {
    installedOffline();
    const fetchMock = vi.fn(async () => json({ data: { tasks: [], projects: [], users: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <MemoryRouter>
          <GlobalSearch debounceMs={0} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.type(screen.getByRole('searchbox', { name: /search/i }), 'move MICO-7 to Review');
    const command = await screen.findByText('Move MICO-7 to Review');
    expect(command.closest('button')!).toHaveTextContent('Needs internet');
  });

  it('opening an unread notification offline doesn’t try to mark it read (no notice on a link tap)', async () => {
    installedOffline();
    const fetchMock = vi.fn(async () => json({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    let open: ((n: ApiNotification) => void) | null = null;
    function Opener() {
      open = useOpenNotification().open;
      return null;
    }
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <MemoryRouter>
          <Opener />
          <NeedsInternetNotice />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await act(async () => open!({ id: 'n1', type: 'TASK_ASSIGNED', title: 'x', body: null, readAt: null, createdAt: '2026-12-11T06:00:00Z', data: {} } as unknown as ApiNotification));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByText('Needs internet — this works when you’re back online.')).not.toBeInTheDocument();
  });
});

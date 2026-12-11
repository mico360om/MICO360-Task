import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { CalendarPage } from './CalendarPage';
import { useAuthStore } from '../stores/auth-store';
import type { ApiTask } from '../api/tasks';
import { memoryOfflineStore } from '../lib/offline/db';
import { createOutbox, type Outbox } from '../lib/offline/outbox';
import { createAppQueryClient } from '../lib/query-client';
import { applyOfflineDefaults } from '../lib/offline/persist';

// Offline app (Task 15, ruling 4): the installed app offline shows the calendar from the synced copy.
const offlineEnv = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => offlineEnv.mode, useOfflineMode: () => offlineEnv.mode }));
vi.mock('../lib/offline/sync', () => ({ currentOfflineSession: () => offlineEnv.session }));

const task = (over: Partial<ApiTask>): ApiTask =>
  ({ id: 't1', key: 'MICO-1', title: 'Pour the slab', description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: '2026-10-14T00:00:00.000Z', progress: 0, completedAt: null, createdAt: '', updatedAt: '', assignees: [{ id: 'me', name: 'Mo Me' }], ...over }) as ApiTask;

let qc: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T08:00:00.000Z'));
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  qc = createAppQueryClient();
  applyOfflineDefaults(qc);
  // What the background sync wrote (the snapshot's calendar window, the lists).
  qc.setQueryData(['calendar'], { from: '2026-09-26', to: '2027-01-04', timeZone: 'Asia/Muscat', tasks: [task({})], occurrences: [], series: [], checklistItems: [] });
  qc.setQueryData(['projects'], [{ id: 'p1', code: 'MICO', name: 'MICO360 Platform', status: 'ACTIVE', color: '#8B1E1E', clientName: null }]);
  qc.setQueryData(['tasks', 'all'], [task({})]);
  qc.setQueryData(['meetings', 'all'], []);
  offlineEnv.mode = 'installed';
  offlineEnv.session = { userId: 'me', outbox: createOutbox(memoryOfflineStore(), async () => ({ status: 0, network: true, body: null, headers: {} }), { locks: null }), qc };
});
afterEach(() => {
  offlineEnv.mode = 'tab';
  offlineEnv.session = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  qc.clear();
});

describe('the calendar offline in the installed app (Task 15)', () => {
  it('shows the synced tasks on their days — no endless skeleton, no “Couldn’t load the calendar”', async () => {
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/calendar']}>
          <CalendarPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText(/Pour the slab/, {}, { timeout: 4000 })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Couldn.t load the calendar/)).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading the calendar' })).not.toBeInTheDocument();
  });
  it('follow-up: an offline reload before the sync session is attached still shows the calendar from the page’s own cache', async () => {
    offlineEnv.session = null;
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/calendar']}>
          <CalendarPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText(/Pour the slab/, {}, { timeout: 4000 })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Couldn.t load the calendar/)).not.toBeInTheDocument();
  });
});

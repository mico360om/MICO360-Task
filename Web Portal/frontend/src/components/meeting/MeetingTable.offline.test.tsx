import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../../stores/auth-store';
import type { ActionItem } from '../../api/meetings';
import { memoryOfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox } from '../../lib/offline/outbox';

// Offline app (Task 12): the meeting's Table view and My Action Items change an item's status without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));

import { MeetingTable } from './MeetingTable';
import { MyActionItemsPage } from '../../pages/MyActionItemsPage';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const item = (id: string, description: string, patch: Partial<ActionItem> = {}): ActionItem => ({
  id, meetingId: 'm1', agendaItemId: null, sourceNoteId: null, projectId: null, description, assigneeId: 'u1',
  priority: 'NORMAL', status: 'OPEN', dueDate: null, progress: 0, completedAt: null, taskId: null, createdById: 'u1', createdAt: '', updatedAt: '', overdue: false, version: 2, ...patch,
});
const DIRECTORY = [{ id: 'u1', username: 'aisha', firstName: 'Aisha', lastName: 'Khan', avatarUrl: null }];

let writes: Array<{ method: string; url: string; body?: unknown }>;
let qc: QueryClient;
let outbox: Outbox;

beforeEach(() => {
  localStorage.clear();
  writes = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@acme.test', username: 'aisha', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      if (method !== 'GET') writes.push({ method, url: u, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (navigator.onLine === false) throw new TypeError('Failed to fetch');
      if (u.endsWith('/config')) return json({ data: { timeZone: 'UTC', productName: 'x', companyName: 'y', serverTime: new Date().toISOString() } });
      if (u.endsWith('/meetings/m1/action-items') || u.includes('/me/action-items')) return json({ data: [item('i1', 'Order rebar')] });
      if (method === 'PATCH') return json({ data: item('i1', 'Order rebar', { status: 'PENDING' }) });
      return json({ data: [] });
    }),
  );
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { networkMode: 'always' } } });
  outbox = createOutbox(memoryOfflineStore(), vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'u1', outbox, qc };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.session = null;
});

function show(ui: React.ReactElement) {
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/meetings/m1']}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

describe('Table view offline (installed app)', () => {
  it('a status picked offline stays picked and waits, with the version and status seen', async () => {
    const user = userEvent.setup();
    show(<MeetingTable meetingId="m1" directory={DIRECTORY} canEdit pollMs={false} timeZone="UTC" />);
    await screen.findByRole('button', { name: 'Status of Order rebar: Open' });
    offline();
    await user.click(screen.getByRole('button', { name: 'Status of Order rebar: Open' }));
    await user.click(screen.getByRole('option', { name: 'Pending' }));
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect((await outbox.list())[0]).toMatchObject({ kind: 'actionItem.update', target: { id: 'i1' }, payload: { meetingId: 'm1', status: 'PENDING', baseVersion: 2 }, base: { status: 'OPEN' } });
    expect(writes).toEqual([]);
    expect(await screen.findByRole('button', { name: 'Status of Order rebar: Pending' })).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t/)).toBeNull();
  });

  it('online: the request as today', async () => {
    const user = userEvent.setup();
    show(<MeetingTable meetingId="m1" directory={DIRECTORY} canEdit pollMs={false} timeZone="UTC" />);
    await user.click(await screen.findByRole('button', { name: 'Status of Order rebar: Open' }));
    await user.click(screen.getByRole('option', { name: 'Pending' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ status: 'PENDING' });
    expect(await outbox.list()).toEqual([]);
  });
});

describe('My Action Items offline (installed app)', () => {
  it('a status picked offline waits, shown at once and marked "Waiting to send"', async () => {
    const user = userEvent.setup();
    show(<MyActionItemsPage />);
    const row = (await screen.findByText('Order rebar')).closest('li')!;
    offline();
    await user.selectOptions(within(row).getByRole('combobox', { name: 'Status for Order rebar' }), 'COMPLETED');
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect((await outbox.list())[0]).toMatchObject({ kind: 'actionItem.update', payload: { meetingId: 'm1', status: 'COMPLETED', baseVersion: 2 }, base: { status: 'OPEN' } });
    expect(writes).toEqual([]);
    const again = (await screen.findByText('Order rebar')).closest('li')!;
    expect(within(again).getByText('Waiting to send')).toBeInTheDocument();
    expect(within(again).getByRole('combobox', { name: 'Status for Order rebar' })).toHaveValue('COMPLETED');
  });

  it('a normal tab offline never queues: the change fails as today', async () => {
    env.mode = 'tab';
    const user = userEvent.setup();
    show(<MyActionItemsPage />);
    const row = (await screen.findByText('Order rebar')).closest('li')!;
    offline();
    await user.selectOptions(within(row).getByRole('combobox', { name: 'Status for Order rebar' }), 'COMPLETED');
    expect(await screen.findByText(/Couldn’t change the status/)).toBeInTheDocument();
    expect(await outbox.list()).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../../stores/auth-store';
import { memoryOfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox } from '../../lib/offline/outbox';

// Offline app (Task 12): action items added and changed in the installed app without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));

import { ActionItemsSection } from './ActionItemsSection';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ITEM = {
  id: 'ai1', meetingId: 'm1', agendaItemId: null, sourceNoteId: null, projectId: null, description: 'Book the crane', assigneeId: 'u1',
  priority: 'LOW', status: 'OPEN', dueDate: null, progress: 0, completedAt: null, taskId: null, createdById: 'u1', createdAt: '', updatedAt: '', overdue: false, version: 6,
};
let writes: Array<{ method: string; url: string; body?: unknown; clientId?: string }>;
let connected: boolean;
let qc: QueryClient;
let outbox: Outbox;

beforeEach(() => {
  writes = [];
  connected = true;
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@acme.test', username: 'aisha', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const clientId = (init?.headers as Record<string, string> | undefined)?.['X-Client-Id'];
      if (method !== 'GET') writes.push({ method, url: u, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}), ...(clientId ? { clientId } : {}) });
      if (!connected) throw new TypeError('Failed to fetch');
      if (u.endsWith('/meetings/m1/action-items') && method === 'GET') return json({ data: [ITEM] });
      if (u.endsWith('/meetings/m1/action-items') && method === 'POST') return json({ data: { ...ITEM, id: 'ai2' } }, 201);
      if (u.includes('/action-items/') && method === 'PATCH') return json({ data: ITEM });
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

async function open(offline: boolean) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ActionItemsSection meetingId="m1" directory={[{ id: 'u1', username: 'aisha', firstName: 'Aisha', lastName: 'Khan', avatarUrl: null }]} canEdit pollMs={false} timeZone="Asia/Muscat" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByText('Book the crane');
  if (offline) {
    connected = false;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  }
  writes = [];
}

async function completeIt() {
  const row = (await screen.findByText('Book the crane')).closest('li')!;
  await userEvent.click(within(row).getByRole('button', { name: /^Status for/ }));
  await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Completed' }));
}

describe('ActionItemsSection offline (installed app)', () => {
  it('a status changed offline waits, with the version and status seen; shown at once', async () => {
    await open(true);
    await completeIt();
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect((await outbox.list())[0]).toMatchObject({ kind: 'actionItem.update', target: { id: 'ai1' }, payload: { meetingId: 'm1', status: 'COMPLETED', baseVersion: 6 }, base: { status: 'OPEN' } });
    expect(writes).toEqual([]);
    const row = (await screen.findByText('Book the crane')).closest('li')!;
    expect(within(row).getByRole('button', { name: 'Status for Book the crane: Completed' })).toBeInTheDocument();
    expect(within(row).getByText('Waiting to send')).toBeInTheDocument();
  });

  it('a new item made offline keeps its client id and shows "Waiting to send"; the form is cleared', async () => {
    await open(true);
    await userEvent.type(screen.getByRole('textbox', { name: 'New action item' }), 'Order rebar{Enter}');
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    const [item] = await outbox.list();
    expect(item).toMatchObject({ kind: 'actionItem.add', target: { type: 'meeting', id: 'm1' }, payload: { description: 'Order rebar', priority: 'NORMAL' } });
    expect(item!.clientId).toMatch(/^c[0-9a-f]{32}$/);
    expect(writes).toEqual([]);
    const row = (await screen.findByText('Order rebar')).closest('li')!;
    expect(within(row).getByText('Waiting to send')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'New action item' })).toHaveValue('');
  });

  it('online: the requests as today (no base, no version), nothing kept; a new item carries its client id', async () => {
    await open(false);
    await completeIt();
    await waitFor(() => expect(writes.some((w) => w.method === 'PATCH')).toBe(true));
    expect(writes.find((w) => w.method === 'PATCH')!.body).toEqual({ status: 'COMPLETED' });
    await userEvent.type(screen.getByRole('textbox', { name: 'New action item' }), 'Order rebar{Enter}');
    await waitFor(() => expect(writes.some((w) => w.method === 'POST')).toBe(true));
    const post = writes.find((w) => w.method === 'POST')!;
    expect(post.body).toEqual({ description: 'Order rebar', assigneeId: null, dueDate: null, priority: 'NORMAL' });
    expect(post.clientId).toMatch(/^c[0-9a-f]{32}$/);
    expect(await outbox.list()).toEqual([]);
  });

  it('a normal tab offline never queues: the change fails as today', async () => {
    env.mode = 'tab';
    await open(true);
    await completeIt();
    expect(await screen.findByText(/Couldn’t save the change to the action item/)).toBeInTheDocument();
    expect(await outbox.list()).toEqual([]);
  });
});

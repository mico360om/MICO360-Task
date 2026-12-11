import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../stores/auth-store';
import { memoryOfflineStore } from '../lib/offline/db';
import { createOutbox, type Outbox } from '../lib/offline/outbox';
import { act } from 'react';
import { forgetCreatedIds, noteCreatedId } from '../lib/offline/created-ids';

// Offline app (Task 11): the task panel's changes in the installed app, without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));
vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }) }));

import { TaskDrawerContainer } from './TaskDrawerContainer';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TASK = { id: 't1', key: 'ACME-1', title: 'Prepare report', description: 'Do it', projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' };

let writes: Array<{ method: string; url: string; clientId?: string }>;
let connected: boolean;
let qc: QueryClient;
let outbox: Outbox;

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@acme.test', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  writes = [];
  connected = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const clientId = (init?.headers as Record<string, string> | undefined)?.['X-Client-Id'];
      if (method !== 'GET') writes.push({ method, url: u, ...(clientId ? { clientId } : {}) });
      if (!connected) throw new TypeError('Failed to fetch');
      if (u.includes('/members')) return json({ data: [{ id: 'u1', username: 'ada', email: '', firstName: 'Ada', lastName: 'L', role: 'MEMBER' }] });
      if (u.includes('/checklist')) return json({ data: { items: [{ id: 'i1', taskId: 't1', text: 'Verify quotation', done: false, position: 0 }], progress: 0 } });
      if (u.includes('/comments')) return json({ data: [] });
      if (u.includes('/attachments')) return json({ data: [] });
      if (u.includes('/dependencies')) return json({ data: { blockedBy: [], blocks: [] } });
      if (u.includes('/assignees')) return json({ data: [] });
      if (u.endsWith('/users') || u.includes('/directory')) return json({ data: [{ id: 'u1', username: 'ada', firstName: 'Ada', lastName: 'L' }] });
      if (u.includes('/tasks?')) return json({ data: [TASK] });
      if (u.endsWith('/tasks/t1')) return json({ data: TASK });
      return json({ data: [] });
    }),
  );
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { networkMode: 'always' } } });
  outbox = createOutbox(memoryOfflineStore(), vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'u1', outbox, qc };
});
afterEach(() => vi.restoreAllMocks());

async function openThenLoseConnection() {
  render(
    <QueryClientProvider client={qc}>
      <TaskDrawerContainer taskId="t1" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText('Prepare report')).toBeInTheDocument());
  await screen.findByText('Verify quotation');
  connected = false;
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  writes = [];
}

async function renameTitle(to: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Edit title' }));
  const box = screen.getByRole('textbox', { name: 'Title' });
  await userEvent.clear(box);
  await userEvent.type(box, `${to}{Enter}`);
}

describe('TaskDrawerContainer offline (installed app)', () => {
  it('a title edit is shown at once, marked "Waiting to send", and kept with the title as it was seen', async () => {
    await openThenLoseConnection();
    await renameTitle('Reworked report');
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    const [item] = await outbox.list();
    expect(item).toMatchObject({ kind: 'task.update', target: { id: 't1' }, payload: { title: 'Reworked report' }, base: { title: 'Prepare report' } });
    expect(writes).toEqual([]);
    expect(await screen.findByText('Reworked report')).toBeInTheDocument();
    expect(screen.getByText('Waiting to send', { selector: 'span' }).closest('[data-offline-waiting]')).not.toBeNull();
  });

  it('a comment shows in the list as mine, "Waiting to send"; a tick is kept with what it was', async () => {
    await openThenLoseConnection();
    await userEvent.type(screen.getByPlaceholderText(/write a comment/i), 'Checked the figures');
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(async () => expect((await outbox.list()).map((i) => i.kind)).toEqual(['comment.add']));
    const comment = (await screen.findAllByText('Checked the figures')).at(-1)!.closest('li')!;
    expect(within(comment).getByText('Waiting to send')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Verify quotation' }));
    await waitFor(async () => expect((await outbox.list()).map((i) => i.kind)).toEqual(['comment.add', 'checklist.update']));
    expect((await outbox.list())[1]).toMatchObject({ target: { id: 'i1' }, payload: { taskId: 't1', done: true }, base: { done: false } });
    expect(screen.getByRole('checkbox', { name: 'Verify quotation' })).toBeChecked();
    expect(writes).toEqual([]);
  });

  it('a comment or checklist item whose answer was lost: the try and the kept copy carry one X-Client-Id (never two)', async () => {
    await openThenLoseConnection();
    // The browser thinks it is online; the request is cut on the way.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    await userEvent.type(screen.getByPlaceholderText(/write a comment/i), 'Checked the figures');
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(async () => expect((await outbox.list()).map((i) => i.kind)).toEqual(['comment.add']));
    const [comment] = await outbox.list();
    expect(writes).toEqual([{ method: 'POST', url: expect.stringContaining('/tasks/t1/comments'), clientId: comment!.clientId }]);
  });

  it('a task made offline, open under its client id, moves to its real id once sent (no “not found”)', async () => {
    forgetCreatedIds();
    qc.setQueryData(['task', 'cl-new'], { ...TASK, id: 'cl-new', title: 'Made offline', offlinePending: true });
    render(
      <QueryClientProvider client={qc}>
        <TaskDrawerContainer taskId="cl-new" onClose={() => {}} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Made offline')).toBeInTheDocument();
    act(() => noteCreatedId('cl-new', 't1'));
    expect(await screen.findByText('Prepare report')).toBeInTheDocument();
    expect(screen.queryByText(/not found|couldn’t open/i)).not.toBeInTheDocument();
    forgetCreatedIds();
  });

  it('a normal tab never keeps it: the request is made and fails as today', async () => {
    env.mode = 'tab';
    await openThenLoseConnection();
    await renameTitle('Reworked report');
    await waitFor(() => expect(writes.some((w) => w.method === 'PUT' && w.url.endsWith('/tasks/t1'))).toBe(true));
    expect(await outbox.list()).toEqual([]);
  });

  it('online: the panel saves as before (nothing kept)', async () => {
    render(
      <QueryClientProvider client={qc}>
        <TaskDrawerContainer taskId="t1" onClose={() => {}} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('Prepare report')).toBeInTheDocument());
    await renameTitle('Reworked report');
    await waitFor(() => expect(writes.some((w) => w.method === 'PUT' && w.url.endsWith('/tasks/t1'))).toBe(true));
    expect(await outbox.list()).toEqual([]);
  });
});

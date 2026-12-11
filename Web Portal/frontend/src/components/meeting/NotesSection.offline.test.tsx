import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../../stores/auth-store';
import { memoryOfflineStore, type OfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox } from '../../lib/offline/outbox';
import { reapplyPending } from '../../lib/offline/optimistic';

// Offline app (Task 12): live notes written and edited in the installed app without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));

import { NotesSection } from './NotesSection';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const note = (over: Record<string, unknown>) => ({
  id: 'n1', meetingId: 'm1', agendaItemId: null, authorId: 'me', type: 'DISCUSSION', body: '<p>Pour on Monday</p>', bodyFormat: 'RICH', highlighted: false,
  taskId: null, actionItemId: null, decisionId: null, createdAt: '2026-12-11T06:00:00.000Z', editedAt: null, version: 3, ...over,
});

let serverNotes: unknown[];
let writes: Array<{ method: string; url: string; body?: unknown; clientId?: string }>;
let connected: boolean;
let store: OfflineStore;

function session(qc: QueryClient) {
  const outbox = createOutbox(store, vi.fn(), { locks: null });
  env.session = { userId: 'me', outbox, qc };
  return outbox;
}

beforeEach(() => {
  serverNotes = [note({})];
  writes = [];
  connected = true;
  store = memoryOfflineStore();
  env.mode = 'installed';
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@acme.test', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const clientId = (init?.headers as Record<string, string> | undefined)?.['X-Client-Id'];
      if (method !== 'GET') writes.push({ method, url: u, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}), ...(clientId ? { clientId } : {}) });
      if (!connected) throw new TypeError('Failed to fetch');
      if (u.endsWith('/meetings/m1/notes') && method === 'GET') return json({ data: serverNotes });
      if (u.endsWith('/meetings/m1/notes') && method === 'POST') return json({ data: note({ id: 'n-new', ...(JSON.parse(String(init?.body)) as object) }) }, 201);
      const patch = /\/meetings\/m1\/notes\/([^/]+)$/.exec(u);
      if (patch && method === 'PATCH') return json({ data: { ...note({ id: patch[1] }), ...(JSON.parse(String(init?.body)) as object) } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.session = null;
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

function renderSection(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <NotesSection meetingId="m1" meetingProjectId={null} directory={[]} canEdit pollMs={false} timeZone="Asia/Muscat" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const newQc = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { networkMode: 'always' } } });

async function openThenLoseConnection(qc: QueryClient) {
  const view = renderSection(qc);
  await screen.findByText('Pour on Monday');
  connected = false;
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  writes = [];
  return view;
}

describe('NotesSection offline (installed app)', () => {
  it('note typed offline shows Waiting and survives reload (persisted outbox)', async () => {
    const qc = newQc();
    const outbox = session(qc);
    const view = await openThenLoseConnection(qc);
    await userEvent.type(screen.getByRole('textbox', { name: 'New note' }), 'Fence moved to gate 3');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect(writes).toEqual([]);
    const row = (await screen.findByText('Fence moved to gate 3')).closest('li')!;
    expect(within(row).getByText('Waiting to send')).toHaveAttribute('data-offline-waiting');
    // The composer is cleared: the note is kept on this device.
    expect(screen.getByRole('textbox', { name: 'New note' })).toHaveTextContent('');
    view.unmount();

    // Reload: a fresh page and copy (the server's list, without the note), the outbox read back from the device.
    const reloaded = newQc();
    const reopened = session(reloaded);
    reloaded.setQueryData(['meeting', 'm1', 'notes'], serverNotes);
    const [item] = await reopened.list();
    expect(item).toMatchObject({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, payload: { format: 'RICH', type: 'DISCUSSION' } });
    expect(String((item!.payload as { body: string }).body)).toContain('Fence moved to gate 3');
    reapplyPending(reloaded, await reopened.list(), { meId: 'me' });
    renderSection(reloaded);
    const again = (await screen.findByText('Fence moved to gate 3')).closest('li')!;
    expect(within(again).getByText('Waiting to send')).toBeInTheDocument();
  });

  it('note edit carries baseVersion: the version seen when the editor opened, kept with the words as seen', async () => {
    const qc = newQc();
    const outbox = session(qc);
    await openThenLoseConnection(qc);
    await userEvent.click(within(screen.getByText('Pour on Monday').closest('li')!).getByRole('button', { name: 'Edit note' }));
    // A colleague's save reaches the copy while the editor is open: the base stays what the editor opened with.
    qc.setQueryData(['meeting', 'm1', 'notes'], [note({ body: '<p>Pour on Tuesday</p>', version: 4 })]);
    const box = screen.getByRole('textbox', { name: 'Edit note' });
    await userEvent.click(box);
    await userEvent.type(box, ' at 7 am');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    const [item] = await outbox.list();
    expect(item).toMatchObject({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', format: 'RICH', baseVersion: 3 }, base: { body: '<p>Pour on Monday</p>', format: 'RICH' } });
    expect(String((item!.payload as { body: string }).body)).toContain('at 7 am');
    expect(writes).toEqual([]);
    const row = (await screen.findByText(/at 7 am/)).closest('li')!;
    expect(within(row).getByText('Waiting to send')).toBeInTheDocument();

    // Saved again before it is sent: still one change, its first base and key.
    await userEvent.click(within(row).getByRole('button', { name: 'Edit note' }));
    const box2 = screen.getByRole('textbox', { name: 'Edit note' });
    await userEvent.click(box2);
    await userEvent.type(box2, ' sharp');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(String(((await outbox.list())[0]!.payload as { body: string }).body)).toContain('sharp'));
    const list = await outbox.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ idempotencyKey: item!.idempotencyKey, payload: { baseVersion: 3 }, base: { body: '<p>Pour on Monday</p>' } });
  });

  it('a key point marked offline waits too', async () => {
    const qc = newQc();
    const outbox = session(qc);
    await openThenLoseConnection(qc);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as key point' }));
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect((await outbox.list())[0]).toMatchObject({ kind: 'note.edit', payload: { meetingId: 'm1', highlighted: true, baseVersion: 3 }, base: { highlighted: false } });
    expect(await screen.findByRole('button', { name: 'Unmark key point' })).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it('online (installed app): the requests as today — the new note with its client id, no base or version sent', async () => {
    const qc = newQc();
    const outbox = session(qc);
    renderSection(qc);
    await screen.findByText('Pour on Monday');
    await userEvent.type(screen.getByRole('textbox', { name: 'New note' }), 'Online note');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(writes.some((w) => w.method === 'POST')).toBe(true));
    const post = writes.find((w) => w.method === 'POST')!;
    expect(post.clientId).toMatch(/^c[0-9a-f]{32}$/);
    expect(post.body).toMatchObject({ format: 'RICH', type: 'DISCUSSION', highlighted: false });
    await userEvent.click(screen.getByRole('button', { name: 'Mark as key point' }));
    await waitFor(() => expect(writes.some((w) => w.method === 'PATCH')).toBe(true));
    expect(writes.find((w) => w.method === 'PATCH')!.body).toEqual({ highlighted: true });
    expect(await outbox.list()).toEqual([]);
  });

  it('a normal tab offline never queues: the save fails as today and the words stay', async () => {
    env.mode = 'tab';
    const qc = newQc();
    const outbox = session(qc);
    await openThenLoseConnection(qc);
    await userEvent.type(screen.getByRole('textbox', { name: 'New note' }), 'Not kept');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText(/Couldn’t save the note/)).toBeInTheDocument();
    expect(writes.filter((w) => w.method === 'POST')).toHaveLength(1);
    expect(await outbox.list()).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'New note' })).toHaveTextContent('Not kept');
  });
});

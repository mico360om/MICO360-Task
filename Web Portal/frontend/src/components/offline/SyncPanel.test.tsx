import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', requestSync: vi.fn() }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/useDatePrefs', () => ({ useDateSettings: () => ({ timeZone: 'UTC' }) }));
vi.mock('../../lib/offline/sync', () => ({ requestSync: env.requestSync, currentOfflineSession: () => null }));

import { SyncPanel } from './SyncPanel';
import { memoryOfflineStore, type OfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox, type OutboxItem } from '../../lib/offline/outbox';
import { resetOfflineSyncState, useOfflineSyncState } from '../../lib/offline/sync-state';
import { clockText } from '../../lib/day-words';
import { useAuthStore } from '../../stores/auth-store';
import { clearQueue, enqueue, getQueue, localStorageQueueStore } from '../../lib/offline-queue';

let store: OfflineStore;
let outbox: Outbox;

const item = (id: string, over: Partial<OutboxItem> = {}): OutboxItem => ({
  id,
  kind: 'task.update',
  target: { type: 'task', id: `t-${id}` },
  payload: { title: 'New' },
  madeAt: new Date().toISOString(),
  syncToken: null,
  idempotencyKey: `k-${id}`,
  queuedAt: Number(id.replace(/\D/g, '')) || 1,
  attempts: 0,
  state: 'pending',
  label: `MICO-${id}: changed title`,
  ...over,
});

beforeEach(() => {
  env.mode = 'installed';
  env.requestSync.mockClear();
  store = memoryOfflineStore();
  outbox = createOutbox(store, async () => ({ status: 0, network: true, body: null, headers: {} }), { locks: null });
  resetOfflineSyncState();
  clearQueue(localStorageQueueStore);
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetOfflineSyncState();
});

function renderPanel(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <SyncPanel onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

const group = (name: RegExp | string) => screen.getByRole('region', { name });

describe('the Sync panel (Task 15)', () => {
  it('is a dialog named Sync: the last sync time and Sync now (which asks for a sync)', async () => {
    const at = new Date().toISOString();
    useOfflineSyncState.setState({ outbox, lastSyncAt: at });
    renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Sync' });
    expect(dialog).toHaveTextContent(`Last synced ${clockText(at, 'UTC')}`);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sync now' }));
    expect(env.requestSync).toHaveBeenCalled();
  });

  it('e2e check 32: while the outbox is still being read it never says “Everything is sent”; then it lists what waits', async () => {
    await outbox.add({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'New' }, label: 'MICO-1: changed title' } as never);
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    // At once (the list not read yet): no claim that nothing waits — a short "Reading…" instead.
    expect(screen.queryByText('Everything is sent.')).toBeNull();
    expect(screen.getByText('Reading…')).toBeInTheDocument();
    expect(await screen.findByText(/MICO-1: changed title/)).toBeInTheDocument();
    expect(screen.queryByText('Reading…')).toBeNull();
    expect(screen.queryByText('Everything is sent.')).toBeNull();
  });

  it('Escape closes it', async () => {
    useOfflineSyncState.setState({ outbox });
    const onClose = renderPanel();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('groups the changes: waiting, needs your review, couldn’t send — and hides one being discarded', async () => {
    await store.put('outbox', 'o1', item('o1'));
    await store.put('outbox', 'o2', item('o2', { state: 'clash', clash: { clashes: [{ field: 'title', mine: 'Mine', theirs: 'Theirs', changedBy: { id: 'u2', name: 'Omar' }, changedAt: '2026-12-11T10:42:00.000Z' }], applied: [] } }));
    await store.put('outbox', 'o3', item('o3', { state: 'failed', lastError: 'This task was deleted' }));
    await store.put('outbox', 'o4', item('o4', { state: 'sending', discardRequested: true, label: 'Gone already' }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    await waitFor(() => expect(group('Waiting to send')).toHaveTextContent('MICO-o1: changed title'));
    expect(group('Needs your review')).toHaveTextContent('MICO-o2: changed title');
    expect(group(/Couldn.t send/)).toHaveTextContent('MICO-o3: changed title');
    expect(group(/Couldn.t send/)).toHaveTextContent('This task was deleted');
    expect(screen.queryByText('Gone already')).not.toBeInTheDocument();
  });

  it('Retry puts a change that couldn’t be sent back in the waiting group', async () => {
    await store.put('outbox', 'o3', item('o3', { state: 'failed', lastError: 'The server couldn’t save this. Try again later.' }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    const failed = await waitFor(() => group(/Couldn.t send/));
    await userEvent.click(within(failed).getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(group('Waiting to send')).toHaveTextContent('MICO-o3: changed title'));
    expect(screen.queryByRole('region', { name: /Couldn.t send/ })).not.toBeInTheDocument();
  });

  it('a held upload is obvious (its file name) and Discard drops it and its kept file', async () => {
    await store.put('blobs', 'b1', { blob: new Blob(['x']), name: 'site-photo.jpg', type: 'image/jpeg' });
    await store.put('outbox', 'o5', item('o5', { kind: 'file.upload', state: 'failed', lastError: 'This change couldn’t be saved: That file type isn’t allowed', label: 'MICO-7: attached “site-photo.jpg”', blobIds: ['b1'], clientId: 'c1' }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    const failed = await waitFor(() => group(/Couldn.t send/));
    expect(failed).toHaveTextContent('site-photo.jpg');
    await userEvent.click(within(failed).getByRole('button', { name: /Discard/ }));
    await waitFor(() => expect(screen.queryByText(/site-photo\.jpg/)).not.toBeInTheDocument());
    expect(await store.get('outbox', 'o5')).toBeUndefined();
    expect(await store.get('blobs', 'b1')).toBeUndefined();
  });

  it('a waiting change can be discarded too (a file waiting behind a refused one)', async () => {
    await store.put('outbox', 'o1', item('o1', { label: 'MICO-1: attached “plan.pdf”', kind: 'file.upload', blobIds: ['b2'], clientId: 'c2' }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    const waiting = await waitFor(() => group('Waiting to send'));
    await userEvent.click(within(waiting).getByRole('button', { name: /Discard/ }));
    await waitFor(() => expect(screen.queryByText(/plan\.pdf/)).not.toBeInTheDocument());
  });

  it('Keep mine settles a clash: it leaves “Needs your review” and waits to send', async () => {
    await store.put('outbox', 'o2', item('o2', { state: 'clash', base: { title: 'Old' }, clash: { clashes: [{ field: 'title', mine: 'Mine', theirs: 'Theirs', changedBy: { id: 'u2', name: 'Omar' }, changedAt: '2026-12-11T10:42:00.000Z' }], applied: [] } }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    const review = await waitFor(() => group('Needs your review'));
    await userEvent.click(within(review).getByRole('button', { name: /Keep mine/ }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Needs your review' })).not.toBeInTheDocument());
    expect(group('Waiting to send')).toHaveTextContent('MICO-o2: changed title');
    expect((await store.get<OutboxItem>('outbox', 'o2'))!.state).toBe('pending');
  });

  it('Sent recently: the changes this window sent', async () => {
    useOfflineSyncState.setState({ outbox, sent: [{ id: 's1', label: 'MICO-9: comment', at: Date.now() }] });
    renderPanel();
    await waitFor(() => expect(group('Sent recently')).toHaveTextContent('MICO-9: comment'));
  });

  it('the old queues are in it too: a refused old change can be retried or discarded', async () => {
    enqueue(localStorageQueueStore, { kind: 'task.create', payload: { title: 'Offline idea' }, ownerId: 'u1' });
    localStorageQueueStore.write(getQueue(localStorageQueueStore).map((q) => ({ ...q, failedAt: Date.now(), lastError: 'Column not found' })));
    enqueue(localStorageQueueStore, { kind: 'task.move', payload: { id: 't1', columnId: 'c1' }, ownerId: 'u1' });
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    await waitFor(() => expect(group('Waiting to send')).toHaveTextContent('Task moved to another column'));
    const failed = group(/Couldn.t send/);
    expect(failed).toHaveTextContent('New task “Offline idea”');
    expect(failed).toHaveTextContent('Column not found');
    await userEvent.click(within(failed).getByRole('button', { name: /Discard/ }));
    await waitFor(() => expect(screen.queryByText('New task “Offline idea”')).not.toBeInTheDocument());
    expect(getQueue(localStorageQueueStore)).toHaveLength(1);
  });

  it('buttons are 44 px on touch screens (no colour-only meaning: each group is named)', async () => {
    await store.put('outbox', 'o3', item('o3', { state: 'failed', lastError: 'No' }));
    useOfflineSyncState.setState({ outbox });
    renderPanel();
    const failed = await waitFor(() => group(/Couldn.t send/));
    for (const b of within(failed).getAllByRole('button')) expect(b.className).toMatch(/min-h-11/);
  });
});

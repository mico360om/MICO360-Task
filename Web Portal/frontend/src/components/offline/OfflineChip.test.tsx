import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/useDatePrefs', () => ({ useDateSettings: () => ({ timeZone: 'UTC' }) }));

import { SyncIndicator } from './OfflineChip';
import { SyncPanelHost } from './SyncPanel';
import { useSyncPanel } from './sync-panel-store';
import { memoryOfflineStore, type OfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox, type OutboxItem } from '../../lib/offline/outbox';
import { resetOfflineSyncState, useOfflineSyncState } from '../../lib/offline/sync-state';
import { clockText, dateTimeText } from '../../lib/day-words';
import { useAuthStore } from '../../stores/auth-store';
import { clearQueue, enqueue, getQueue, localStorageQueueStore } from '../../lib/offline-queue';

let store: OfflineStore;
let outbox: Outbox;

const item = (id: string, over: Partial<OutboxItem> = {}): OutboxItem => ({
  id,
  kind: 'task.update',
  target: { type: 'task', id: 't1' },
  payload: { title: 'New' },
  madeAt: new Date().toISOString(),
  syncToken: null,
  idempotencyKey: `k-${id}`,
  queuedAt: Number(id.replace(/\D/g, '')) || 1,
  attempts: 0,
  state: 'pending',
  label: `MICO-1: change ${id}`,
  ...over,
});

beforeEach(() => {
  env.mode = 'installed';
  store = memoryOfflineStore();
  outbox = createOutbox(store, async () => ({ status: 0, network: true, body: null, headers: {} }), { locks: null });
  resetOfflineSyncState();
  useSyncPanel.setState({ open: false });
  clearQueue(localStorageQueueStore);
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetOfflineSyncState();
});

function renderChip() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SyncIndicator />
      <SyncPanelHost />
    </QueryClientProvider>,
  );
}

describe('the top bar’s sync indicator (Task 15)', () => {
  it('a normal tab: the existing SyncStatus, unchanged (no offline chip)', () => {
    env.mode = 'tab';
    renderChip();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
    expect(document.querySelector('[data-offline-chip]')).toBeNull();
  });

  it('installed, online, nothing waiting: a quiet button that opens the Sync panel', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    renderChip();
    const button = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-offline-chip]');
      expect(b).not.toBeNull();
      return b!;
    });
    expect(button).toHaveAccessibleName(/^Sync/);
    expect(button).not.toHaveTextContent(/waiting|review/);
  });

  it('installed offline: “Offline · last synced {time}” in the person’s time zone', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const at = new Date().toISOString();
    useOfflineSyncState.setState({ outbox, lastSyncAt: at });
    renderChip();
    expect(await screen.findByText(`Offline · last synced ${clockText(at, 'UTC')}`)).toBeInTheDocument();
  });

  it('a sync on another day names the day', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const at = '2026-01-05T10:42:00.000Z';
    useOfflineSyncState.setState({ outbox, lastSyncAt: at });
    renderChip();
    expect(await screen.findByText(`Offline · last synced ${dateTimeText(at, 'UTC', { year: false })}`)).toBeInTheDocument();
  });

  it('counts the changes waiting: the new outbox and the old queues (discarded ones never)', async () => {
    await store.put('outbox', 'o1', item('o1'));
    await store.put('outbox', 'o2', item('o2', { state: 'sending' }));
    await store.put('outbox', 'o3', item('o3', { state: 'sending', discardRequested: true }));
    enqueue(localStorageQueueStore, { kind: 'task.create', payload: { title: 'Old queue idea' }, ownerId: 'u1' });
    useOfflineSyncState.setState({ outbox });
    renderChip();
    expect(await screen.findByText('3 waiting to send')).toBeInTheDocument();
  });

  it('counts what needs review: clashes and changes that couldn’t be sent (old queue too)', async () => {
    await store.put('outbox', 'o1', item('o1', { state: 'clash', clash: { clashes: [], applied: [] } }));
    await store.put('outbox', 'o2', item('o2', { state: 'failed', lastError: 'This task was deleted' }));
    enqueue(localStorageQueueStore, { kind: 'task.create', payload: { title: 'Refused' }, ownerId: 'u1' });
    localStorageQueueStore.write(getQueue(localStorageQueueStore).map((q) => ({ ...q, failedAt: Date.now(), lastError: 'No' })));
    useOfflineSyncState.setState({ outbox });
    renderChip();
    expect(await screen.findByText('3 need your review')).toBeInTheDocument();
  });

  it('the person’s database could not be opened: “Can’t save offline on this device”', async () => {
    useOfflineSyncState.setState({ storeFailed: true });
    renderChip();
    expect(await screen.findByText('Can’t save offline on this device')).toBeInTheDocument();
  });

  it('announces count changes politely (aria-live), not by colour alone', async () => {
    useOfflineSyncState.setState({ outbox });
    renderChip();
    const live = document.querySelector('[data-offline-chip-live]')!;
    expect(live).toHaveAttribute('aria-live', 'polite');
    await act(async () => {
      await outbox.add({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'x' }, label: 'MICO-1: changed title' });
    });
    await waitFor(() => expect(live).toHaveTextContent('1 waiting to send'));
  });

  it('is a button that opens the Sync panel (keyboard too)', async () => {
    useOfflineSyncState.setState({ outbox });
    renderChip();
    const button = await waitFor(() => document.querySelector<HTMLButtonElement>('[data-offline-chip]')!);
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Sync' })).toBeInTheDocument();
  });
});

describe('fix round 1 (M-8): offline use turned off by an administrator', () => {
  it('says "Synced" — never "Not synced yet" — while nothing waits', () => {
    localStorage.setItem('mico360.offline.off', '1');
    renderChip();
    const chip = screen.getByRole('button', { name: /^Sync:/ });
    expect(chip).toHaveAccessibleName('Sync: Synced');
    expect(screen.queryByText(/Not synced yet/)).not.toBeInTheDocument();
  });

  it('offline then: just "Offline", with no time', () => {
    localStorage.setItem('mico360.offline.off', '1');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderChip();
    expect(screen.getByRole('button', { name: /^Sync:/ })).toHaveAccessibleName('Sync: Offline');
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/useDatePrefs', () => ({ useDateSettings: () => ({ timeZone: 'UTC' }) }));

import { OfflineReadyBadgeSlot } from './OfflineReadyBadgeSlot';
import { badgeWhen } from './sync-words';
import { useSyncPanel } from './sync-panel-store';
import { memoryOfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox } from '../../lib/offline/outbox';
import { resetOfflineSyncState, useOfflineSyncState } from '../../lib/offline/sync-state';
import { OFFLINE_OFF_KEY, useOfflineLockStore } from '../../lib/offline/lock';
import { useAuthStore } from '../../stores/auth-store';
import { clearQueue, localStorageQueueStore } from '../../lib/offline-queue';

const HOUR = 3600_000;
let outbox: Outbox;

beforeEach(() => {
  env.mode = 'installed';
  const store = memoryOfflineStore();
  outbox = createOutbox(store, async () => ({ status: 0, network: true, body: null, headers: {} }), { locks: null });
  resetOfflineSyncState();
  useOfflineLockStore.setState({ locked: false, noCopy: false });
  useSyncPanel.setState({ open: false });
  clearQueue(localStorageQueueStore);
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});

afterEach(() => {
  vi.useRealTimers();
  resetOfflineSyncState();
});

function renderBadge(config: { enabled: boolean; maxDays: number } = { enabled: true, maxDays: 7 }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['app-config'], { timeZone: 'UTC', productName: 'x', companyName: 'x', serverTime: new Date().toISOString(), offline: config });
  return render(
    <QueryClientProvider client={qc}>
      <OfflineReadyBadgeSlot />
    </QueryClientProvider>,
  );
}

const badge = () => screen.findByRole('button', { name: /offline|sync|changes? waiting/i });

describe('the dashboard’s "Offline ready" badge', () => {
  it('a normal browser tab: nothing', async () => {
    env.mode = 'tab';
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    const { container } = renderBadge();
    await act(async () => {});
    expect(container.querySelector('[data-offline-ready]')).toBeNull();
  });

  it('offline use turned off by an administrator: nothing', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    const { container } = renderBadge({ enabled: false, maxDays: 7 });
    await act(async () => {});
    expect(container.querySelector('[data-offline-ready]')).toBeNull();
  });

  it('the device’s note that offline use is off: nothing', async () => {
    localStorage.setItem(OFFLINE_OFF_KEY, '1');
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    const { container } = renderBadge();
    await act(async () => {});
    expect(container.querySelector('[data-offline-ready]')).toBeNull();
  });

  it('signed out: nothing', async () => {
    useAuthStore.setState({ user: null } as never);
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    const { container } = renderBadge();
    await act(async () => {});
    expect(container.querySelector('[data-offline-ready]')).toBeNull();
  });

  it('ready: "Offline ready · synced HH:MM" in the success tone, a real button whose name has the full text', async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    useOfflineSyncState.setState({ outbox, lastSyncAt: at });
    renderBadge();
    const b = await badge();
    const text = `Offline ready · synced ${badgeWhen(at, 'UTC')}`;
    expect(b).toHaveTextContent(text);
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('aria-label')).toContain(text);
    expect(b.dataset.tone).toBe('success');
  });

  it('the first sync running: "Getting your offline copy…"', async () => {
    useOfflineSyncState.setState({ outbox, syncing: true, lastSyncAt: null });
    renderBadge();
    expect(await badge()).toHaveTextContent('Getting your offline copy…');
  });

  it('a later sync running: "Syncing…"', async () => {
    useOfflineSyncState.setState({ outbox, syncing: true, lastSyncAt: new Date().toISOString() });
    renderBadge();
    expect(await badge()).toHaveTextContent('Syncing…');
  });

  it('changes waiting to send: "3 changes waiting to send" in the warning tone', async () => {
    await outbox.add({ kind: 'task.update', target: { type: 'task', id: 'o1' }, payload: { title: 'x' }, label: 'MICO-1: change o1' });
    await outbox.add({ kind: 'task.update', target: { type: 'task', id: 'o2' }, payload: { title: 'x' }, label: 'MICO-1: change o2' });
    await outbox.add({ kind: 'task.update', target: { type: 'task', id: 'o3' }, payload: { title: 'x' }, label: 'MICO-1: change o3' });
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    renderBadge();
    const b = await screen.findByRole('button', { name: /3 changes waiting to send/ });
    expect(b).toHaveTextContent('3 changes waiting to send');
    expect(b.dataset.tone).toBe('warning');
  });

  it('stale: last sync more than 24 hours ago', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date(Date.now() - 25 * HOUR).toISOString() });
    renderBadge({ enabled: true, maxDays: 0 });
    const b = await badge();
    expect(b).toHaveTextContent('Offline copy is old — connect to sync');
    expect(b.dataset.tone).toBe('warning');
  });

  it('stale: within a day of the administrator’s limit (a 1-day limit, synced 2 hours ago)', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date(Date.now() - 2 * HOUR).toISOString() });
    renderBadge({ enabled: true, maxDays: 1 });
    expect(await badge()).toHaveTextContent('Offline copy is old — connect to sync');
  });

  it('locked: "Not ready for offline — connect to the internet once" in the danger tone', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    useOfflineLockStore.setState({ locked: true, noCopy: false });
    renderBadge();
    const b = await badge();
    expect(b).toHaveTextContent('Not ready for offline — connect to the internet once');
    expect(b.dataset.tone).toBe('danger');
  });

  it('no copy yet (never synced, not syncing): not ready', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: null, syncing: false });
    renderBadge();
    expect(await badge()).toHaveTextContent('Not ready for offline — connect to the internet once');
  });

  it('clicking it opens the Sync panel', async () => {
    useOfflineSyncState.setState({ outbox, lastSyncAt: new Date().toISOString() });
    renderBadge();
    await userEvent.click(await badge());
    expect(useSyncPanel.getState().open).toBe(true);
  });

  it('the time words: today, yesterday, older (in the given time zone)', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(badgeWhen('2026-12-12T10:42:00Z', 'UTC', now)).toBe('10:42');
    expect(badgeWhen('2026-12-11T18:05:00Z', 'UTC', now)).toBe('yesterday 18:05');
    expect(badgeWhen('2026-12-08T09:00:00Z', 'UTC', now)).toBe('8 Dec');
    // Muscat (+4): 22:30 UTC on the 11th is 02:30 on the 12th there — today.
    expect(badgeWhen('2026-12-11T22:30:00Z', 'Asia/Muscat', now)).toBe('02:30');
  });
});

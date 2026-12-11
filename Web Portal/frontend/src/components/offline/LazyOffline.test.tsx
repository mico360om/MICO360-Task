import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../SyncStatus', () => ({ SyncStatus: () => <p>sync status</p> }));
// The chunks can't be loaded (a deploy removed them, no connection and not kept).
vi.mock('./OfflineChip', () => {
  throw new Error('Failed to load the offline chip');
});
vi.mock('./SyncPanel', () => {
  throw new Error('Failed to load the Sync panel');
});

import { SyncIndicator, SyncPanelSlot } from './LazyOffline';
import { openSyncPanel, closeSyncPanel } from './sync-panel-store';

afterEach(() => {
  env.mode = 'installed';
  closeSyncPanel();
  vi.restoreAllMocks();
});

// Hardening: a lazy offline part that can't load never blanks the whole app.
describe('the lazy offline parts when their code is missing', () => {
  it('the offline chip: SyncStatus in its place; the rest of the page stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <div>
        <p>the page</p>
        <SyncIndicator />
      </div>,
    );
    expect(await screen.findByText('sync status')).toBeInTheDocument();
    expect(screen.getByText('the page')).toBeInTheDocument();
  });

  it('the Sync panel: nothing opens; the rest of the page stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openSyncPanel();
    render(
      <div>
        <p>the page</p>
        <SyncPanelSlot />
      </div>,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('the page')).toBeInTheDocument();
  });
});

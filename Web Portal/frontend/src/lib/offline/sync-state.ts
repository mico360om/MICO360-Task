import { create } from 'zustand';
import type { Outbox, OutboxItem } from './outbox';

/**
 * Offline app (Task 15): what the top bar's chip and the Sync panel read about the installed app's sync — the
 * person's outbox, when the copy was last synced, whether their offline database could be opened at all, and the
 * changes this window sent recently. Written by sync.ts (startOfflineSync); a normal tab leaves it empty.
 * (Its own module: pages' tests stand sync.ts in with a small mock.)
 */

export interface SentEntry {
  id: string;
  label: string;
  /** When it was sent (ms). */
  at: number;
}

export interface OfflineSyncState {
  /** The signed-in person's outbox while offline sync runs, else null. */
  outbox: Outbox | null;
  /** The person's offline database didn't open: nothing can be kept offline on this device. */
  storeFailed: boolean;
  /** The server time of the last complete sync (ISO), null before the first. */
  lastSyncAt: string | null;
  /** A sync is reading the server's copy right now (the dashboard's "Offline ready" badge says "Syncing…"). */
  syncing: boolean;
  /** Sent from this window, newest first (the last 20; cleared when the person changes). */
  sent: SentEntry[];
}

export const SENT_KEPT = 20;

const EMPTY: OfflineSyncState = { outbox: null, storeFailed: false, lastSyncAt: null, syncing: false, sent: [] };

export const useOfflineSyncState = create<OfflineSyncState>(() => ({ ...EMPTY }));

/** Back to nothing (signed out, another person, or the sync stopped). */
export function resetOfflineSyncState(): void {
  useOfflineSyncState.setState({ ...EMPTY, sent: [] });
}

/** A change was sent: first in "Sent recently". */
export function noteSent(item: Pick<OutboxItem, 'id' | 'label'>, at = Date.now()): void {
  const { sent } = useOfflineSyncState.getState();
  useOfflineSyncState.setState({ sent: [{ id: item.id, label: item.label, at }, ...sent.filter((e) => e.id !== item.id)].slice(0, SENT_KEPT) });
}

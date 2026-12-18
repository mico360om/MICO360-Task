import { useCallback, useEffect, useState } from 'react';
import type { OutboxItem } from '../../lib/offline/outbox';
import { useOfflineSyncState } from '../../lib/offline/sync-state';
import { failedChanges } from '../../lib/offline-replay';
import { localStorageQueueStore, pendingItems, type QueuedMutation } from '../../lib/offline-queue';
import { outboxSize } from '../../lib/chat-outbox';
import { inspectionsWaiting } from '../../lib/useSignOut';
import { inspectionsWaitingNow, loadInspectionSync } from '../../lib/inspection-waiting';
import { useAuthStore } from '../../stores/auth-store';

/** The older queues kept in this browser's storage (design §1: they stay where they are; the panel reads them). */
export interface LegacyQueues {
  /** Task creates/moves and appreciation accepts queued by the old offline queue (mico360.syncQueue). */
  pending: QueuedMutation[];
  failed: QueuedMutation[];
  /** Chat messages waiting to be sent. */
  chat: number;
  /** Inspection answers, signatures and follow-up requests waiting. */
  inspections: number;
}

function readLegacy(userId: string | null): LegacyQueues {
  if (!userId) return { pending: [], failed: [], chat: 0, inspections: 0 };
  return { pending: pendingItems(localStorageQueueStore, userId), failed: failedChanges(), chat: outboxSize(userId), inspections: inspectionsWaiting(userId) };
}

const LEGACY_POLL_MS = 5000;

/**
 * Offline app (Task 15): every change on this device that hasn't reached the server, for the chip and the Sync
 * panel — the person's outbox (live; a change being discarded is never listed) and the older queues (read again
 * every few seconds and when another window changes them).
 */
export function useSyncItems() {
  const outbox = useOfflineSyncState((s) => s.outbox);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  // e2e check 32: the outbox delivers its list a moment after subscribing; until then, its outbox isn't read yet
  // (and nothing may claim "Everything is sent").
  const [read, setRead] = useState<{ outbox: unknown; items: OutboxItem[] } | null>(null);
  const items = read && read.outbox === outbox ? read.items : [];
  const reading = !!outbox && (!read || read.outbox !== outbox);
  useEffect(() => {
    if (!outbox) {
      setRead(null);
      return;
    }
    let live = true;
    const show = (list: OutboxItem[]) => live && setRead({ outbox, items: list.filter((i) => !i.discardRequested) });
    const unsubscribe = outbox.subscribe(show);
    // Another window's changes are only heard here when the outbox is read again.
    const timer = setInterval(() => void outbox.list().then(show, () => {}), LEGACY_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, [outbox]);

  const [legacy, setLegacy] = useState<LegacyQueues>(() => readLegacy(userId));
  const refreshLegacy = useCallback(() => setLegacy(readLegacy(userId)), [userId]);
  useEffect(() => {
    refreshLegacy();
    // Inspection records kept here and the outbox not loaded yet (speed pass, Dec 2026): load it, then count.
    if (inspectionsWaitingNow(userId) === null) void loadInspectionSync().then(refreshLegacy, () => {});
    const timer = setInterval(refreshLegacy, LEGACY_POLL_MS);
    window.addEventListener('storage', refreshLegacy);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', refreshLegacy);
    };
  }, [refreshLegacy, userId]);

  const waiting = items.filter((i) => i.state === 'pending' || i.state === 'sending');
  const review = items.filter((i) => i.state === 'clash');
  const failed = items.filter((i) => i.state === 'failed');
  return {
    outbox,
    reading,
    waiting,
    review,
    failed,
    legacy,
    refreshLegacy,
    waitingCount: waiting.length + legacy.pending.length + legacy.chat + legacy.inspections,
    reviewCount: review.length + failed.length + legacy.failed.length,
  };
}

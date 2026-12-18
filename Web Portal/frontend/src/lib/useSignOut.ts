import { useRef, useState } from 'react';
import { useAuthStore } from '../stores/auth-store';
import { failedChanges, pendingCount } from './offline-replay';
import { inspectionsWaitingCount, inspectionsWaitingNow } from './inspection-waiting';
import { outboxSize } from './chat-outbox';
import { offlineMode } from './offline/mode';
import type { OfflineStore } from './offline/db';

/**
 * Changes saved on this device that haven't reached the server: task changes made offline (waiting or
 * failed), inspection answers, signatures and follow-up requests, and (batch 2) chat messages waiting to be sent. Signing out on purpose throws
 * them away (nothing of a person's may stay behind on a shared device), so every sign-out asks first.
 */
export function unsentChangeCount(userId: string | null | undefined): number {
  return pendingCount() + failedChanges().length + inspectionsWaiting(userId) + outboxSize(userId);
}

/**
 * Inspection answers, signatures and follow-up requests still on this device (the Sync panel counts them too).
 * Speed pass (Dec 2026): 0 while the inspection outbox hasn't loaded and so can't count — the sign-out below
 * loads it then (lib/inspection-waiting).
 */
export function inspectionsWaiting(userId: string | null | undefined): number {
  return inspectionsWaitingNow(userId) ?? 0;
}

interface OfflineCountDeps {
  session?: () => { userId: string; outbox: { list(): Promise<unknown[]> } } | null;
  list?: () => Promise<string[]>;
  openStore?: (userId: string) => Promise<Pick<OfflineStore, 'all'> | null>;
}

/**
 * Offline app (Task 14): the person's changes waiting in their offline database (waiting, failed or held for
 * review) — the running session's outbox, else the database itself when one is on this device (a sign-out in a
 * normal tab drops the installed app's copy too). Never creates a database. Null: unknown — the database (or its
 * code) couldn't be read, so changes may be waiting (hardening: never taken as nothing waiting).
 */
export async function offlineUnsentCount(userId: string | null | undefined, deps: OfflineCountDeps = {}): Promise<number | null> {
  if (!userId) return 0;
  try {
    // The running sync's outbox: only the installed app has one (its sync is loaded then; a tab never loads it).
    const session = deps.session ? deps.session() : offlineMode() === 'installed' ? (await import('./offline/sync')).currentOfflineSession() : null;
    if (session && session.userId === userId) return (await session.outbox.list()).length;
    const ids = await (deps.list ?? (async () => (await import('./offline/db')).listOfflineUsers()))();
    if (!ids.includes(userId)) return 0;
    const store = await (deps.openStore ?? (async (id: string) => (await import('./offline/db')).openOfflineStore(id)))(userId);
    return store ? (await store.all('outbox')).length : 0;
  } catch {
    return null;
  }
}

/** How many changes would be lost, or 'unknown' (the offline database couldn't be read). */
export type UnsentCount = number | 'unknown';

/**
 * Every "Sign out" button: signs out at once when nothing is waiting; otherwise `unsent` says how much
 * would be lost, and `signOut({ force: true })` (the warning's "Log out anyway") signs out after all.
 */
export function useSignOut(): { signOut: (opts?: { force?: boolean; before?: () => void }) => void; unsent: UnsentCount | null; cancel: () => void } {
  const logout = useAuthStore((s) => s.logout);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [unsent, setUnsent] = useState<UnsentCount | null>(null);
  /** Each ask gets a number; Cancel, "Sign out anyway" or a newer ask make an older late count do nothing. */
  const ask = useRef(0);
  const signOut = (opts: { force?: boolean; before?: () => void } = {}) => {
    const mine = ++ask.current;
    const go = () => {
      setUnsent(null);
      opts.before?.();
      logout('user');
    };
    if (opts.force) return go();
    const waiting = unsentChangeCount(userId);
    // The old queues answer at once; the offline database (Task 14) a moment later — then the count is the sum.
    if (waiting > 0) setUnsent(waiting);
    // Inspection records kept here while the inspection outbox hasn't loaded: it loads to count them.
    const lateInspections = inspectionsWaitingNow(userId) === null ? inspectionsWaitingCount(userId).catch(() => null) : Promise.resolve(0);
    void Promise.all([offlineUnsentCount(userId), lateInspections]).then(([offline, inspections]) => {
      if (ask.current !== mine) return;
      // The offline count (or the inspections') is unknown: ask anyway, without a number.
      if (offline === null || inspections === null) return setUnsent('unknown');
      const total = waiting + offline + inspections;
      if (total === 0) go();
      else if (offline > 0 || inspections > 0) setUnsent(total);
    });
  };
  const cancel = () => {
    ask.current++;
    setUnsent(null);
  };
  return { signOut, unsent, cancel };
}

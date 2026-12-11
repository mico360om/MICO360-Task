import type { OfflineGuardDeps } from './guard';
import type { OfflineMode } from './mode';

/**
 * Offline app (first-load size): the installed app's restore code (persist.ts) and its sync (sync.ts, send.ts and the
 * outbox behind them) and the guard itself (guard.ts) are imported only in the installed app. A normal tab
 * never imports them, and the main script every page loads first doesn't carry them. (Type imports only here.)
 */

type MayRestore = Parameters<OfflineGuardDeps['startCache']>[0];

/** Start something that must be imported first; the returned stop works before and after it has loaded. */
export function lazyStart(load: () => Promise<() => () => void>): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  void load()
    .then((start) => {
      if (stopped) start()();
      else stop = start();
    })
    .catch(() => {
      // The code couldn't be loaded (no connection and not kept): the app works on without the background sync.
    });
  return () => {
    stopped = true;
    stop?.();
    stop = null;
  };
}

export interface OfflineStart {
  mode(): OfflineMode;
  /** Imports the restore code; resolves to its start (persist.ts startOfflineCache with the app's deps). */
  loadCache(): Promise<(mayRestore: MayRestore) => Promise<() => void>>;
  /** Imports the sync; resolves to its start (sync.ts startOfflineSync with the app's deps). */
  loadSync(): Promise<() => () => void>;
  /** Imports and starts the offline guard (guard.ts startOfflineGuard with the app's other deps); installed app only. */
  guard(deps: Pick<OfflineGuardDeps, 'mode' | 'startCache' | 'startSync'>): Promise<() => void>;
}

/** The offline guard, with the restore code and the sync imported only when it starts them (the installed app). */
export async function startOffline(o: OfflineStart): Promise<() => void> {
  // A normal tab: no guard, no restore, no sync — none of their code is imported.
  if (o.mode() !== 'installed') return () => {};
  return o.guard({
    mode: o.mode,
    // Awaited by the guard before the first render (the restore gate): the copy is back before pages show.
    startCache: async (mayRestore) => (await o.loadCache())(mayRestore),
    startSync: () => lazyStart(() => o.loadSync()),
  });
}

/** Ask for a sync now (another company picked); a normal tab has none, so nothing is imported. */
export function requestSyncLater(o: { mode(): OfflineMode; loadSync(): Promise<{ requestSync(): void }> }): void {
  if (o.mode() !== 'installed') return;
  void o
    .loadSync()
    .then((m) => m.requestSync())
    .catch(() => undefined);
}

/** How long the first render waits at most for the offline guard (the restore gate) before it renders anyway. */
export const FIRST_RENDER_WAIT_MS = 4000;

/**
 * Hardening: the first render waits for the guard (so the copy is restored before pages show), but at most `ms` — a
 * slow or missing chunk never holds a blank screen. The guard goes on in the background: its lock decision still
 * comes before anything restored is shown (the restore itself waits behind the lock gate), and a copy restored
 * late simply fills the pages it belongs to.
 */
export function startOfflineWithin(start: () => Promise<unknown>, ms = FIRST_RENDER_WAIT_MS): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    start().then(done, done);
  });
}

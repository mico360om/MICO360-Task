import { lazy, Suspense } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';
import { offlineMode } from '../../lib/offline/mode';
import { SyncStatus } from '../SyncStatus';
import { closeSyncPanel, useSyncPanel } from './sync-panel-store';

/**
 * First-load size: the installed app's offline parts of the top bar load on their own, after the first page — the
 * Sync panel (and the clash review in it) when it is first opened, the offline chip in the installed app only.
 * A normal tab keeps SyncStatus and never loads them.
 */
const SyncPanel = lazy(loadWithRecovery(() => import('./SyncPanel').then((m) => ({ default: m.SyncPanel }))));
const OfflineChip = lazy(loadWithRecovery(() => import('./OfflineChip').then((m) => ({ default: m.OfflineChip }))));

/** Where the Sync panel opens (from the top bar's chip or the account menu's "Sync"). */
export function SyncPanelSlot() {
  const open = useSyncPanel((s) => s.open);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <SyncPanel onClose={closeSyncPanel} />
    </Suspense>
  );
}

/** The top bar's sync state: the installed app's offline chip, else (a normal tab) SyncStatus as before. */
export function SyncIndicator() {
  if (offlineMode() !== 'installed') return <SyncStatus />;
  return (
    <Suspense fallback={null}>
      <OfflineChip />
    </Suspense>
  );
}

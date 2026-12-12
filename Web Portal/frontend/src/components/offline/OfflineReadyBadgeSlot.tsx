import { lazy, Suspense } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';
import { offlineMode } from '../../lib/offline/mode';
import { LoadFailed } from './LazyOffline';

/**
 * First-load size: the dashboard's "Offline ready" badge loads on its own, in the installed app only. A normal
 * browser tab shows nothing and never loads it.
 */
const OfflineReadyBadge = lazy(loadWithRecovery(() => import('./OfflineReadyBadge').then((m) => ({ default: m.OfflineReadyBadge }))));

export function OfflineReadyBadgeSlot() {
  if (offlineMode() !== 'installed') return null;
  return (
    <LoadFailed fallback={null}>
      <Suspense fallback={null}>
        <OfflineReadyBadge />
      </Suspense>
    </LoadFailed>
  );
}

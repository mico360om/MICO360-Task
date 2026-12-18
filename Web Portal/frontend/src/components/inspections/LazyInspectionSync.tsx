import { Suspense, lazy, useEffect, useState } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';

/**
 * Speed pass (Dec 2026): inspections carried out without signal send their answers, signatures and follow-ups once
 * back online (lib/inspection-sync) — that code loads a moment after the page is shown, not with the first script.
 */
const InspectionSyncRunner = lazy(loadWithRecovery(() => import('../../lib/inspection-sync').then((m) => ({ default: m.InspectionSyncRunner }))));

const idle = (cb: () => void): (() => void) => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(cb, { timeout: 3000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(cb, 1500);
  return () => window.clearTimeout(id);
};

export function LazyInspectionSync() {
  const [ready, setReady] = useState(false);
  useEffect(() => idle(() => setReady(true)), []);
  if (!ready) return null;
  return (
    <Suspense fallback={null}>
      <InspectionSyncRunner />
    </Suspense>
  );
}

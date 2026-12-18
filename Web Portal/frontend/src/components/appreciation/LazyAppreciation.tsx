import { Suspense, lazy } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';
import { useSpecialDayStore } from './special-day-store';
import { useMyAppreciations } from './useMyAppreciations';

/**
 * Speed pass (Dec 2026): the appreciation pop-up, the special day's chip and ribbon and the confetti load only on
 * a day someone has an appreciation running — the script every page loads first doesn't carry them.
 */
const AppreciationPopup = lazy(loadWithRecovery(() => import('./AppreciationPopup').then((m) => ({ default: m.AppreciationPopup }))));
const SpecialDayKeeper = lazy(loadWithRecovery(() => import('./SpecialDay').then((m) => ({ default: m.SpecialDayKeeper }))));
const SpecialDayChip = lazy(loadWithRecovery(() => import('./SpecialDay').then((m) => ({ default: m.SpecialDayChip }))));
const SpecialDayRibbon = lazy(loadWithRecovery(() => import('./SpecialDay').then((m) => ({ default: m.SpecialDayRibbon }))));

/** Today's pop-up and the special day's keeper (its confetti) — loaded while the person has an appreciation today. */
export function LazyAppreciationLayer() {
  const { live } = useMyAppreciations();
  if (!live.length) return null;
  return (
    <Suspense fallback={null}>
      <AppreciationPopup />
      <SpecialDayKeeper />
    </Suspense>
  );
}

/** "★ Appreciated today" in the top bar, on the special day only. */
export function LazySpecialDayChip() {
  const day = useSpecialDayStore((s) => s.day);
  if (!day) return null;
  return (
    <Suspense fallback={null}>
      <SpecialDayChip />
    </Suspense>
  );
}

/** The ribbon along the top bar, on the special day only. */
export function LazySpecialDayRibbon() {
  const day = useSpecialDayStore((s) => s.day);
  if (!day) return null;
  return (
    <Suspense fallback={null}>
      <SpecialDayRibbon />
    </Suspense>
  );
}

import { Suspense, lazy } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';
import { useSpecialDayStore } from './special-day-store';
import { useMyAppreciations } from './useMyAppreciations';
import { useBirthdayStore } from '../birthdays/birthday-store';
import { useBirthdayToday } from '../../lib/own-user';
import { useEffect } from 'react';

/**
 * Speed pass (Dec 2026): the appreciation pop-up, the special day's chip and ribbon and the confetti load only on
 * a day someone has an appreciation running — the script every page loads first doesn't carry them.
 */
const AppreciationPopup = lazy(loadWithRecovery(() => import('./AppreciationPopup').then((m) => ({ default: m.AppreciationPopup }))));
const SpecialDayKeeper = lazy(loadWithRecovery(() => import('./SpecialDay').then((m) => ({ default: m.SpecialDayKeeper }))));
const SpecialDayChip = lazy(loadWithRecovery(() => import('./SpecialDay').then((m) => ({ default: m.SpecialDayChip }))));
const BirthdayChip = lazy(loadWithRecovery(() => import('../birthdays/BirthdayDay').then((m) => ({ default: m.BirthdayChip }))));
const BirthdayConfetti = lazy(loadWithRecovery(() => import('../birthdays/BirthdayDay').then((m) => ({ default: m.BirthdayConfetti }))));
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

/**
 * Birthdays (20 Dec 2026): keeps the birthday store in step with GET /users/me and plays the day's confetti (loaded
 * only on the person's birthday).
 */
export function LazyBirthdayLayer() {
  const today = useBirthdayToday();
  const set = useBirthdayStore((s) => s.set);
  useEffect(() => set(today), [today, set]);
  useEffect(() => () => set(false), [set]);
  if (!today) return null;
  return (
    <Suspense fallback={null}>
      <BirthdayConfetti />
    </Suspense>
  );
}

/**
 * "★ Appreciated today" in the top bar, on the special day only; on a birthday a cake chip — and on a day that is both,
 * the appreciation's chip with a small cake beside it (its look wins).
 */
export function LazySpecialDayChip() {
  const day = useSpecialDayStore((s) => s.day);
  const birthday = useBirthdayStore((s) => s.today);
  if (!day && !birthday) return null;
  return (
    <Suspense fallback={null}>
      {day ? <SpecialDayChip birthday={birthday} /> : <BirthdayChip />}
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

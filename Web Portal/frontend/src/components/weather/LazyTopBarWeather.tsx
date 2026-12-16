import { lazy, Suspense } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';

/**
 * Weather (owner, 16 Dec 2026): the top bar's weather in a chunk of its own (TopBarWeather.tsx), so the first download
 * stays small. Nothing holds its place while it loads: it may also stay empty (off, hidden, no city).
 */
const TopBarWeather = lazy(loadWithRecovery(() => import('./TopBarWeather').then((m) => ({ default: m.TopBarWeather }))));

export function LazyTopBarWeather() {
  return (
    <Suspense fallback={null}>
      <TopBarWeather />
    </Suspense>
  );
}

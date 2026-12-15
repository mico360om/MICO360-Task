import { lazy, Suspense } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';

/**
 * Owner, Dec 2026: the top bar's Language and Look switches (TopBarSwitchesUi.tsx, a chunk of its own so the first
 * download stays small). Until it arrives, two empty boxes of the same size hold their place: the bar never jumps.
 */
const ui = loadWithRecovery(() => import('./TopBarSwitchesUi'));
const TopBar = lazy(() => ui().then((m) => ({ default: m.TopBar })));
const Sheet = lazy(() => ui().then((m) => ({ default: m.Sheet })));

const placeholder = <span aria-hidden="true" className="h-9 w-9 flex-none touch-wide:h-11 touch-wide:w-11" />;

/** The top bar's two buttons (tablet and computer; the phone has them in its More sheet). */
export function TopBarSwitches() {
  return (
    <Suspense
      fallback={
        <>
          {placeholder}
          {placeholder}
        </>
      }
    >
      <TopBar />
    </Suspense>
  );
}

/** The phone's More sheet: both at its top. */
export function SheetSwitches() {
  return (
    <Suspense fallback={null}>
      <Sheet />
    </Suspense>
  );
}

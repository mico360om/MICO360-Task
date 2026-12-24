/**
 * "Plan with AI" is shown only once the server has said this person may use it, so it arrived late and pushed the
 * whole Projects page down a row on a phone. This device remembers that it was shown last time, and its place is kept
 * from the start; for everyone else nothing is kept.
 */
const KEY = 'mico360.planWithAi';

export function rememberPlanButton(shown: boolean): void {
  try {
    if (shown) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is off: the page works, it only moves a little.
  }
}

export function PlanButtonPlace() {
  let shown = false;
  try {
    shown = localStorage.getItem(KEY) === '1';
  } catch {
    // As above.
  }
  return shown ? <span aria-hidden="true" data-plan-place className="skeleton h-9 w-[7.9rem] rounded-xl touch-wide:h-11" /> : null;
}

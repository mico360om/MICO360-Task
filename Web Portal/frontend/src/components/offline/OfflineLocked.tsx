import { LOCKED_MESSAGE, recheckOfflineLock } from '../../lib/offline/lock';
import { buttonClass } from '../ui/Button';
import { TOUCH_TALL } from '../../lib/touch';

/**
 * Offline app (Task 14): the installed app's copy was used longer than the administrator allows without reaching
 * the server. Nothing cached is shown; changes waiting to be sent stay on the device and go once it is back online.
 */
export function OfflineLocked() {
  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-ground p-6">
      <section className="card card-pad max-w-md text-center" aria-labelledby="offline-locked-heading">
        <h1 id="offline-locked-heading" className="mb-2 text-lg font-semibold text-ink">
          Offline copy locked
        </h1>
        <p role="status" className="mb-4 text-sm text-ink-2">
          {LOCKED_MESSAGE}
        </p>
        <button type="button" onClick={recheckOfflineLock} className={buttonClass('primary', 'md', TOUCH_TALL)}>
          Try again
        </button>
      </section>
    </main>
  );
}

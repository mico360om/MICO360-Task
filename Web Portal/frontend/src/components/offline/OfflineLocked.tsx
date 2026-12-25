import { LOCKED_MESSAGE, NO_COPY_MESSAGE, recheckOfflineLock, useOfflineLockStore } from '../../lib/offline/lock';
import { useSignOut } from '../../lib/useSignOut';
import { buttonClass } from '../ui/Button';
import { SignOutWarning } from '../SignOutWarning';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';

/**
 * Offline app (Task 14): the installed app's copy was used longer than the administrator allows without reaching
 * the server. Nothing cached is shown; changes waiting to be sent stay on the device and go once it is back online.
 * Signing out here asks first, as everywhere, when changes are still waiting.
 */
export function OfflineLocked() {
  const { signOut, unsent, cancel } = useSignOut();
  // Final review I5: no copy yet (the first offline open on this build) is not a locked copy.
  const noCopy = useOfflineLockStore((s) => s.noCopy);
  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-ground p-6">
      <section className="card card-pad max-w-md text-center" aria-labelledby="offline-locked-heading">
        <h1 id="offline-locked-heading" className="mb-2 text-lg font-semibold text-ink">
          {noCopy ? t('No offline copy yet') : t('Offline copy locked')}
        </h1>
        <p role="status" className="mb-4 text-sm text-ink-2">
          {t(noCopy ? NO_COPY_MESSAGE : LOCKED_MESSAGE)}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={recheckOfflineLock} className={buttonClass('primary', 'md', TOUCH_TALL)}>
            {t('Try again')}</button>
          <button type="button" onClick={() => signOut()} className={buttonClass('secondary', 'md', TOUCH_TALL)}>
            {t('Sign out')}</button>
        </div>
        {unsent ? <SignOutWarning className="mt-3 text-left" unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} /> : null}
      </section>
    </main>
  );
}

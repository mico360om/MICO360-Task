import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { useSignOut } from '../../lib/useSignOut';
import { TOUCH_TALL } from '../../lib/touch';
import { SignOutWarning } from '../SignOutWarning';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { t } from '../../lib/i18n';

/** Settings → Sign-in & security → Password & signing out: how long this sign-in lasts, the password, and Sign out. */
export function SessionSettings({ impersonating }: { impersonating: boolean }) {
  // Every sign-out asks first when changes are still on this device (see useSignOut).
  const { signOut, unsent, cancel } = useSignOut();
  // "Keep me signed in": the session survives a browser restart; otherwise it ends with this window.
  const remembered = useAuthStore((st) => st.remember);
  return (
    <section className="card card-pad" aria-labelledby="session-heading">
      <SettingCardTitle id="session-heading" icon="key" chip={remembered ? { text: t('30 days'), tone: 'neutral' } : { text: t('This browser session'), tone: 'neutral' }}>
        {t('Password & signing out')}</SettingCardTitle>
      {impersonating ? (
        <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {t('You’re signed in as someone else: their password, two-step sign-in, devices, notices and calendar link can’t be changed.')}</p>
      ) : null}
      <div className="border-t border-line pt-3">
        <div className="text-sm font-medium text-ink">{remembered ? t('You’re signed in for 30 days') : t('You’re signed in until you close this browser')}</div>
        <div className="text-xs text-ink-2">{remembered ? t('You won’t be asked to sign in again on this device for a month.') : t('“Keep me signed in” was not ticked, so you’ll sign in again next time.')}</div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {impersonating ? null : (
            <Link to="/profile" className={`inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm font-medium text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>
              {t('Change password')}</Link>
          )}
          <button type="button" onClick={() => signOut()} className={`inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-soft ${TOUCH_TALL}`}>
            {t('Sign out')}</button>
        </div>
        {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} className="mt-3" /> : null}
      </div>
    </section>
  );
}

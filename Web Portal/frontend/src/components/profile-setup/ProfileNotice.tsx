import { useId, useState } from 'react';
import { hideNoticeOn, noticeHiddenOn, useProfileState } from '../../lib/profile-setup';
import { todayKey } from '../../lib/due-date';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { useAuthStore } from '../../stores/auth-store';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { MissingButtons, ProfileBar } from './ProfileProgress';

/**
 * The Dashboard's "Complete your profile" (owner, 21 Dec 2026): the progress, what is missing (each opens the window at
 * it) and "Hide for today" (this person, this device, the company's day). Gone as soon as nothing is missing.
 */
export function ProfileNotice() {
  const state = useProfileState();
  const userId = useAuthStore((s) => s.user?.id);
  const today = todayKey(useCompanyTimeZone());
  const [hidden, setHidden] = useState(() => noticeHiddenOn(userId));
  const titleId = useId();
  if (!state || state.missing.length === 0 || hidden === today) return null;
  return (
    <section aria-labelledby={titleId} data-profile-notice className="card flex flex-col gap-3 px-4 py-3 animate-fade-in motion-reduce:animate-none">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 id={titleId} className="text-sm font-semibold text-ink">{t('Complete your profile')}</h2>
          <p className="mt-0.5 text-sm text-ink-2">{t('It takes about a minute. Everything works in the meantime.')}</p>
        </div>
        <ProfileBar state={state} className="w-full sm:w-64" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MissingButtons missing={state.missing} />
        <Button
          size="sm"
          variant="ghost"
          className={`ms-auto ${TOUCH_TALL}`}
          onClick={() => {
            hideNoticeOn(userId, today);
            setHidden(today);
          }}
        >
          {t('Hide for today')}
        </Button>
      </div>
    </section>
  );
}

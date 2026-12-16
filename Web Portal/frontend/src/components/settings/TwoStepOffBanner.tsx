import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { TWO_STEP_KEY, twoStepApi } from '../../api/two-step';
import { useAuthStore } from '../../stores/auth-store';
import { ADMIN_ROLE } from '../../lib/roles';
import { t } from '../../lib/i18n';

/** The two-step status (administrators and company Managers): shared by the banner above every page and Settings. */
export function useTwoStep(enabled: boolean) {
  return useQuery({ queryKey: TWO_STEP_KEY, queryFn: () => twoStepApi(apiClient).status(), enabled, staleTime: 5 * 60_000 });
}

const useIsAdmin = () => useAuthStore((s) => (s.user?.roles ?? []).includes(ADMIN_ROLE));

/** The red banner above every page for administrators while two-step sign-in is off on the server (only they can fix it). */
export function TwoStepOffBanner({ frameClass = '' }: { frameClass?: string }) {
  const isAdmin = useIsAdmin();
  const s = useTwoStep(isAdmin).data;
  if (!isAdmin || !s || s.on !== false) return null;
  return (
    <div className={frameClass}>
      <div role="status" data-two-step-off className="mt-3 flex items-start gap-3 rounded-xl border border-danger/50 bg-danger-soft px-3 py-2 text-sm text-ink">
        <svg className="mt-0.5 flex-none text-danger" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" />
          <path d="M12 8v5M12 16.5v.01" />
        </svg>
        <p className="min-w-0 flex-1">
          {s.reason === 'email-not-set-up' ? (
            <>
              <strong className="font-semibold text-danger">{t('Two-step sign-in is off: email isn’t set up on the server.')}</strong>{' '}
              {t('Admins and Managers sign in with their password alone until email works.')}
            </>
          ) : (
            <>
              <strong className="font-semibold text-danger">{t('Two-step sign-in is switched off on the server.')}</strong>{' '}
              {t('Remove {setting} from the server’s environment variables to switch it back on.', { setting: 'ADMIN_TWO_STEP=off' })}
            </>
          )}
        </p>
      </div>
    </div>
  );
}

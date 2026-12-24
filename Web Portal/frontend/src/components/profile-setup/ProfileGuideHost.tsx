import { lazy, Suspense, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { profileSetupApi } from '../../api/profile-setup';
import { readDraft, useProfileGuide, useProfileState } from '../../lib/profile-setup';
import { useAuthStore } from '../../stores/auth-store';
import { ME_KEY } from '../../lib/own-user';
import { useTourStore } from '../training/tour-store';
import { useTrainingAccess } from '../training/training-queries';

// The window loads when it opens (the main script stays small).
const ProfileGuide = lazy(() => import('./ProfileGuide').then((m) => ({ default: m.ProfileGuide })));

/** The address that opens it (a reminder's link): /dashboard?complete-profile=1. */
export const GUIDE_PARAM = 'complete-profile';
/** How often a window still to open looks for a free moment. */
export const LOOK_EVERY_MS = 1000;

const typing = () => {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};
/** Nothing else is open and the person isn't in the middle of something. */
const pageIsFree = () => document.visibilityState !== 'hidden' && navigator.onLine !== false && !typing() && !document.querySelector('[role="dialog"], [role="alertdialog"]');

/**
 * Where "Complete your profile" lives in the app shell (owner, 21 Dec 2026). It opens by itself ONCE, for an account's
 * first sign-in after the update: after the first-time tour ends (or is skipped), never over another window, never
 * while an administrator is signed in as them (the server sends no `profile` then). The server hands that one opening
 * to one tab. Otherwise it opens from the Dashboard notice, Settings, the account menu or a reminder.
 */
export function ProfileGuideHost() {
  const state = useProfileState();
  const { open, step, start, close } = useProfileGuide();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const asked = params.has(GUIDE_PARAM);
  useEffect(() => {
    if (!asked) return;
    start();
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(GUIDE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [asked]);

  const access = useTrainingAccess(state !== null);
  const tour = useTourStore();
  // Whether there is a tour is known, and it isn't waiting to open or open now.
  const tourOver = access.isSuccess && !tour.open && (access.data?.tour?.show !== true || tour.autoShown);
  const due = state?.guideDue === true && !open;
  useEffect(() => {
    if (!due || !tourOver) return;
    let stopped = false;
    let claimed = false;
    let asking = false;
    const stop = () => {
      stopped = true;
      window.clearInterval(timer);
    };
    const look = async () => {
      if (stopped || asking || !pageIsFree()) return;
      if (!claimed) {
        asking = true;
        const answer = await profileSetupApi(apiClient)
          .shown()
          .catch(() => null);
        asking = false;
        if (stopped) return;
        // Another tab has it, or the server couldn't say: not here, not now.
        if (!answer?.open) return stop();
        claimed = true;
        if (!pageIsFree()) return;
      }
      stop();
      start();
      void qc.invalidateQueries({ queryKey: ME_KEY });
    };
    const timer = window.setInterval(() => void look(), LOOK_EVERY_MS);
    return stop;
  }, [due, tourOver, start, qc]);

  // A birthday typed on this device and never saved is saved now (owner, 24 Dec 2026: "some users filled but still it's
  // not showing"). Not while the window is open: it has its own saving.
  const myId = useAuthStore((s) => s.user?.id);
  const noBirthday = !open && !!state && state.missing.includes('birthday') && !state.birthdayDeclined;
  useEffect(() => {
    if (!noBirthday || !myId || readDraft(myId, 'birthday') === null) return;
    void import('../birthdays/birthday-refresh').then((m) => m.recoverTypedBirthday(qc, myId)).catch(() => undefined);
  }, [noBirthday, myId, qc]);

  if (!open || !state) return null;
  return (
    <Suspense fallback={null}>
      <ProfileGuide state={state} start={step} onClose={close} />
    </Suspense>
  );
}

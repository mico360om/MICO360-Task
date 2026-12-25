import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useInstallApp } from '../../lib/install-app';
import { isImpersonating } from '../../lib/impersonation';
import { pageIsFree } from '../../lib/page-free';

// Loaded only once it is time to ask, or the steps are asked for (the main script stays small).
const loadPrompt = () => import('./InstallPrompt');
const InstallPrompt = lazy(() => loadPrompt().then((m) => ({ default: m.InstallPrompt })));
const InstallGuide = lazy(() => import('./InstallGuide').then((m) => ({ default: m.InstallGuide })));

/** The site is used this long (on screen, in this page) before the prompt comes up. */
export const USE_BEFORE_MS = 45_000;
const TICK_MS = 1000;

/** Pages where the corner belongs to something else: a conversation's box, a door screen being confirmed. */
const NOT_ON = /^\/(chat|mico-ai|door)(\/|$)/;

/**
 * The install prompt's place in the staff shell (owner, 25 Dec 2026). From the second day the site is used on this
 * device, after 45 seconds on screen, in a moment when nothing else is going on, the small prompt comes up — once per
 * page, and only while this device may be asked (lib/install-app). Whenever something else needs the room (a window, a
 * menu, a field, another notice, no internet) it steps aside and comes back after. Never while an administrator is
 * signed in as someone. The steps (iPhone, iPad, Mac, Firefox) open from here too, for the account menu as well.
 */
export function InstallPromptHost() {
  const { mayAsk, promptOpen, guideOpen, used, claim } = useInstallApp();
  const { pathname } = useLocation();
  const allowed = !NOT_ON.test(pathname) && !isImpersonating();
  const seen = useRef(0);

  // The first day of use is kept, and the days looked at again when the page comes back on screen.
  useEffect(() => {
    if (isImpersonating()) return;
    const look = () => {
      if (document.visibilityState !== 'hidden') used();
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [used]);

  // Time on screen, counted from the page's start: the browser's offer may come late.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      seen.current += TICK_MS;
      if (seen.current >= USE_BEFORE_MS) setReady(true);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [ready]);

  const waiting = ready && mayAsk && allowed;
  useEffect(() => {
    if (!waiting) return;
    let busy = false;
    const timer = window.setInterval(() => {
      if (busy || !pageIsFree()) return;
      busy = true;
      // Its code first: were it not to load (a new version just went live), nothing was asked.
      void loadPrompt()
        .then(claim)
        .catch(() => window.clearInterval(timer));
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [waiting, claim]);

  return (
    <Suspense fallback={null}>
      {promptOpen ? <InstallPrompt allowed={allowed} /> : null}
      {guideOpen ? <InstallGuide /> : null}
    </Suspense>
  );
}

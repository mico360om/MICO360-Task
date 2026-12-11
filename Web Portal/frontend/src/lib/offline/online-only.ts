import { useEffect, useState } from 'react';
import { offlineMode } from './mode';

/**
 * Offline app (Task 15, design §7, owner answer Q2): what can't work without a connection is shown, disabled and
 * marked — never hidden, never failing after a tap. Only the installed app offline; a normal tab behaves as today.
 */

/** The tooltip (and accessible description) on every online-only control while offline. */
export const NEEDS_INTERNET = 'Needs internet';

/** The card an online-only page shows offline. */
export const PAGE_NEEDS_INTERNET = 'This page needs internet. You’re offline — it opens when you’re back online.';

/**
 * Pages the offline copy doesn't serve: administration, reports, MICO AI, the server's search, meeting rooms,
 * course management (the brief's /learning/manage is /training/manage here), the Recycle Bin and imports.
 */
export const ONLINE_ONLY_ROUTES: readonly string[] = [
  '/admin',
  '/reports',
  '/mico-ai',
  '/search',
  '/rooms',
  '/door/confirm',
  '/training/manage',
  '/learning/manage',
  '/recycle-bin',
  '/import',
  '/imports',
];

/** The path is one of the online-only pages (the page itself or a page under it). */
export function isOnlineOnlyRoute(path: string): boolean {
  return ONLINE_ONLY_ROUTES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Right now: the installed app, and the browser says there is no connection. */
export function needsInternetNow(): boolean {
  return offlineMode() === 'installed' && typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** As needsInternetNow, following the connection (a normal tab: always false). */
export function useNeedsInternet(): boolean {
  const [need, setNeed] = useState(needsInternetNow);
  useEffect(() => {
    const update = () => setNeed(needsInternetNow());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return need;
}

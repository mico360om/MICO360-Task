import { useEffect, useState } from 'react';
import { offlineMode } from './mode';
import { msg } from '../i18n';

/**
 * Offline app (Task 15, design §7, owner answer Q2): what can't work without a connection is shown, disabled and
 * marked — never hidden, never failing after a tap. Only the installed app offline; a normal tab behaves as today.
 */

/** The person's offline database can't be written on this device (task-actions; the Sync panel's words). */
export const OFFLINE_SAVE_FAILED = msg('Can’t save offline on this device');

/** The tooltip (and accessible description) on every online-only control while offline. */
export const NEEDS_INTERNET = msg('Needs internet');

/** The card an online-only page shows offline. */
export const PAGE_NEEDS_INTERNET = msg('This page needs internet. You’re offline — it opens when you’re back online.');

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
  // Fix round 1: the person's own settings and profile are saved on the server only.
  '/settings',
  '/profile',
  // Final re-review: chat is not in the saved copy (final review I6), so offline it needs internet.
  '/chat',
  // The decisions list is searched on the server.
  '/decisions',
];

/** The path is one of the online-only pages (the page itself or a page under it). */
export function isOnlineOnlyRoute(path: string): boolean {
  return ONLINE_ONLY_ROUTES.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Task 16: pages a normal tab still opens with no internet — they keep their own copy, as before the offline app
 * (v1.17 inspections; a door screen's last schedule). Every other page in a tab opened offline shows the card.
 */
export const TAB_OFFLINE_ROUTES: readonly string[] = ['/inspections', '/door'];

/** The path is one a tab still opens offline (the page itself or a page under it). */
export function isTabOfflineRoute(path: string): boolean {
  return !isOnlineOnlyRoute(path) && TAB_OFFLINE_ROUTES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Right now: a normal tab (never the installed app), and the browser says there is no connection. */
export function tabOpenedOffline(): boolean {
  return offlineMode() === 'tab' && typeof navigator !== 'undefined' && navigator.onLine === false;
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

/** Fix round 1: what the app says when a change that isn't marked is tried offline (the api client's safety net). */
export const NEEDS_INTERNET_NOW = msg('Needs internet — this works when you’re back online.');

/**
 * Fix round 1 (the safety net): the api client refused a change in the installed app offline — before any network
 * call. A TypeError, as a failed fetch is, so whatever would have kept the change (runOrQueue's no-connection
 * check, the chat outbox) still keeps it; anything else shows NEEDS_INTERNET_NOW.
 */
export class NeedsInternetError extends TypeError {
  constructor() {
    super(NEEDS_INTERNET_NOW);
    this.name = 'NeedsInternetError';
  }
}

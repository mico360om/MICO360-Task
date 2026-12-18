import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initTheme } from './lib/theme';
import { initDensity } from './lib/density';
import { initAppearance } from './lib/appearance';
import { installTruncationTips } from './lib/truncation-tips';
import { createAppQueryClient } from './lib/query-client';
import { bindFileLinkRefresh } from './lib/file-link-refresh';
import { bindQueryCacheToSession } from './lib/session-lifecycle';
import { bindQueryCacheToCompanyPick } from './lib/company-scope';
import { initAuthSync, readStoredSession, setLogoutInterceptor, useAuthStore } from './stores/auth-store';
import { isImpersonating } from './lib/impersonation';
import { bindCompanyPickToSession, companyPickFor, useCompanyStore } from './stores/company-store';
import { installKeyboardAwareness } from './lib/keyboard-aware';
import { browserServiceWorkerWorld, setUpServiceWorker } from './lib/service-worker';
import { installErrorReporting } from './lib/error-reporting';
import { installPreloadRecovery, startUpdateWatcher } from './lib/update-recovery';
import { startInstallApp } from './lib/install-app';
import { apiBaseUrl, apiClient } from './api/client';
import { configApi } from './api/config';
import { usersApi } from './api/users';
import { RUNNING_BUILD } from './lib/release';
import { offlineMode } from './lib/offline/mode';
import { requestSyncLater, startOffline, startOfflineWithin } from './lib/offline/lazy';
import { initLanguage } from './lib/i18n';
import './index.css';

// 1.22.4: first of all, what goes wrong in this browser is sent to System Settings → Error log
// (errors, blocked files and scripts, slow pages). It never throws; the page works the same without it.
installErrorReporting({ baseUrl: apiBaseUrl, getToken: () => useAuthStore.getState().accessToken });
// 1.23.2: after an update, an open page loads the new build by itself (a page's missing code reloads to
// it once; a newer build noticed on focus or every 10 minutes is loaded at the next move to another page).
installPreloadRecovery();
startUpdateWatcher();
// Installable website (13 Nov 2026): listen for the browser's install offer from the start (it can come
// before the page renders); the Dashboard card and the account menu offer it.
startInstallApp();

initTheme(); // apply the persisted light/dark/system choice before first paint
// Arabic version (Dec 2026): this device's language — <html lang dir> at once; the page is drawn once its words arrive.
const languageReady = initLanguage();
initDensity(); // and the person's rows — compact, comfortable or detailed (their last on this device; the account's follows)
initAppearance(); // 1.23.8: their folded menu and board column width, the same way
installTruncationTips(); // 1.23.8: any cut-short text shows its whole words on hover, keyboard focus and a long press
installKeyboardAwareness(); // keep the field being typed in (and its buttons) above a phone keyboard

const queryClient = createAppQueryClient();

// Speed pass (Dec 2026): the sign-in page is its own file (App.tsx). Nobody signed in on this device: start
// fetching it now, beside the rest of the start-up, so the form doesn't wait for a second round trip.
if (!readStoredSession()?.accessToken) void import('./pages/LoginPage').catch(() => {});

// Signing out (or another person signing in) drops every cached query; tabs share one session.
bindQueryCacheToSession(queryClient);
initAuthSync();
// Sign in as (12 Dec 2026): Log out while signed in as someone (or that session ending) goes back to the
// administrator's own account, never signs them out.
setLogoutInterceptor((reason) => {
  if (!isImpersonating()) return false;
  void import('./lib/impersonation-actions').then((m) => m.returnToAdmin(reason === 'user' ? 'signed-out' : 'expired'));
  return true;
});
// The company picked in the top bar: the signed-in person's own (kept on this device); changing it,
// or the server saying their companies changed, resets every list read for the old company.
bindCompanyPickToSession();
bindQueryCacheToCompanyPick(queryClient);
// 1.23.29: task and chat files come as links that work about a day — lists left open get new ones in time,
// and a picture whose link stopped working has its list read again.
bindFileLinkRefresh(queryClient);

// The offline database code: imported when the installed app first opens a person's database (a tab never does).
const openOfflineStore = (id: string) => import('./lib/offline/db').then((m) => m.openOfflineStore(id));
const readUserId = () => useAuthStore.getState().user?.id ?? readStoredSession()?.user?.id ?? null;
const subscribeUser = (cb: (id: string | null) => void) =>
  useAuthStore.subscribe((state, prev) => state.user?.id !== prev.user?.id && cb(state.user?.id ?? null));

// Installed app only (a normal tab does nothing here), under the offline guard (Task 14): each person's own copy,
// wiped when they sign out, locked past the administrator's time limit without reaching the server, and none at
// all while an administrator has offline use off.
// - The saved copy: put back what this person last saw, so pages open without internet. Waits at most 1.5 s, then
//   renders anyway.
// - The background sync: a copy of everything this person can see (on open, back online, shown again, every 10
//   minutes while visible, after a change is queued), sending queued changes first.
// First-load size: the restore code and the sync are imported only when the guard starts them (the installed
// app); a normal tab never loads them (lib/offline/lazy).
const loadSync = () => import('./lib/offline/sync');
// The first render waits for this at most ~4 s (startOfflineWithin): the guard then finishes in the background.
void startOfflineWithin(() =>
  startOffline({
    mode: offlineMode,
    loadCache: async () => {
      const { startOfflineCache } = await import('./lib/offline/persist');
      return (mayRestore) =>
        startOfflineCache(queryClient, {
          mode: offlineMode,
          readUserId,
          // The person's own pick (their saved one until the picker has loaded them).
          companyPick: companyPickFor,
          subscribeUser,
          openStore: (id) => openOfflineStore(id),
          buster: `${RUNNING_BUILD.version}:1`,
          mayRestore,
        });
    },
    loadSync: async () => {
      const [{ startOfflineSync }, { createAppOutbox }, { offlineApi }] = await Promise.all([loadSync(), import('./lib/offline/send'), import('./api/offline')]);
      return () =>
        startOfflineSync(queryClient, {
          mode: offlineMode,
          readUserId,
          subscribeUser,
          openStore: (id) => openOfflineStore(id),
          config: () => configApi(apiClient).get(),
          // Each person's snapshot is read as them only (never sent once someone else is signed in).
          api: (id) => offlineApi(apiClient.forUser(id)),
          makeOutbox: (store, userId) => createAppOutbox(store, userId),
        });
    },
    guard: async (lazyDeps) =>
      (await import('./lib/offline/guard')).startOfflineGuard({
        ...lazyDeps,
        readUserId,
        subscribeUser,
        openStore: (id) => openOfflineStore(id),
        config: () => configApi(apiClient).get(),
        // Only the server taking this person's session unlocks the copy (the public /config doesn't).
        confirm: (id) => usersApi(apiClient.forUser(id)).me().then(() => true),
        clearCache: () => queryClient.clear(),
      }),
  }),
).finally(() => void languageReady.finally(renderApp));
// Another company picked in the top bar: its copy is read at once.
useCompanyStore.subscribe((state, prev) => state.pick !== prev.pick && requestSyncLater({ mode: offlineMode, loadSync }));

function renderApp() {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

// Production builds: the service worker (public/sw.js) lets an opened inspection load again without
// signal. Set up once the page has loaded, so it never slows the first paint. Vite's dev server is
// left alone (see lib/service-worker).
if (document.readyState === 'complete') void setUpServiceWorker(browserServiceWorkerWorld());
else window.addEventListener('load', () => void setUpServiceWorker(browserServiceWorkerWorld()), { once: true });

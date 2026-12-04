import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import { webPushApi } from '../../api/web-push';
import { browserPushWorld, createWebPush, type PushState, type WebPush } from '../../lib/web-push';
import { useAuthStore } from '../../stores/auth-store';
import { useInstallApp } from '../../lib/install-app';
import { Toggle } from '../ui/Toggle';

/**
 * 1.28 Notices on the installed website. Settings → Notifications: "Phone notices on this device" (this
 * browser only; the Phone column, quiet hours and Pause decide which notices come). The installed app
 * (its own window) offers it once with a banner (design R4).
 */
let shared: WebPush | null = null;
/** The page's one web-push helper (the browser's own world and the API). */
export function pageWebPush(): WebPush {
  shared ??= createWebPush(browserPushWorld(), webPushApi(apiClient));
  return shared;
}

export const WEB_PUSH_STATE_KEY = ['web-push-state'] as const;
export const BANNER_DONE_KEY = 'mico360.webPush.bannerDone';

function useWebPushState(webPush: WebPush) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const q = useQuery({ queryKey: [...WEB_PUSH_STATE_KEY, userId], queryFn: () => webPush.state(userId), enabled: !!userId, staleTime: 60_000 });
  return { userId, state: q.data, isLoading: q.isLoading };
}

const BLOCKED = 'Notices are blocked for this site in the browser’s settings. Allow them there, then turn this on.';
const UNSUPPORTED = 'This browser can’t show notices from the site. Install the app, or use a recent Chrome, Edge, Firefox or Safari.';

export function WebPushSetting({ webPush = pageWebPush() }: { webPush?: WebPush }) {
  const qc = useQueryClient();
  const { userId, state } = useWebPushState(webPush);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const on = state === 'on';

  const flip = async () => {
    if (!userId || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const next: PushState = on ? (await webPush.turnOff(), 'off') : await webPush.turnOn(userId);
      qc.setQueryData([...WEB_PUSH_STATE_KEY, userId], next);
    } catch (err) {
      // Security review (Dec 2026): 409 — this browser still gets notices for someone signed in here; the
      // server's words say what to do (they sign out first). Anything else: try again.
      if (!on && err instanceof ApiError && err.status === 409) setProblem(err.message);
      else setProblem(on ? 'Couldn’t turn notices off. Please try again.' : 'Couldn’t turn notices on. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const note = state === 'blocked' ? BLOCKED : state === 'unsupported' ? UNSUPPORTED : 'Notices from the Phone column come to this device, also when the site is closed. Tap one to open its task or meeting.';
  return (
    <div data-web-push className="mb-4 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink" id="web-push-label">
            Phone notices on this device
          </div>
          <div id="web-push-hint" className="text-xs text-ink-2">
            {note}
          </div>
        </div>
        <Toggle on={on} onChange={() => void flip()} label="Phone notices on this device" describedBy="web-push-hint" disabled={busy || state === undefined || state === 'unsupported'} />
      </div>
      {problem ? (
        <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function bannerDone(): boolean {
  try {
    return localStorage.getItem(BANNER_DONE_KEY) === '1';
  } catch {
    return true; // can't remember a choice: don't keep asking
  }
}
function markBannerDone(): void {
  try {
    localStorage.setItem(BANNER_DONE_KEY, '1');
  } catch {
    /* private window */
  }
}

/** The installed app's one-time offer (either answer hides it for good on this device). */
export function WebPushBanner({ webPush = pageWebPush(), installed, frameClass = '' }: { webPush?: WebPush; installed?: boolean; frameClass?: string }) {
  const install = useInstallApp();
  const isInstalled = installed ?? install.installed;
  const qc = useQueryClient();
  const { userId, state } = useWebPushState(webPush);
  const [hidden, setHidden] = useState(bannerDone);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // After a page load, tell the server about this browser again (silent; only if it is on here).
    if (userId) void webPush.resync(userId);
  }, [userId, webPush]);
  if (hidden || !isInstalled || state !== 'off' || !userId) return null;
  const done = () => {
    markBannerDone();
    setHidden(true);
  };
  const turnOn = async () => {
    setBusy(true);
    try {
      qc.setQueryData([...WEB_PUSH_STATE_KEY, userId], await webPush.turnOn(userId));
    } catch {
      /* Settings → Notifications can try again */
    } finally {
      setBusy(false);
      done();
    }
  };
  return (
    <div className={frameClass}>
      <div role="region" aria-label="Notices on this device" data-web-push-banner className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2 text-sm text-ink">
        <svg className="flex-none text-brand" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <p className="min-w-0 flex-1">
          <strong className="font-semibold">Get notices on this device?</strong> Tasks and meetings that need you, also when the app is closed.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={done} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-ground [@media(pointer:coarse)]:min-h-11">
            Not now
          </button>
          <button type="button" onClick={() => void turnOn()} disabled={busy} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white shadow-brand disabled:opacity-60 [@media(pointer:coarse)]:min-h-11">
            Turn on
          </button>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../lib/api-client';
import type { PushState, WebPush } from '../../lib/web-push';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { pageWebPush, useWebPushState, WEB_PUSH_DEVICE_KEY, WEB_PUSH_STATE_KEY } from './WebPushBanner';
import { msg, t } from '../../lib/i18n';

export { BANNER_DONE_KEY, pageWebPush, WEB_PUSH_DEVICE_KEY, WEB_PUSH_STATE_KEY, WebPushBanner } from './WebPushBanner';

/** Settings → Notifications & emails → "Notices on this device" (this browser only; the Phone column, quiet hours and Pause decide which notices come). */
const BLOCKED = msg('Notices are blocked for this site in the browser’s settings. Allow them there, then turn this on.');
const UNSUPPORTED = msg('This browser can’t show notices from the site. Install the app, or use a recent Chrome, Edge, Firefox or Safari.');

/** The card's chip: what this browser does now. */
function pushChip(state: PushState | undefined): SettingChip | null {
  switch (state) {
    case 'on':
      return { text: t('On this device'), tone: 'success' };
    case 'off':
      return { text: t('Off'), tone: 'neutral' };
    case 'blocked':
      // Notices are blocked for the site in the browser's settings.
      return { text: t('Not allowed'), tone: 'neutral' };
    case 'unsupported':
      return { text: t('Not available here'), tone: 'neutral' };
    default:
      return null;
  }
}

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
      else setProblem(on ? t('Couldn’t turn notices off. Please try again.') : t('Couldn’t turn notices on. Please try again.'));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: WEB_PUSH_DEVICE_KEY });
    }
  };

  const note = state === 'blocked' ? t(BLOCKED) : state === 'unsupported' ? t(UNSUPPORTED) : t('Notices from the Phone column come to this device, also when the site is closed. Tap one to open its task or meeting.');
  return (
    <section data-web-push className="card card-pad h-full" aria-labelledby="web-push-heading">
      <SettingCardTitle id="web-push-heading" icon="phone" chip={pushChip(state)}>
        {t('Notices on this device')}</SettingCardTitle>
      <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink" id="web-push-label">
            {t('Phone notices on this device')}</div>
          <div id="web-push-hint" className="text-xs text-ink-2">
            {note}
          </div>
        </div>
        <Toggle on={on} onChange={() => void flip()} label={t('Phone notices on this device')} describedBy="web-push-hint" disabled={busy || state === undefined || state === 'unsupported'} />
      </div>
      {problem ? (
        <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

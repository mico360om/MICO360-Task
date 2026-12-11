import { useEffect, useState } from 'react';
import { offlineMode } from '../../lib/offline/mode';
import { useOfflineSyncState } from '../../lib/offline/sync-state';
import { useDateSettings } from '../../lib/useDatePrefs';
import { TOUCH_TALL } from '../../lib/touch';
import { SyncStatus } from '../SyncStatus';
import { openSyncPanel } from './sync-panel-store';
import { SYNC_WORDS, whenText } from './sync-words';
import { useSyncItems } from './useSyncItems';
import { offlineUseOff } from '../../lib/offline/lock';

/** The browser says there is no connection (following it). */
function useBrowserOffline(): boolean {
  const read = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  const [offline, setOffline] = useState(read);
  useEffect(() => {
    const update = () => setOffline(read());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline;
}

/** Re-render every minute ("10:42" becomes "11 Dec, 10:42" after midnight). */
function useMinuteTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
}

type Tone = 'danger' | 'warning' | 'neutral';
type Part = { text: string; tone: Tone; icon: 'alert' | 'clock' | 'cloud-off' };

const TONE: Record<Tone, string> = {
  danger: 'border-danger/30 bg-danger-soft text-danger',
  warning: 'border-warning/40 bg-warning-soft text-ink',
  neutral: 'border-line text-ink-2',
};

/** Each state has its own shape, so the chip never means something by colour alone. */
function ChipIcon({ name }: { name: Part['icon'] | 'cloud-check' }) {
  const paths: Record<typeof name, string> = {
    alert: 'M12 3l9.5 17h-19L12 3zM12 10v4M12 17.5v.01',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
    'cloud-off': 'M3 3l18 18M8.5 8.6A5 5 0 0 0 7 12.1 4 4 0 0 0 7.5 20H17m3.2-1.6A3.5 3.5 0 0 0 18 12a6 6 0 0 0-7.7-5.7',
    'cloud-check': 'M7.5 19a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 19h-10zM9.5 14l2 2 3.5-3.5',
  };
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
      <path d={paths[name]} />
    </svg>
  );
}

/**
 * Offline app (Task 15, design §7): the installed app's sync state in the top bar — "Offline · last synced 10:42",
 * "3 waiting to send", "1 need your review" (changes held for a decision or refused), or "Can't save offline on this
 * device" when the person's offline database couldn't be opened. Online with nothing waiting: a small cloud tick.
 * Always a button that opens the Sync panel; count changes are announced politely. On a phone, the shape and the
 * number (the words are its name).
 */
export function OfflineChip() {
  const { waitingCount, reviewCount } = useSyncItems();
  const storeFailed = useOfflineSyncState((s) => s.storeFailed);
  const lastSyncAt = useOfflineSyncState((s) => s.lastSyncAt);
  const offline = useBrowserOffline();
  const { timeZone } = useDateSettings();
  useMinuteTick();
  const time = whenText(lastSyncAt, timeZone);
  // Fix round 1 (M-8): offline use turned off by an administrator — nothing is synced, so no time is shown.
  const off = offlineUseOff();

  const parts: Part[] = [];
  if (storeFailed) parts.push({ text: SYNC_WORDS.storeFailed, tone: 'danger', icon: 'alert' });
  if (offline) parts.push({ text: off ? SYNC_WORDS.offlineOnly : SYNC_WORDS.offline(time), tone: 'neutral', icon: 'cloud-off' });
  if (reviewCount > 0) parts.push({ text: SYNC_WORDS.review(reviewCount), tone: 'danger', icon: 'alert' });
  if (waitingCount > 0) parts.push({ text: SYNC_WORDS.waiting(waitingCount), tone: 'warning', icon: 'clock' });

  const summary = parts.length ? parts.map((p) => p.text).join('. ') : off ? SYNC_WORDS.synced : SYNC_WORDS.lastSynced(time);
  const lead = parts.find((p) => p.tone === 'danger') ?? parts.find((p) => p.tone === 'warning') ?? parts[0];
  const count = reviewCount || waitingCount;

  return (
    <>
      <button
        type="button"
        data-offline-chip
        onClick={openSyncPanel}
        aria-haspopup="dialog"
        aria-label={`${SYNC_WORDS.title}: ${summary}`}
        title={summary}
        className={`inline-flex max-w-[16rem] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-ground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 lg:max-w-[28rem] ${TOUCH_TALL} ${TONE[lead?.tone ?? 'neutral']}`}
      >
        <ChipIcon name={lead?.icon ?? 'cloud-check'} />
        {parts.length ? (
          <>
            {/* A phone: the number (or nothing more for offline alone); the words from sm up. */}
            {count > 0 ? (
              <span className="tabular-nums sm:hidden" aria-hidden="true">
                {count}
              </span>
            ) : null}
            <span className="hidden min-w-0 items-center gap-1.5 truncate sm:inline-flex">
              {parts.map((p, i) => (
                <span key={p.text} className="inline-flex min-w-0 items-center gap-1.5">
                  {i > 0 ? (
                    <span aria-hidden="true" className="opacity-60">
                      ·
                    </span>
                  ) : null}
                  <span className="truncate">{p.text}</span>
                </span>
              ))}
            </span>
          </>
        ) : null}
      </button>
      {/* Count changes are told to screen readers without moving focus. */}
      <span data-offline-chip-live aria-live="polite" className="sr-only">
        {parts.length ? `${SYNC_WORDS.title}: ${summary}` : ''}
      </span>
    </>
  );
}

/** The top bar's sync control: the offline chip in the installed app; a normal tab keeps SyncStatus, unchanged. */
export function SyncIndicator() {
  return offlineMode() === 'installed' ? <OfflineChip /> : <SyncStatus />;
}

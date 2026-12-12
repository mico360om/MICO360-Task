import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { configApi } from '../../api/config';
import { DEFAULT_MAX_DAYS, offlineUseOff, useOfflineLockStore } from '../../lib/offline/lock';
import { useOfflineSyncState } from '../../lib/offline/sync-state';
import { TOUCH_TALL } from '../../lib/touch';
import { useDateSettings } from '../../lib/useDatePrefs';
import { useAuthStore } from '../../stores/auth-store';
import { useMinuteTick } from './hooks';
import { openSyncPanel } from './sync-panel-store';
import { BADGE_WORDS, badgeWhen, SYNC_WORDS } from './sync-words';
import { useSyncItems } from './useSyncItems';

const DAY_MS = 24 * 3600_000;

type Tone = 'success' | 'warning' | 'danger' | 'neutral';
type Icon = 'check' | 'sync' | 'clock' | 'alert';

/** The existing status tones (the top bar's chip uses the same). Each with its own soft fill: legible on the welcome band. */
const TONE: Record<Tone, string> = {
  success: 'border-success/30 bg-success-soft text-success',
  warning: 'border-warning/40 bg-warning-soft text-ink',
  danger: 'border-danger/30 bg-danger-soft text-danger',
  neutral: 'border-line bg-surface text-ink-2',
};

const PATHS: Record<Icon, string> = {
  check: 'M7.5 19a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 19h-10zM9.5 14l2 2 3.5-3.5',
  sync: 'M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18 3v4.5h-4.5M6 21v-4.5h4.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  alert: 'M12 3l9.5 17h-19L12 3zM12 10v4M12 17.5v.01',
};

export interface BadgeState {
  text: string;
  tone: Tone;
  icon: Icon;
}

/**
 * Which one state the badge shows, most urgent first: can't keep a copy / locked, changes waiting, a sync running,
 * no copy yet, an old copy (over 24 h, or within a day of the administrator's limit), else ready.
 */
export function badgeState(s: {
  storeFailed: boolean;
  locked: boolean;
  waitingCount: number;
  syncing: boolean;
  lastSyncAt: string | null;
  maxDays: number;
  timeZone: string;
  now?: number;
}): BadgeState {
  const now = s.now ?? Date.now();
  if (s.storeFailed) return { text: SYNC_WORDS.storeFailed, tone: 'danger', icon: 'alert' };
  if (s.locked) return { text: BADGE_WORDS.notReady, tone: 'danger', icon: 'alert' };
  if (s.waitingCount > 0) return { text: BADGE_WORDS.waiting(s.waitingCount), tone: 'warning', icon: 'clock' };
  if (s.syncing) return { text: s.lastSyncAt ? BADGE_WORDS.syncing : BADGE_WORDS.firstSync, tone: 'neutral', icon: 'sync' };
  const at = s.lastSyncAt ? Date.parse(s.lastSyncAt) : NaN;
  if (!Number.isFinite(at)) return { text: BADGE_WORDS.notReady, tone: 'neutral', icon: 'alert' };
  const age = now - at;
  const nearLimit = s.maxDays > 0 && age > (s.maxDays - 1) * DAY_MS;
  if (age > DAY_MS || nearLimit) return { text: BADGE_WORDS.stale, tone: 'warning', icon: 'clock' };
  return { text: BADGE_WORDS.ready(badgeWhen(at, s.timeZone, new Date(now))), tone: 'success', icon: 'check' };
}

/**
 * The dashboard's "Offline ready" badge (12 Dec 2026): in the installed app, whether this device's offline copy is
 * safe to take on site and when it was last synced. Reads the same sync state as the top bar's chip; opens the same
 * Sync panel. Hidden when signed out or while an administrator has offline use turned off.
 */
export function OfflineReadyBadge() {
  const signedIn = useAuthStore((s) => !!s.user);
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  const { waitingCount } = useSyncItems();
  const storeFailed = useOfflineSyncState((s) => s.storeFailed);
  const lastSyncAt = useOfflineSyncState((s) => s.lastSyncAt);
  const syncing = useOfflineSyncState((s) => s.syncing);
  const locked = useOfflineLockStore((s) => s.locked);
  const { timeZone } = useDateSettings();
  useMinuteTick();

  if (!signedIn || offlineUseOff() || configQ.data?.offline?.enabled === false) return null;
  const maxDays = configQ.data?.offline?.maxDays ?? DEFAULT_MAX_DAYS;
  const state = badgeState({ storeFailed, locked, waitingCount, syncing, lastSyncAt, maxDays, timeZone });

  return (
    <button
      type="button"
      data-offline-ready
      data-tone={state.tone}
      onClick={openSyncPanel}
      aria-haspopup="dialog"
      aria-label={`${state.text}. ${BADGE_WORDS.open}`}
      title={state.text}
      className={`inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-soft transition-colors hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${TOUCH_TALL} ${TONE[state.tone]}`}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none${state.icon === 'sync' ? ' motion-safe:animate-spin' : ''}`}>
        <path d={PATHS[state.icon]} />
      </svg>
      <span className="min-w-0 truncate">{state.text}</span>
    </button>
  );
}


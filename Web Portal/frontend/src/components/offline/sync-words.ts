import { clockText, dateTimeText, dayKeyIn, instantDayText } from '../../lib/i18n/day-words-l10n';
import { OFFLINE_SAVE_FAILED } from '../../lib/offline/online-only';

/** Offline app (Task 15): the chip's and the Sync panel's words (the design's plain English, as briefed). */
export const SYNC_WORDS = {
  offline: (time: string | null) => (time ? `Offline · last synced ${time}` : 'Offline · not synced yet'),
  waiting: (n: number) => `${n} waiting to send`,
  review: (n: number) => `${n} need your review`,
  storeFailed: OFFLINE_SAVE_FAILED,
  title: 'Sync',
  syncNow: 'Sync now',
  lastSynced: (time: string | null) => (time ? `Last synced ${time}` : 'Not synced yet'),
  groups: { waiting: 'Waiting to send', review: 'Needs your review', failed: 'Couldn’t send', sent: 'Sent recently' },
  retry: 'Retry',
  discard: 'Discard',
  keepMine: 'Keep mine',
  keepTheirs: 'Keep theirs',
  keepBoth: 'Keep both',
  changedBy: (name: string, time: string | null) => (time ? `Changed by ${name} at ${time}` : `Changed by ${name}`),
  yours: 'Yours',
  theirs: 'Theirs',
  sending: 'Sending…',
  nothing: 'Everything is sent.',
  /** While the outbox's first read is on its way (the panel never claims "Everything is sent" before it). */
  reading: 'Reading…',
  synced: 'Synced',
  /** Fix round 1 (M-8): offline while offline use is turned off (no sync time to give). */
  offlineOnly: 'Offline',
  /** Fix round 1 (M-9): several clashes settle together, with Done. */
  done: 'Done',
  pickEach: 'Choose one for each first.',
} as const;

/** "10:42" today, else "10 Dec, 10:42" — in the person's time zone (24-hour, as everywhere on the site). */
export function whenText(at: string | number | Date | null | undefined, timeZone: string, now: Date = new Date()): string | null {
  if (at === null || at === undefined || at === '') return null;
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return dayKeyIn(d, timeZone) === dayKeyIn(now, timeZone) ? clockText(d, timeZone) : dateTimeText(d, timeZone, { year: false });
}

/** The dashboard's "Offline ready" badge (12 Dec 2026): is this device safe to take on site? */
export const BADGE_WORDS = {
  ready: (when: string) => `Offline ready · synced ${when}`,
  firstSync: 'Getting your offline copy…',
  syncing: 'Syncing…',
  waiting: (n: number) => `${n} ${n === 1 ? 'change' : 'changes'} waiting to send`,
  stale: 'Offline copy is old — connect to sync',
  notReady: 'Not ready for offline — connect to the internet once',
  open: 'Open the Sync panel',
} as const;

/** The badge's time: "10:42" today, "yesterday 18:05", else the day ("8 Dec") — in the given time zone. */
export function badgeWhen(at: string | number | Date, timeZone: string, now: Date = new Date()): string {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const day = dayKeyIn(d, timeZone);
  if (day === dayKeyIn(now, timeZone)) return clockText(d, timeZone);
  if (day === dayKeyIn(new Date(now.getTime() - 24 * 3600_000), timeZone)) return `yesterday ${clockText(d, timeZone)}`;
  return instantDayText(d, timeZone, { year: false });
}

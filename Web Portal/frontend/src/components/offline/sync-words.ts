import { clockText, dateTimeText, dayKeyIn, instantDayText } from '../../lib/i18n/day-words-l10n';
import { plural, t } from '../../lib/i18n';
import { OFFLINE_SAVE_FAILED } from '../../lib/offline/online-only';

/** Offline app (Task 15): the chip's and the Sync panel's words. Read as they are drawn (getters), so they follow the language. */
export const SYNC_WORDS = {
  offline: (time: string | null) => (time ? t('Offline · last synced {time}', { time }) : t('Offline · not synced yet')),
  waiting: (n: number) => plural(n, { one: '{count} waiting to send', other: '{count} waiting to send' }),
  review: (n: number) => plural(n, { one: '{count} needs your review', other: '{count} need your review' }),
  get storeFailed() { return t(OFFLINE_SAVE_FAILED); },
  get title() { return t('Sync'); },
  get syncNow() { return t('Sync now'); },
  lastSynced: (time: string | null) => (time ? t('Last synced {time}', { time }) : t('Not synced yet')),
  get groups() { return { waiting: t('Waiting to send'), review: t('Needs your review'), failed: t('Couldn’t send'), sent: t('Sent recently') }; },
  get retry() { return t('Retry'); },
  get discard() { return t('Discard'); },
  get keepMine() { return t('Keep mine'); },
  get keepTheirs() { return t('Keep theirs'); },
  get keepBoth() { return t('Keep both'); },
  changedBy: (name: string, time: string | null) => (time ? t('Changed by {name} at {time}', { name, time }) : t('Changed by {name}', { name })),
  get yours() { return t('Yours'); },
  get theirs() { return t('Theirs'); },
  get sending() { return t('Sending…'); },
  get nothing() { return t('Everything is sent.'); },
  /** While the outbox's first read is on its way (the panel never claims "Everything is sent" before it). */
  get reading() { return t('Reading…'); },
  get synced() { return t('Synced'); },
  /** Fix round 1 (M-8): offline while offline use is turned off (no sync time to give). */
  get offlineOnly() { return t('Offline', undefined, 'sync chip'); },
  /** Fix round 1 (M-9): several clashes settle together, with Done. */
  get done() { return t('Done', undefined, 'sync button'); },
  get pickEach() { return t('Choose one for each first.'); },
};

/** "10:42" today, else "10 Dec, 10:42" — in the person's time zone (24-hour, as everywhere on the site). */
export function whenText(at: string | number | Date | null | undefined, timeZone: string, now: Date = new Date()): string | null {
  if (at === null || at === undefined || at === '') return null;
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return dayKeyIn(d, timeZone) === dayKeyIn(now, timeZone) ? clockText(d, timeZone) : dateTimeText(d, timeZone, { year: false });
}

/** The dashboard's "Offline ready" badge (12 Dec 2026): is this device safe to take on site? */
export const BADGE_WORDS = {
  ready: (when: string) => t('Offline ready · synced {when}', { when }),
  get firstSync() { return t('Getting your offline copy…'); },
  get syncing() { return t('Syncing…'); },
  waiting: (n: number) => plural(n, { one: '{count} change waiting to send', other: '{count} changes waiting to send' }),
  get stale() { return t('Offline copy is old — connect to sync'); },
  get notReady() { return t('Not ready for offline — connect to the internet once'); },
  get open() { return t('Open the Sync panel'); },
};

/** The badge's time: "10:42" today, "yesterday 18:05", else the day ("8 Dec") — in the given time zone. */
export function badgeWhen(at: string | number | Date, timeZone: string, now: Date = new Date()): string {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const day = dayKeyIn(d, timeZone);
  if (day === dayKeyIn(now, timeZone)) return clockText(d, timeZone);
  if (day === dayKeyIn(new Date(now.getTime() - 24 * 3600_000), timeZone)) return t('yesterday {time}', { time: clockText(d, timeZone) });
  return instantDayText(d, timeZone, { year: false });
}

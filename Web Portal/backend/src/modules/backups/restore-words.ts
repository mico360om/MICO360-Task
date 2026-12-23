import { zonedDayKey } from '../../lib/due-date';
import { formatDay } from '../../lib/export-format';
import type { RestoreEntry, RestoreNotice } from './restore-job';

/**
 * Backup and recovery (23 Dec 2026): what the administrators are told about a restore — the bell notice and the
 * email. `{…}` holes so the Arabic catalog (locales/ar/h-backups.json) matches the finished sentences.
 */
export const RESTORE_WORDS = {
  started: {
    title: () => 'A restore has started',
    body: (by: string, when: string) => `${by} started restoring the copy of ${when}. The site will pause for a few minutes.`,
  },
  done: {
    title: () => 'The restore is finished',
    body: (by: string, when: string) => `The site now holds the copy of ${when}, restored by ${by}. Everyone must sign in again. The data from just before the restore is kept as a safety backup for 7 days.`,
  },
  refused: {
    title: () => 'The restore did not start',
    body: (when: string, reason: string) => `The restore of the copy of ${when} stopped before anything was changed: ${reason}`,
  },
  rolledBack: {
    title: () => 'The restore failed and was undone',
    body: (when: string, reason: string) => `The restore of the copy of ${when} failed: ${reason} The safety backup was put back, so the site has the data from just before the restore.`,
  },
  stuck: {
    title: () => 'The restore is stuck and the site is paused',
    body: (when: string, reason: string) => `The restore of the copy of ${when} failed and could not be undone: ${reason} The site stays paused. Follow “If a restore gets stuck” in the backup guide (docs/BACKUPS.md).`,
  },
};

const clocks = new Map<string, Intl.DateTimeFormat>();
/** "20 Dec 2026, 02:00": the company day (as every other date the app writes) and time of a copy. */
export function copyMoment(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  let f = clocks.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    clocks.set(timeZone, f);
  }
  return `${formatDay(zonedDayKey(at, timeZone))}, ${f.format(at)}`;
}

export function restoreNoticeWords(notice: RestoreNotice, entry: Pick<RestoreEntry, 'byName' | 'copyCreatedAt' | 'error'>, timeZone: string): { title: string; message: string; tone: 'success' | 'warning' | 'danger' } {
  const when = copyMoment(entry.copyCreatedAt, timeZone);
  const reason = entry.error ?? 'No reason was given.';
  if (notice === 'started') return { title: RESTORE_WORDS.started.title(), message: RESTORE_WORDS.started.body(entry.byName, when), tone: 'warning' };
  if (notice === 'done') return { title: RESTORE_WORDS.done.title(), message: RESTORE_WORDS.done.body(entry.byName, when), tone: 'success' };
  if (notice === 'refused') return { title: RESTORE_WORDS.refused.title(), message: RESTORE_WORDS.refused.body(when, reason), tone: 'warning' };
  if (notice === 'rolled-back') return { title: RESTORE_WORDS.rolledBack.title(), message: RESTORE_WORDS.rolledBack.body(when, reason), tone: 'danger' };
  return { title: RESTORE_WORDS.stuck.title(), message: RESTORE_WORDS.stuck.body(when, reason), tone: 'danger' };
}

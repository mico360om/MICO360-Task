import { zonedDayKey } from '../../lib/due-date';
import { formatDay } from '../../lib/export-format';
import { scopeOf, type RestoreEntry, type RestoreNotice, type RestoreScope } from './restore-job';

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
  // Part 2 (25 Dec 2026): only the database, or only chosen files.
  startedDatabase: {
    title: () => 'A database restore has started',
    body: (by: string, when: string) => `${by} started restoring only the database from the copy of ${when}. Uploaded files are not changed. The site will pause for a few minutes.`,
  },
  doneDatabase: {
    title: () => 'The database restore is finished',
    body: (by: string, when: string) =>
      `The site now holds the database of the copy of ${when}, restored by ${by}. Uploaded files were not changed, so files added or deleted since the copy may no longer match. Everyone must sign in again. The data from just before the restore is kept as a safety backup for 7 days.`,
  },
  doneFiles: {
    title: () => 'Chosen files were restored',
    body: (by: string, when: string, restored: number, same: number) => `${by} restored chosen files from the copy of ${when}. Files put back: ${restored}. Already the same: ${same}. Replaced files are kept on the server for 7 days.`,
  },
  rolledBackFiles: {
    title: () => 'The restore of chosen files failed and was undone',
    body: (when: string, reason: string) => `The restore of chosen files from the copy of ${when} failed: ${reason} The files are as they were before it.`,
  },
  failedFiles: {
    title: () => 'The restore of chosen files failed',
    body: (when: string, reason: string) => `The restore of chosen files from the copy of ${when} failed and could not be undone completely: ${reason} The earlier versions are kept on the server for 7 days.`,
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

/** The audit action of a restore: 'backup.restore-done', 'backup.restore-database-done', 'backup.restore-files-done'… */
export const restoreAction = (scope: RestoreScope | undefined, what: RestoreNotice | 'start'): string => {
  const s = scopeOf({ scope });
  return `backup.restore-${s === 'everything' ? '' : `${s}-`}${what}`;
};

export function restoreNoticeWords(notice: RestoreNotice, entry: Pick<RestoreEntry, 'byName' | 'copyCreatedAt' | 'error' | 'scope' | 'files'>, timeZone: string): { title: string; message: string; tone: 'success' | 'warning' | 'danger' } {
  const when = copyMoment(entry.copyCreatedAt, timeZone);
  const reason = entry.error ?? 'No reason was given.';
  const scope = scopeOf(entry);
  if (scope === 'database') {
    if (notice === 'started') return { title: RESTORE_WORDS.startedDatabase.title(), message: RESTORE_WORDS.startedDatabase.body(entry.byName, when), tone: 'warning' };
    if (notice === 'done') return { title: RESTORE_WORDS.doneDatabase.title(), message: RESTORE_WORDS.doneDatabase.body(entry.byName, when), tone: 'success' };
  }
  if (scope === 'files') {
    if (notice === 'done') return { title: RESTORE_WORDS.doneFiles.title(), message: RESTORE_WORDS.doneFiles.body(entry.byName, when, (entry.files?.added ?? 0) + (entry.files?.replaced ?? 0), entry.files?.same ?? 0), tone: 'success' };
    if (notice === 'rolled-back') return { title: RESTORE_WORDS.rolledBackFiles.title(), message: RESTORE_WORDS.rolledBackFiles.body(when, reason), tone: 'danger' };
    if (notice === 'failed') return { title: RESTORE_WORDS.failedFiles.title(), message: RESTORE_WORDS.failedFiles.body(when, reason), tone: 'danger' };
  }
  if (notice === 'started') return { title: RESTORE_WORDS.started.title(), message: RESTORE_WORDS.started.body(entry.byName, when), tone: 'warning' };
  if (notice === 'done') return { title: RESTORE_WORDS.done.title(), message: RESTORE_WORDS.done.body(entry.byName, when), tone: 'success' };
  if (notice === 'refused') return { title: RESTORE_WORDS.refused.title(), message: RESTORE_WORDS.refused.body(when, reason), tone: 'warning' };
  if (notice === 'rolled-back') return { title: RESTORE_WORDS.rolledBack.title(), message: RESTORE_WORDS.rolledBack.body(when, reason), tone: 'danger' };
  return { title: RESTORE_WORDS.stuck.title(), message: RESTORE_WORDS.stuck.body(when, reason), tone: 'danger' };
}

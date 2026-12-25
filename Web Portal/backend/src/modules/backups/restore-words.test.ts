import { describe, it, expect } from 'vitest';
import { copyMoment, restoreAction, restoreNoticeWords } from './restore-words';
import { translateText } from '../../lib/server-i18n';

const entry = { byName: 'Hana Test', copyCreatedAt: '2026-12-19T22:00:00.000Z', error: 'The disk is full.' };

describe('what the administrators are told about a restore', () => {
  it('names the copy by its company day and time', () => {
    expect(copyMoment('2026-12-19T22:00:00.000Z', 'Asia/Muscat')).toBe('20 Dec 2026, 02:00');
    expect(copyMoment('2026-09-05T10:30:00.000Z', 'UTC')).toBe('5 Sep 2026, 10:30');
    expect(copyMoment('not a date', 'UTC')).toBe('not a date');
  });

  it.each([
    ['started', 'A restore has started', 'Hana Test started restoring the copy of 20 Dec 2026, 02:00. The site will pause for a few minutes.', 'warning'],
    ['done', 'The restore is finished', 'The site now holds the copy of 20 Dec 2026, 02:00, restored by Hana Test. Everyone must sign in again. The data from just before the restore is kept as a safety backup for 7 days.', 'success'],
    ['refused', 'The restore did not start', 'The restore of the copy of 20 Dec 2026, 02:00 stopped before anything was changed: The disk is full.', 'warning'],
    ['rolled-back', 'The restore failed and was undone', 'The restore of the copy of 20 Dec 2026, 02:00 failed: The disk is full. The safety backup was put back, so the site has the data from just before the restore.', 'danger'],
    ['stuck', 'The restore is stuck and the site is paused', 'The restore of the copy of 20 Dec 2026, 02:00 failed and could not be undone: The disk is full. The site stays paused. Follow “If a restore gets stuck” in the backup guide (docs/BACKUPS.md).', 'danger'],
  ] as const)('%s', (notice, title, message, tone) => {
    expect(restoreNoticeWords(notice, entry, 'Asia/Muscat')).toEqual({ title, message, tone });
  });

  it('only the database: says that uploaded files were not changed; a failure is told as for everything', () => {
    const e = { ...entry, scope: 'database' as const };
    expect(restoreNoticeWords('started', e, 'Asia/Muscat')).toEqual({ title: 'A database restore has started', message: 'Hana Test started restoring only the database from the copy of 20 Dec 2026, 02:00. Uploaded files are not changed. The site will pause for a few minutes.', tone: 'warning' });
    expect(restoreNoticeWords('done', e, 'Asia/Muscat').message).toContain('Uploaded files were not changed, so files added or deleted since the copy may no longer match.');
    for (const n of ['refused', 'rolled-back', 'stuck'] as const) expect(restoreNoticeWords(n, e, 'UTC')).toEqual(restoreNoticeWords(n, entry, 'UTC'));
  });

  it('only chosen files: how many, and never that the site paused or a safety backup was put back', () => {
    const e = { ...entry, scope: 'files' as const, files: { chosen: 4, added: 1, replaced: 2, same: 1, names: [], plan: null } };
    expect(restoreNoticeWords('done', e, 'Asia/Muscat')).toEqual({ title: 'Chosen files were restored', message: 'Hana Test restored chosen files from the copy of 20 Dec 2026, 02:00. Files put back: 3. Already the same: 1. Replaced files are kept on the server for 7 days.', tone: 'success' });
    for (const n of ['rolled-back', 'failed'] as const) {
      const w = restoreNoticeWords(n, e, 'UTC');
      expect(w.tone).toBe('danger');
      expect(w.message).not.toMatch(/safety backup|paused/);
    }
  });

  it('every notice has Arabic', () => {
    const files = { chosen: 4, added: 1, replaced: 2, same: 1, names: [], plan: null };
    for (const scope of ['everything', 'database', 'files'] as const)
      for (const n of ['started', 'done', 'refused', 'rolled-back', 'stuck', 'failed'] as const) {
        if (scope !== 'files' && n === 'failed') continue;
        const w = restoreNoticeWords(n, { ...entry, scope, files }, 'UTC');
        for (const text of [w.title, w.message]) expect(translateText(text, 'ar'), text).not.toBe(text);
      }
  });

  it('the audit action names the part; everything keeps its old names', () => {
    expect(restoreAction(undefined, 'start')).toBe('backup.restore-start');
    expect(restoreAction('everything', 'done')).toBe('backup.restore-done');
    expect(restoreAction('database', 'rolled-back')).toBe('backup.restore-database-rolled-back');
    expect(restoreAction('files', 'refused')).toBe('backup.restore-files-refused');
  });
});

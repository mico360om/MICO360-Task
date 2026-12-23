import { describe, it, expect } from 'vitest';
import { copyMoment, restoreNoticeWords } from './restore-words';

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
});

import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { BADGE_WORDS, badgeWhen, SYNC_WORDS } from './sync-words';

const LATIN = /[A-Za-z]{3,}/;

describe('the Sync panel’s words follow the language', () => {
  afterEach(() => setLanguage('en'));

  it('English', () => {
    expect(SYNC_WORDS.title).toBe('Sync');
    expect(SYNC_WORDS.review(1)).toBe('1 needs your review');
    expect(SYNC_WORDS.review(3)).toBe('3 need your review');
    expect(BADGE_WORDS.waiting(1)).toBe('1 change waiting to send');
  });

  it('Arabic: every word, none left in English', async () => {
    await setLanguage('ar');
    const now = new Date('2026-12-26T10:00:00Z');
    const all = [
      ...Object.values(SYNC_WORDS.groups),
      ...(['storeFailed', 'title', 'syncNow', 'retry', 'discard', 'keepMine', 'keepTheirs', 'keepBoth', 'yours', 'theirs', 'sending', 'nothing', 'reading', 'synced', 'offlineOnly', 'done', 'pickEach'] as const).map((k) => SYNC_WORDS[k]),
      SYNC_WORDS.offline('10:42'), SYNC_WORDS.offline(null), SYNC_WORDS.lastSynced('10:42'), SYNC_WORDS.lastSynced(null), SYNC_WORDS.waiting(2), SYNC_WORDS.review(5),
      SYNC_WORDS.changedBy('', '10:42'), BADGE_WORDS.ready('10:42'), BADGE_WORDS.waiting(11), BADGE_WORDS.firstSync, BADGE_WORDS.syncing, BADGE_WORDS.stale, BADGE_WORDS.notReady, BADGE_WORDS.open,
      badgeWhen('2026-12-25T18:05:00Z', 'UTC', now),
    ];
    for (const w of all) expect(w, w).not.toMatch(LATIN);
  });
});

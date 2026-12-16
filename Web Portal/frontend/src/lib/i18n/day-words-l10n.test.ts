import { afterEach, describe, expect, it } from 'vitest';
import { dateTimeText, dayText, instantDayText } from '../day-words';
import { relativeTime } from '../relative-time';
import { setLanguage } from './index';
import { dateTimeTextL, dayTextL, instantDayTextL, relativeTimeL } from './day-words-l10n';

describe('day words in the language in force', () => {
  afterEach(() => setLanguage('en'));

  it('English is exactly what day-words and relative-time write', () => {
    const at = '2026-10-30T05:05:00Z';
    expect(dayTextL('2026-10-30', { weekday: 'short' })).toBe(dayText('2026-10-30', { weekday: 'short' }));
    expect(instantDayTextL(at, 'Asia/Muscat')).toBe(instantDayText(at, 'Asia/Muscat'));
    expect(dateTimeTextL(at, 'Asia/Muscat')).toBe(dateTimeText(at, 'Asia/Muscat'));
    const now = Date.parse(at) + 3 * 3600_000;
    expect(relativeTimeL(at, now)).toBe(relativeTime(at, now));
  });

  it('Arabic spells the day and month in Arabic, with Western digits and the same 24-hour time', async () => {
    await setLanguage('ar');
    expect(dayTextL('2026-10-30')).toBe('30 أكتوبر 2026');
    expect(dayTextL('2026-10-30', { weekday: 'short', year: false })).toContain('الجمعة');
    expect(dateTimeTextL('2026-10-30T05:05:00Z', 'Asia/Muscat')).toContain('09:05');
    expect(dayTextL('not a day')).toBe('');
    const at = '2026-10-30T05:05:00Z';
    expect(relativeTimeL(at, Date.parse(at) + 10_000)).toBe('الآن');
    expect(relativeTimeL(at, Date.parse(at) + 2 * 86400_000)).toBe('قبل يومين');
  });
});

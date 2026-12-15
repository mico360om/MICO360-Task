import { describe, it, expect, afterEach } from 'vitest';
import { setLanguage } from './index';
import { fmtDate, fmtList, fmtNumber, fmtRelative, intlLocale } from './format';

afterEach(() => setLanguage('en'));

describe('dates and numbers in the language in force', () => {
  const day = new Date('2026-12-15T08:00:00Z');
  const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Muscat' };

  it('English (en-GB)', () => {
    expect(intlLocale()).toBe('en-GB');
    expect(fmtDate(day, opts)).toBe('Tuesday, 15 December 2026');
    expect(fmtNumber(1500)).toBe('1,500');
    expect(fmtRelative(1, 'day')).toBe('tomorrow');
    expect(fmtList(['Aisha', 'Omar'])).toBe('Aisha and Omar');
  });

  it('Arabic (ar-OM, Western digits)', async () => {
    await setLanguage('ar');
    expect(intlLocale()).toBe('ar-OM-u-nu-latn');
    expect(fmtDate(day, opts)).toBe('الثلاثاء، 15 ديسمبر 2026');
    expect(fmtNumber(1500)).toMatch(/^1[,٬]500$/);
    expect(fmtRelative(1, 'day')).toBe('غدًا');
    expect(fmtDate(day, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Muscat' })).toMatch(/^12:00\s?م$/);
  });
});

import { describe, it, expect } from 'vitest';
import { createTranslator, formatDate, localeTag } from './i18n-core';

// Arabic version (Dec 2026): the server's copy of the website's translation runtime (the website's core.test.ts covers
// it fully; i18n-core-copy keeps the two identical). The server's own check: it runs in Node with the same results.
describe('server translation runtime', () => {
  it('Arabic plurals and Western digits in Node', () => {
    const { plural, t } = createTranslator('ar', { '{count} tasks': { zero: 'لا مهام', one: 'مهمة واحدة', two: 'مهمتان', few: '{count} مهام', many: '{count} مهمة', other: '{count} مهمة' } });
    expect([0, 1, 2, 3, 11].map((n) => plural(n, { one: '{count} task', other: '{count} tasks' }))).toEqual(['لا مهام', 'مهمة واحدة', 'مهمتان', '3 مهام', '11 مهمة']);
    expect(t('Not translated')).toBe('Not translated');
    expect(localeTag('ar')).toBe('ar-OM-u-nu-latn');
    expect(formatDate(new Date('2026-12-15T08:00:00Z'), 'ar', { day: 'numeric', month: 'long', timeZone: 'Asia/Muscat' })).toBe('15 ديسمبر');
  });
});

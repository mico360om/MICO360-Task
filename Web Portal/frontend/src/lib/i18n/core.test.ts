import { describe, it, expect } from 'vitest';
import { createTranslator, dirOf, formatCount, formatDate, formatList, formatNumber, formatRelative, interpolate, isLang, localeTag, msgKey, placeholders, pluralCategories } from './core';

const TASKS = { one: '{count} task', other: '{count} tasks' };
const AR = {
  'Save changes': 'حفظ التغييرات',
  '{name} assigned you a task': 'أسند إليك {name} مهمة',
  'status|Open': 'مفتوحة',
  '{count} tasks': { zero: 'لا مهام', one: 'مهمة واحدة', two: 'مهمتان', few: '{count} مهام', many: '{count} مهمة', other: '{count} مهمة' },
};

describe('t()', () => {
  it('English: the text as written, values put in', () => {
    const { t } = createTranslator('en');
    expect(t('Save changes')).toBe('Save changes');
    expect(t('{name} assigned you a task', { name: 'Aisha' })).toBe('Aisha assigned you a task');
  });

  it('Arabic: the catalog’s words, with the values in their own places', () => {
    const { t } = createTranslator('ar', AR);
    expect(t('Save changes')).toBe('حفظ التغييرات');
    expect(t('{name} assigned you a task', { name: 'Aisha' })).toBe('أسند إليك Aisha مهمة');
  });

  it('a word with two meanings is looked up with its context', () => {
    const { t } = createTranslator('ar', AR);
    expect(t('Open', undefined, 'status')).toBe('مفتوحة');
    expect(t('Open')).toBe('Open'); // no context: not translated, so English
    expect(msgKey('Open', 'status')).toBe('status|Open');
  });

  it('missing Arabic shows English, never blank or a key', () => {
    const { t } = createTranslator('ar', AR);
    expect(t('Not in the catalog yet')).toBe('Not in the catalog yet');
  });

  it('a shape (the pseudo-locales) changes every finished string', () => {
    const { t, plural } = createTranslator('en', {}, (s) => `[${s}]`);
    expect(t('Hi {name}', { name: 'Omar' })).toBe('[Hi Omar]');
    expect(plural(2, TASKS)).toBe('[2 tasks]');
  });
});

describe('plural()', () => {
  it('English: one and other', () => {
    const { plural } = createTranslator('en');
    expect([0, 1, 2, 5].map((n) => plural(n, TASKS))).toEqual(['0 tasks', '1 task', '2 tasks', '5 tasks']);
  });

  it('Arabic: all six forms, picked by Intl.PluralRules', () => {
    const { plural } = createTranslator('ar', AR);
    expect([0, 1, 2, 3, 11, 100].map((n) => plural(n, TASKS))).toEqual(['لا مهام', 'مهمة واحدة', 'مهمتان', '3 مهام', '11 مهمة', '100 مهمة']);
  });

  it('Arabic without a translation: the English forms (English rules)', () => {
    const { plural } = createTranslator('ar', {});
    expect(plural(1, TASKS)).toBe('1 task');
    expect(plural(2, TASKS)).toBe('2 tasks');
  });

  it('other values go in beside the count', () => {
    const { plural } = createTranslator('en');
    expect(plural(3, { one: '{count} task in {project}', other: '{count} tasks in {project}' }, { project: 'Fabrikam' })).toBe('3 tasks in Fabrikam');
  });

  it('Arabic needs six forms, English two', () => {
    expect(pluralCategories('ar').sort()).toEqual(['few', 'many', 'one', 'other', 'two', 'zero']);
    expect(pluralCategories('en').sort()).toEqual(['one', 'other']);
  });
});

describe('helpers', () => {
  it('languages, direction and locale tags (Western digits by default)', () => {
    expect(isLang('ar')).toBe(true);
    expect(isLang('fr')).toBe(false);
    expect(dirOf('ar')).toBe('rtl');
    expect(dirOf('en')).toBe('ltr');
    expect(localeTag('ar')).toBe('ar-OM-u-nu-latn');
    expect(localeTag('en')).toBe('en-GB');
  });

  it('interpolate leaves an unknown {name} as written and empties null', () => {
    expect(interpolate('{a} and {b}', { a: 1 }, 'en')).toBe('1 and {b}');
    expect(interpolate('[{a}]', { a: null }, 'en')).toBe('[]');
    expect(formatCount(1234, 'en')).toBe('1234');
    expect(formatCount(1234, 'ar')).toBe('1234');
  });

  it('placeholders lists each {name} once, sorted', () => {
    expect(placeholders('{b} {a} {b}')).toEqual(['a', 'b']);
  });
});

describe('dates and numbers (Intl, Western digits)', () => {
  const day = new Date('2026-12-15T08:00:00Z');

  it('dates in Arabic use Oman’s month names and 0–9', () => {
    expect(formatDate(day, 'ar', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Muscat' })).toBe('15 ديسمبر 2026');
    expect(formatDate(day, 'en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Muscat' })).toBe('15 Dec 2026');
  });

  it('a bad date is empty, not "Invalid Date"', () => {
    expect(formatDate('nope', 'en')).toBe('');
  });

  it('numbers, relative days and lists', () => {
    expect(formatNumber(1234.5, 'ar')).toMatch(/^1[,٬]234[.٫]5$/);
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
    expect(formatRelative(-1, 'day', 'ar')).toBe('أمس');
    expect(formatRelative(-1, 'day', 'en')).toBe('yesterday');
    expect(formatList(['A', 'B', 'C'], 'en')).toBe('A, B and C');
    expect(formatList(['A', 'B'], 'ar')).toMatch(/^A و\s?B$/);
  });
});

import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describeText, renderDescribed, translateParts, translateText, translator } from './server-i18n';
import { AR_FILES } from '../locales/ar';
import { placeholders, pluralCategories } from './i18n-core';

describe('server texts in a language (Arabic version, stage E)', () => {
  it('English stays exactly as written', () => {
    expect(translateText('Not found.', 'en')).toBe('Not found.');
    expect(translateText('Not found.', null)).toBe('Not found.');
    expect(translator('en').t('Not found.')).toBe('Not found.');
  });

  it('an exact sentence and a pattern with values', () => {
    expect(translateText('Not found.', 'ar')).toBe('غير موجود.');
    const d = describeText('Images can be up to 5 MB; this one is 9 MB.');
    expect(d).toEqual({ k: 'Images can be up to {mb}; this one is {mb2}.', v: { mb: '5 MB', mb2: '9 MB' } });
    expect(renderDescribed(d!, 'ar')).toContain('9 MB');
    expect(renderDescribed(d!, 'en')).toBe('Images can be up to 5 MB; this one is 9 MB.');
  });

  it('a sentence no catalog knows stays English (never blank)', () => {
    expect(translateText('Zebra crossing quietly.', 'ar')).toBe('Zebra crossing quietly.');
    expect(describeText('Zebra crossing quietly.')).toBeNull();
    expect(translateParts('MICO-12 · Fix the door', 'ar')).toBe('MICO-12 · Fix the door');
  });

  it('wording for t() is never matched against finished text (a task title keeps its words)', () => {
    for (const title of ['Doors and windows', 'Pump service (paused)', 'Site visit on Monday', 'Order tiles, until Friday', 'Copy']) {
      expect(translateText(title, 'ar')).toBe(title);
      expect(describeText(title)).toBeNull();
    }
    expect(translator('ar').t('{names} and {last}', { names: 'A', last: 'B' })).toBe('A وB');
    expect(translator('ar').plural(2, { one: 'left {count} comment', other: 'left {count} comments' })).toBe('ترك تعليقين');
  });

  it('contact, guest and template errors reach an Arabic reader in Arabic', () => {
    expect(translateText('A phone number can have at most 40 characters.', 'ar')).toBe('يمكن أن يحتوي رقم الهاتف على 40 حرفًا كحد أقصى.');
    expect(translateText('This guest is on another company’s list.', 'ar')).toBe('هذا الضيف في قائمة شركة أخرى.');
    expect(translateText('Pick English or Arabic.', 'ar')).toBe('اختر الإنجليزية أو العربية.');
  });

  it('every catalog file is loaded, and keeps its placeholders and plural forms', () => {
    const dir = path.resolve(__dirname, '../locales/ar');
    // The server texts' files (e-*); the exports' own catalog (f-*) is lib/export-i18n.ts's (1.42.0: both lanes share the folder).
    const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('f-')).sort();
    expect(Object.keys(AR_FILES).sort()).toEqual(files);
    const forms = pluralCategories('ar');
    for (const [file, cat] of Object.entries(AR_FILES)) {
      for (const [key, value] of Object.entries(cat)) {
        const english = placeholders(key.replace(/^\w+\|/, ''));
        const values = typeof value === 'string' ? [value] : Object.values(value);
        if (typeof value === 'object') expect(Object.keys(value).sort(), `${file}: ${key}`).toEqual([...forms].sort());
        // Arabic may leave out a hole (an English plural ending) but never invent one; {count} is a plural's own.
        for (const v of values) for (const p of placeholders(v)) expect(english.includes(p) || p === 'count', `${file}: ${key} → {${p}}`).toBe(true);
      }
    }
  });
});

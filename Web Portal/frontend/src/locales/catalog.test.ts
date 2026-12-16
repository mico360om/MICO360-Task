import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { placeholders, pluralCategories } from '../lib/i18n/core';

/**
 * Arabic version (Dec 2026): the Arabic catalogs (locales/ar/*.json) are complete and safe.
 * - A translation keeps the English text's {values} (none lost, none invented).
 * - A count has all six Arabic forms (zero, one, two, few, many, other).
 * - Every string a finished screen file (locales/finished.json) uses has Arabic — tools/i18n/extract.mjs reads them.
 */
const here = resolve(__dirname);
const arDir = resolve(here, 'ar');
type Entry = string | Record<string, string>;
const catalogs: Record<string, Record<string, Entry>> = Object.fromEntries(
  readdirSync(arDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f, JSON.parse(readFileSync(resolve(arDir, f), 'utf8')) as Record<string, Entry>]),
);
const english = (key: string) => (key.includes('|') ? key.slice(key.indexOf('|') + 1) : key);

describe('the Arabic catalogs', () => {
  it('each key is in one file only, and no translation is empty', () => {
    const seen = new Map<string, string>();
    for (const [file, cat] of Object.entries(catalogs)) {
      for (const [key, value] of Object.entries(cat)) {
        expect(seen.has(key), `"${key}" is in ${seen.get(key)} and ${file}`).toBe(false);
        seen.set(key, file);
        const texts = typeof value === 'string' ? [value] : Object.values(value);
        for (const s of texts) expect(s.trim(), `${file}: "${key}" is empty`).not.toBe('');
      }
    }
  });

  it('translations keep the English {values}; counts have all six Arabic forms', () => {
    const needed = pluralCategories('ar').sort();
    for (const [file, cat] of Object.entries(catalogs)) {
      for (const [key, value] of Object.entries(cat)) {
        const want = placeholders(english(key));
        if (typeof value === 'string') {
          expect(placeholders(value), `${file}: "${key}"`).toEqual(want);
        } else {
          expect(Object.keys(value).sort(), `${file}: "${key}" plural forms`).toEqual(needed);
          // Arabic may spell a small count out (مهمتان, two tasks) — but never invents a value.
          for (const [form, s] of Object.entries(value)) for (const p of placeholders(s)) expect([...want, 'count'], `${file}: "${key}" (${form}) {${p}}`).toContain(p);
          expect(placeholders(value.other!), `${file}: "${key}" (other)`).toEqual([...new Set([...want, 'count'])].sort());
        }
      }
    }
  });

  const tool = resolve(here, '../../../../tools/i18n/extract.mjs');
  it.skipIf(!existsSync(tool))('every string in a finished screen file has Arabic', async () => {
    const mod = (await import(/* @vite-ignore */ pathToFileURL(tool).href)) as {
      messagesIn: (file: string, src: string) => { key: string; line: number }[];
      finishedFiles: () => string[];
    };
    const all = Object.assign({}, ...Object.values(catalogs)) as Record<string, Entry>;
    const missing: string[] = [];
    for (const rel of mod.finishedFiles()) {
      const file = resolve(here, '..', rel);
      expect(existsSync(file), `locales/finished.json names ${rel}, which doesn't exist`).toBe(true);
      for (const m of mod.messagesIn(file, readFileSync(file, 'utf8'))) if (!(m.key in all)) missing.push(`${rel}:${m.line} ${JSON.stringify(m.key)}`);
    }
    expect(missing).toEqual([]);
  });
  it.skipIf(!existsSync(tool))('a plural() key has plural forms and a t() key one string (else English shows)', async () => {
    const mod = (await import(/* @vite-ignore */ pathToFileURL(tool).href)) as {
      extract: () => { where: Record<string, string[]>; kinds: Record<string, Set<string>> };
      shapeProblems: (found: { where: Record<string, string[]>; kinds: Record<string, Set<string>> }, ar: Record<string, Entry>) => string[];
    };
    const all = Object.assign({}, ...Object.values(catalogs)) as Record<string, Entry>;
    expect(mod.shapeProblems(mod.extract(), all)).toEqual([]);
  });
});

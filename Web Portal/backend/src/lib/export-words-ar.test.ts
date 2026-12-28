import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { words } from './export-i18n';

/** Files (Excel, PDF) read their Arabic from export-i18n's own catalogs: a word only in another catalog stays English there. */
const SRC = join(__dirname, '..');
const files = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('.ts') && !f.includes('.test.') && f.replace(/\\/g, '/').startsWith('modules/'))
  .map((f) => ({ f, text: readFileSync(join(SRC, f), 'utf8') }))
  .filter((x) => /from '[^']*export-i18n'/.test(x.text));

describe('the words of the files in Arabic', () => {
  it('every word an export writes has its Arabic in the export catalogs', () => {
    const { t } = words('ar');
    expect(files.length).toBeGreaterThan(10);
    const missing = files.flatMap(({ f, text }) =>
      [...text.matchAll(/(?<![.\w])(?:w\.)?t\(\s*'((?:[^'\\]|\\.)+)'(?:\)|,\s*\{)/g)].map((m) => m[1]!.replace(/\\'/g, "'")).filter((k) => /[A-Za-z]{2}/.test(k.replace(/\{\w+\}/g, '')) && t(k) === k).map((k) => `${f}: ${k}`),
    );
    expect(missing.join('\n')).toBe('');
  });
});

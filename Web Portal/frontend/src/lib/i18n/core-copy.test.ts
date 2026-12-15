import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Arabic version (Dec 2026): the website and the server (its emails, PDFs and SMS, later stages) translate with the
// same runtime and plural rules. The server keeps an identical copy of lib/i18n/core.ts; this fails when they drift
// (skipped where the server's code isn't checked out): copy this file over the server's src/lib/i18n-core.ts.
const here = resolve(__dirname);
const server = resolve(here, '../../../../backend/src/lib/i18n-core.ts');
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('shared translation runtime', () => {
  it.skipIf(!existsSync(resolve(here, '../../../../backend/src')))('the server’s src/lib/i18n-core.ts is the website’s', () => {
    expect(existsSync(server), 'the server keeps a copy of the translation runtime').toBe(true);
    expect(read(server)).toBe(read(resolve(here, 'core.ts')));
  });
});

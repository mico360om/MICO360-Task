import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { maskPhone, normalizePhone, SMS_COUNTRIES } from './sms-phone';

// SMS alerts (11 Dec 2026): the website checks a mobile number as the server does. The server keeps an identical copy
// (backend src/modules/sms/phone.ts); this fails when they drift (skipped where the server's code isn't checked out).
const here = resolve(__dirname);
const server = resolve(here, '../../../backend/src/modules/sms/phone.ts');
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('shared mobile-number rules', () => {
  it.skipIf(!existsSync(resolve(here, '../../../backend/src')))('the server’s phone.ts is the website’s sms-phone.ts', () => {
    expect(read(server)).toBe(read(resolve(here, 'sms-phone.ts')));
  });

  it('Oman first; numbers kept as +E.164; masked for show', () => {
    expect(SMS_COUNTRIES[0]?.code).toBe('OM');
    expect(normalizePhone('9123 4567', '968')).toEqual({ ok: true, e164: '+96891234567' });
    expect(normalizePhone('2412 3456', '968').ok).toBe(false);
    expect(maskPhone('+96891234567')).toBe('+968 ••••4567');
  });
});

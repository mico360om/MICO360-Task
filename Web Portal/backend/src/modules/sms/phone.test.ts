import { describe, expect, it } from 'vitest';
import { DEFAULT_SMS_COUNTRIES, SMS_COUNTRIES, countryNames, maskPhone, normalizePhone, phoneAllowed, phoneCountry, splitPhone } from './phone';

describe('SMS phone numbers', () => {
  it('lists Oman first', () => {
    expect(SMS_COUNTRIES[0]).toMatchObject({ code: 'OM', dial: '968' });
  });

  it('takes an Omani mobile number in any usual form', () => {
    for (const input of ['91234567', '9123 4567', '9123-4567', '(9123) 4567', '+968 9123 4567', '0096891234567', '+96871234567']) {
      const r = normalizePhone(input, '968');
      expect(r.ok, input).toBe(true);
    }
    expect(normalizePhone('91234567', '968')).toEqual({ ok: true, e164: '+96891234567' });
    expect(normalizePhone('+968 7123 4567')).toEqual({ ok: true, e164: '+96871234567' });
  });

  it('takes a number typed with its country code but no + (review)', () => {
    expect(normalizePhone('968 9123 4567', '968')).toEqual({ ok: true, e164: '+96891234567' });
    expect(normalizePhone('971501234567', '971')).toEqual({ ok: true, e164: '+971501234567' });
  });

  it('keeps an Italian number’s leading 0 (it is dialled from abroad too)', () => {
    expect(normalizePhone('0612345678', '39')).toEqual({ ok: true, e164: '+390612345678' });
  });

  it('refuses Omani numbers that are not mobiles or have the wrong length', () => {
    expect(normalizePhone('2412345', '968').ok).toBe(false);
    expect(normalizePhone('24123456', '968')).toEqual({ ok: false, reason: 'An Oman mobile number has 8 digits and starts with 7 or 9.' });
    expect(normalizePhone('912345678', '968').ok).toBe(false);
  });

  it('checks other countries by length', () => {
    expect(normalizePhone('501234567', '971')).toEqual({ ok: true, e164: '+971501234567' });
    expect(normalizePhone('+44 7700 900123')).toEqual({ ok: true, e164: '+447700900123' });
    expect(normalizePhone('12', '971').ok).toBe(false);
    expect(normalizePhone('5012345678901', '971').ok).toBe(false);
  });

  it('drops a leading trunk 0 after the country is picked', () => {
    expect(normalizePhone('07700 900123', '44')).toEqual({ ok: true, e164: '+447700900123' });
  });

  it('refuses letters, empty input and an unknown country code', () => {
    expect(normalizePhone('9123abcd', '968')).toEqual({ ok: false, reason: 'Use digits only (spaces, dashes and a leading + are fine).' });
    expect(normalizePhone('   ', '968')).toEqual({ ok: false, reason: 'Enter a mobile number.' });
    expect(normalizePhone('91234567')).toEqual({ ok: false, reason: 'Start the number with + and the country code, e.g. +968 9123 4567.' });
    expect(normalizePhone('+999 1234567').ok).toBe(false);
  });

  it('masks all but the last four digits', () => {
    expect(maskPhone('+96891234567')).toBe('+968 ••••4567');
    expect(maskPhone('+447700900123')).toBe('+44 ••••0123');
    expect(maskPhone(null)).toBe('');
    expect(maskPhone('rubbish')).toBe('••••');
  });

  it('splits a stored number into its country and the rest', () => {
    expect(splitPhone('+96891234567')).toEqual({ dial: '968', national: '91234567' });
    expect(splitPhone('+447700900123')).toEqual({ dial: '44', national: '7700900123' });
    expect(splitPhone(null)).toEqual({ dial: '968', national: '' });
  });

  it('finds a number’s country by its longest calling code, never a naive prefix (owner: allowed countries)', () => {
    expect(phoneCountry('+96891234567')?.code).toBe('OM');
    expect(phoneCountry('+971501234567')?.code).toBe('AE');
    expect(phoneCountry('+447700900123')?.code).toBe('GB');
    expect(phoneCountry('+12025550123')?.code).toBe('US'); // +1: the US and Canada share it
    expect(phoneCountry('+16135550123')?.code).toBe('US'); // a Canadian number: the same +1 entry
    expect(phoneCountry('+919876543210')?.code).toBe('IN'); // +91, not +1
    expect(phoneCountry('+905321234567')?.code).toBe('TR'); // +90, not +968 or +91
    expect(phoneCountry('+8801712345678')?.code).toBe('BD'); // +880, not +86
    expect(phoneCountry('+5511912345678')).toBeUndefined(); // Brazil isn't listed
    expect(phoneCountry(null)).toBeUndefined();
    expect(phoneCountry('not a number')).toBeUndefined();
  });

  it('allows a number only when its country is on the list', () => {
    expect(DEFAULT_SMS_COUNTRIES).toEqual(['OM']);
    expect(phoneAllowed('+96891234567', ['OM'])).toBe(true);
    expect(phoneAllowed('+971501234567', ['OM'])).toBe(false);
    // +968 starts with +96… and +9…: only Oman's own entry allows it.
    expect(phoneAllowed('+96891234567', ['AE', 'SA', 'IN'])).toBe(false);
    // India allowed doesn't allow +1, and +1 allowed doesn't allow +91.
    expect(phoneAllowed('+12025550123', ['IN'])).toBe(false);
    expect(phoneAllowed('+919876543210', ['US'])).toBe(false);
    expect(phoneAllowed('+12025550123', ['US'])).toBe(true);
    expect(phoneAllowed('+447700900123', ['GB', 'OM'])).toBe(true);
    expect(phoneAllowed('+971501234567', ['OM', 'AE'])).toBe(true);
    expect(phoneAllowed('+5511912345678', ['OM', 'US'])).toBe(false);
    expect(phoneAllowed(null, ['OM'])).toBe(false);
    expect(phoneAllowed('+96891234567', [])).toBe(false);
  });

  it('a number without its country is refused in plain words; +1 is named for all its countries (12 Dec 2026)', () => {
    expect(normalizePhone('9123 4567')).toEqual({ ok: false, reason: 'Start the number with + and the country code, e.g. +968 9123 4567.' });
    expect(SMS_COUNTRIES.find((c) => c.dial === '1')?.name).toBe('United States, Canada and other +1 countries (Caribbean)');
  });

  it('names the allowed countries in list order', () => {
    expect(countryNames(['IN', 'OM'])).toBe('Oman, India');
    expect(countryNames(['OM'])).toBe('Oman');
    expect(countryNames(['XX'])).toBe('');
  });
});

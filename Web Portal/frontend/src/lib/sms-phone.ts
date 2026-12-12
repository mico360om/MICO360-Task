/**
 * SMS alerts (11 Dec 2026): mobile numbers. A number is kept as +E.164 ("+96891234567"). People type it with a country
 * picked from SMS_COUNTRIES (Oman first) or with its own + / 00 country code; it is checked before it is saved.
 * Oman numbers must be mobiles (8 digits starting with 7 or 9); other countries are checked by length only.
 *
 * The website keeps an identical copy (frontend src/lib/sms-phone.ts); a test fails when the two drift.
 */

export interface SmsCountry {
  /** ISO 3166 code. */
  code: string;
  name: string;
  /** The country calling code, without "+". */
  dial: string;
  /** How many digits the number has after the country code. */
  min: number;
  max: number;
}

/** Oman first, then the Gulf, then the countries most staff come from, then a few others. */
export const SMS_COUNTRIES: readonly SmsCountry[] = [
  { code: 'OM', name: 'Oman', dial: '968', min: 8, max: 8 },
  { code: 'AE', name: 'United Arab Emirates', dial: '971', min: 8, max: 9 },
  { code: 'SA', name: 'Saudi Arabia', dial: '966', min: 9, max: 9 },
  { code: 'QA', name: 'Qatar', dial: '974', min: 8, max: 8 },
  { code: 'KW', name: 'Kuwait', dial: '965', min: 8, max: 8 },
  { code: 'BH', name: 'Bahrain', dial: '973', min: 8, max: 8 },
  { code: 'IN', name: 'India', dial: '91', min: 10, max: 10 },
  { code: 'PK', name: 'Pakistan', dial: '92', min: 10, max: 10 },
  { code: 'BD', name: 'Bangladesh', dial: '880', min: 10, max: 10 },
  { code: 'LK', name: 'Sri Lanka', dial: '94', min: 9, max: 9 },
  { code: 'NP', name: 'Nepal', dial: '977', min: 10, max: 10 },
  { code: 'PH', name: 'Philippines', dial: '63', min: 10, max: 10 },
  { code: 'EG', name: 'Egypt', dial: '20', min: 10, max: 10 },
  { code: 'JO', name: 'Jordan', dial: '962', min: 9, max: 9 },
  { code: 'LB', name: 'Lebanon', dial: '961', min: 7, max: 8 },
  { code: 'SD', name: 'Sudan', dial: '249', min: 9, max: 9 },
  { code: 'YE', name: 'Yemen', dial: '967', min: 9, max: 9 },
  { code: 'IR', name: 'Iran', dial: '98', min: 10, max: 10 },
  { code: 'TR', name: 'Turkey', dial: '90', min: 10, max: 10 },
  { code: 'GB', name: 'United Kingdom', dial: '44', min: 10, max: 10 },
  { code: 'US', name: 'United States, Canada and other +1 countries (Caribbean)', dial: '1', min: 10, max: 10 },
  { code: 'DE', name: 'Germany', dial: '49', min: 10, max: 11 },
  { code: 'FR', name: 'France', dial: '33', min: 9, max: 9 },
  { code: 'NL', name: 'Netherlands', dial: '31', min: 9, max: 9 },
  { code: 'IT', name: 'Italy', dial: '39', min: 9, max: 10 },
  { code: 'ZA', name: 'South Africa', dial: '27', min: 9, max: 9 },
  { code: 'AU', name: 'Australia', dial: '61', min: 9, max: 9 },
  { code: 'MY', name: 'Malaysia', dial: '60', min: 9, max: 10 },
  { code: 'ID', name: 'Indonesia', dial: '62', min: 9, max: 12 },
  { code: 'CN', name: 'China', dial: '86', min: 11, max: 11 },
];

export const DEFAULT_SMS_DIAL = '968';

export type PhoneResult = { ok: true; e164: string } | { ok: false; reason: string };

export const PHONE_WORDS = {
  empty: 'Enter a mobile number.',
  digits: 'Use digits only (spaces, dashes and a leading + are fine).',
  noCountry: 'Start the number with + and the country code, e.g. +968 9123 4567.',
  unknownCountry: 'That country code isn’t on the list. Pick the country instead.',
  oman: 'An Oman mobile number has 8 digits and starts with 7 or 9.',
  length: (c: SmsCountry) => (c.min === c.max ? `A ${c.name} number has ${c.min} digits after +${c.dial}.` : `A ${c.name} number has ${c.min} to ${c.max} digits after +${c.dial}.`),
} as const;

const byDial = (dial: string) => SMS_COUNTRIES.find((c) => c.dial === dial);

/** The country whose code starts these digits (longest code first). */
function countryOf(digits: string): SmsCountry | undefined {
  return [...SMS_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial));
}

function checkNational(country: SmsCountry, national: string): PhoneResult {
  if (country.code === 'OM') return /^[79]\d{7}$/.test(national) ? { ok: true, e164: `+968${national}` } : { ok: false, reason: PHONE_WORDS.oman };
  if (national.length < country.min || national.length > country.max) return { ok: false, reason: PHONE_WORDS.length(country) };
  return { ok: true, e164: `+${country.dial}${national}` };
}

/**
 * Check a typed number and give it as +E.164. `dial`: the country picked (its code without "+"); a number typed with
 * + or 00 uses its own code instead.
 */
export function normalizePhone(input: string, dial?: string | null): PhoneResult {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, reason: PHONE_WORDS.empty };
  const cleaned = raw.replace(/[\s\-().]/g, '');
  const international = cleaned.startsWith('+') || cleaned.startsWith('00');
  const digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned.startsWith('00') ? cleaned.slice(2) : cleaned;
  if (!/^\d+$/.test(digits)) return { ok: false, reason: PHONE_WORDS.digits };
  if (international) {
    const country = countryOf(digits);
    if (!country) return { ok: false, reason: PHONE_WORDS.unknownCountry };
    return checkNational(country, digits.slice(country.dial.length));
  }
  const country = dial ? byDial(dial) : undefined;
  if (!country) return { ok: false, reason: dial ? PHONE_WORDS.unknownCountry : PHONE_WORDS.noCountry };
  // A number typed with its trunk 0 ("07700 900123" in the UK): the 0 is not dialled from abroad — except in Italy,
  // where it is part of the number.
  const national = country.code !== 'IT' && digits.length > country.min && digits.startsWith('0') ? digits.replace(/^0+/, '') : digits;
  const asTyped = checkNational(country, national);
  // Typed with the country code but no + ("968 9123 4567"): the code is left off when only that reads as a number.
  if (!asTyped.ok && digits.startsWith(country.dial)) {
    const withoutCode = checkNational(country, digits.slice(country.dial.length));
    if (withoutCode.ok) return withoutCode;
  }
  return asTyped;
}

/** A stored number is a valid +E.164 number of a listed country. */
export function isValidE164(value: unknown): value is string {
  return typeof value === 'string' && /^\+\d{8,15}$/.test(value) && normalizePhone(value).ok;
}

/** "+968 ••••4567": the country code and the last four digits (for logs, the SMS log and the audit log). */
export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  const digits = e164.replace(/^\+/, '');
  if (!/^\d{5,15}$/.test(digits)) return '••••';
  const country = countryOf(digits);
  return `${country ? `+${country.dial} ` : '+'}••••${digits.slice(-4)}`;
}

/** Owner (11 Dec 2026): SMS go only to numbers of the countries an administrator allows — Oman alone at first. */
export const DEFAULT_SMS_COUNTRIES: readonly string[] = ['OM'];

/**
 * A +E.164 number's listed country: the longest calling code that starts it (+968 is Oman, not +96… or +9…; +91 is
 * India, not +1). +1 is one entry for the US and Canada. Undefined: not a number, or a country that isn't listed.
 */
export function phoneCountry(e164: string | null | undefined): SmsCountry | undefined {
  const digits = (e164 ?? '').trim().replace(/^\+/, '');
  return /^\d{5,15}$/.test(digits) ? countryOf(digits) : undefined;
}

/** SMS may go to this number: its country (by phoneCountry) is one of `allowed` (ISO codes). */
export function phoneAllowed(e164: string | null | undefined, allowed: readonly string[]): boolean {
  const country = phoneCountry(e164);
  return !!country && allowed.includes(country.code);
}

/** "Oman, India": the countries' names in list order (unknown codes left out). */
export function countryNames(codes: readonly string[]): string {
  return SMS_COUNTRIES.filter((c) => codes.includes(c.code))
    .map((c) => c.name)
    .join(', ');
}

/** A stored number split for the form: its country code and the rest (Oman and empty when there is none). */
export function splitPhone(e164: string | null | undefined): { dial: string; national: string } {
  if (!e164) return { dial: DEFAULT_SMS_DIAL, national: '' };
  const digits = e164.replace(/^\+/, '');
  const country = countryOf(digits);
  return country ? { dial: country.dial, national: digits.slice(country.dial.length) } : { dial: DEFAULT_SMS_DIAL, national: digits };
}

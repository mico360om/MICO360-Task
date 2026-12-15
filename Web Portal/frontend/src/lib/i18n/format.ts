import { formatDate, formatList, formatNumber, formatRelative, localeTag } from './core';
import { currentLang } from './index';

/**
 * Dates and numbers in the language in force (Arabic version, Dec 2026): Intl with ar-OM (Western digits 0–9 — the
 * one switch is ARABIC_DIGITS in core.ts) or en-GB. Pass the company's or the person's `timeZone` as before. Use these
 * instead of a fixed 'en-US' / 'en-GB' for text people read; keep 'en-CA' for YYYY-MM-DD keys (never shown).
 */
export const fmtDate = (date: Date | string | number, options?: Intl.DateTimeFormatOptions) => formatDate(date, currentLang(), options);
export const fmtNumber = (n: number, options?: Intl.NumberFormatOptions) => formatNumber(n, currentLang(), options);
export const fmtRelative = (value: number, unit: Intl.RelativeTimeFormatUnit) => formatRelative(value, unit, currentLang());
export const fmtList = (items: readonly string[], type?: 'conjunction' | 'disjunction') => formatList(items, currentLang(), type);
/** The Intl locale for the language in force (for an Intl formatter a component keeps). */
export const intlLocale = () => localeTag(currentLang());

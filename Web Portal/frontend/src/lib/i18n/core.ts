/**
 * Arabic version, stage A (Dec 2026): the translation runtime shared by the website and the server.
 *
 * English text is the source: it stays written in the code (`t('Save changes')`), so the English site is the same
 * words and size as before and every test keeps reading English. A language's catalog maps that English text (plus
 * an optional context, for a word with two meanings) to its own words; anything missing shows in English — never
 * blank, never a key. Counts go through `plural()` with the language's own forms (`Intl.PluralRules`: Arabic has
 * six — zero, one, two, few, many, other).
 *
 * The server keeps an identical copy (backend/src/lib/i18n-core.ts; i18n-core-copy.test.ts fails when they drift):
 * emails, PDFs and SMS later use the same rules. No imports, no DOM: this file runs in a browser and in Node.
 */

export type Lang = 'en' | 'ar';
export const LANGS: readonly Lang[] = ['en', 'ar'];

/** Until the owner decides otherwise: a company's (and a new person's) language is English. */
export const DEFAULT_LANG: Lang = 'en';

/**
 * Digits in the Arabic version (owner question 1, pending): Western 0–9 (`latn`, the default) or Arabic-Indic ٠–٩
 * (`arab`). One switch for every date, time and number.
 */
export const ARABIC_DIGITS: 'latn' | 'arab' = 'latn';

/** The language each choice is written and read in (the switch shows each in its own words). */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', ar: 'العربية' };

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
export type PluralForms = Partial<Record<PluralCategory, string>> & { other: string };
export type Catalog = Record<string, string | PluralForms>;
export type Vars = Record<string, string | number | null | undefined>;

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'ar';
}

/** Right to left for Arabic. */
export function dirOf(lang: Lang): 'rtl' | 'ltr' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

/**
 * The locale Intl formats a language's dates and numbers in: Oman's Arabic (its month names, ديسمبر) with the chosen
 * digits; English as written in Oman and the UK (15 Dec 2026).
 */
export function localeTag(lang: Lang): string {
  return lang === 'ar' ? `ar-OM-u-nu-${ARABIC_DIGITS}` : 'en-GB';
}

/** The catalog key: the English text, or `context|text` for a word with two meanings ("Open" a status / a button). */
export function msgKey(text: string, context?: string): string {
  return context ? `${context}|${text}` : text;
}

/** A number in a sentence: as written in code for English (no grouping, as before), the language's digits otherwise. */
export function formatCount(n: number, lang: Lang): string {
  if (lang === 'en' || ARABIC_DIGITS === 'latn') return String(n);
  return new Intl.NumberFormat(localeTag(lang), { useGrouping: false, maximumFractionDigits: 20 }).format(n);
}

/** Put the values in: `{name}` → vars.name (numbers in the language's digits); an unknown `{x}` is left as written. */
export function interpolate(text: string, vars: Vars | undefined, lang: Lang): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return whole;
    const v = vars[name];
    if (v === null || v === undefined) return '';
    return typeof v === 'number' ? formatCount(v, lang) : String(v);
  });
}

export interface Translator {
  readonly lang: Lang;
  /** The text in this language (English when there is no translation), with its `{values}` put in. */
  t(text: string, vars?: Vars, context?: string): string;
  /**
   * A count: `plural(n, { one: '{count} task', other: '{count} tasks' })`. The catalog keeps the language's forms
   * under the English `other` form; `{count}` is n unless vars name it.
   */
  plural(count: number, forms: PluralForms, vars?: Vars, context?: string): string;
}

/**
 * A translator for one language. `shape` changes every finished string (the pseudo-locales: accented, longer text
 * that shows what is still untranslated).
 */
export function createTranslator(lang: Lang, catalog: Catalog = {}, shape?: (s: string) => string): Translator {
  const rules = new Intl.PluralRules(lang);
  const enRules = lang === 'en' ? rules : new Intl.PluralRules('en');
  const out = (s: string) => (shape ? shape(s) : s);
  return {
    lang,
    t(text, vars, context) {
      const own = catalog[msgKey(text, context)];
      const s = typeof own === 'string' ? own : text;
      return out(interpolate(s, vars, lang));
    },
    plural(count, forms, vars, context) {
      const own = catalog[msgKey(forms.other, context)];
      const values = { count, ...vars };
      let s: string;
      if (own && typeof own === 'object') s = own[rules.select(count) as PluralCategory] ?? own.other;
      else s = forms[enRules.select(count) as PluralCategory] ?? forms.other;
      return out(interpolate(s, values, own && typeof own === 'object' ? lang : 'en'));
    },
  };
}

/** The plural forms a language needs in its catalog (Arabic: all six). */
export function pluralCategories(lang: Lang): PluralCategory[] {
  return new Intl.PluralRules(lang).resolvedOptions().pluralCategories as PluralCategory[];
}

/** The `{names}` a text uses, sorted (a translation must keep the same ones). */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort();
}

// ── Dates and numbers ────────────────────────────────────────────────────────────────────────────────────────────

/** A number for people to read (grouped: 1,234), in the language's digits. */
export function formatNumber(n: number, lang: Lang, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(localeTag(lang), options).format(n);
}

/** A date and/or time in the language (pass `timeZone` for the company's or the person's). */
export function formatDate(date: Date | string | number, lang: Lang, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(localeTag(lang), options).format(d);
}

/** "yesterday", "in 3 days", أمس, خلال 3 أيام… (`numeric: 'auto'` says yesterday / tomorrow in words). */
export function formatRelative(value: number, unit: Intl.RelativeTimeFormatUnit, lang: Lang): string {
  return new Intl.RelativeTimeFormat(localeTag(lang), { numeric: 'auto' }).format(value, unit);
}

/** "A, B and C" / "A وB وC". */
export function formatList(items: readonly string[], lang: Lang, type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  return new Intl.ListFormat(localeTag(lang), { style: 'long', type }).format(items);
}

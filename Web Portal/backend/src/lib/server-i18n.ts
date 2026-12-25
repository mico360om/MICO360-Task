/**
 * Arabic version, stage E (Dec 2026): the server's words in each person's language.
 *
 * Two ways in, one catalog (src/locales/ar):
 * - `translator(lang)` — the shared t()/plural() runtime (lib/i18n-core.ts) for text built here on purpose in the
 *   reader's language: emails, SMS, the daily email, calendar invites.
 * - `translateText(english, lang)` — a finished English sentence (an error message, a notice) translated by matching
 *   it against the catalog: the exact text first, then the keys with `{name}` holes as patterns ("Task {key} is
 *   archived." matches "Task MICO-12 is archived."). The 1,000-odd places that throw an error or send a notice keep
 *   their English; a sentence with no Arabic stays English (never blank).
 *
 * `describeText()` keeps the match itself (the key + its values) so a notice stored today is drawn tomorrow in its
 * reader's language — even after they switch languages.
 */
import { AR_CATALOG, AR_WORDING } from '../locales/ar';
import { createTranslator, interpolate, isLang, type Catalog, type Lang, type PluralCategory, type PluralForms, type Translator, type Vars } from './i18n-core';

export type { Lang } from './i18n-core';

const CATALOGS: Record<Lang, Catalog> = { en: {}, ar: AR_CATALOG };

/** Any stored or sent language word as one of ours (anything else, or nothing, is English). */
export const asLang = (v: unknown): Lang => (isLang(v) ? v : 'en');

const translators = new Map<Lang, Translator>();
/** The t()/plural() for one language, with the server's catalog. */
export function translator(lang: Lang | string | null | undefined): Translator {
  const l = asLang(lang);
  let tr = translators.get(l);
  if (!tr) {
    tr = createTranslator(l, CATALOGS[l]);
    translators.set(l, tr);
  }
  return tr;
}

// ── Patterns ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface Pattern {
  key: string;
  /** The literal text before the first hole (a quick filter). */
  prefix: string;
  /** The literal text after the last hole. */
  suffix: string;
  re: RegExp;
  names: string[];
  /** Literal characters (the more, the more specific). */
  weight: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(key: string): Pattern | null {
  const parts = key.split(/\{(\w+)\}/);
  if (parts.length < 3) return null;
  const names: string[] = [];
  let src = '^';
  let weight = 0;
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      src += escapeRe(parts[i]!);
      weight += parts[i]!.length;
    } else {
      names.push(parts[i]!);
      // A repeated name must hold the same value the second time.
      const first = names.indexOf(parts[i]!);
      src += first < names.length - 1 ? `\\${first + 1}` : '([\\s\\S]*?)';
    }
  }
  src += '$';
  // Literal-only keys with holes but no letters ("{a} {b}") would match anything: not patterns.
  if (!/[A-Za-z]{2}/.test(parts.filter((_, i) => i % 2 === 0).join(''))) return null;
  const uniqueNames = names.filter((n, i) => names.indexOf(n) === i);
  return { key, prefix: parts[0]!, suffix: parts[parts.length - 1]!, re: new RegExp(src), names: uniqueNames, weight };
}

/** Is this key only wording for t()/plural(), never a finished sentence (locales/ar AR_WORDING)? */
const wordingOnly = (key: string): boolean => Object.prototype.hasOwnProperty.call(AR_WORDING, key);

const patternCache = new Map<Lang, Pattern[]>();
function patterns(lang: Lang): Pattern[] {
  let list = patternCache.get(lang);
  if (!list) {
    list = Object.keys(CATALOGS[lang])
      .filter((k) => !/^\w+\|/.test(k) && !wordingOnly(k))
      .map(compile)
      .filter((p): p is Pattern => p !== null)
      .sort((a, b) => b.weight - a.weight);
    patternCache.set(lang, list);
  }
  return list;
}

/** A finished English sentence as a catalog key + the values in its holes (null: no Arabic knows it). */
export interface DescribedText {
  k: string;
  v?: Record<string, string>;
}

/** Which catalog key (and values) an English sentence is, as the Arabic catalog knows it. */
export function describeText(english: string | null | undefined): DescribedText | null {
  if (!english) return null;
  const catalog = CATALOGS.ar;
  if (Object.prototype.hasOwnProperty.call(catalog, english) && !wordingOnly(english)) return { k: english };
  for (const p of patterns('ar')) {
    if (!english.startsWith(p.prefix) || !english.endsWith(p.suffix)) continue;
    const m = p.re.exec(english);
    if (!m) continue;
    const v: Record<string, string> = {};
    p.names.forEach((n, i) => (v[n] = m[i + 1] ?? ''));
    return { k: p.key, v };
  }
  return null;
}

/** A value from a hole, in the language when the catalog lists it as a value (`value|In progress`). */
function valueIn(v: string, catalog: Catalog): string {
  const own = catalog[`value|${v}`];
  return typeof own === 'string' ? own : v;
}

/** Draw a described sentence in a language (English: the key with its values back in). */
export function renderDescribed(d: DescribedText, lang: Lang | string | null | undefined): string {
  const l = asLang(lang);
  const catalog = CATALOGS[l];
  const own = catalog[d.k];
  const raw = d.v ?? {};
  if (own === undefined || l === 'en') return interpolate(d.k, raw, 'en');
  const vars: Vars = {};
  for (const [n, v] of Object.entries(raw)) vars[n] = valueIn(v, catalog);
  if (typeof own === 'string') return interpolate(own, vars, l);
  // Plural forms: chosen by the hole named count (or the first that is a number).
  const countText = raw.count ?? Object.values(raw).find((v) => /^\d+$/.test(v));
  const n = countText !== undefined ? Number(countText) : NaN;
  const form = Number.isFinite(n) ? ((own as PluralForms)[new Intl.PluralRules(l).select(n) as PluralCategory] ?? own.other) : own.other;
  return interpolate(form, { count: countText, ...vars }, l);
}

/** A finished English sentence in a language — its Arabic when the catalog knows it, else as it is. */
export function translateText(english: string, lang: Lang | string | null | undefined): string;
export function translateText(english: string | null | undefined, lang: Lang | string | null | undefined): string | null | undefined;
export function translateText(english: string | null | undefined, lang: Lang | string | null | undefined): string | null | undefined {
  if (!english || asLang(lang) === 'en') return english;
  const d = describeText(english);
  return d ? renderDescribed(d, lang) : english;
}

/** Several sentences joined by a separator (a notice body "A · B"): each part translated on its own. */
export function translateParts(english: string, lang: Lang | string | null | undefined, separator = ' · '): string {
  if (asLang(lang) === 'en') return english;
  const whole = translateText(english, lang);
  if (whole !== english) return whole;
  return english.split(separator).map((p) => translateText(p, lang)).join(separator);
}

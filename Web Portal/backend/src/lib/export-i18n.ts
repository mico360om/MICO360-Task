/**
 * Arabic version, stage F (Dec 2026): the language of PDFs and Excel files. A download is in the language of the person
 * who downloads it (User.locale: 'ar' → Arabic, anything else English). English is the code's own text, so English files
 * stay exactly as before; the Arabic words are in src/locales/ar/f-exports.json (keyed by the English text, as the
 * website's catalogs are; a count's six Arabic forms sit under its English `other` form).
 */
import { createTranslator, type Lang, type Translator } from './i18n-core';
import AR_MAIN from '../locales/ar/f-exports.json';
import AR_A from '../locales/ar/f-exports-a.json';
import AR_B from '../locales/ar/f-exports-b.json';
import AR_PROJECT from '../locales/ar/f-exports-project.json';
import AR_PHOTOS from '../locales/ar/f-exports-photos.json';
import AR_EXCEL from '../locales/ar/f-exports-excel.json';
import AR_TRACKING from '../locales/ar/j-tracking.json';

/** The Arabic words, from the lane's catalog files (one per group of exports). */
const AR_EXPORTS = { ...AR_EXCEL, ...AR_TRACKING, ...AR_PHOTOS, ...AR_PROJECT, ...AR_B, ...AR_A, ...AR_MAIN } as Record<string, string | { other: string }>;

export type { Lang };

/** 'ar' for an Arabic account, else English. */
export const exportLangOf = (locale: unknown): Lang => (locale === 'ar' ? 'ar' : 'en');

const TRANSLATORS: Record<Lang, Translator> = {
  en: createTranslator('en'),
  ar: createTranslator('ar', AR_EXPORTS),
};

/** The export words in a language (English: the text as written in the code). */
export const exportT = (lang: Lang = 'en'): Translator => TRANSLATORS[lang];

/** The words for a language, as two plain functions (for builders: `const { t, plural } = words(lang)`). */
export function words(lang: Lang = 'en'): { t: Translator['t']; plural: Translator['plural']; lang: Lang } {
  const tr = TRANSLATORS[lang];
  return { t: tr.t.bind(tr), plural: tr.plural.bind(tr), lang };
}

/** Where a signed-in person's language is read from (set once when the server starts; tests leave it unset: English). */
let langSource: ((userId: string) => Promise<Lang>) | null = null;

/** Tell the exports how to find a person's language (app.ts, with the database). */
export function setExportLangSource(source: ((userId: string) => Promise<Lang>) | null): void {
  langSource = source;
}

/** The language of the person asking for a download (English when signed out, unknown, or on any error). */
export async function requestLang(req: { user?: { id: string } | null }): Promise<Lang> {
  if (!langSource || !req.user?.id) return 'en';
  try {
    return await langSource(req.user.id);
  } catch {
    return 'en';
  }
}

/** Minimal Prisma shape: the person's saved language. */
interface LocaleReader {
  user: { findUnique(args: { where: { id: string }; select: { locale: true } }): Promise<{ locale: string | null } | null> };
}

/** The language a person's downloads are made in (English when unknown or on any error). */
export async function userExportLang(prisma: LocaleReader, userId: string | null | undefined): Promise<Lang> {
  if (!userId) return 'en';
  try {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } });
    return exportLangOf(u?.locale);
  } catch {
    return 'en';
  }
}

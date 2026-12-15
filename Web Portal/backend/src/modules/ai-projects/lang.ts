/**
 * AI for projects: owner decision (16 Dec 2026) — AI-written text is in each viewer's own language (User.locale 'ar'
 * → Modern Standard Arabic, else English), with Western digits; notices in each recipient's language; the Team update
 * PDF in the language of the person who made it. The plain (server-written, no-AI) text follows the same rule: its
 * Arabic words are in locale-ar.ts (tr below).
 */
import { createTranslator, formatDate, type Translator } from '../../lib/i18n-core';
import { formatDay } from '../../lib/export-format';
import type { Lang } from './ai-projects-source';
import { AI_PROJECTS_AR } from './locale-ar';

export type { Lang };

export const langOf = (locale: unknown): Lang => (locale === 'ar' ? 'ar' : 'en');

const TRANSLATORS: Record<Lang, Translator> = { en: createTranslator('en'), ar: createTranslator('ar', AI_PROJECTS_AR) };
/** The server-written words in a language (English is the code's own text). */
export const tr = (lang: Lang): Translator => TRANSLATORS[lang];

/** A day ("11 Feb") in a language, Western digits; null for none. */
export function dayIn(key: string | null, lang: Lang): string | null {
  if (!key) return null;
  return lang === 'ar' ? formatDate(`${key}T00:00:00.000Z`, 'ar', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : formatDay(key, { year: false });
}

/** The line every prompt ends with. */
export function writeIn(lang: Lang): string {
  return lang === 'ar'
    ? 'Write all text in Modern Standard Arabic. Use Western digits (0-9) for every number. Keep task numbers like ABC-12 and people’s names exactly as given.'
    : 'Write all text in plain English. Keep task numbers like ABC-12 and people’s names exactly as given.';
}

const WORDS = {
  teamUpdate: { en: 'Team update', ar: 'تحديث الفريق' },
  forTeam: { en: 'For the team — not for clients.', ar: 'للفريق فقط — ليس للعملاء.' },
  risks: { en: 'Risks', ar: 'المخاطر' },
  late: { en: 'Late', ar: 'المتأخر' },
  nextSteps: { en: 'Next steps', ar: 'الخطوات التالية' },
  progress: { en: 'Progress', ar: 'التقدم' },
  nothingLate: { en: 'Nothing is late.', ar: 'لا يوجد شيء متأخر.' },
  plainNote: { en: 'Written by the server from the project’s figures (AI was not used).', ar: 'كتبه الخادم من أرقام المشروع (دون استخدام الذكاء الاصطناعي).' },
  aiNote: { en: 'Worded by AI from the project’s figures; every number was checked.', ar: 'صاغه الذكاء الاصطناعي من أرقام المشروع، وتم التحقق من كل رقم.' },
} as const;

export type WordKey = keyof typeof WORDS;
export const word = (key: WordKey, lang: Lang): string => WORDS[key][lang];

/** "Asked for an update" notice, in the recipient's language. */
export function nudgeNotice(lang: Lang, v: { by: string; project: string; keys: string[] }): { title: string; body: string } {
  const keys = v.keys.slice(0, 6).join(', ') + (v.keys.length > 6 ? ' …' : '');
  return lang === 'ar'
    ? { title: `${v.by} يطلب تحديثًا — ${v.project}`, body: `يرجى تحديث المهام: ${keys}` }
    : { title: `${v.by} asks for an update — ${v.project}`, body: `Please update: ${keys}` };
}

/** The weekly early-warning notice to a project manager, in their language. */
export function weeklyNotice(lang: Lang, v: { project: string; count: number; top: string }): { title: string; body: string } {
  return lang === 'ar'
    ? { title: `تنبيهات مبكرة لمشروع ${v.project}: ${v.count}`, body: `أهمها: ${v.top}` }
    : { title: `Early warnings for ${v.project}: ${v.count}`, body: `Top: ${v.top}` };
}

import { createHash } from 'node:crypto';
import { cutChars } from '../ai/ai-text';

/**
 * AI lane D (16 Dec 2026), "Translate on the spot": the words of a comment, a task description, a
 * meeting note or a meeting's minutes, in English or Arabic — the other language than the one it was written in.
 * The translation is shown under the original and never replaces it; each (text, language) is translated once and
 * kept (ai_translations), so a repeat costs nothing.
 */

export const TRANSLATION_LANGUAGES = ['en', 'ar'] as const;
export type TranslationLanguage = (typeof TRANSLATION_LANGUAGES)[number];

/** What can be translated, by the id of the thing that holds the words. */
// Owner (16 Dec 2026): comments, task descriptions, meeting notes and minutes — not chat messages.
export const TRANSLATION_KINDS = ['comment', 'task', 'note', 'minutes'] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

/** The most of one text that is sent (about 4 pages); minutes longer than this are translated up to here. */
export const TRANSLATE_MAX_CHARS = 12_000;

export const LANGUAGE_NAMES: Record<TranslationLanguage, string> = { en: 'English', ar: 'Arabic' };

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/g;
const LETTER = /\p{L}/gu;

/** The text as it is translated and kept: line ends made one kind, spaces at the ends dropped, cut to the limit. */
export function translationSource(text: string): string {
  return cutChars(String(text ?? '').replace(/\r\n?/g, '\n').trim(), TRANSLATE_MAX_CHARS);
}

/** The cache key of a text: its SHA-256 (hex). */
export function sourceHash(text: string): string {
  return createHash('sha256').update(translationSource(text), 'utf8').digest('hex');
}

/** Is the text (mostly) Arabic? Half its letters or more are Arabic ones. */
export function isMostlyArabic(text: string): boolean {
  const letters = (text.match(LETTER) ?? []).length;
  if (letters === 0) return false;
  return (text.match(ARABIC) ?? []).length * 2 >= letters;
}

/** The language a text is translated into: the one asked for, else the other one (Arabic → English, anything else → Arabic). */
export function targetFor(text: string, asked?: TranslationLanguage | null): TranslationLanguage {
  if (asked && TRANSLATION_LANGUAGES.includes(asked)) return asked;
  return isMostlyArabic(text) ? 'en' : 'ar';
}

/** Is there anything to translate (a letter at least)? */
export function hasWords(text: string): boolean {
  return /\p{L}/u.test(text);
}

/** The system message and prompt that ask for a translation (the answer: `{ "text": "…" }`). */
export function translationPrompt(text: string, target: TranslationLanguage): { system: string; prompt: string } {
  const language = LANGUAGE_NAMES[target];
  return {
    system: [
      `You translate workplace text into ${language}.`,
      'Translate faithfully and completely; do not summarise, explain or add anything.',
      'Keep names of people, companies and projects, numbers, amounts, dates, codes, @mentions, links and line breaks as they are.',
      `If parts are already in ${language}, keep them.`,
      ...(target === 'ar' ? ['Write Modern Standard Arabic, with Western digits (0-9) for numbers.'] : []),
      'Reply with JSON only: {"text": "<the translation>"}.',
    ].join(' '),
    prompt: `Translate into ${language}:\n\n${translationSource(text)}`,
  };
}

/** The translation from the model's answer (JSON, or plain text when a provider ignored JSON); null when empty. */
export function readTranslation(answer: string): string | null {
  const raw = String(answer ?? '').trim();
  let text: unknown = raw;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1)) as { text?: unknown; translation?: unknown };
      text = typeof parsed.text === 'string' ? parsed.text : typeof parsed.translation === 'string' ? parsed.translation : null;
    } catch {
      text = raw;
    }
  }
  if (typeof text !== 'string') return null;
  const out = text.replace(/\r\n?/g, '\n').trim();
  return out ? cutChars(out, TRANSLATE_MAX_CHARS * 3) : null;
}

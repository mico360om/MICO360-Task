import { foldText } from '../../lib/text-normalize';

/**
 * Lower case, without accents or extra spaces, so "Équipe" finds "equipe"; Arabic folded as the task search folds it
 * (no diacritics, one alef…: lib/text-normalize), so "اعدادات" finds "إعدادات".
 */
export function normaliseSearch(text: string): string {
  return foldText(text.normalize('NFKD').replace(/[̀-ͯ]/g, '')).replace(/\s+/g, ' ').trim();
}

const WORD_BREAK = /[^\p{L}\p{N}]+/u;

/**
 * The settings hubs' search (System Settings, personal Settings): every word typed must start a word of the texts
 * ("log" finds the logs, not "backlog"; "two-step" finds "Two-step"). An empty search matches everything.
 */
export function matchesWords(texts: readonly string[], query: string): boolean {
  const words = normaliseSearch(query).split(WORD_BREAK).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normaliseSearch(texts.join(' ')).split(WORD_BREAK);
  return words.every((w) => haystack.some((h) => h.startsWith(w)));
}

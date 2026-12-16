/**
 * Arabic version, stage E (Dec 2026): Room AI's server-written words in the reader's language — what fits in a found
 * room ("10 seats for 8", "Screen", "Your usual building") and the fallback titles of a booking or a repeating
 * meeting. The words are in locales/ar/e-sentences.json (`roomFit|`, `roomTitle|`); English is returned as it is.
 */
import type { Lang } from '../../lib/i18n-core';
import { translator } from '../../lib/server-i18n';
import type { FindResult } from './room-ai';

const SEATS = /^(\d+) seats for (\d+)$/;

/** One "what fits" word in a language. */
export function fitIn(word: string, lang: Lang): string {
  if (lang === 'en') return word;
  const T = translator(lang);
  const m = SEATS.exec(word);
  return m ? T.t('{seats} seats for {people}', { seats: Number(m[1]), people: Number(m[2]) }, 'roomFit') : T.t(word, undefined, 'roomFit');
}

/** A found room list in a language. */
export function findResultIn(r: FindResult, lang: Lang): FindResult {
  if (lang === 'en') return r;
  return { ...r, matches: r.matches.map((m) => ({ ...m, fits: m.fits.map((w) => fitIn(w, lang)), missing: m.missing.map((w) => fitIn(w, lang)) })) };
}

/** The fallback titles ("Room booking", "A repeating meeting") in a language; a person's own title as it is. */
export function fallbackTitleIn(title: string, lang: Lang): string {
  if (lang === 'en' || (title !== 'Room booking' && title !== 'A repeating meeting')) return title;
  return translator(lang).t(title, undefined, 'roomTitle');
}

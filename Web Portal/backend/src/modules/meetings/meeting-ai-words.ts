import { foldText } from '../search/text-normalize';
import { shiftDayKey } from '../../lib/due-date';

/**
 * AI for meetings (16 Dec 2026): the words the rule readers understand without AI — days ("Thursday", "tomorrow",
 * "next week", "20 Dec", "2026-12-20", Arabic weekday names, "اليوم", "غدا") and people's names (English or Arabic,
 * matched after folding: alef forms, ta marbuta, ya, case). Shared by action items from notes and smart scheduling.
 */

const fold = (s: string) => foldText(s).replace(/\s+/g, ' ').trim();

/** Weekday words (folded), 0 = Sunday … 6 = Saturday. */
const WEEKDAY_WORDS: Array<[string, number]> = [
  ['sunday', 0], ['sun', 0], ['monday', 1], ['mon', 1], ['tuesday', 2], ['tue', 2], ['tues', 2], ['wednesday', 3], ['wed', 3],
  ['thursday', 4], ['thu', 4], ['thur', 4], ['thurs', 4], ['friday', 5], ['fri', 5], ['saturday', 6], ['sat', 6],
  // Arabic, folded (with and without "al-").
  ['الاحد', 0], ['احد', 0], ['الاثنين', 1], ['اثنين', 1], ['الثلاثاء', 2], ['ثلاثاء', 2], ['الاربعاء', 3], ['اربعاء', 3],
  ['الخميس', 4], ['خميس', 4], ['الجمعه', 5], ['جمعه', 5], ['السبت', 6], ['سبت', 6],
];
const WEEKDAY = new Map(WEEKDAY_WORDS);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TODAY = new Set(['today', 'اليوم', 'tonight', 'eod']);
const TOMORROW = new Set(['tomorrow', 'tmrw', 'غدا', 'بكره', 'باكر']);

const weekdayOf = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay();
const isRealDay = (key: string) => /^\d{4}-\d{2}-\d{2}$/.test(key) && new Date(`${key}T12:00:00Z`).toISOString().slice(0, 10) === key;

/** The first `weekday` strictly after `base` (YYYY-MM-DD). */
export function nextWeekday(base: string, weekday: number): string {
  const diff = (weekday - weekdayOf(base) + 7) % 7 || 7;
  return shiftDayKey(base, diff);
}

/** The first day of the week after `base`'s week (the company week starts on `weekStart`). */
export function nextWeekStart(base: string, weekStart = 0): string {
  const since = (weekdayOf(base) - weekStart + 7) % 7;
  return shiftDayKey(base, 7 - since);
}

/**
 * A day named in `text` (the whole text is the day word, or a day word ends it), from `base` (YYYY-MM-DD, the
 * meeting's day): today, tomorrow, a weekday (the next one after `base`), "next week" (its first day), an ISO date,
 * "20 Dec" / "Dec 20" / "20/12" (this year, or next year once passed). Null when none is found.
 */
export function dayFromWords(text: string, base: string, opts: { weekStart?: number } = {}): string | null {
  const t = fold(text).replace(/[.,;!؟?]+$/g, '').trim();
  if (!t) return null;
  const iso = /(\d{4}-\d{2}-\d{2})/.exec(t);
  if (iso && isRealDay(iso[1]!)) return iso[1]!;
  const words = t.split(' ');
  const last = words[words.length - 1]!;
  const lastTwo = words.slice(-2).join(' ');
  if (TODAY.has(last) || lastTwo === 'end of day') return base;
  if (TOMORROW.has(last)) return shiftDayKey(base, 1);
  if (/(^|\s)(next week|الاسبوع القادم|الاسبوع المقبل)$/.test(t)) return nextWeekStart(base, opts.weekStart ?? 0);
  const wd = WEEKDAY.get(last.replace(/^(ب|و)(?=ال)/, ''));
  if (wd !== undefined) {
    // "next Thursday" is the Thursday after the coming one only when it is in the next week; kept simple: the coming one.
    return nextWeekday(base, wd);
  }
  const year = Number(base.slice(0, 4));
  const pick = (m: number, d: number): string | null => {
    for (const y of [year, year + 1]) {
      const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (isRealDay(key) && key >= base) return key;
    }
    return null;
  };
  let m = /(\d{1,2})\s+([a-z]{3})[a-z]*$/.exec(t);
  if (m && MONTHS.includes(m[2]!)) return pick(MONTHS.indexOf(m[2]!) + 1, Number(m[1]));
  m = /([a-z]{3})[a-z]*\s+(\d{1,2})$/.exec(t);
  if (m && MONTHS.includes(m[1]!)) return pick(MONTHS.indexOf(m[1]!) + 1, Number(m[2]));
  m = /(?:^|\s)(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (m) return pick(Number(m[2]), Number(m[1]));
  return null;
}

/** Words before a day that say "by then" (removed with the day): "by Thursday", "قبل الخميس". */
const DAY_LEAD = /(?:^|\s)(?:by|on|for|before|until|till|due|no later than|within|بحلول|قبل|يوم|في|حتى)\s*$/i;

/**
 * Split a day off the end of a sentence: "send the drawings by Thursday" → { text: "send the drawings", day }.
 * Tries the last one, two and three words (the shortest day wins). The text keeps its own spelling.
 */
export function splitTrailingDay(sentence: string, base: string, opts: { weekStart?: number } = {}): { text: string; day: string | null } {
  const trimmed = sentence.trim().replace(/[.;!]+$/, '');
  const words = trimmed.split(/\s+/);
  for (let n = 1; n <= Math.min(3, words.length - 1); n++) {
    const tail = words.slice(-n).join(' ');
    const day = dayFromWords(tail, base, opts);
    if (!day) continue;
    let head = words.slice(0, -n).join(' ').replace(/[,،\-–—]+\s*$/, '');
    head = head.replace(DAY_LEAD, '').trim().replace(/[,،\-–—]+$/, '').trim();
    if (head) return { text: head, day };
  }
  return { text: trimmed, day: null };
}

export interface NamedPerson {
  id: string;
  name: string;
  /** Other names they may be called by (username, first name), optional. */
  aliases?: string[];
}

/**
 * The person `said` names, among `people`: their full name, first name, last name, username or an alias,
 * folded. Ambiguous (two people match equally well) or unknown: null.
 */
export function matchPerson(said: string, people: readonly NamedPerson[]): NamedPerson | null {
  const s = fold(said).replace(/^@/, '');
  if (!s) return null;
  const score = (p: NamedPerson): number => {
    const full = fold(p.name);
    if (full === s) return 3;
    const names = [...full.split(' '), ...(p.aliases ?? []).map(fold)];
    if (names.includes(s)) return 2;
    // "Omar H" / "Omar Hadd…" — a first name with the start of the last.
    const [first, ...rest] = full.split(' ');
    const [sFirst, ...sRest] = s.split(' ');
    if (first === sFirst && sRest.length && rest.join(' ').startsWith(sRest.join(' '))) return 1;
    return 0;
  };
  const scored = people.map((p) => ({ p, s: score(p) })).filter((x) => x.s > 0);
  if (!scored.length) return null;
  const best = Math.max(...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s === best);
  return top.length === 1 ? top[0]!.p : null;
}

/** Folded form of a sentence, for "already there" checks. */
export const sameWords = (a: string, b: string) => fold(a).replace(/[^\p{L}\p{N} ]/gu, '') === fold(b).replace(/[^\p{L}\p{N} ]/gu, '');
export const foldedWords = (s: string) => fold(s).replace(/[^\p{L}\p{N} ]/gu, '').trim();

/**
 * Arabic version, stage E (Dec 2026): sentences the server writes in English (and often keeps — a cached project
 * health, a rule's run history) shown in the language of the person reading them, at read time.
 *
 * - `readerLang(req, langOf)`: the website's language (X-Lang) first, else the signed-in person's own, else English.
 * - `sentenceIn(english, lang)`: one finished sentence through the catalog's patterns (lib/server-i18n), with a day
 *   written "4 Oct" / "4 Oct 2026" in a `{day}` or `{date}` hole put in the reader's language too.
 * - `sentencesIn(text, lang)`: several sentences run together ("Did this. Did that."): the whole first, else each.
 * English (or no catalog entry) is returned exactly as it is.
 */
import type { FastifyRequest } from 'fastify';
import { formatDate, type Lang } from './i18n-core';
import { asLang, describeText, renderDescribed } from './server-i18n';
import { saidLang } from './request-lang';

/** The language to write this request's answer in. */
export async function readerLang(req: FastifyRequest, langOf?: (userId: string) => Promise<Lang>): Promise<Lang> {
  const said = saidLang(req);
  if (said) return said;
  if (langOf && req.user?.id) return langOf(req.user.id).catch(() => 'en' as const);
  return 'en';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_WORDS = /^(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: (\d{4}))?$/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "4 Oct" / "4 Oct 2026" / "2026-10-04" in a language (anything else as it is). */
export function dayWordsIn(v: string, lang: Lang | string | null | undefined): string {
  const l = asLang(lang);
  if (l === 'en') return v;
  const m = DAY_WORDS.exec(v);
  if (m) {
    const month = MONTHS.indexOf(m[2]!);
    const year = m[3] ? Number(m[3]) : 2000;
    const at = new Date(Date.UTC(year, month, Number(m[1]), 12));
    return formatDate(at, l, m[3] ? { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  const iso = ISO_DAY.exec(v);
  if (iso) return formatDate(new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12)), l, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return v;
}

const DAY_HOLES = new Set(['day', 'date', 'due', 'since']);
const splitSentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z“"{])/);

/** A hole's value in the reader's language (a list of names, a duration…); undefined: as the catalog has it. */
export type HoleWords = (name: string, value: string, lang: Lang) => string | undefined;

/** One finished English sentence in a language (days in `{day}`/`{date}`/`{due}`/`{since}` holes too). */
export function sentenceIn(english: string, lang: Lang | string | null | undefined, holes?: HoleWords): string;
export function sentenceIn(english: string | null | undefined, lang: Lang | string | null | undefined, holes?: HoleWords): string | null | undefined;
export function sentenceIn(english: string | null | undefined, lang: Lang | string | null | undefined, holes?: HoleWords): string | null | undefined {
  if (!english || asLang(lang) === 'en') return english;
  const d = describeText(english);
  if (!d) return english;
  if (!d.v) return renderDescribed(d, lang);
  const v: Record<string, string> = {};
  const l = asLang(lang);
  for (const [k, x] of Object.entries(d.v)) v[k] = holes?.(k, x, l) ?? (DAY_HOLES.has(k.replace(/\d+$/, '')) ? dayWordsIn(x, l) : x);
  return renderDescribed({ k: d.k, v }, lang);
}

/**
 * Sentences run together by a space: the whole when the catalog knows it as that many sentences, else each sentence
 * on its own ("Notified {people}." must not swallow the sentence after it).
 */
export function sentencesIn(text: string, lang: Lang | string | null | undefined, holes?: HoleWords): string;
export function sentencesIn(text: string | null | undefined, lang: Lang | string | null | undefined, holes?: HoleWords): string | null | undefined;
export function sentencesIn(text: string | null | undefined, lang: Lang | string | null | undefined, holes?: HoleWords): string | null | undefined {
  if (!text || asLang(lang) === 'en') return text;
  const parts = splitSentences(text);
  if (parts.length < 2) return sentenceIn(text, lang, holes);
  const d = describeText(text);
  if (d && splitSentences(d.k).length === parts.length) return sentenceIn(text, lang, holes);
  return parts.map((p) => sentenceIn(p, lang, holes)).join(' ');
}

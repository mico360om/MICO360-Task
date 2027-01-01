/**
 * Birthdays: the notices' words. Professional and cheerful, with a few wordings that take turns (one chosen per person
 * and day, so a restart never changes it). Every title — and the greeting's body — is a key of
 * locales/ar/e-notices.json, so the bell, the phone and the email show it in each reader's language (notice-text.ts).
 * The daily list's body is the names themselves, written in the reader's language with their close-circle marks.
 */
import { translator } from '../../lib/server-i18n';
import type { Lang } from '../../lib/i18n-core';
import type { Mark } from './birthday-rules';

export const BIRTHDAY_GREETING = 'BIRTHDAY_GREETING';
export const BIRTHDAYS = 'BIRTHDAYS';
/** The daily list when it names someone of the reader's close circle (its push is on by default). */
export const BIRTHDAYS_TEAM = 'BIRTHDAYS_TEAM';
/** An administrator asks someone to add their own birthday (bell only). */
export const BIRTHDAY_ASK = 'BIRTHDAY_ASK';
export const ASK_NOTICE = {
  title: 'Please add your birthday 🎂',
  body: 'Your colleagues would like to wish you well on the day. The day and month are enough, and you choose whether they are told.',
} as const;

/** The person's own greeting: [title, body] pairs ({name}: their first name; {company}: their company). */
export const GREETINGS: readonly (readonly [string, string])[] = [
  ['Happy birthday, {name}! 🎂', 'Wishing you a wonderful year ahead, from all of us at {company}.'],
  ['Happy birthday, {name}! 🎉', 'May your new year be full of good health, success and happy moments. Warm wishes from everyone at {company}.'],
  ['Many happy returns, {name}! 🎂', 'Thank you for all you bring to the team. Have a wonderful day, from all of us at {company}.'],
  ['Wishing you a very happy birthday, {name}! 🎈', 'Enjoy your special day. Here’s to a bright and rewarding year ahead, from all of us at {company}.'],
  ['Happy birthday, {name}! 🌟', 'Today we celebrate you. Thank you for your energy, your kindness and all the good work you do. Best wishes from your {company} family.'],
  ['It’s your day, {name}! 🎁', 'Take a moment to enjoy it. We wish you good health, happiness and many proud moments in the year ahead, from everyone at {company}.'],
  ['A very happy birthday to you, {name}! 🎊', 'You make a real difference here, and today is a good day to say so. Enjoy every minute, with warm wishes from all of us at {company}.'],
  ['Happy birthday, {name}! 💐', 'May the year ahead bring you health, peace of mind and success in everything you do. With appreciation, from your colleagues at {company}.'],
];

/** The daily list's title for one person ({name}) and for several ({count}). */
export const ONE_TITLES: readonly string[] = [
  '🎉 It’s {name}’s birthday today — wish them well!',
  '🎂 Today is {name}’s birthday — send your best wishes!',
  '🎈 It’s {name}’s birthday — a perfect day to say happy birthday!',
];
export const MANY_TITLES: readonly string[] = ['🎉 {count} birthdays today — wish them well!', '🎂 {count} colleagues celebrate their birthday today — send your best wishes!'];

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k] ?? ''));

/** A small, steady number from a text (the same person and day: the same wording). */
export function variantOf(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h;
}

export function greetingNotice(firstName: string, company: string, variant: number): { title: string; body: string } {
  const [title, body] = GREETINGS[variant % GREETINGS.length]!;
  return { title: fill(title, { name: firstName.trim() || 'there' }), body: fill(body, { company }) };
}

// ── A company's own wordings (21 Dec 2026) ───────────────────────────────────────────────────────────────────────

/** One wording as a company writes it: plain text, in English and/or Arabic ('' both: not written in that language). */
export interface Wording {
  titleEn: string;
  bodyEn: string;
  titleAr: string;
  bodyAr: string;
}

export const WORDING_LIMITS = { title: 80, body: 300, perCompany: 20 } as const;
/** The only things filled in: the person's first name and their company. */
export const PLACEHOLDERS = ['name', 'company'] as const;
const FIELDS = [
  ['titleEn', 'title', 'English'],
  ['bodyEn', 'body', 'English'],
  ['titleAr', 'title', 'Arabic'],
  ['bodyAr', 'body', 'Arabic'],
] as const;

export type WordingResult = { ok: true; value: Wording } | { ok: false; field: keyof Wording; problem: string };

/** A wording typed by an administrator: one line of plain text a field, at most 80 and 300 characters, {name} and
 *  {company} the only placeholders, and each language either whole (title and message) or empty. */
export function checkWording(input: Partial<Record<keyof Wording, unknown>>): WordingResult {
  const value: Wording = { titleEn: '', bodyEn: '', titleAr: '', bodyAr: '' };
  for (const [key, kind, language] of FIELDS) {
    // Control characters and line breaks become spaces: it is shown on a phone's one or two lines.
    // eslint-disable-next-line no-control-regex
    const text = String(input[key] ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, ' ').trim();
    const most = WORDING_LIMITS[kind];
    if ([...text].length > most) return { ok: false, field: key, problem: kind === 'title' ? `The ${language} title can have at most ${most} characters.` : `The ${language} message can have at most ${most} characters.` };
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      if (!(PLACEHOLDERS as readonly string[]).includes(m[1]!)) return { ok: false, field: key, problem: `“${m[0]}” can’t be filled in. Use only {name} and {company}.` };
    }
    value[key] = text;
  }
  for (const [title, body, language] of [['titleEn', 'bodyEn', 'English'], ['titleAr', 'bodyAr', 'Arabic']] as const) {
    if (!value[title] !== !value[body]) return { ok: false, field: value[title] ? body : title, problem: `Write both the title and the message in ${language}, or leave both empty.` };
  }
  if (!value.titleEn && !value.titleAr) return { ok: false, field: 'titleEn', problem: 'Write the greeting in English, in Arabic or in both.' };
  return { ok: true, value };
}

/** The bell's title column holds this many characters (a long name in a long title is cut, never refused). */
const MOST_TITLE = 190;
const cut = (s: string) => ([...s].length > MOST_TITLE ? `${[...s].slice(0, MOST_TITLE - 1).join('')}…` : s);

/**
 * The greeting one person gets, in their language: the company's own wordings take turns; one not written in their
 * language — or no wording at all — gives a built-in one. `custom`: the company's own words (already in the reader's
 * language); else the English of a built-in one, which the bell, phone and email show in the reader's language.
 */
export function greetingFor(p: { firstName: string; company: string; wordings: readonly Wording[]; lang: Lang; variant: number }): { title: string; body: string; custom: boolean } {
  const own = p.wordings.length ? p.wordings[p.variant % p.wordings.length]! : null;
  const [title, body] = own ? (p.lang === 'ar' ? [own.titleAr, own.bodyAr] : [own.titleEn, own.bodyEn]) : ['', ''];
  if (!title || !body) {
    const built = greetingNotice(p.firstName, p.company, p.variant);
    return { title: cut(built.title), body: built.body, custom: false };
  }
  const values = { name: p.firstName.trim() || (p.lang === 'ar' ? 'صديقنا' : 'there'), company: p.company };
  return { title: cut(fill(title, values)), body: fill(body, values), custom: true };
}

/** The built-in wordings with their placeholders, in both languages (the Settings tab shows them). */
export function builtInWordings(): Wording[] {
  const ar = translator('ar');
  return GREETINGS.map(([titleEn, bodyEn]) => ({ titleEn, bodyEn, titleAr: ar.t(titleEn, { name: '{name}' }), bodyAr: ar.t(bodyEn, { company: '{company}' }) }));
}

export const MARK_WORDS: Record<Mark, Record<Lang, string>> = {
  reportsToYou: { en: 'reports to you', ar: 'يتبع لك' },
  team: { en: 'your team', ar: 'فريقك' },
  department: { en: 'your department', ar: 'قسمك' },
};

/** The daily list for one reader: a title (catalog key) and the names, close circle first, in the reader's language. */
export function listNotice(entries: readonly { name: string; mark: Mark | null }[], lang: Lang, variant: number): { title: string; body: string } {
  const title = entries.length === 1 ? fill(ONE_TITLES[variant % ONE_TITLES.length]!, { name: entries[0]!.name }) : fill(MANY_TITLES[variant % MANY_TITLES.length]!, { count: entries.length });
  const body = entries.map((e) => (e.mark ? `${e.name} (${MARK_WORDS[e.mark][lang]})` : e.name)).join(' · ');
  return { title, body };
}

/**
 * Birthdays: the notices' words. Professional and cheerful, with a few wordings that take turns (one chosen per person
 * and day, so a restart never changes it). Every title — and the greeting's body — is a key of
 * locales/ar/e-notices.json, so the bell, the phone and the email show it in each reader's language (notice-text.ts).
 * The daily list's body is the names themselves, written in the reader's language with their close-circle marks.
 */
import type { Lang } from '../../lib/i18n-core';
import type { Mark } from './birthday-rules';

export const BIRTHDAY_GREETING = 'BIRTHDAY_GREETING';
export const BIRTHDAYS = 'BIRTHDAYS';
/** The daily list when it names someone of the reader's close circle (its push is on by default). */
export const BIRTHDAYS_TEAM = 'BIRTHDAYS_TEAM';

/** The person's own greeting: [title, body] pairs ({name}: their first name; {company}: their company). */
export const GREETINGS: readonly (readonly [string, string])[] = [
  ['Happy birthday, {name}! 🎂', 'Wishing you a wonderful year ahead, from all of us at {company}.'],
  ['Happy birthday, {name}! 🎉', 'May your new year be full of good health, success and happy moments. Warm wishes from everyone at {company}.'],
  ['Many happy returns, {name}! 🎂', 'Thank you for all you bring to the team. Have a wonderful day, from all of us at {company}.'],
  ['Wishing you a very happy birthday, {name}! 🎈', 'Enjoy your special day. Here’s to a bright and rewarding year ahead, from all of us at {company}.'],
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

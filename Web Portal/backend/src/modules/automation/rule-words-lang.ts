/**
 * Arabic version, stage E (Dec 2026): what an automatic rule did, in the reader's language.
 *
 * A run's summary is kept in English (one sentence per action, run together: "Notified Sara Ali. Set the priority to
 * Urgent."); the run history and "Test on a task" put it in the reader's language when they answer, sentence by
 * sentence, through the catalog's patterns (locales/ar/e-sentences.json). Lists of names ("A, B and C", "A, B, C and
 * 2 more"), waits ("2 hours and 30 minutes") and the reasons and messages inside a sentence are put in the language
 * too. English is returned exactly as it is.
 */
import { formatList, type Lang } from '../../lib/i18n-core';
import { translator } from '../../lib/server-i18n';
import { sentenceIn, sentencesIn, type HoleWords } from '../../lib/reader-sentences';
import type { RuleRun } from './rule-store';
import type { TestResult } from './rule-engine';

/** "A, B and C" / "A, B, C and 2 more" → the language's list. */
export function peopleIn(v: string, lang: Lang): string {
  if (lang === 'en') return v;
  const more = / and (\d+) more$/.exec(v);
  const head = more ? v.slice(0, more.index) : v;
  const last = more ? null : / and (?!.* and )/.exec(head);
  const names = last ? [...head.slice(0, last.index).split(', '), head.slice(last.index + 5)] : head.split(', ');
  if (more) return formatList([...names, translator(lang).plural(Number(more[1]), { one: '{count} other', other: '{count} others' }, undefined, 'rule')], lang);
  return formatList(names, lang);
}

const UNIT = /^(\d+) (day|hour|minute)s?$/;
const UNIT_WORDS = {
  day: { one: '{count} day', other: '{count} days' },
  hour: { one: '{count} hour', other: '{count} hours' },
  minute: { one: '{count} minute', other: '{count} minutes' },
} as const;

/** "2 hours and 30 minutes" (a rule's wait) → the language's words. */
export function waitIn(v: string, lang: Lang): string {
  if (lang === 'en') return v;
  const T = translator(lang);
  if (v === 'a while') return T.t('a while', undefined, 'rule');
  const parts = v.split(/, | and /);
  const out: string[] = [];
  for (const p of parts) {
    const m = UNIT.exec(p);
    if (!m) return v;
    const n = Number(m[1]);
    out.push(T.plural(n, UNIT_WORDS[m[2] as keyof typeof UNIT_WORDS], undefined, 'rule'));
  }
  return formatList(out, lang);
}

/** The values inside a run's sentences. */
const holes: HoleWords = (name, value, lang) => {
  if (name === 'people' || name === 'list') return peopleIn(value, lang);
  if (name === 'wait') return waitIn(value, lang);
  if (name === 'reason' || name === 'message') return sentenceIn(value, lang);
  return undefined;
};

/** One run's (or step's) words in a language. */
export function ruleWordsIn(text: string, lang: Lang): string {
  return sentencesIn(text, lang, holes);
}

/** The run history in a language. */
export function runsIn<R extends Pick<RuleRun, 'summary'>>(runs: R[], lang: Lang): R[] {
  if (lang === 'en') return runs;
  return runs.map((r) => ({ ...r, summary: ruleWordsIn(r.summary, lang) }));
}

/** "Test on a task" in a language. */
export function testResultIn(r: TestResult, lang: Lang): TestResult {
  if (lang === 'en') return r;
  const later = r.later && r.later.endsWith(' later') ? translator(lang).t('{wait} later', { wait: waitIn(r.later.slice(0, -6), lang) }, 'rule') : r.later;
  return {
    ...r,
    reason: r.reason === null ? null : ruleWordsIn(r.reason, lang),
    steps: r.steps.map((s) => ({ ...s, words: ruleWordsIn(s.words, lang) })),
    ...(r.later !== undefined ? { later } : {}),
  };
}

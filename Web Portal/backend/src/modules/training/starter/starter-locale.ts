import { STARTER_AR } from './starter-ar';

/**
 * Arabic version, stage G (Dec 2026): the built-in courses in the learner's language. The courses are stored in
 * English (training-starter.ts loads starter-courses.ts); a learner whose language is Arabic is shown the Arabic of
 * each text — chosen when the stored text is still exactly the built-in English. So a lesson an administrator edited
 * (or a course they wrote) stays as they wrote it, and nothing in the database changes. Applied to what learners and
 * the Training Center's reports read (training-routes.ts, portal-training-routes.ts, training-report-routes.ts) —
 * never to the course editor's reads, where an administrator edits the stored English.
 *
 * Exact matching (not "courses with a starterKey") keeps it to one rule everywhere — lists, the Up next card, a
 * quiz's questions and options, certificates (their course title is copied at issue) — without carrying the
 * course's key into every payload. A person's own text could only match by typing a built-in sentence word for word.
 */

export type TrainingLang = 'en' | 'ar';

export const trainingLangOf = (v: unknown): TrainingLang => (v === 'ar' ? 'ar' : 'en');

/** A built-in course text in a language: the Arabic when there is one for exactly this English, else as stored. */
export function starterText(text: string, lang: TrainingLang): string {
  if (lang !== 'ar') return text;
  return Object.prototype.hasOwnProperty.call(STARTER_AR, text) ? STARTER_AR[text]! : text;
}

/** The fields of a training payload that hold course words (titles, lesson text, quiz text, picture descriptions). */
const TEXT_FIELDS = new Set([
  'title',
  'summary',
  'body',
  'prompt',
  'explanation',
  'text',
  'feedback',
  'alt',
  'imageAlt',
  'courseTitle',
  'lessonTitle',
  'moduleTitle',
  'questionPrompt',
]);

/**
 * A whole answer (course, lesson, quiz attempt, lists, certificates…) with its built-in texts in the language. A new
 * copy; dates, ids and anything else are left as they are. English: the same object, untouched.
 */
export function localizeTraining<T>(value: T, lang: TrainingLang): T {
  if (lang !== 'ar') return value;
  return walk(value) as T;
}

function walk(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(walk);
  if (!v || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    out[k] = typeof x === 'string' && TEXT_FIELDS.has(k) ? starterText(x, 'ar') : walk(x);
  }
  return out;
}

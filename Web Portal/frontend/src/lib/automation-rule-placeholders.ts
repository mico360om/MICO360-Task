/**
 * Automatic rules: the fields a rule's message, comment, email or follow-up title may use — {task}, {project}, {days}
 * and {rule} — and how they are filled in when the rule runs. This file is shared word for word with the web app's
 * rule form (Web Portal/frontend/src/lib/automation-rule-placeholders.ts), whose live preview fills them the same way;
 * a drift test (rule-sentence-copy.test.ts) checks it. No imports: it must run in both.
 *
 * {days} (17 Dec 2026): a time rule's own count (overdue by, due in, no update for, waiting for approval); for any
 * other rule the whole days to — or past — the task's due date (0 = due today). "{days} days" reads "1 day" for one.
 * With no due date there is no number: it says "no due date" (in Arabic when the message is written in Arabic: a rule's
 * message is its author's own words, sent as written to everyone) instead of leaving a gap ("due in  days").
 */

export const PLACEHOLDERS = ['task', 'project', 'days', 'rule'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** The values a message is filled with. */
export interface PlaceholderValues {
  /** "ACME-12 · Fix the gate" (a text message: "#ACME-12 Fix the gate"). */
  task: string;
  project: string;
  /** null: there is no number (no due date). */
  days: number | null;
  rule: string;
}

/** What {days} becomes when there is no number. */
export const NO_DAYS = { en: 'no due date', ar: 'بلا تاريخ استحقاق' } as const;
const ARABIC_LETTERS = /[؀-ۿ]/;

/** The missing-{days} words in the message's own language. */
export function noDaysWords(message: string): string {
  return ARABIC_LETTERS.test(message) ? NO_DAYS.ar : NO_DAYS.en;
}

const dayNumber = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

/** Whole days between today and the due day ('YYYY-MM-DD'), either way (0 = due today); null without a due day. */
export function daysToDue(today: string, dueDay: string | null): number | null {
  if (!dueDay) return null;
  return Math.abs(Math.round((dayNumber(dueDay) - dayNumber(today)) / 86_400_000));
}

/**
 * A field, and the unit word after {days}: English ("{days} days", kept in step with the number) or Arabic ("{days} أيام",
 * kept as typed). Without a number the unit goes too ("no due date", not "no due date days").
 */
const FIELD = /\{(task|project|days|rule)\}( days?\b| (?:أيام|يومًا|يوما|يوم)(?![\u0600-\u06FF]))?/gi;
const ARABIC_UNIT = /[\u0600-\u06FF]/;

/** Fills {task}, {project}, {days} and {rule} in (any case); an unknown {word} stays as typed. */
export function fillPlaceholders(message: string, v: PlaceholderValues): string {
  return message.replace(FIELD, (_m, key: string, unit: string | undefined) => {
    const k = key.toLowerCase();
    if (k !== 'days') return (k === 'task' ? v.task : k === 'project' ? v.project : v.rule) + (unit ?? '');
    if (v.days === null) return noDaysWords(message);
    if (!unit) return String(v.days);
    if (ARABIC_UNIT.test(unit)) return `${v.days}${unit}`;
    return `${v.days} ${v.days === 1 ? 'day' : 'days'}`;
  });
}

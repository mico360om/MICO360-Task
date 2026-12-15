/**
 * AI for the working day (Dec 2026), owner rule: numbers and task numbers in AI text must come from the input.
 * A model may add a figure that "sounds right" (3 overdue tasks, MICO-41) — these checks find any number or task
 * number in the AI's words that the facts given to it never had, so the caller can drop the words (the facts list
 * stays) or mark them "Check the numbers".
 *
 * Arabic-Indic and Persian digits count as the same numbers (٣ = 3); "1,250" and "1250" are one number; a number
 * that is part of a task number is checked as the task number.
 */

const ARABIC_INDIC = /[٠-٩۰-۹]/g;
/** Western digits for Arabic-Indic (٠–٩) and Persian (۰–۹) ones. */
export function westernDigits(text: string): string {
  return text.replace(ARABIC_INDIC, (d) => {
    const c = d.charCodeAt(0);
    return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
  });
}

/** Task numbers as the app writes them ("MICO-41", "ab12-7"), upper-cased. */
const TASK_KEY = /\b([A-Za-z][A-Za-z0-9]{0,15})-(\d{1,7})\b/g;
/** Plain numbers, with thousands separators or a decimal part. */
const NUMBER = /\d+(?:[.,]\d+)*/g;

/** The task numbers in a text, upper-cased. */
export function taskKeysIn(text: string): string[] {
  return [...westernDigits(text).matchAll(TASK_KEY)].map((m) => `${m[1]!.toUpperCase()}-${m[2]}`);
}

/** The numbers in a text (task numbers taken out), each without separators: "1,250" → "1250"; "2.5" stays. */
export function numbersIn(text: string): string[] {
  const plain = westernDigits(text).replace(TASK_KEY, ' ');
  return [...plain.matchAll(NUMBER)].map((m) => canonical(m[0]));
}

/** "1,250" and "1250" are one number; "02" is 2; a decimal keeps its point. */
function canonical(n: string): string {
  const parts = n.split(/[.,]/);
  // 1,250 / 1.250.000: thousands groups (every group after the first has three digits).
  if (parts.length > 1 && parts.slice(1).every((p) => p.length === 3)) return String(Number(parts.join('')));
  if (parts.length === 2) return `${Number(parts[0])}.${parts[1]}`;
  return parts.map((p) => String(Number(p))).join('.');
}

/** What AI words may say: the numbers and task numbers of the facts (and of today's date, which they name). */
export interface Grounds {
  numbers: Set<string>;
  keys: Set<string>;
}

export function groundsOf(sources: readonly string[]): Grounds {
  const numbers = new Set<string>();
  const keys = new Set<string>();
  for (const s of sources) {
    for (const n of numbersIn(s)) numbers.add(n);
    for (const k of taskKeysIn(s)) {
      keys.add(k);
      // A task number's own number may be said alone ("task 41").
      numbers.add(String(Number(k.split('-')[1])));
    }
  }
  return { numbers, keys };
}

/** The numbers and task numbers in `text` that the grounds never had (none: the words are grounded). */
export function ungrounded(text: string, grounds: Grounds): string[] {
  const out = new Set<string>();
  for (const k of taskKeysIn(text)) if (!grounds.keys.has(k)) out.add(k);
  for (const n of numbersIn(text)) if (!grounds.numbers.has(n)) out.add(n);
  return [...out];
}

export function isGrounded(text: string, grounds: Grounds): boolean {
  return ungrounded(text, grounds).length === 0;
}

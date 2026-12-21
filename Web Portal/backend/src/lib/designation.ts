/**
 * A staff member's designation (`users.jobTitle`; owner, 21 Dec 2026: every user must have one): 2 to 120 characters.
 * A person types their own only while it is empty; after that only administrators change it.
 */
export const DESIGNATION_MIN = 2;
export const DESIGNATION_MAX = 120;

export const DESIGNATION_WORDS = {
  empty: 'Enter a designation, such as Site Engineer.',
  short: `A designation has at least ${DESIGNATION_MIN} characters.`,
  long: `A designation has at most ${DESIGNATION_MAX} characters.`,
  already: 'Your designation is already set. Ask an administrator to change it.',
} as const;

/** Trimmed, inner spaces and line breaks made one space. */
export const cleanDesignation = (v: string | null | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim();

/** What is wrong with a (clean) designation, in plain words; null: fine. */
export function designationProblem(v: string): string | null {
  if (!v) return DESIGNATION_WORDS.empty;
  if (v.length < DESIGNATION_MIN) return DESIGNATION_WORDS.short;
  if (v.length > DESIGNATION_MAX) return DESIGNATION_WORDS.long;
  return null;
}

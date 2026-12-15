/**
 * AI for projects: numbers in the AI's wording must come from the facts it was given (owner's rule). A number is a
 * run of digits (Western or Arabic-Indic), with an optional decimal part; "3rd", "40%" and "2026-01-04" give 3, 40,
 * 2026, 01 and 04. Leading zeros don't count ("04" is 4). A part whose numbers aren't all in the facts is not used.
 */

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const toWestern = (text: string) =>
  text.replace(ARABIC_DIGITS, (d) => {
    const c = d.charCodeAt(0);
    return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
  });

/** Every number in a text, as plain decimal strings ("04" → "4", "2.50" → "2.5"). */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of toWestern(text).matchAll(/\d+(?:\.\d+)?/g)) {
    const n = Number(m[0]);
    if (Number.isFinite(n)) out.push(String(n));
  }
  return out;
}

/** The numbers the facts hold (anything they say: counts, days, percentages, task numbers, dates). */
export function numberSet(...texts: string[]): Set<string> {
  return new Set(texts.flatMap((t) => numbersIn(t)));
}

/** Does this text say only numbers the facts hold? */
export function onlyKnownNumbers(text: string, known: ReadonlySet<string>): boolean {
  return numbersIn(text).every((n) => known.has(n));
}

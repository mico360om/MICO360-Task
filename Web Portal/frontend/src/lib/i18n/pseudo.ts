/**
 * Pseudo-locales (testing only, never offered to people):
 * - `en-XA`: every translated string comes out accented and about a third longer, in brackets — `[Ŝàvé çĥàñĝéš·····]`.
 *   Plain English left on a screen is text that doesn't go through t() yet; cut-off brackets show text that has no
 *   room to grow.
 * - `ar-XB`: the same text, right to left — finds layout that doesn't turn before real Arabic exists.
 * Loaded only when one is switched on (lib/i18n/index.ts), so it costs the normal site nothing.
 */
export const PSEUDO_LANGS = ['en-XA', 'ar-XB'] as const;
export type PseudoLang = (typeof PSEUDO_LANGS)[number];

export function isPseudoLang(v: unknown): v is PseudoLang {
  return v === 'en-XA' || v === 'ar-XB';
}

const ACCENTED: Record<string, string> = {
  a: 'à', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'î', j: 'ĵ', k: 'ķ', l: 'ľ', m: 'ɱ',
  n: 'ñ', o: 'ö', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'û', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'À', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Î', J: 'Ĵ', K: 'Ķ', L: 'Ľ', M: 'Ṁ',
  N: 'Ñ', O: 'Ö', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Û', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
};

/**
 * Accent the letters (values already put in are accented too — that is fine for spotting), pad by ~35% with
 * middle dots, wrap in brackets. Empty text stays empty.
 */
export function pseudoize(text: string): string {
  if (!text.trim()) return text;
  const accented = [...text].map((ch) => ACCENTED[ch] ?? ch).join('');
  const pad = '·'.repeat(Math.max(1, Math.round(text.length * 0.35)));
  return `[${accented}${pad}]`;
}

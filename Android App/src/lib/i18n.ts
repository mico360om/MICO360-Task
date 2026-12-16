/**
 * The website's `t()` / `plural()` / `msg()` for the word files the app shares with it byte for byte (activity-feed,
 * external-contacts — the website's Arabic version, Dec 2026, words them through `./i18n`). The app speaks English
 * for now (its own Arabic is a later stage): the English text with its `{values}` put in, and English plural forms.
 */
export type Vars = Record<string, string | number | null | undefined>;
export type PluralForms = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };

const fill = (text: string, vars?: Vars): string =>
  vars
    ? text.replace(/\{(\w+)\}/g, (whole, name: string) => {
        if (!Object.prototype.hasOwnProperty.call(vars, name)) return whole;
        const v = vars[name];
        return v === null || v === undefined ? '' : String(v);
      })
    : text;

export const t = (text: string, vars?: Vars, _context?: string): string => fill(text, vars);
export const plural = (count: number, forms: PluralForms, vars?: Vars, _context?: string): string =>
  fill((count === 1 ? forms.one : undefined) ?? forms.other, { count, ...vars });
export const msg = <T extends string>(text: T): T => text;

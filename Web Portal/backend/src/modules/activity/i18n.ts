import { createTranslator, type PluralForms, type Vars } from '../../lib/i18n-core';

/**
 * Arabic version (Dec 2026): the `t()` / `plural()` / `msg()` the website's shared word files call (their server
 * copies here are byte-for-byte the website's, so they import `./i18n` as the website does). The server words
 * these in English for now; the server-texts stage gives them the reader's language.
 */
const en = createTranslator('en');

export const t = (text: string, vars?: Vars, context?: string): string => en.t(text, vars, context);
export const plural = (count: number, forms: PluralForms, vars?: Vars, context?: string): string => en.plural(count, forms, vars, context);
export const msg = <T extends string>(text: T): T => text;

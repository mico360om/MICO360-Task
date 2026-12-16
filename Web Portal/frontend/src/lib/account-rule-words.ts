import { msg, t } from './i18n';

/**
 * Arabic version (Dec 2026): lib/account-rules.ts must stay identical to the server's copy (a drift test), so its
 * English words are translated here, where they are shown. `ruleText(RULE_WORDS.email)`, `ruleText(problem)`.
 */
export const ACCOUNT_RULE_TEXTS = [
  msg('Required.'),
  msg('An email address, like name@company.com.'),
  msg('3–32 letters or numbers, and . _ - (no spaces).'),
  msg('Digits, with an optional + at the start and spaces.'),
  msg('Required for a client: the company they are from.'),
  msg('Enter a first name.'),
  msg('Enter a last name.'),
  msg('Enter a valid email address, like name@company.com.'),
  msg('Use 3–32 letters or numbers, and . _ - (no spaces).'),
  msg('Use digits, with an optional + at the start and spaces (at least 6 digits).'),
  msg('Enter the client’s organisation.'),
] as const;

/** One of account-rules' sentences (a rule under a field, or a field's problem) in the language in force. */
export function ruleText(text: string): string;
export function ruleText(text: string | null | undefined): string | null;
export function ruleText(text: string | null | undefined): string | null {
  if (!text) return text ?? null;
  const tooLong = /^Use at most (\d+) characters\.$/.exec(text);
  if (tooLong) return t('Use at most {max} characters.', { max: Number(tooLong[1]) });
  return t(text);
}

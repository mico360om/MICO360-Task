/**
 * The words around every email (footer, greeting, disclaimers, button fallbacks). English is written here; the
 * Arabic (Dec 2026) comes from the server's catalog (src/locales/ar/e-emails.json) through translator() — a missing
 * one shows in English, so a partial translation is safe.
 */
import { translator } from '../../lib/server-i18n';
import { dirOf, type Lang } from '../../lib/i18n-core';

export type Locale = Lang;

/** Marks an English text for translating (tools/i18n/server-texts.mjs lists msg() texts); it returns it as is. */
const msg = (text: string) => text;

type Key =
  | 'greeting'
  | 'hello'
  | 'buttonFallback'
  | 'reasonAccount'
  | 'help'
  | 'contactSupport'
  | 'visitWebsite'
  | 'preferences'
  | 'rightsReserved'
  | 'disclaimer'
  | 'automatedNotice'
  | 'open'
  | 'openProject';

const en: Record<Key, string> = {
  greeting: msg('Hi'),
  hello: msg('Hello'),
  buttonFallback: msg("If the button above doesn't work, copy and paste this link into your browser:"),
  reasonAccount: msg('You’re receiving this email because you have a {product} account.'),
  help: msg('Help Center'),
  contactSupport: msg('Contact support'),
  visitWebsite: msg('Visit website'),
  preferences: msg('Notification preferences'),
  rightsReserved: msg('All rights reserved.'),
  disclaimer: msg(
    'This email and any attachments are confidential and intended solely for the addressee. If you received it in error, please delete it and notify us.',
  ),
  automatedNotice: msg('This is an automated message — please do not reply directly to this email.'),
  open: msg('Open'),
  openProject: msg('Open project'),
};

/** True for right-to-left locales (affects the email `dir` attribute). */
export function isRtl(locale: Locale): boolean {
  return dirOf(locale) === 'rtl';
}

/** Translate a chrome key with `{var}` interpolation, falling back to English. */
export function t(locale: Locale, key: Key, vars?: Record<string, string>): string {
  return translator(locale).t(en[key], vars);
}

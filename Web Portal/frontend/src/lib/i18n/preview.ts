import { useLocation } from 'react-router-dom';
import { useLanguage } from './index';

/**
 * Where the language switch and the account's language apply (Arabic version, Dec 2026). Owner, 1.41: every staff
 * member may always choose English or Arabic — the "Arabic (preview)" site setting that decided it was retired.
 * Stage G (Dec 2026): client accounts choose too — the same ع button in the Client portal, saved on their own
 * account (the server lets a client read and save its own preferences). Pages with no account of their own keep
 * the device's language: shared client links, door screens (the room's "Screen language" decides) and
 * certificate checks never follow an account.
 */
const OUTSIDE = /^\/(client|door|verify)(\/|$)/;

/** May the language switch show here? Everyone — staff, client accounts and the sign-in pages. */
export function useLanguageSwitchShown(): boolean {
  return true;
}

/**
 * Once, at the app's root: draws the page again when the language changes. True when the account's language should
 * be followed (language-sync.ts) — the staff site and the Client portal, never the pages outside any account.
 */
export function useLanguageGate(): boolean {
  useLanguage();
  const { pathname } = useLocation();
  return !OUTSIDE.test(pathname);
}

import { useLocation } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { useLanguage } from './index';

/**
 * Where the language switch and the account's language apply (Arabic version, Dec 2026). Owner, 1.41: every staff
 * member may always choose English or Arabic — the "Arabic (preview)" site setting that decided it was retired.
 * The client portal, shared client links, door screens and certificate checks are a later stage (and must make no
 * staff request): there nothing is shown, read or changed.
 */
const OUTSIDE = /^\/(portal|client|door|verify)(\/|$)/;

/** May the language switch show here? Everyone but a signed-in client account (the sign-in pages: always). */
export function useLanguageSwitchShown(): boolean {
  return !useAuthStore((s) => s.isAuthenticated && s.isClient());
}

/**
 * Once, at the app's root: draws the page again when the language changes. True when the account's language should
 * be followed (language-sync.ts) — anywhere but the client portal and the other pages outside the staff site.
 */
export function useLanguageGate(): boolean {
  useLanguage();
  const { pathname } = useLocation();
  const client = useAuthStore((s) => s.isClient());
  return !client && !OUTSIDE.test(pathname);
}

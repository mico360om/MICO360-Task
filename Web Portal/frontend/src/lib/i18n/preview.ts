import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { configApi } from '../../api/config';
import { useAuthStore } from '../../stores/auth-store';
import { currentChoice, isArabicPreview, languageAllowed, rememberChoice, setLanguage, useLanguage, type ArabicPreview } from './index';

/**
 * Who may use Arabic while it is a preview (Arabic version, Dec 2026) — the small part every page loads. The account
 * sync and the switches themselves load only for the people the preview allows (language-sync.ts, LanguageSwitch).
 */

/** System Settings → "Arabic (preview)" from the public /config (undefined until it answers; an older server: off). */
export function useArabicPreview(enabled = true): ArabicPreview | undefined {
  const { data } = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false, enabled });
  if (!data) return undefined;
  const v = (data as { arabicPreview?: unknown }).arabicPreview;
  return isArabicPreview(v) ? v : 'off';
}

/**
 * May the language switch show here? Signed in: the setting with their role. Signed out (the sign-in pages): unless
 * it is off — nobody is known yet.
 */
export function useLanguageSwitchShown(enabled = true): boolean {
  const preview = useArabicPreview(enabled);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const admin = useAuthStore((s) => s.isAdmin());
  if (!signedIn) return preview === 'admins' || preview === 'everyone';
  return languageAllowed(preview, admin);
}

/**
 * Once, at the app's root: draws the page again when the language changes, and puts English back (this device
 * forgetting Arabic) for anyone the preview doesn't allow (any more). True when the account's language should be
 * followed (language-sync.ts). The client portal, shared client links, door screens and certificate checks are a
 * later stage (and must make no staff request): nothing is read or changed there.
 */
export function useLanguageGate(): boolean {
  useLanguage();
  const { pathname } = useLocation();
  const client = useAuthStore((s) => s.isClient());
  const outside = client || /^\/(portal|client|door|verify)(\/|$)/.test(pathname);
  const preview = useArabicPreview(!outside);
  const allowed = useLanguageSwitchShown(!outside);
  useEffect(() => {
    if (outside || preview === undefined || allowed || currentChoice() !== 'ar') return;
    rememberChoice('en');
    void setLanguage('en');
  }, [outside, preview, allowed]);
  return !outside && allowed;
}

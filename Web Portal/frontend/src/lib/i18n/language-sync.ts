import { useEffect } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { configApi } from '../../api/config';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences } from '../../api/preferences';
import { useAuthStore } from '../../stores/auth-store';
import { DATE_PREFS_KEY } from '../useDatePrefs';
import { isLang, type Lang } from './core';
import { currentChoice, currentLang, isArabicPreview, languageAllowed, rememberChoice, setLanguage, useLanguage, type ArabicPreview } from './index';

/**
 * The language on the person's account (Arabic version, Dec 2026). Like the row mode (lib/density.ts): the choice
 * shows at once and is remembered on this device, then saved on the account (User.locale), so it follows them to
 * every computer. While Arabic is a preview, System Settings → "Arabic (preview)" decides who may use it; anyone
 * else sees English, whatever their account or device says (nothing on the account changes).
 */

/** A language picked on the sign-in page before signing in: saved on the account once they are in. */
export const PENDING_LANG_KEY = 'mico360.lang.pending';

const MUTATION_KEY = ['language'] as const;

/** System Settings → "Arabic (preview)" from the public /config (undefined until it answers; an older server: off). */
export function useArabicPreview(): ArabicPreview | undefined {
  const { data } = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  if (!data) return undefined;
  const v = (data as { arabicPreview?: unknown }).arabicPreview;
  return isArabicPreview(v) ? v : 'off';
}

/**
 * May the language switch show here? Signed in: the setting with their role. Signed out (the sign-in pages): unless
 * it is off — nobody is known yet.
 */
export function useLanguageSwitchShown(): boolean {
  const preview = useArabicPreview();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const admin = useAuthStore((s) => s.isAdmin());
  if (!signedIn) return preview === 'admins' || preview === 'everyone';
  return languageAllowed(preview, admin);
}

/**
 * Once, at the app's root: keeps the page's language in step with the account and the preview setting.
 * - Not allowed (any more): English, and this device forgets Arabic (development's pseudo-locales are left alone).
 * - Allowed and signed in: a language picked on the sign-in page is saved on the account; otherwise the account's
 *   language is shown and remembered here. While a change is being saved, the answer read before it is ignored.
 */
export function useLanguageSync(): void {
  useLanguage();
  const allowed = useLanguageSwitchShown();
  const preview = useArabicPreview();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const prefs = useQuery({ queryKey: DATE_PREFS_KEY, queryFn: () => preferencesApi(apiClient).get(), staleTime: 5 * 60_000, enabled: signedIn && allowed });
  const fromAccount = (prefs.data as DatePreferences | undefined)?.locale;
  const saving = useIsMutating({ mutationKey: MUTATION_KEY }) > 0;
  const save = useSaveLanguage();
  useEffect(() => {
    if (preview === undefined) return; // not known yet: keep what the device chose
    const choice = currentChoice();
    if (!allowed) {
      if (choice === 'ar') {
        rememberChoice('en');
        void setLanguage('en');
      }
      return;
    }
    if (!signedIn || saving) return;
    let pending: string | null = null;
    try {
      pending = sessionStorage.getItem(PENDING_LANG_KEY);
      sessionStorage.removeItem(PENDING_LANG_KEY);
    } catch {
      /* storage blocked */
    }
    if (isLang(pending)) {
      if (pending !== fromAccount) save.mutate(pending);
      return;
    }
    if (!isLang(fromAccount) || choice === 'en-XA' || choice === 'ar-XB' || fromAccount === choice) return;
    rememberChoice(fromAccount);
    void setLanguage(fromAccount);
  }, [preview, allowed, signedIn, saving, fromAccount]);
}

function useSaveLanguage() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: MUTATION_KEY,
    scope: PREFERENCES_SCOPE,
    mutationFn: (to: Lang) => preferencesApi(apiClient).set({ locale: to }),
    onMutate: async (to) => {
      await qc.cancelQueries({ queryKey: DATE_PREFS_KEY });
      const cached = qc.getQueryData<DatePreferences>(DATE_PREFS_KEY);
      if (cached) qc.setQueryData<DatePreferences>(DATE_PREFS_KEY, { ...cached, locale: to });
      return { cached };
    },
    onError: (_e, _to, ctx) => {
      if (ctx?.cached) qc.setQueryData(DATE_PREFS_KEY, ctx.cached);
    },
    onSuccess: (prefs) => qc.setQueryData(DATE_PREFS_KEY, prefs),
    onSettled: () => qc.invalidateQueries({ queryKey: DATE_PREFS_KEY }),
  });
}

/**
 * Change the language (the account menu, Settings, the sign-in page): shown at once and remembered on this device;
 * signed in, also saved on the account (a refused save puts the old language back and `failed` says so); signed
 * out, saved on the account right after signing in.
 */
export function useSetLanguage() {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const save = useSaveLanguage();
  return {
    change: (to: Lang) => {
      const before = currentLang();
      rememberChoice(to);
      void setLanguage(to);
      if (!signedIn) {
        try {
          sessionStorage.setItem(PENDING_LANG_KEY, to);
        } catch {
          /* storage blocked */
        }
        return;
      }
      save.mutate(to, {
        onError: () => {
          rememberChoice(before);
          void setLanguage(before);
        },
      });
    },
    saving: save.isPending,
    failed: save.isError,
  };
}

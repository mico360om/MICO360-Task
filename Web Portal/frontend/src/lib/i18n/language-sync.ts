import { useEffect } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences } from '../../api/preferences';
import { useAuthStore } from '../../stores/auth-store';
import { DATE_PREFS_KEY } from '../useDatePrefs';
import { isLang, type Lang } from './core';
import { currentChoice, currentLang, rememberChoice, setLanguage } from './index';
import { useLanguageGate } from './preview';

/**
 * The language on the person's account (Arabic version, Dec 2026). Like the row mode (lib/density.ts): the choice
 * shows at once and is remembered on this device, then saved on the account (User.locale), so it follows them to
 * every computer. Owner, 1.41: anyone on the staff site may choose English or Arabic (the top bar, Settings, the
 * sign-in page); the account's language wins once they are signed in.
 */

const MUTATION_KEY = ['language'] as const;

/**
 * Once, at the app's root: keeps the page's language in step with the account. Signed in, the account's language
 * is shown and remembered on this device (a language picked on the sign-in page gives way to it; development's
 * pseudo-locales are left alone). While a change is being saved, the answer read before it is ignored.
 */
export function useLanguageSync(): void {
  useAccountLanguage(useLanguageGate());
}

/** The app root's lazy part: follows the account's language (mounted on the staff site, App.tsx). */
export function LanguageSync() {
  useAccountLanguage(true);
  return null;
}

function useAccountLanguage(allowed: boolean): void {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const prefs = useQuery({ queryKey: DATE_PREFS_KEY, queryFn: () => preferencesApi(apiClient).get(), staleTime: 5 * 60_000, enabled: signedIn && allowed });
  const fromAccount = (prefs.data as DatePreferences | undefined)?.locale;
  const saving = useIsMutating({ mutationKey: MUTATION_KEY }) > 0;
  useEffect(() => {
    const choice = currentChoice();
    if (!allowed || !signedIn || saving) return;
    if (!isLang(fromAccount) || choice === 'en-XA' || choice === 'ar-XB' || fromAccount === choice) return;
    rememberChoice(fromAccount);
    void setLanguage(fromAccount);
  }, [allowed, signedIn, saving, fromAccount]);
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
 * Change the language (the top bar, Settings, the sign-in page): shown at once and remembered on this device (so the
 * next load starts in it, no flash); signed in, also saved on the account (a refused save puts the old language back
 * and `failed` says so). Signed out, this device only: after signing in the account's language wins.
 */
export function useSetLanguage() {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const save = useSaveLanguage();
  return {
    change: (to: Lang) => {
      const before = currentLang();
      rememberChoice(to);
      void setLanguage(to);
      if (!signedIn) return;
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

import { useEffect } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { apiClient } from '../api/client';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences } from '../api/preferences';
import { useAuthStore } from '../stores/auth-store';
import { DATE_PREFS_KEY } from './useDatePrefs';
import { msg } from './i18n';

/** The user's theme preference. 'system' (shown as "Auto (follow device)") follows the OS via prefers-color-scheme. */
export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_OPTIONS: ThemeChoice[] = ['light', 'dark', 'system'];
/** The words people see for each choice (Settings → Appearance and the account menu). */
// The English words (msg marks them for the Arabic catalog); where they are shown, t() turns them.
export const THEME_LABELS: Record<ThemeChoice, string> = { light: msg('Light'), dark: msg('Dark'), system: msg('Auto (follow device)') };

export const isThemeChoice = (v: unknown): v is ThemeChoice => v === 'light' || v === 'dark' || v === 'system';

const KEY = 'mico360.theme';

/**
 * The installed app's status bar / the browser's toolbar colour (<meta name="theme-color">): the brand red
 * on the light look (as index.html and the manifest say), the dark look's page ground on the dark one.
 */
export const THEME_COLOURS = { light: '#8B1E1E', dark: '#181413' } as const;

/** Read the persisted choice (defaults to 'system'). Safe if storage is unavailable. */
export function getStoredTheme(): ThemeChoice {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

/** The OS preference right now. */
export function resolveSystem(): 'light' | 'dark' {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/**
 * Apply a choice to the document. We always stamp a concrete data-theme ('light' | 'dark') —
 * resolving 'system' to the OS preference — so both the CSS-variable palette and Tailwind's
 * `dark:` utilities (e.g. the white-logo swap) respond consistently, in system mode too.
 */
export function applyTheme(choice: ThemeChoice): void {
  const effective = choice === 'system' ? resolveSystem() : choice;
  document.documentElement.setAttribute('data-theme', effective);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLOURS[effective]));
}

interface ThemeState {
  /** The choice in force on this page (what Settings and the account menu show as picked). */
  choice: ThemeChoice;
}

export const useThemeStore = create<ThemeState>(() => ({ choice: getStoredTheme() }));

/** Persist (this device) + apply a choice. */
export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    /* ignore — still apply in-memory */
  }
  applyTheme(choice);
  useThemeStore.setState({ choice });
}

let systemListenerAttached = false;

/** Apply the stored theme on app start, and keep 'system' in sync with live OS changes. */
export function initTheme(): void {
  setTheme(getStoredTheme());
  if (!systemListenerAttached) {
    systemListenerAttached = true;
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (useThemeStore.getState().choice === 'system') applyTheme('system');
      });
    } catch {
      /* matchMedia unavailable — ignore */
    }
    // Printing (Ctrl+P, a page's Print button) is always on the light look: white paper, dark words.
    window.addEventListener('beforeprint', () => document.documentElement.setAttribute('data-theme', 'light'));
    window.addEventListener('afterprint', () => applyTheme(useThemeStore.getState().choice));
  }
}

const MUTATION_KEY = ['theme'] as const;

/**
 * 1.40: once per page (the app shell): the account's choice, when it arrives, is put on the page and kept on
 * this device for the next load. While a change is being saved, an answer read before it is ignored.
 */
export function useThemeSync(): void {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const { data } = useQuery({ queryKey: DATE_PREFS_KEY, queryFn: () => preferencesApi(apiClient).get(), staleTime: 5 * 60_000, enabled: signedIn });
  const saving = useIsMutating({ mutationKey: MUTATION_KEY }) > 0;
  const fromAccount = (data as DatePreferences | undefined)?.theme;
  useEffect(() => {
    if (saving || !signedIn || !isThemeChoice(fromAccount)) return;
    if (fromAccount !== useThemeStore.getState().choice) setTheme(fromAccount);
  }, [fromAccount, saving, signedIn]);
}

/**
 * The theme switch (Settings → Appearance, the account menu): the choice in force and a setter that shows it at
 * once, keeps it on this device and saves it on the account (after any other settings change). A refused save
 * puts the look back.
 */
export function useThemeChoice(): [ThemeChoice, (c: ThemeChoice) => void] {
  const choice = useThemeStore((s) => s.choice);
  const qc = useQueryClient();
  const m = useMutation({
    mutationKey: MUTATION_KEY,
    scope: PREFERENCES_SCOPE,
    mutationFn: ({ to }: { to: ThemeChoice; before: ThemeChoice }) => preferencesApi(apiClient).set({ theme: to }),
    onMutate: async ({ to }) => {
      await qc.cancelQueries({ queryKey: DATE_PREFS_KEY });
      const cached = qc.getQueryData<DatePreferences>(DATE_PREFS_KEY);
      if (cached) qc.setQueryData<DatePreferences>(DATE_PREFS_KEY, { ...cached, theme: to });
      return { cached };
    },
    onError: (_err, { before }, ctx) => {
      if (ctx?.cached) qc.setQueryData(DATE_PREFS_KEY, ctx.cached);
      setTheme(before);
    },
    onSuccess: (prefs) => {
      qc.setQueryData(DATE_PREFS_KEY, prefs);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: DATE_PREFS_KEY }),
  });
  return [
    choice,
    (to: ThemeChoice) => {
      const before = useThemeStore.getState().choice;
      if (to === before && !m.isError) return;
      setTheme(to);
      // A client account keeps it on this device only (the server keeps settings for staff accounts).
      const s = useAuthStore.getState();
      if (s.isAuthenticated && !s.isClient()) m.mutate({ to, before });
    },
  ];
}

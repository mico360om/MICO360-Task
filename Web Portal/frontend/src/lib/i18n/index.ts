import { useEffect, useState } from 'react';
import { createTranslator, dirOf, isLang, type Catalog, type Lang, type PluralForms, type Translator, type Vars } from './core';
import type { PseudoLang } from './pseudo';

/**
 * The website's language (Arabic version, stage A, Dec 2026). `t()` and `plural()` read the language in force, so
 * they work anywhere — components, helpers, toasts. English is the text in the code; another language's catalog is
 * downloaded only when it is chosen (`locales/<lang>/*.json`, a chunk of its own), with its font (Arabic: IBM Plex
 * Sans Arabic). A change shows at once without a reload: `<html lang dir>` turn, and every component that called
 * `useLanguage()` (the app root does, so the whole page) draws again.
 *
 * Who may choose Arabic: while it is a preview, the site setting "Arabic (preview)" (System Settings) decides —
 * off, administrators only, or everyone (`languageAllowed`). The choice is kept on this device (`mico360.lang`, so
 * the sign-in page and the next load start in it) and saved on the person's account (lib/i18n/language-sync).
 */

export type { Lang, Vars, PluralForms } from './core';
export type LanguageChoice = Lang | PseudoLang;

/** This device's language (device-wide like the theme: the sign-in page reads it before anyone signs in). */
export const LANG_STORAGE_KEY = 'mico360.lang';

let translator: Translator = createTranslator('en');
let choice: LanguageChoice = 'en';
let version = 0;
const listeners = new Set<() => void>();

/** The text in the language in force (English when there is no translation yet), its `{values}` put in. */
export function t(text: string, vars?: Vars, context?: string): string {
  return translator.t(text, vars, context);
}

/** A count in the language's own plural forms: `plural(n, { one: '{count} task', other: '{count} tasks' })`. */
export function plural(count: number, forms: PluralForms, vars?: Vars, context?: string): string {
  return translator.plural(count, forms, vars, context);
}

/**
 * Marks English kept in a constant (a menu's labels) for the extract script; it returns the text unchanged — the
 * place that shows it calls `t()`.
 */
export const msg = <T extends string>(text: T): T => text;

/** The language in force ('en' while a pseudo-locale is on — its text is English underneath). */
export function currentLang(): Lang {
  return translator.lang;
}

/** The choice in force, pseudo-locales included. */
export function currentChoice(): LanguageChoice {
  return choice;
}

export function subscribeLanguage(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The language in force, drawing the component again when it changes. */
export function useLanguage(): Lang {
  // A state update, not useSyncExternalStore: that one at the app's root kept a page's lazy code from showing.
  const [, setSeen] = useState(version);
  useEffect(() => {
    setSeen(version);
    return subscribeLanguage(() => setSeen(version));
  }, []);
  return translator.lang;
}

const AREAS = import.meta.glob<{ default: Catalog }>('../../locales/ar/*.json');

async function arabicCatalog(): Promise<Catalog> {
  const parts = await Promise.all(Object.values(AREAS).map((load) => load().then((m) => m.default)));
  return Object.assign({}, ...parts) as Catalog;
}

let fontLoading: Promise<unknown> | null = null;

function applyToPage(lang: Lang, pseudo: PseudoLang | null): void {
  try {
    const root = document.documentElement;
    const rtl = pseudo ? pseudo === 'ar-XB' : lang === 'ar';
    root.lang = pseudo ?? lang;
    root.dir = rtl ? 'rtl' : dirOf('en');
  } catch {
    /* no document */
  }
}

/** Read this device's choice (nothing stored, or something unknown: English). */
export function storedChoice(): LanguageChoice {
  try {
    const v = localStorage.getItem(LANG_STORAGE_KEY);
    if (isLang(v)) return v;
    if (import.meta.env.DEV && (v === 'en-XA' || v === 'ar-XB')) return v;
  } catch {
    /* storage blocked */
  }
  return 'en';
}

export function rememberChoice(next: LanguageChoice): void {
  try {
    if (next === 'en') localStorage.removeItem(LANG_STORAGE_KEY);
    else localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    /* storage blocked */
  }
}

let pending = 0;

/**
 * Show the site in this language: its catalog (and font) downloaded first, then `<html lang dir>` and every
 * component that reads the language change together. A failed download keeps the language in force.
 */
export async function setLanguage(next: LanguageChoice): Promise<void> {
  const ticket = ++pending;
  let made: Translator;
  if (next === 'en') made = createTranslator('en');
  else if (next === 'ar') {
    fontLoading ??= import('./arabic-font.css').catch(() => (fontLoading = null));
    made = createTranslator('ar', await arabicCatalog());
  } else {
    const { pseudoize } = await import('./pseudo');
    made = createTranslator('en', {}, pseudoize);
  }
  if (ticket !== pending) return; // a later choice won
  translator = made;
  choice = next;
  applyToPage(made.lang, next === 'en-XA' || next === 'ar-XB' ? next : null);
  version++;
  listeners.forEach((cb) => cb());
}

/**
 * At start, before the first paint: this device's choice. `<html dir>` turns at once (no flash of a left-to-right
 * page); the returned promise ends when its words have arrived (main.tsx waits for it before drawing the page).
 * In development, `?pseudo=en-XA` / `?pseudo=ar-XB` in the address switches a pseudo-locale on (`?pseudo=off` off).
 */
export function initLanguage(): Promise<void> {
  if (import.meta.env.DEV) {
    try {
      const p = new URLSearchParams(location.search).get('pseudo');
      if (p === 'en-XA' || p === 'ar-XB') rememberChoice(p);
      else if (p === 'off') rememberChoice('en');
    } catch {
      /* no location */
    }
  }
  const start = storedChoice();
  if (start === 'en') return Promise.resolve();
  applyToPage(start === 'ar' ? 'ar' : 'en', start === 'ar' ? null : start);
  return setLanguage(start).catch(() => undefined);
}

/**
 * May this person use another language yet? While Arabic is a preview the site setting decides: 'off' (nobody),
 * 'admins' (administrators only), 'everyone'. Pseudo-locales: development builds only.
 */
export type ArabicPreview = 'off' | 'admins' | 'everyone';

export function languageAllowed(preview: ArabicPreview | undefined, isAdmin: boolean): boolean {
  return preview === 'everyone' || (preview === 'admins' && isAdmin);
}

export function isArabicPreview(v: unknown): v is ArabicPreview {
  return v === 'off' || v === 'admins' || v === 'everyone';
}

import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { LANG_NAMES, LANGS, type Lang } from '../../lib/i18n/core';
import { t, useLanguage } from '../../lib/i18n';
import { useLanguageSwitchShown, useSetLanguage } from '../../lib/i18n/language-sync';

/**
 * Arabic version (Dec 2026): the language switch. Each language is written in its own words (English · العربية) and
 * marked with its language, so a screen reader says it right. Shown only while the site setting "Arabic (preview)"
 * allows this person (lib/i18n/language-sync).
 */

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}

/** The account menu's item: one click to the other language (named in that language). */
function MenuItem({ className, onDone }: { className: string; onDone?: () => void }) {
  const lang = useLanguage();
  const shown = useLanguageSwitchShown();
  const { change } = useSetLanguage();
  if (!shown) return null;
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        change(other);
        onDone?.();
      }}
      className={`${className} w-full`}
    >
      <GlobeIcon />
      <span lang={other} className="min-w-0 flex-1 text-start">
        {LANG_NAMES[other]}
      </span>
      <span className="text-xs text-ink-2">{t('Language')}</span>
    </button>
  );
}

/** Settings → Appearance: Language — English | العربية. */
function Setting() {
  const lang = useLanguage();
  const shown = useLanguageSwitchShown();
  const { change, failed } = useSetLanguage();
  if (!shown) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4 mb-4">
      <div className="min-w-0 max-w-xl">
        <div className="text-sm font-medium text-ink">{t('Language')}</div>
        <div className="text-xs text-ink-2">{t('The language of the website. Saved to your account. Arabic is a preview while it is being finished.')}</div>
        {failed ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{t('Couldn’t save that change. Please try again.')}</p> : null}
      </div>
      <div role="group" aria-label={t('Language')} className="inline-flex rounded-lg border border-line p-0.5">
        {LANGS.map((l) => (
          <button
            key={l}
            type="button"
            lang={l}
            onClick={() => change(l)}
            aria-pressed={lang === l}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors [@media(pointer:coarse)]:!min-h-11 ${
              lang === l ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:text-ink'
            }`}
          >
            {LANG_NAMES[l]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The sign-in pages: a small "English · العربية" switch (remembered on this device, saved on the account after signing in). */
function AuthSwitch({ className = '' }: { className?: string }) {
  const lang = useLanguage();
  const shown = useLanguageSwitchShown();
  const { change } = useSetLanguage();
  if (!shown) return null;
  return (
    <div role="group" aria-label={t('Language')} className={`flex items-center gap-1 text-sm ${className}`}>
      <GlobeIcon />
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          onClick={() => change(l)}
          aria-pressed={lang === l}
          className={`rounded-md px-2 py-1 font-medium transition-colors [@media(pointer:coarse)]:min-h-11 ${lang === l ? 'text-ink underline underline-offset-4' : 'text-ink-2 hover:text-ink'}`}
        >
          {LANG_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

/** Only where the app's data layer is (a screen drawn on its own — a test, a static page — has no switch). */
const withData = <P extends object>(Inner: (p: P) => JSX.Element | null) =>
  function Switch(p: P) {
    return useContext(QueryClientContext) ? <Inner {...p} /> : null;
  };

export const LanguageMenuItem = withData(MenuItem);
export const LanguageSetting = withData(Setting);
export const AuthLanguageSwitch = withData(AuthSwitch);

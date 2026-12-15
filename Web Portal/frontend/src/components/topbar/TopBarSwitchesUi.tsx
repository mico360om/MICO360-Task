import type { ReactNode } from 'react';
import { LANG_NAMES, LANGS, type Lang } from '../../lib/i18n/core';
import { msg, t, useLanguage } from '../../lib/i18n';
import { useSetLanguage } from '../../lib/i18n/language-sync';
import { THEME_LABELS, THEME_OPTIONS, useThemeChoice, type ThemeChoice } from '../../lib/theme';
import { ChoiceMenu } from '../ui/ChoiceMenu';
import { useShortcutHint } from '../shortcuts/ShortcutProvider';

/**
 * Owner, Dec 2026: Language and Look on the top bar's right side (before the account menu), each person's own.
 * A pick shows at once, is kept on this device (the next load starts in it, no flash) and is saved on the account,
 * so it follows them to every device (lib/i18n/language-sync, lib/theme). Its own chunk (TopBarSwitches.tsx).
 */

/** The Look icons: a sun (Light), a moon (Dark), a half-filled circle (Auto: follows the device). */
const LOOK_ICONS: Record<ThemeChoice, ReactNode> = {
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  system: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" />
    </>
  ),
};

function LookIcon({ choice, size = 18 }: { choice: ThemeChoice; size?: number }) {
  return (
    <svg data-look-icon={choice} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {LOOK_ICONS[choice]}
    </svg>
  );
}

/** The sheet's short words; each button's full name is read out. */
const SHORT: Record<ThemeChoice, string> = { light: msg('Light'), dark: msg('Dark'), system: msg('Auto') };

/** What the language button shows: the language's own short mark. */
const MARK: Record<Lang, string> = { en: 'EN', ar: 'ع' };

/** Like the notifications bell beside them: 36px framed (44px on a touch screen). */
const BUTTON = 'h-9 w-9 border border-line';

/** The top bar (tablet and computer): two small buttons, each opening a menu with the current choice ticked. */
export function TopBar() {
  const lang = useLanguage();
  const { change } = useSetLanguage();
  const [theme, setTheme] = useThemeChoice();
  const hint = useShortcutHint('language');
  const langLabel = t('Language: {name}', { name: LANG_NAMES[lang] });
  const lookLabel = t('Look: {name}', { name: t(THEME_LABELS[theme]) });
  return (
    <>
      <ChoiceMenu<Lang>
        label={langLabel}
        title={hint ? hint.title(langLabel) : langLabel}
        keyshortcuts={hint?.aria}
        menuLabel={t('Language')}
        value={lang}
        choices={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l], lang: l }))}
        onChoose={change}
        buttonClassName={BUTTON}
        icon={
          <span lang={lang} aria-hidden="true" className={`font-semibold leading-none ${lang === 'ar' ? 'text-base' : 'text-xs tracking-wide'}`}>
            {MARK[lang]}
          </span>
        }
      />
      <ChoiceMenu<ThemeChoice>
        label={lookLabel}
        menuLabel={t('Look')}
        value={theme}
        choices={THEME_OPTIONS.map((c) => ({ value: c, label: t(THEME_LABELS[c]), icon: <LookIcon choice={c} size={16} /> }))}
        onChoose={setTheme}
        buttonClassName={BUTTON}
        icon={<LookIcon choice={theme} />}
      />
    </>
  );
}

const SEGMENT = 'flex min-h-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold transition-colors';
const segment = (on: boolean) => `${SEGMENT} ${on ? 'bg-brand text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'}`;

/** The phone's More sheet (the phone's top bar has room for three icons only): both as plain choices, at its top. */
export function Sheet() {
  const lang = useLanguage();
  const { change } = useSetLanguage();
  const [theme, setTheme] = useThemeChoice();
  return (
    <div data-sheet-switches className="flex flex-none flex-col gap-2 border-b border-line px-4 pb-3 pt-1">
      <div className="flex items-center justify-between gap-3">
        <span id="sheet-language-label" className="text-sm font-medium text-ink">
          {t('Language')}
        </span>
        <div role="group" aria-labelledby="sheet-language-label" className="inline-flex gap-0.5 rounded-lg border border-line p-0.5">
          {LANGS.map((l) => (
            <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => lang !== l && change(l)} className={segment(lang === l)}>
              {LANG_NAMES[l]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span id="sheet-look-label" className="text-sm font-medium text-ink">
          {t('Look')}
        </span>
        <div role="group" aria-labelledby="sheet-look-label" className="inline-flex gap-0.5 rounded-lg border border-line p-0.5">
          {THEME_OPTIONS.map((c) => (
            <button key={c} type="button" aria-pressed={theme === c} aria-label={t(THEME_LABELS[c])} title={t(THEME_LABELS[c])} onClick={() => setTheme(c)} className={segment(theme === c)}>
              <LookIcon choice={c} size={16} />
              {t(SHORT[c])}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

import type { ReactNode } from 'react';
import { THEME_LABELS, THEME_OPTIONS, useThemeChoice, type ThemeChoice } from '../lib/theme';
import { msg, t } from '../lib/i18n';

const ICONS: Record<ThemeChoice, ReactNode> = {
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  system: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
};

/** The short words on the account menu's buttons; each one's full name is read out. */
const SHORT: Record<ThemeChoice, string> = { light: msg('Light'), dark: msg('Dark'), system: msg('Auto') };

/**
 * 1.40: the account menu's quick light / dark / Auto switch — the same choice as Settings → Appearance,
 * saved on the account. Picking one keeps the menu open, so the person sees the new look straight away.
 */
export function ThemeQuickSwitch() {
  const [theme, setTheme] = useThemeChoice();
  return (
    <div className="px-2.5 py-1.5">
      <div id="theme-quick-label" className="mb-1 text-xs font-medium text-ink-2">
        {t('Look')}
      </div>
      <div role="group" aria-labelledby="theme-quick-label" className="grid grid-cols-3 gap-0.5 rounded-lg border border-line p-0.5">
        {THEME_OPTIONS.map((c) => (
          <button
            key={c}
            type="button"
            role="menuitemradio"
            aria-checked={theme === c}
            aria-label={t(THEME_LABELS[c])}
            title={t(THEME_LABELS[c])}
            onClick={() => setTheme(c)}
            className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold transition-colors touch-wide:!min-h-11 ${
              theme === c ? 'bg-brand text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'
            }`}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {ICONS[c]}
            </svg>
            {t(SHORT[c])}
          </button>
        ))}
      </div>
    </div>
  );
}

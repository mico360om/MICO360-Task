import { lazy, Suspense, useContext, type ComponentType, type ReactNode } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useLanguageSwitchShown } from '../../lib/i18n/preview';
import { loadWithRecovery } from '../../lib/update-recovery';

/**
 * Arabic version (Dec 2026): where the language switch goes — the account menu, Settings → Appearance, the sign-in
 * pages. Each shows only while System Settings → "Arabic (preview)" allows this person, and its code
 * (LanguageSwitchUi.tsx, with the account saving) is downloaded only then: the English site doesn't carry it.
 */
const ui = loadWithRecovery(() => import('./LanguageSwitchUi'));

function Shown({ children }: { children: ReactNode }) {
  return useLanguageSwitchShown() ? <Suspense fallback={null}>{children}</Suspense> : null;
}

/** Only where the app's data layer is (a screen drawn on its own — a test, a static page — has no switch). */
function gated<P extends object>(Inner: ComponentType<P>) {
  return function Switch(p: P) {
    return useContext(QueryClientContext) ? (
      <Shown>
        <Inner {...p} />
      </Shown>
    ) : null;
  };
}

export const LanguageMenuItem = gated(lazy(() => ui().then((m) => ({ default: m.MenuItem }))));
export const LanguageSetting = gated(lazy(() => ui().then((m) => ({ default: m.Setting }))));
export const AuthLanguageSwitch = gated(lazy(() => ui().then((m) => ({ default: m.AuthSwitch }))));
/** Keyboard shortcuts (Dec 2026 update): Alt+Shift+L switches the language — only where the switch shows. */
export const LanguageShortcut = gated(lazy(() => ui().then((m) => ({ default: m.ShortcutKey }))));

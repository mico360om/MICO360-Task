import { lazy, Suspense, useContext, type ComponentType, type ReactNode } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useLanguageSwitchShown } from '../../lib/i18n/preview';
import { loadWithRecovery } from '../../lib/update-recovery';

/**
 * Arabic version (Dec 2026): where the language switch goes — Settings → Appearance and the sign-in pages (the top
 * bar has its own, components/topbar). Owner, 1.41: shown to everyone but client accounts. Its code
 * (LanguageSwitchUi.tsx, with the account saving) is a chunk of its own, downloaded when a switch is drawn.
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

export const LanguageSetting = gated(lazy(() => ui().then((m) => ({ default: m.Setting }))));
export const AuthLanguageSwitch = gated(lazy(() => ui().then((m) => ({ default: m.AuthSwitch }))));
/** Keyboard shortcuts (Dec 2026 update): Alt+Shift+L switches the language — only where the switch shows. */
export const LanguageShortcut = gated(lazy(() => ui().then((m) => ({ default: m.ShortcutKey }))));

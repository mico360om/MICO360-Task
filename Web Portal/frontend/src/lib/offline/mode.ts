import { useEffect, useState } from 'react';
import { browserInstallWorld } from '../install-app';
import { isImpersonating } from '../impersonation';

export type OfflineMode = 'installed' | 'tab';

/**
 * Offline storage is only for the installed app; a normal browser tab stays online-only. Sign in as (12 Dec 2026):
 * while an administrator is signed in as someone, no offline copy is made or read (the administrator's own copy is
 * left as it is) — the page works as a tab.
 */
export function offlineMode(): OfflineMode {
  if (isImpersonating()) return 'tab';
  try {
    return browserInstallWorld().displayModeStandalone() ? 'installed' : 'tab';
  } catch {
    return 'tab';
  }
}

const DISPLAY_MODES = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'];

export function useOfflineMode(): OfflineMode {
  const [mode, setMode] = useState<OfflineMode>(offlineMode);
  useEffect(() => {
    const update = () => setMode(offlineMode());
    // install-app's onDisplayModeChange cannot be unsubscribed, so listen directly and clean up on unmount
    const queries =
      typeof window.matchMedia === 'function' ? DISPLAY_MODES.map((m) => window.matchMedia(`(display-mode: ${m})`)) : [];
    for (const q of queries) q.addEventListener?.('change', update);
    update();
    return () => {
      for (const q of queries) q.removeEventListener?.('change', update);
    };
  }, []);
  return mode;
}

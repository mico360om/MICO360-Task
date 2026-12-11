import { useEffect, useState } from 'react';
import { browserInstallWorld } from '../install-app';

export type OfflineMode = 'installed' | 'tab';

/** Offline storage is only for the installed app; a normal browser tab stays online-only. */
export function offlineMode(): OfflineMode {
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

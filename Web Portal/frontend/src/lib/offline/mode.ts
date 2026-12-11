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

export function useOfflineMode(): OfflineMode {
  const [mode, setMode] = useState<OfflineMode>(offlineMode);
  useEffect(() => {
    const w = browserInstallWorld();
    w.onDisplayModeChange(() => setMode(offlineMode()));
    setMode(offlineMode());
  }, []);
  return mode;
}

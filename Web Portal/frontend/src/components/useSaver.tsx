import { useEffect, useRef, useState } from 'react';
import { createAutosaver, type Autosaver, type AutosaveState } from '../lib/autosaver';

/**
 * Saves by itself a moment after the last change (lib/autosaver); leaving the page or the window sends what waits, and
 * so does closing the tab or switching to another app on a phone.
 */
export function useSaver<T>(save: (value: T) => Promise<unknown>, reason: (err: unknown) => string): { saver: Autosaver<T>; state: AutosaveState } {
  const [state, setState] = useState<AutosaveState>({ status: 'idle' });
  const latest = useRef({ save, reason });
  latest.current = { save, reason };
  const [saver] = useState(() => createAutosaver<T>({ save: (v) => latest.current.save(v), reason: (e) => latest.current.reason(e), onState: setState }));
  useEffect(() => {
    const away = () => {
      if (document.visibilityState === 'hidden') void saver.flush();
    };
    const gone = () => void saver.flush();
    document.addEventListener('visibilitychange', away);
    window.addEventListener('pagehide', gone);
    return () => {
      document.removeEventListener('visibilitychange', away);
      window.removeEventListener('pagehide', gone);
      void saver.flush();
    };
  }, [saver]);
  return { saver, state };
}

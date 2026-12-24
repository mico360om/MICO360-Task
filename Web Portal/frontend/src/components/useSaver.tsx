import { useEffect, useRef, useState } from 'react';
import { createAutosaver, type Autosaver, type AutosaveState } from '../lib/autosaver';

/** Saves by itself a moment after the last change (lib/autosaver); leaving the page or the window sends what waits. */
export function useSaver<T>(save: (value: T) => Promise<unknown>, reason: (err: unknown) => string): { saver: Autosaver<T>; state: AutosaveState } {
  const [state, setState] = useState<AutosaveState>({ status: 'idle' });
  const latest = useRef({ save, reason });
  latest.current = { save, reason };
  const [saver] = useState(() => createAutosaver<T>({ save: (v) => latest.current.save(v), reason: (e) => latest.current.reason(e), onState: setState }));
  useEffect(() => () => void saver.flush(), [saver]);
  return { saver, state };
}

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../lib/api-client';

/**
 * My settings v2 (Dec 2026): every control on the Settings page saves the moment it changes, so the page shows one
 * small status for all of them — "Saving…", then "Saved" (for a few seconds), or what went wrong in plain words. It
 * listens to the page's saves (React Query mutations) while the page is open; an action that is not a save (send a
 * test, preview) says `meta: { quiet: true }` and shows its own answer.
 */
export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string };

/** How long "Saved" stays. */
export const SAVED_FOR_MS = 4000;

export function saveProblemWords(err: unknown): string {
  if (err instanceof ApiError && err.status === 0) return 'Couldn’t save — you seem to be offline. Try again when you’re back online.';
  if (err instanceof ApiError && err.status < 500 && err.message) return err.message;
  return 'Couldn’t save that change. Please try again.';
}

export function useSaveStatus(): SaveState {
  const qc = useQueryClient();
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const unsubscribe = qc.getMutationCache().subscribe((event) => {
      if (event.type !== 'updated') return;
      const m = event.mutation;
      if ((m.options.meta as { quiet?: boolean } | undefined)?.quiet) return;
      const action = event.action.type;
      if (action === 'pending') {
        clearTimeout(timer.current);
        setState({ kind: 'saving' });
      } else if (action === 'success') {
        clearTimeout(timer.current);
        setState({ kind: 'saved' });
        timer.current = setTimeout(() => setState({ kind: 'idle' }), SAVED_FOR_MS);
      } else if (action === 'error') {
        clearTimeout(timer.current);
        setState({ kind: 'error', message: saveProblemWords(m.state.error) });
      }
    });
    return () => {
      unsubscribe();
      clearTimeout(timer.current);
    };
  }, [qc]);
  return state;
}

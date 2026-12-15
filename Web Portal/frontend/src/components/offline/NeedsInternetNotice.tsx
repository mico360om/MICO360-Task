import { useEffect } from 'react';
import { create } from 'zustand';
import { NEEDS_INTERNET_NOW } from '../../lib/offline/online-only';
import { t as tx } from '../../lib/i18n';

/** Fix round 1: a change refused offline (the api client's safety net) — when it was last said. */
export const useNeedsInternetNotice = create<{ at: number | null }>(() => ({ at: null }));

/** Say "Needs internet — this works when you’re back online." (the global mutation error handling calls it). */
export function announceNeedsInternet(): void {
  useNeedsInternetNotice.setState({ at: Date.now() });
}

const SHOWN_MS = 6000;

/** The short notice at the bottom of the screen (polite status; it goes by itself, or with Close). */
export function NeedsInternetNotice() {
  const at = useNeedsInternetNotice((s) => s.at);
  useEffect(() => {
    if (at === null) return;
    const t = setTimeout(() => useNeedsInternetNotice.setState({ at: null }), SHOWN_MS);
    return () => clearTimeout(t);
  }, [at]);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-4">
      {at !== null ? (
        <p data-needs-internet-notice className="pointer-events-auto flex items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-sm text-surface shadow-lift">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M3 3l18 18M8.5 8.6A5 5 0 0 0 7 12.1 4 4 0 0 0 7.5 20H17" />
          </svg>
          {tx(NEEDS_INTERNET_NOW)}
          <button type="button" onClick={() => useNeedsInternetNotice.setState({ at: null })} className="min-h-11 rounded-md px-2 font-semibold underline">
            {tx('Close')}</button>
        </p>
      ) : null}
    </div>
  );
}

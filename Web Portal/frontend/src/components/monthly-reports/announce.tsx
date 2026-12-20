import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

/** Says a short message to screen readers (a polite live region the template builder owns). */
const AnnounceContext = createContext<(text: string) => void>(() => undefined);

export const useAnnounce = () => useContext(AnnounceContext);

/** The builder's live region: the last message, read out politely ("“Budget” moved to position 2 of 3."). */
export function AnnounceProvider({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState({ text: '', n: 0 });
  // The same words twice in a row are still read: the counter changes the node.
  const announce = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), []);
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <p aria-live="polite" className="sr-only" data-builder-announce>
        <span key={said.n}>{said.text}</span>
      </p>
    </AnnounceContext.Provider>
  );
}

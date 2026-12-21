import { createContext, useContext } from 'react';
import type { StarKind } from '../../api/starred';

/** Starred items: this person's stars, read once for the page and marked on every card and row from here. */
export interface Stars {
  projects: ReadonlySet<string>;
  tasks: ReadonlySet<string>;
  /** The ids have been read (or are kept from before); until then nothing shows as starred. */
  ready: boolean;
  /** They couldn't be read (and none are kept). */
  failed: boolean;
  retry(): void;
  has(kind: StarKind, id: string): boolean;
  /** Star it or take the star off: shown at once, put back with the reason if it doesn't save. */
  set(kind: StarKind, id: string, on: boolean): void;
  /** Why no star can be changed now (signed in as someone, offline), or null. */
  readOnly: string | null;
}

/** Null outside the staff site (the client portal, a page on its own): no star shows there. */
export const StarsContext = createContext<Stars | null>(null);
export const useStars = (): Stars | null => useContext(StarsContext);
export const useIsStarred = (kind: StarKind, id: string | undefined): boolean => {
  const stars = useStars();
  return Boolean(id && stars?.has(kind, id));
};

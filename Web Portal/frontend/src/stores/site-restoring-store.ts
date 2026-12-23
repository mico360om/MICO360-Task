import { create } from 'zustand';

/**
 * Backup and recovery (23 Dec 2026): the server said the site is paused while a backup is restored (503
 * SITE_RESTORING). components/SiteRestoringScreen covers the page until the server says it is over.
 */
interface SiteRestoringState {
  restoring: boolean;
  show: () => void;
  clear: () => void;
}

export const useSiteRestoringStore = create<SiteRestoringState>((set) => ({
  restoring: false,
  show: () => set({ restoring: true }),
  clear: () => set({ restoring: false }),
}));

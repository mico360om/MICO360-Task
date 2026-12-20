import { create } from 'zustand';

/**
 * Birthdays (20 Dec 2026): whether today is the signed-in person's own birthday — the small part the top bar needs
 * (kept apart so the first script doesn't carry the birthday chip or confetti).
 */
export const useBirthdayStore = create<{ today: boolean; set: (today: boolean) => void }>((set) => ({
  today: false,
  set: (today) => set((s) => (s.today === today ? s : { today })),
}));

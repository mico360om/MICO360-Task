import { useSyncExternalStore } from 'react';

/**
 * The phone layout (owner 15 Dec 2026: "on mobile it looks so big and zoomed — it should feel like a real app"):
 * under Tailwind's md width (48em), the same as the `phone:` variant (tailwind.config.js). There the site has a
 * bottom tab bar, a floating New task button, denser rows and sheets from the bottom; tablets and computers keep
 * the side menu.
 */
export const PHONE_MEDIA = '(max-width: 47.9375em)';

/** Whether this window has the phone layout now (no matchMedia — an old browser, a test: no). */
export function isPhone(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_MEDIA).matches : false;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const list = window.matchMedia(PHONE_MEDIA);
  list.addEventListener?.('change', onChange);
  return () => list.removeEventListener?.('change', onChange);
}

/** Whether this window has the phone layout, following it as the window turns or is resized. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, isPhone, () => false);
}

/** The My Tasks tab's badge: what is due now — overdue and due today (the Dashboard's priority counts). */
export function myTasksDue(counts: { overdue?: number; today?: number } | undefined): number {
  return (counts?.overdue ?? 0) + (counts?.today ?? 0);
}

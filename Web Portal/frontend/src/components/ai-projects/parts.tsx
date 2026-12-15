/** The AI mark the AI cards share (the same sparkle as the older AI summary card). */
export function Sparkle() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M12 2l1.6 4.9L18.5 8.5 13.6 10 12 15l-1.6-5L5.5 8.5 10.4 6.9 12 2zM18.5 14l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z" />
    </svg>
  );
}

export const smallButton =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-brand hover:text-brand disabled:opacity-50 touch-wide:!min-h-11';

export const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/** A text, date, time or number box (light and dark through the theme's colours; 44px on touch screens). */
export const field =
  'h-9 touch-wide:h-11 w-full rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20';

import type { KeyboardEvent } from 'react';
import type { StarKind } from '../../api/starred';
import { t } from '../../lib/i18n';
import { useIsStarred, useStars } from './stars-context';

/** The star: an outline, filled gold when on (its darker outline keeps it clear on white and on dark). */
export function StarIcon({ filled = false, size = 16 }: { filled?: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'rgb(var(--c-star))' : 'none'} stroke={filled ? 'rgb(var(--c-star-line))' : 'currentColor'} strokeWidth={1.8} strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" />
    </svg>
  );
}

/**
 * Presses on the star are the star's alone: the card or row it sits on doesn't open. (On a board it is drawn beside
 * the card, never inside what is dragged.)
 */
const mineKeys = (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
};

export interface StarButtonProps {
  kind: StarKind;
  id: string;
  /** What it is, for its spoken name ("Star MSSP-34: Pump check"). */
  name: string;
  /** With the word beside it ("Star" / "Starred"): the task panel and a project's page. */
  words?: boolean;
  /** An item that can't be changed (an archived company's): its star shows, and can't be pressed. */
  locked?: boolean;
  /** Told what was asked for, after a press that counted. */
  onChange?: (on: boolean) => void;
  className?: string;
}

/**
 * Taking a star off can take its card or row out of a list that shows only starred ones: the keyboard then goes to
 * the next star (or the empty list's button), never to nowhere.
 */
function keepFocus(button: HTMLElement): void {
  if (document.activeElement !== button) return;
  const all = [...document.querySelectorAll<HTMLElement>('[data-star]')];
  const at = all.indexOf(button);
  const near = [...all.slice(at + 1), ...all.slice(0, at).reverse()];
  setTimeout(() => {
    if (button.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    (near.find((b) => b.isConnected) ?? document.querySelector<HTMLElement>('[data-starred-empty] button') ?? document.querySelector<HTMLElement>('[data-starred-filter]'))?.focus();
  }, 60);
}

/** Star or unstar one project or task, for yourself. Nothing outside the staff site (no stars there). */
export function StarButton({ kind, id, name, words = false, locked = false, onChange, className = '' }: StarButtonProps) {
  const stars = useStars();
  if (!stars) return null;
  const on = stars.has(kind, id);
  const why = stars.readOnly ?? (locked ? t('Archived: its star can’t be changed.') : !stars.ready ? (stars.failed ? t('Your stars couldn’t be loaded.') : t('Loading your stars…')) : null);
  const label = on ? t('Starred: {name}', { name }) : t('Star {name}', { name });
  const look = words
    ? `h-9 gap-1.5 rounded-lg border px-2.5 text-xs font-medium touch-wide:h-11 touch-wide:min-w-11 ${on ? 'border-star/70 bg-star/10 text-ink' : 'border-line text-ink-2 hover:border-star-line hover:text-ink'}`
    : `h-7 w-7 justify-center rounded-md touch-wide:h-11 touch-wide:w-11 ${on ? '' : 'text-ink-3 hover:bg-ground hover:text-star-line'}`;
  return (
    <button
      type="button"
      data-star={kind}
      data-starred={on || undefined}
      aria-pressed={on}
      aria-label={label}
      aria-disabled={why ? true : undefined}
      title={why ?? (on ? t('Remove star') : t('Star'))}
      onKeyDown={mineKeys}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (why) return;
        if (on) keepFocus(e.currentTarget);
        stars.set(kind, id, !on);
        onChange?.(!on);
      }}
      className={`inline-flex flex-none items-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${look} ${why ? 'cursor-not-allowed opacity-60' : ''} ${className}`}
    >
      <StarIcon filled={on} size={words ? 15 : 16} />
      {words ? <span aria-hidden="true" className="max-sm:hidden">{on ? t('Starred') : t('Star')}</span> : null}
    </button>
  );
}

/** A starred card's soft gold edge, laid over its own border (its stripe, badges and colours stay as they are). */
export function StarredEdge({ kind, id, className = 'rounded-xl' }: { kind: StarKind; id: string; className?: string }) {
  return useIsStarred(kind, id) ? <span aria-hidden="true" data-starred-edge className={`pointer-events-none absolute inset-0 z-[1] ring-[1.5px] ring-star/80 ${className}`} /> : null;
}

/** A starred row's soft gold edge and wash (index.css). */
export const STARRED_ROW = 'starred-row';

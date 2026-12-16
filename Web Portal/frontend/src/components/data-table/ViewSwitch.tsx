import type { ReactNode } from 'react';
import { DensityButton } from '../DensityButton';
import { t } from '../../lib/i18n';

/** The view icons: a list, a table, a board. */
export const VIEW_ICONS: Record<'list' | 'table' | 'board', ReactNode> = {
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M3 15h18M9 10v10" />
    </>
  ),
  board: (
    <>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="10" y="4" width="5" height="11" rx="1.5" />
      <rect x="17" y="4" width="4" height="7" rx="1.5" />
    </>
  ),
};

/**
 * "List | Table", "Board | Table" (1.23.0): one choice of how a page shows its items — each a button
 * that says which it is and whether it is the one shown (aria-pressed). From a small tablet the words
 * are shown beside the icons; on a phone, the icons (with their names). Beside it, the quick
 * "Rows" button (1.23.0, components/DensityButton: Compact · Comfortable · Detailed).
 */
export function ViewSwitch<V extends string>({
  value,
  onChange,
  options,
  label,
  density = true,
  words = 'from-sm',
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string; icon: ReactNode }[];
  /** The group's name ("Show tasks as"). */
  label: string;
  /** The quick "Rows" button beside it (default on). */
  density?: boolean;
  /**
   * When the words show beside the icons: from a small tablet (default), or `always` — 1.23.8, for a switch
   * whose icons look alike on a phone (the board's Day | Month).
   */
  words?: 'from-sm' | 'always';
}) {
  return (
    <div className="inline-flex flex-none items-center gap-2">
      <div role="group" aria-label={label} className="inline-flex flex-none items-center rounded-xl border border-line bg-surface p-0.5 touch-wide:p-0">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              aria-label={t('{name} view', { name: o.label })}
              title={t('{name} view', { name: o.label })}
              onClick={() => onChange(o.value)}
              className={`inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors touch-wide:h-11 touch-wide:!min-w-11 ${on ? 'bg-brand text-white shadow-sm' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {o.icon}
              </svg>
              <span aria-hidden="true" className={words === 'always' ? '' : 'max-sm:hidden'}>{o.label}</span>
            </button>
          );
        })}
      </div>
      {density ? <DensityButton /> : null}
    </div>
  );
}

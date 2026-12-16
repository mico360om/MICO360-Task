import type { ReactNode } from 'react';
import type { ItemQuery, Rag } from '../../api/management';
import { RAG_WORD } from '../../lib/management';
import { HEALTH_CLASS, OVERDUE_CLASS } from '../../lib/colour-classes';
import { t } from '../../lib/i18n';

const RAG_LOOK: Record<Rag, { chip: string; dot: string }> = {
  // 1.23.8: health's own colours in the one scheme, as the project cards' badges and the Timeline's bars.
  RED: { chip: HEALTH_CLASS.LATE.chip, dot: HEALTH_CLASS.LATE.dot },
  AMBER: { chip: HEALTH_CLASS.AT_RISK.chip, dot: HEALTH_CLASS.AT_RISK.dot },
  GREEN: { chip: HEALTH_CLASS.ON_TRACK.chip, dot: HEALTH_CLASS.ON_TRACK.dot },
};

/** A project's mark as a word with a dot ("Red"): never colour alone. */
export function RagMark({ rag, className = '' }: { rag: Rag; className?: string }) {
  const look = RAG_LOOK[rag];
  return (
    <span data-rag={rag} className={`inline-flex flex-none items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold ${look.chip} ${className}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${look.dot}`} />
      {rag === 'AMBER' ? t('Amber', undefined, 'kpi light') : t(RAG_WORD[rag])}
    </span>
  );
}

export type OpenList = (q: ItemQuery, opener: HTMLElement) => void;
type Tone = 'danger' | 'warning' | 'neutral' | 'overdue';
// 1.23.8: `overdue` (late tasks) is the one colour scheme's red.
const NUMBER_TONE: Record<Tone, string> = { danger: 'text-danger', warning: 'text-warning', neutral: 'text-ink', overdue: OVERDUE_CLASS.text };

/**
 * A number that opens the list behind it (a side sheet). Zero has nothing behind it: plain text.
 * `label` names it for screen readers, e.g. "4 late tasks in Rig Inspection Portal".
 */
export function NumberButton({
  value,
  label,
  query,
  onOpen,
  tone = 'neutral',
  suffix,
  display,
}: {
  value: number;
  label: string;
  query: ItemQuery;
  onOpen: OpenList;
  tone?: Tone;
  suffix?: ReactNode;
  /** Shown instead of the number (e.g. "88%" for a pass rate over `value` inspections). */
  display?: ReactNode;
}) {
  if (value === 0) {
    return (
      <span className="inline-flex min-w-[2rem] justify-center px-2 py-1 tabular-nums text-ink-3">
        {display ?? 0}
        {suffix}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => onOpen(query, e.currentTarget)}
      aria-label={t('{label}: show the list', { label })}
      data-list-label={label}
      title={t('Show the list')}
      className={`inline-flex min-h-8 min-w-[2rem] items-center justify-center gap-1 rounded-lg px-2 py-1 font-semibold tabular-nums underline decoration-dotted underline-offset-4 transition-colors hover:bg-ground hover:decoration-solid touch-wide:!min-h-11 touch-wide:!min-w-11 ${NUMBER_TONE[tone]}`}
    >
      {display ?? value}
      {suffix}
    </button>
  );
}

/** Words that open the list behind them (a reason, "3 days late"): a dotted underline, like the numbers. */
export function ListButton({ label, query, onOpen, children, className = '' }: { label: string; query: ItemQuery; onOpen: OpenList; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={(e) => onOpen(query, e.currentTarget)}
      aria-label={t('{label}: show the list', { label })}
      data-list-label={label}
      title={t('Show the list')}
      className={`inline-flex min-h-6 items-center text-start underline decoration-dotted underline-offset-4 hover:decoration-solid touch-wide:!min-h-11 ${className}`}
    >
      {children}
    </button>
  );
}

/** A section card whose heading is its accessible name (a landmark region). */
/** now: the section shows things as they are now — the 4 / 12 / 26 weeks don't change it (a small tag says so). */
export function Section({ id, title, action, children, note, now }: { id: string; title: string; action?: ReactNode; note?: ReactNode; children: ReactNode; now?: boolean }) {
  return (
    <section aria-labelledby={id} className="card min-w-0 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {now ? (
            <div className="flex items-baseline gap-2">
              <h2 id={id} className="font-display text-lg font-bold text-ink">{title}</h2>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-2" title={t('As it is now: the weeks don’t change it')}>{t('Now')}</span>
            </div>
          ) : (
            <h2 id={id} className="font-display text-lg font-bold text-ink">{title}</h2>
          )}
          {note ? <p className="text-xs text-ink-2">{note}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * One translated sentence with pieces of page in it (a number button, a value): `fill(t('{done} of {due} done'), { done: <…/> })`.
 * The sentence stays one t() so its word order can change; each {name} is replaced by its piece.
 */
export { fill } from '../i18n/fill';

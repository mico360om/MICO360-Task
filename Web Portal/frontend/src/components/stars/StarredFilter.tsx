import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { StarKind } from '../../api/starred';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';
import { LoadError } from '../ui/LoadError';
import { StarIcon } from './StarButton';
import { useStars } from './stars-context';

export const STARRED_PARAM = 'starred';

export interface StarredFilterState {
  /** Only starred items are asked for. */
  on: boolean;
  setOn(on: boolean): void;
  /** Whether an item passes (all of them while it is off). */
  passes(id: string | undefined): boolean;
  /** The starred ids, while the filter is on (a list's memo watches it); else null. */
  ids: ReadonlySet<string> | null;
  /** Asked for, and the person's stars aren't read yet (or couldn't be). */
  waiting: boolean;
  failed: boolean;
  retry(): void;
}

/** A list whose page keeps no "Starred" filter: everything passes. */
export const NO_STARRED_FILTER: StarredFilterState = { on: false, setOn: () => {}, passes: () => true, ids: null, waiting: false, failed: false, retry: () => {} };

/** The "Starred" filter from what the page keeps (`on`): the person's own ids decide what passes. */
export function useStarredState(kind: StarKind, asked: boolean, setOn: (on: boolean) => void): StarredFilterState {
  const stars = useStars();
  const on = asked && stars !== null;
  const ids = stars ? (kind === 'project' ? stars.projects : stars.tasks) : null;
  return {
    on,
    setOn,
    ids: on ? ids : null,
    passes: (id) => !on || Boolean(id && ids?.has(id)),
    waiting: on && !stars!.ready && !stars!.failed,
    failed: on && stars!.failed,
    retry: () => stars?.retry(),
  };
}

/** The "Starred" filter kept in the page's address (?starred=1): Back, reload and a shared link keep it. */
export function useStarredFilter(kind: StarKind): StarredFilterState {
  const [params, setParams] = useSearchParams();
  const setOn = useCallback(
    (on: boolean) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (on) next.set(STARRED_PARAM, '1');
          else next.delete(STARRED_PARAM);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return useStarredState(kind, params.get(STARRED_PARAM) === '1', setOn);
}

/** "☆ Starred": show only what this person starred, or everything again. */
export function StarredFilterButton({ filter, className = '' }: { filter: StarredFilterState; className?: string }) {
  if (!useStars()) return null;
  return (
    <button
      type="button"
      data-starred-filter
      aria-pressed={filter.on}
      aria-label={t('Only starred')}
      title={filter.on ? t('Show all again') : t('Show only what you starred')}
      onClick={() => filter.setOn(!filter.on)}
      className={`inline-flex h-9 flex-none items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-sm font-medium transition-colors ${TOUCH_TALL} ${filter.on ? 'border-star bg-star/15 text-ink' : 'border-line bg-surface text-ink-2 hover:border-star-line hover:text-ink'} ${className}`}
    >
      <StarIcon filled={filter.on} size={15} />
      {t('Starred')}
    </button>
  );
}

/**
 * What stands where the list would be when "Starred" leaves nothing: still reading, couldn't read, or none here —
 * with a button to show everything again.
 */
export function StarredEmpty({ kind, filter }: { kind: StarKind; filter: StarredFilterState }) {
  if (filter.failed) return <LoadError what={t('your stars')} onRetry={filter.retry} />;
  if (filter.waiting) {
    return (
      <p role="status" className="mb-3 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
        {t('Loading your stars…')}
      </p>
    );
  }
  return (
    <div role="status" data-starred-empty className="mb-3 flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink-2">
      <span className="inline-flex items-center gap-2">
        <StarIcon size={16} />
        {kind === 'task' ? t('No starred tasks here') : t('No starred projects here')}
      </span>
      <button type="button" onClick={() => filter.setOn(false)} className={`text-xs font-semibold text-brand underline ${TOUCH_TALL}`}>
        {kind === 'task' ? t('Show all tasks') : t('Show all projects')}
      </button>
    </div>
  );
}

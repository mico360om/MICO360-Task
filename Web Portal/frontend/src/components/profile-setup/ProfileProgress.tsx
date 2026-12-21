import { DETAIL_WORDS, openProfileGuide } from '../../lib/profile-setup';
import type { ProfileDetail, ProfileState } from '../../api/profile-setup';
import { t } from '../../lib/i18n';

/** "2 of 5 done" and the bar under it. */
export function ProfileBar({ state, className = '' }: { state: Pick<ProfileState, 'missing' | 'total'>; className?: string }) {
  const done = state.total - state.missing.length;
  const full = state.missing.length === 0;
  return (
    <div className={`flex items-center gap-3 ${className}`} data-profile-progress={done}>
      <div role="progressbar" aria-label={t('Profile completion')} aria-valuemin={0} aria-valuemax={state.total} aria-valuenow={done} aria-valuetext={t('{done} of {total} done', { done, total: state.total })} className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${full ? 'bg-status-done' : 'bg-brand'}`} style={{ width: `${(done / state.total) * 100}%` }} />
      </div>
      <span className="flex-none text-xs font-semibold tabular-nums text-ink-2">{t('{done} of {total} done', { done, total: state.total })}</span>
    </div>
  );
}

/** The missing details, each a button that opens the window at it. */
export function MissingButtons({ missing, onPick = openProfileGuide }: { missing: readonly ProfileDetail[]; onPick?: (d: ProfileDetail) => void }) {
  return (
    <ul aria-label={t('What is missing')} className="flex flex-wrap gap-2">
      {missing.map((d) => (
        <li key={d}>
          <button
            type="button"
            data-profile-missing={d}
            onClick={() => onPick(d)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-warning/40 bg-warning-soft px-3 text-sm font-semibold text-warning transition-colors hover:border-warning touch-wide:min-h-11"
          >
            <span aria-hidden="true">+</span>
            {t(DETAIL_WORDS[d].add)}
          </button>
        </li>
      ))}
    </ul>
  );
}

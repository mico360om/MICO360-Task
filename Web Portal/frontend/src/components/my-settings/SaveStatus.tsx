import { t } from '../../lib/i18n';
import type { SaveState } from './useSaveStatus';

/**
 * The page's one save status (My settings v2): a small tick and "Saved", "Saving…", or the problem in plain words.
 * Always in the page (a polite live region), so a screen reader hears each change saved; its space is kept, so
 * nothing moves when it shows.
 */
export function SaveStatus({ state, className = '' }: { state: SaveState; className?: string }) {
  return (
    <p role="status" aria-live="polite" data-save-status={state.kind} className={`flex min-h-6 min-w-0 items-center gap-1.5 text-xs font-medium ${className}`}>
      {state.kind === 'saving' ? (
        <span className="text-ink-2">{t('Saving…')}</span>
      ) : state.kind === 'saved' ? (
        <span className="inline-flex items-center gap-1 text-success">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
          {t('Saved')}
        </span>
      ) : state.kind === 'error' ? (
        <span className="text-danger">{t(state.message)}</span>
      ) : null}
    </p>
  );
}

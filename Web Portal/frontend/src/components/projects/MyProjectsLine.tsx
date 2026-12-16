import { Link } from 'react-router-dom';
import { t } from '../../lib/i18n';

/**
 * "Showing only your projects · Change": said where an administrator's "Show my projects only"
 * (Settings) narrows a list, so a missing project is never a mystery. Change opens Settings.
 */
export function MyProjectsLine({ className = '' }: { className?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 text-sm text-ink-2 ${className}`}>
      <span>{t('Showing only your projects')}</span>
      <span aria-hidden="true">·</span>
      <Link to="/settings" aria-label={t('Change “Show my projects only” in Settings')} className="inline-flex items-center font-semibold text-brand hover:underline touch-wide:min-h-11">
        {t('Change')}
      </Link>
    </p>
  );
}

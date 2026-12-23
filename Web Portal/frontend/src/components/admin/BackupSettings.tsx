import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { backupsApi, type BackupOverview } from '../../api/backups';
import { scheduleSummary } from '../backups/backup-page-words';
import { buttonClass } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { copyWhen, scheduleText, sizeText } from './backup-words';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/** The section's address on the System Settings page. */
export const BACKUPS_ANCHOR = 'backups';
/** Where backups are looked after since 23 Dec 2026. */
export const BACKUPS_PAGE = '/admin/backups';

function isOverview(v: unknown): v is BackupOverview {
  const o = v as Partial<BackupOverview> | null | undefined;
  return Boolean(o && typeof o === 'object' && !Array.isArray(o) && Array.isArray(o.copies) && o.nightly && o.drive);
}

/** The title's chip (System Settings redesign): when the last good copy was made, or a warning. */
export function backupChip(data: BackupOverview | null, timeZone: string): SettingChip | null {
  if (!data) return null;
  if (data.warning) return { text: t('Needs a look'), tone: 'warning' };
  if (!data.lastSuccess) return { text: t('No copies yet'), tone: 'neutral' };
  const when = new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(data.lastSuccess.at));
  return { text: t('Last good: {when}', { when }), tone: 'success' };
}

/**
 * System Settings → Backups (administrators). Since 23 Dec 2026 backups have a page of their own (Admin → Backups:
 * the copies, Check this copy, Restore, the settings and Google Drive); this card says how things stand and opens it.
 */
export function BackupSettings() {
  const q = useQuery({ queryKey: ['backups'], queryFn: () => backupsApi(apiClient).overview() });
  const data = isOverview(q.data) ? q.data : null;
  const tz = data?.nightly.timeZone ?? 'Asia/Muscat';

  return (
    <section id={BACKUPS_ANCHOR} className="card card-pad h-full scroll-mt-32" aria-labelledby="backups-heading">
      <SettingCardTitle id="backups-heading" icon="backup" chip={backupChip(data, tz)}>
        {t('Backups')}
      </SettingCardTitle>
      {q.isLoading ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : !data ? (
        <LoadError what={t('the backups')} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <p className="mb-3 text-sm text-ink-2">{data.settings ? scheduleSummary(data.settings) : scheduleText(data.nightly)}</p>
          {data.warning ? (
            <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {data.warning}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <p className="min-w-0 text-sm font-medium text-ink">
              {data.lastSuccess ? t('Last backup: {when} · {size}', { when: copyWhen(data.lastSuccess.at, tz), size: sizeText(data.lastSuccess.sizeBytes) }) : t('No copies yet')}
            </p>
            <Link to={BACKUPS_PAGE} className={buttonClass('secondary', 'sm', 'touch-wide:!min-h-11')}>
              {t('Open Backups')}
            </Link>
          </div>
          <p className="mt-3 text-xs text-ink-2">{t('Back up now, the kept copies, Restore, the backup settings and Google Drive are on the Backups page.')}</p>
        </>
      )}
    </section>
  );
}

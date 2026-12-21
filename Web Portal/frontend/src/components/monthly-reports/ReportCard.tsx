import { Link } from 'react-router-dom';
import type { MonthlyReportListItem } from '../../api/monthly-reports';
import { dayText } from '../../lib/i18n/day-words-l10n';
import { t } from '../../lib/i18n';
import { monthLabel, reportAction, statusTone, statusWord } from '../../lib/monthly-reports';
import { Badge } from '../ui/Badge';
import { OverdueChip } from './ReportChips';

/**
 * One monthly report in a list: what it is for, its month, due day and status, and what this person does with it —
 * Fill in, Review or Open. The whole card is the link. `by="month"`: a project's own list, where the month is the title.
 */
export function ReportCard({ report: r, by = 'name' }: { report: MonthlyReportListItem; by?: 'name' | 'month' }) {
  const action = reportAction(r);
  return (
    <Link to={`/monthly-reports/${encodeURIComponent(r.id)}`} className="card card-pad group flex h-full flex-wrap items-center gap-x-3 gap-y-2 transition-colors hover:border-brand/40">
      <span className="min-w-0 flex-1 basis-48">
        <span className="block truncate font-semibold text-ink">{by === 'month' ? monthLabel(r.month) : <bdi>{r.name || t('Removed')}</bdi>}</span>
        <span className="block text-xs text-ink-2">
          {by === 'month' ? null : <>{r.kind === 'PROJECT' ? t('Project') : t('Department')} · {monthLabel(r.month)} · </>}
          {t('Due {date}', { date: dayText(r.dueOn) })}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        {r.overdue ? <OverdueChip /> : null}
        <Badge tone={statusTone(r.status)} dot>{statusWord(r.status)}</Badge>
        <span
          className={`ms-1 inline-flex min-h-8 items-center rounded-lg border px-3 text-xs font-semibold transition-colors touch-wide:!min-h-11 ${
            action === 'open' ? 'border-line bg-surface text-ink group-hover:bg-ground' : 'border-brand bg-brand text-white'
          }`}
        >
          {action === 'fill' ? t('Fill in') : action === 'review' ? t('Review report') : t('Open')}
        </span>
      </span>
    </Link>
  );
}

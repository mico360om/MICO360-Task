import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi } from '../../api/monthly-reports';
import { useEffectiveAdmin } from '../../lib/manager-view';
import { dayText } from '../../lib/i18n/day-words-l10n';
import { t } from '../../lib/i18n';
import { reportAction } from '../../lib/monthly-reports';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';
import { ReportCard } from './ReportCard';

/** The project's monthly reports this person may see (its writers, reviewers and administrators), newest first. */
export function useProjectReports(projectId: string) {
  const q = { scope: 'all' as const, projectId };
  return useQuery({ queryKey: MONTHLY_REPORT_KEYS.list(q), queryFn: () => monthlyReportsApi(apiClient).list(q), select: (x) => (Array.isArray(x) ? x : []), enabled: !!projectId, staleTime: 60_000, retry: false });
}

/**
 * A project's Reports tab (owner, 21 Dec 2026: "Show the reports related to project on Projects profile also"): its
 * monthly reports, first those waiting for this person, then month by month. An administrator also sees when the next
 * one opens, or that none is set up yet, with the way to the setup.
 */
export function ProjectReportsTab({ projectId }: { projectId: string }) {
  const admin = useEffectiveAdmin();
  const list = useProjectReports(projectId);
  const setup = useQuery({ queryKey: MONTHLY_REPORT_KEYS.assignments, queryFn: () => monthlyReportsApi(apiClient).assignments(), enabled: admin });
  const assigned = (setup.data ?? []).filter((a) => a.active && a.targets.some((x) => x.kind === 'PROJECT' && x.id === projectId));
  const opensOn = assigned.map((a) => a.opensOn).filter((x): x is string => !!x).sort()[0];
  const rows = list.data ?? [];
  const waiting = rows.filter((r) => reportAction(r) !== 'open');
  const others = rows.filter((r) => reportAction(r) === 'open');
  const setupLink = (
    <Link to="/admin/monthly-reports?tab=assignments" className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:border-brand/40 hover:bg-ground touch-wide:!min-h-11">
      {assigned.length ? t('Report setup') : t('Set up a monthly report')}
    </Link>
  );
  if (list.isError) return <LoadError what={t('the monthly reports')} onRetry={() => void list.refetch()} />;
  if (list.isLoading) return <div className="skeleton h-40 rounded-xl" aria-hidden="true" />;
  const group = (title: string, items: typeof rows) =>
    items.length ? (
      <section aria-label={title}>
        <h3 className="eyebrow mb-2">{title}</h3>
        <ul className="grid gap-2 xl:grid-cols-2">
          {items.map((r) => (
            <li key={r.id} data-report={r.id}><ReportCard report={r} by="month" /></li>
          ))}
        </ul>
      </section>
    ) : null;
  return (
    <div className="flex flex-col gap-4" data-project-reports>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-ink">{t('Monthly reports')}</h2>
          {opensOn ? <p className="text-sm text-ink-2">{t('The next report opens on {date}.', { date: dayText(opensOn) })}</p> : null}
        </div>
        {admin && rows.length ? setupLink : null}
      </div>
      {rows.length === 0 ? (
        <EmptyState
          title={t('No monthly reports yet.')}
          description={admin && setup.data && !assigned.length ? t('Choose a template and who writes this project’s report. It then opens here every month.') : t('A report opens on its opening day each month.')}
          action={admin ? setupLink : undefined}
        />
      ) : (
        <>
          {group(t('Waiting for you'), waiting)}
          {group(waiting.length ? t('Other months') : t('All months'), others)}
        </>
      )}
    </div>
  );
}

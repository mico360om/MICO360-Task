import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type ReportEventType, type ReportHistoryItem, type TemplateSection } from '../../api/monthly-reports';
import { dateTimeText } from '../../lib/i18n/day-words-l10n';
import { msg, t } from '../../lib/i18n';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';

const EVENT_WORDS: Record<ReportEventType, string> = {
  OPENED: msg('Opened for writing'),
  SAVED: msg('Saved changes'),
  SUBMITTED: msg('Submitted'),
  RECALLED: msg('Recalled to Draft'),
  REVIEW_STARTED: msg('Review started'),
  COMMENT: msg('Commented'),
  RETURNED: msg('Returned for changes'),
  APPROVED: msg('Approved'),
  REOPENED: msg('Reopened'),
  TEMPLATE_APPLIED: msg('Template changes applied'),
};

/** The extra words of one event: which submission, a take-over, the field a comment is on. */
function detailOf(e: ReportHistoryItem, fieldName: (id: string) => string | null): string[] {
  const out: string[] = [];
  if (e.type === 'SUBMITTED' && typeof e.meta?.submissionNo === 'number' && e.meta.submissionNo > 1) out.push(t('Submission {n}', { n: e.meta.submissionNo }));
  if (e.type === 'SAVED' && e.meta?.tookOverFrom) out.push(t('Took over editing'));
  if (e.type === 'REOPENED' && typeof e.meta?.reopenCount === 'number') out.push(t('Reopening {n}', { n: e.meta.reopenCount }));
  if (e.fieldId) {
    const name = fieldName(e.fieldId);
    out.push(name ? t('On “{field}”', { field: name }) : t('On a field no longer in the report'));
  }
  return out;
}

/** The report's History tab: every save, submission, review step, comment, return, approval and reopening, oldest first. */
export function ReportHistory({ reportId, structure, timeZone }: { reportId: string; structure: TemplateSection[]; timeZone?: string }) {
  const q = useQuery({ queryKey: MONTHLY_REPORT_KEYS.history(reportId), queryFn: () => monthlyReportsApi(apiClient).history(reportId) });
  const labels = new Map(structure.flatMap((s) => s.fields.map((f) => [f.id, f.label] as const)));
  if (q.isError) return <LoadError what={t('the report’s history')} onRetry={() => void q.refetch()} />;
  if (q.isLoading || !q.data) return <div className="skeleton h-40 rounded-xl" aria-hidden="true" />;
  if (!q.data.length) return <EmptyState title={t('Nothing has happened yet.')} />;
  return (
    <ol className="flex flex-col gap-2" data-report-history>
      {q.data.map((e) => {
        const extra = detailOf(e, (id) => labels.get(id) ?? null);
        return (
          <li key={e.id} className="card card-pad flex flex-col gap-1" data-event={e.type}>
            <p className="flex flex-wrap items-center gap-x-2 text-sm">
              <span className="font-semibold text-ink">{t(EVENT_WORDS[e.type] ?? e.type)}</span>
              <span className="text-ink-2">
                {t('by {name}', { name: e.actor ? e.actor.name : e.system ? t('Automatic') : t('Removed person') })}
              </span>
              <span className="text-xs text-ink-3">{dateTimeText(e.at, timeZone)}</span>
            </p>
            {extra.length ? <p className="text-xs text-ink-2">{extra.join(' · ')}</p> : null}
            {e.body ? <p className="whitespace-pre-wrap text-sm text-ink" dir="auto">{e.body}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}

import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { ALL_SCOPE, MONTHLY_REPORT_KEYS, monthlyReportsApi, type ManagementListItem } from '../api/monthly-reports';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/company-clock';
import { dateTimeText, dayKeyIn } from '../lib/i18n/day-words-l10n';
import { plural, t } from '../lib/i18n';
import { scopeWord } from '../lib/management-reports';
import { addMonths, monthLabel } from '../lib/monthly-reports';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));
/** Last month in the company's time zone (the usual month to put together). */
const lastMonth = (timeZone: string) => addMonths(dayKeyIn(new Date(), timeZone).slice(0, 7), -1);

/** Months newest first; within a month, the companies by name and "All companies" last. */
function byMonth(rows: ManagementListItem[]): Array<[string, ManagementListItem[]]> {
  const groups = new Map<string, ManagementListItem[]>();
  for (const r of rows) groups.set(r.month, [...(groups.get(r.month) ?? []), r]);
  return [...groups.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], 'en'))
    .map(([m, list]) => [m, list.sort((a, b) => (a.scopeKey === ALL_SCOPE ? 1 : b.scopeKey === ALL_SCOPE ? -1 : a.scopeName.localeCompare(b.scopeName, 'en')))]);
}

/** Administrators: put a scope's month together now (a new version each time). */
function BuildCard() {
  const api = monthlyReportsApi(apiClient);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ids = { scope: useId(), month: useId() };
  const options = useQuery({ queryKey: MONTHLY_REPORT_KEYS.options, queryFn: () => api.options() });
  const [scopeKey, setScopeKey] = useState('');
  const timeZone = useCompanyTimeZone();
  const [month, setMonth] = useState(() => lastMonth(timeZone));
  const build = useMutation({
    mutationFn: () => api.build(scopeKey, month),
    onSuccess: (next) => {
      qc.setQueryData(MONTHLY_REPORT_KEYS.managementReport(next.id), next);
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementLists });
      navigate(`/management-reports/${encodeURIComponent(next.id)}`, { state: { builtNow: true } });
    },
  });
  const companies = options.data?.companies ?? [];
  // The company list couldn't be read: say so (the All companies report can still be built).
  return (
    <section className="card card-pad mb-4" aria-labelledby="mrs-build" data-build>
      <h2 id="mrs-build" className="font-display text-base font-semibold text-ink">{t('Put a month together')}</h2>
      <p className="mb-3 text-sm text-ink-2">{t('Builds a new version from the reports approved now. It is built by itself too, as set in Monthly reports setup.')}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (scopeKey && MONTH.test(month)) build.mutate();
        }}
      >
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={ids.scope}>{t('Company')}</FieldLabel>
          <select id={ids.scope} value={scopeKey} onChange={(e) => setScopeKey(e.target.value)} className={fieldClass(false, 'w-56')}>
            <option value="">{t('Choose…')}</option>
            {companies.map((c) => <option key={c.id} value={`company:${c.id}`}>{c.name}</option>)}
            <option value={ALL_SCOPE}>{t('All companies')}</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={ids.month}>{t('Month')}</FieldLabel>
          <input id={ids.month} type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} className={fieldClass(false, 'w-44')} />
        </div>
        <Button type="submit" loading={build.isPending} disabled={!scopeKey || !MONTH.test(month)}>{t('Build')}</Button>
      </form>
      {options.isError ? <div className="mt-3"><LoadError what={t('the companies')} onRetry={() => void options.refetch()} /></div> : null}
      {build.isError ? <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problemOf(build.error)}</p> : null}
    </section>
  );
}

/**
 * Management reports (design "Consolidated monthly management report", "Distribution"): the consolidated monthly
 * reports this person may see — administrators every company's and "All companies"; anyone else only the ones whose
 * distribution list names them. The newest version of each, by month. Administrators can build one now.
 */
export function ManagementReportsPage() {
  const api = monthlyReportsApi(apiClient);
  const timeZone = useCompanyTimeZone();
  const monthId = useId();
  const [params, setParams] = useSearchParams();
  const asked = params.get('month') ?? '';
  const month = MONTH.test(asked) ? asked : '';
  const access = useQuery({ queryKey: MONTHLY_REPORT_KEYS.access, queryFn: () => api.access(), staleTime: 60_000 });
  const list = useQuery({ queryKey: MONTHLY_REPORT_KEYS.managementList(month || undefined), queryFn: () => api.managementList(month || undefined) });
  const admin = !!access.data?.admin;

  return (
    <div className="mx-auto w-full max-w-6xl" data-management-reports-page>
      <PageHeader title={t('Management reports')} eyebrow={t('Workspace')} subtitle={t('Each month’s consolidated report for management.')} />
      {admin ? <BuildCard /> : null}
      <div className="mb-3 flex flex-wrap items-end justify-end gap-2">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={monthId}>{t('Month')}</FieldLabel>
          <input
            id={monthId}
            type="month"
            dir="ltr"
            value={month}
            onChange={(e) =>
              setParams(
                (p) => {
                  const n = new URLSearchParams(p);
                  if (MONTH.test(e.target.value)) n.set('month', e.target.value);
                  else n.delete('month');
                  return n;
                },
                { replace: true },
              )
            }
            className={fieldClass(false, 'w-44')}
          />
        </div>
      </div>
      {list.isError ? <LoadError what={t('the management reports')} onRetry={() => void list.refetch()} /> : null}
      {list.isLoading ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
        </div>
      ) : null}
      {list.data && list.data.length === 0 ? (
        <EmptyState
          title={month ? t('No management report for this month.') : t('No management reports yet.')}
          description={month ? t('Try another month.') : t('A month’s report is put together once its monthly reports are approved, or on the consolidation day.')}
        />
      ) : null}
      {list.data && list.data.length ? (
        <div className="flex flex-col gap-4" data-management-list>
          {byMonth(list.data).map(([m, rows]) => (
            <section key={m} aria-labelledby={`mrs-m-${m}`}>
              <h2 id={`mrs-m-${m}`} className="mb-2 text-sm font-semibold text-ink-2">{monthLabel(m)}</h2>
              <ul className="flex flex-col gap-2">
                {rows.map((r) => (
                  <li key={r.id} data-management-report={r.id}>
                    <Link to={`/management-reports/${encodeURIComponent(r.id)}`} className="card card-pad flex flex-wrap items-center gap-x-3 gap-y-1 transition-colors hover:border-brand/40">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink"><bdi>{scopeWord(r.scopeKey, r.scopeName)}</bdi></span>
                        <span className="block text-xs text-ink-2">
                          {t('Version {version}', { version: r.version })}
                          {r.versions > 1 ? ` · ${plural(r.versions, { one: '{count} version', other: '{count} versions' })}` : ''} · {dateTimeText(r.builtAt, timeZone)}
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {r.aiMarked ? <Badge tone="brand">{t('Prepared with AI')}</Badge> : null}
                        <Badge tone={r.missing ? 'neutral' : 'success'} dot>{t('{approved} of {total} reports approved', { approved: r.approved, total: r.reports })}</Badge>
                        {r.missing ? <Badge tone="warning" dot>{plural(r.missing, { one: '{count} report missing', other: '{count} reports missing' })}</Badge> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

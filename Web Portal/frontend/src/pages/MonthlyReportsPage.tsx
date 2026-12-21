import { useId, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, REPORT_STATUSES, monthlyReportsApi, type ListScope, type MonthlyAccess, type ReportStatus } from '../api/monthly-reports';
import { OverdueChip } from '../components/monthly-reports/ReportChips';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { dayText } from '../lib/i18n/day-words-l10n';
import { t } from '../lib/i18n';
import { monthLabel, statusTone, statusWord } from '../lib/monthly-reports';

type Tab = 'fill' | 'review' | 'all';
const SCOPE: Record<Tab, ListScope> = { fill: 'mine', review: 'review', all: 'all' };
const tabLabel = (x: Tab) => (x === 'fill' ? t('To fill in') : x === 'review' ? t('To review') : t('All'));
const TOUCH = 'touch-wide:!min-h-11';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The tabs this person has: To fill in (a writer), To review (a reviewer, or an administrator), All (an administrator). */
export function tabsFor(a: MonthlyAccess | undefined): Tab[] {
  if (!a) return [];
  return [...(a.submitter ? (['fill'] as const) : []), ...(a.reviewer || a.admin ? (['review'] as const) : []), ...(a.admin ? (['all'] as const) : [])];
}

/**
 * Monthly reports — the reports this person writes or reviews (design "Submitting", "History and access"): To fill in ·
 * To review · All (administrators), with a month and a status filter; an Overdue mark on a report still owed after
 * its due day. Only the server's list is shown: it leaves out every report this person may not see.
 */
export function MonthlyReportsPage() {
  const api = monthlyReportsApi(apiClient);
  const ids = { month: useId(), status: useId() };
  const [params, setParams] = useSearchParams();
  const access = useQuery({ queryKey: MONTHLY_REPORT_KEYS.access, queryFn: () => api.access(), staleTime: 60_000 });
  const tabs = tabsFor(access.data);
  const asked = params.get('tab') as Tab | null;
  const tab: Tab | undefined = asked && tabs.includes(asked) ? asked : tabs[0];
  const monthAsked = params.get('month') ?? '';
  const month = MONTH.test(monthAsked) ? monthAsked : '';
  const statusAsked = params.get('status') ?? '';
  const status = (REPORT_STATUSES as readonly string[]).includes(statusAsked) ? (statusAsked as ReportStatus) : undefined;
  const q = { scope: tab ? SCOPE[tab] : undefined, ...(month ? { month } : {}), ...(status ? { status } : {}) };
  const list = useQuery({ queryKey: MONTHLY_REPORT_KEYS.list(q), queryFn: () => api.list(q), enabled: !!tab });

  const setParam = (name: string, value: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(name, value);
        else n.delete(name);
        return n;
      },
      { replace: true },
    );
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!tab) return;
    const at = tabs.indexOf(tab);
    const step = document.documentElement.dir === 'rtl' ? -1 : 1;
    const to = ({ ArrowRight: at + step, ArrowLeft: at - step, Home: 0, End: tabs.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    setParam('tab', next);
    document.getElementById(`mrl-tab-${next}`)?.focus();
  };

  return (
    <div className="mx-auto w-full max-w-6xl" data-monthly-reports-page>
      <PageHeader title={t('Monthly reports')} eyebrow={t('Workspace')} subtitle={t('The monthly reports you write and review.')} />
      {access.isError ? <LoadError what={t('your monthly reports')} onRetry={() => void access.refetch()} /> : null}
      {access.isLoading ? <div className="skeleton h-48 rounded-xl" aria-hidden="true" /> : null}
      {access.data && !tab ? <EmptyState title={t('You have no monthly reports.')} description={t('An administrator chooses who writes and who reviews each project’s and department’s monthly report.')} /> : null}
      {tab ? (
        <>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div role="tablist" aria-label={t('Monthly reports')} onKeyDown={onTabKey} className="flex flex-wrap gap-1.5">
              {tabs.map((x) => (
                <button
                  key={x}
                  id={`mrl-tab-${x}`}
                  role="tab"
                  type="button"
                  aria-selected={tab === x}
                  aria-controls="mrl-panel"
                  tabIndex={tab === x ? 0 : -1}
                  onClick={() => setParam('tab', x)}
                  className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
                >
                  {tabLabel(x)}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor={ids.month}>{t('Month')}</FieldLabel>
                <input id={ids.month} type="month" dir="ltr" value={month} onChange={(e) => setParam('month', MONTH.test(e.target.value) ? e.target.value : null)} className={fieldClass(false, 'w-44')} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor={ids.status}>{t('Status')}</FieldLabel>
                <select id={ids.status} value={status ?? ''} onChange={(e) => setParam('status', e.target.value || null)} className={fieldClass(false, 'w-44')}>
                  <option value="">{t('Any status')}</option>
                  {REPORT_STATUSES.map((s) => <option key={s} value={s}>{statusWord(s)}</option>)}
                </select>
              </div>
            </div>
          </div>
          <section id="mrl-panel" role="tabpanel" aria-labelledby={`mrl-tab-${tab}`}>
            {list.isError ? <LoadError what={t('the monthly reports')} onRetry={() => void list.refetch()} /> : null}
            {list.isLoading ? (
              <div className="flex flex-col gap-2" aria-hidden="true">
                {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
              </div>
            ) : null}
            {list.data && list.data.length === 0 ? (
              <EmptyState
                title={month || status ? t('No reports match these filters.') : tab === 'fill' ? t('No reports to fill in.') : tab === 'review' ? t('No reports waiting for your review.') : t('No monthly reports yet.')}
                description={month || status ? t('Try another month or status.') : t('A report opens on its opening day each month.')}
              />
            ) : null}
            {list.data && list.data.length ? (
              <ul className="flex flex-col gap-2" data-reports-list>
                {list.data.map((r) => (
                  <li key={r.id} data-report={r.id}>
                    <Link to={`/monthly-reports/${encodeURIComponent(r.id)}`} className="card card-pad flex flex-wrap items-center gap-x-3 gap-y-1 transition-colors hover:border-brand/40">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink"><bdi>{r.name || t('Removed')}</bdi></span>
                        <span className="block text-xs text-ink-2">
                          {r.kind === 'PROJECT' ? t('Project') : t('Department')} · {monthLabel(r.month)} · {t('Due {date}', { date: dayText(r.dueOn) })}
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {r.overdue ? <OverdueChip /> : null}
                        <Badge tone={statusTone(r.status)} dot>{statusWord(r.status)}</Badge>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

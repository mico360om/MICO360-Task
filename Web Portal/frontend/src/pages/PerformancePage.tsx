import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { kpiPeopleKey, kpisApi, personKpiItemsKey, personKpisKey, type KpiTile } from '../api/kpis';
import { SearchableSelect, type SelectOption } from '../components/ui/SearchableSelect';
import { PageHeader } from '../components/ui/PageHeader';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { pagePdfApi } from '../api/page-pdfs';
import { LoadError } from '../components/ui/LoadError';
import { Avatar } from '../components/ui/Avatar';
import { ProjectAvatar } from '../components/ProjectAvatar';
import { KpiItemsSheet } from '../components/kpis/KpiItemsSheet';
import { KpiTileCard, PeriodPicker, TrendNote, usePeriodParam } from '../components/kpis/kpi-ui';
import { ApiError } from '../lib/api-client';
import { kpiPeriodLabel, kpiWord } from '../lib/kpi-words';
import { queryRetryDelay, retriesLeft } from '../lib/queryRetry';
import { todayKey } from '../lib/due-date';
import { useCompanyTimeZone } from '../lib/company-clock';
import { usePageName } from '../lib/page-meta';
import { useAuthStore } from '../stores/auth-store';
import { msg, t as tx } from '../lib/i18n';

const SCOPE_WORDS = {
  self: msg('Your own tasks in every project you’re on.'),
  admin: msg('Their tasks in every project (you’re an administrator).'),
  manager: msg('Their tasks in the projects you run only.'),
} as const;

/**
 * My performance (/performance) and a person's KPIs (/performance/:userId) — owner 2: each person sees
 * their own; whoever runs a project sees the people on it, counting only the projects they run; an
 * administrator sees everyone's; colleagues never see each other's (the server refuses). No ranking.
 */
export function PerformancePage() {
  const { userId: param } = useParams();
  const myId = useAuthStore((s) => s.user?.id);
  const self = !param || param === myId;
  const userId = self ? 'me' : param!;
  const [period, setPeriod] = usePeriodParam();
  const [customOpen, setCustomOpen] = useState(false);
  const timeZone = useCompanyTimeZone();
  const [, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  // 12 Dec 2026 (owner): administrators, company Managers and project managers pick whose performance to see —
  // only the people the server lets them open (an employee with nobody gets an empty list: no picker).
  const peopleQ = useQuery({ queryKey: kpiPeopleKey, queryFn: () => kpisApi(apiClient).people(), staleTime: 60_000, retry: false });
  const q = useQuery({
    queryKey: personKpisKey(userId, period),
    queryFn: () => (self ? kpisApi(apiClient).me(period) : kpisApi(apiClient).person(userId, period)),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: (n, err) => !(err instanceof ApiError && (err.status === 403 || err.status === 404)) && retriesLeft(n, err, 2),
    retryDelay: queryRetryDelay,
  });
  const data = q.data;
  usePageName(self ? tx('My performance') : data ? tx('{name} · Performance', { name: data.person.name }) : tx('Performance'));
  const [sheet, setSheet] = useState<KpiTile | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const today = data?.today ?? todayKey(timeZone);
  const refused = q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404);
  const pickable = peopleQ.data ?? [];
  const personOptions: SelectOption[] | null = pickable.length
    ? [
        { value: '', label: tx('Me'), hint: tx('My performance') },
        ...pickable.map((p) => ({ value: p.id, label: p.name, icon: <Avatar name={p.name} src={p.avatarUrl} size="sm" decorative /> })),
        // Opened from a link (Workload, a project's team) for someone not in the list: still shown as chosen.
        ...(!self && data && !pickable.some((p) => p.id === param) ? [{ value: param!, label: data.person.name }] : []),
      ]
    : null;
  const pickPerson = (id: string) => {
    const next = new URLSearchParams(location.search);
    next.delete('task');
    const search = next.toString() ? `?${next}` : '';
    navigate(id && id !== myId ? `/performance/${encodeURIComponent(id)}${search}` : `/performance${search}`, { state: location.state });
  };
  const openTask = (id: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('task', id);
      return next;
    });

  return (
    <div data-page="performance">
      <PageHeader eyebrow={tx('Workspace')} title={self ? tx('My performance') : (data?.person.name ?? tx('Performance'))} subtitle={self ? tx('Your KPIs: on time, days late, workload and more. Only you, the managers of your projects and administrators see them.') : tx('Their KPIs, as their manager or an administrator sees them.')}
        // 1.24.3: the period shown; the server reads the same KPIs as this page, as you.
        actions={<DownloadPdfButton make={() => pagePdfApi(apiClient).performance(userId, period)} fallbackName={self ? tx('My performance.pdf') : tx('Performance.pdf')} disabled={!data || refused} />}
      />
      {refused ? (
        <div role="alert" className="card card-pad text-sm text-ink">
          <p className="font-semibold">{tx('You can’t see this person’s performance.')}</p>
          <p className="mt-1 text-ink-2">{tx('Only the person, the managers of their projects and administrators can.')}</p>
          <Link to="/performance" className="mt-2 inline-block font-semibold text-brand hover:underline touch-wide:!min-h-11">
            {tx('Open my performance')}</Link>
        </div>
      ) : null}
      {personOptions ? (
        <div data-person-picker className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span aria-hidden="true" className="text-sm font-semibold text-ink-2">{tx('View performance of')}</span>
          <SearchableSelect ariaLabel={tx('View performance of')} value={self ? '' : param!} onChange={pickPerson} options={personOptions} size="lg" className="w-full sm:w-72" placeholder={tx('Choose a person…')} emptyText={tx('No one by that name')} />
        </div>
      ) : null}
      {refused ? null : (
        <>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {data && !self ? <Avatar name={data.person.name} src={data.person.avatarUrl} size="md" /> : null}
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink" aria-live="polite">
                  {data ? kpiPeriodLabel(data.period) : tx('Loading…')}
                </p>
                {data ? <p className="text-xs text-ink-2">{data.person.active ? tx(SCOPE_WORDS[data.scope]) : tx('{scope} This account is not active.', { scope: tx(SCOPE_WORDS[data.scope]) })}</p> : null}
              </div>
            </div>
            <PeriodPicker value={period} onChange={setPeriod} today={today} customOpen={customOpen} onCustomOpen={setCustomOpen} />
          </div>
          {q.isError && !data ? (
            <LoadError what={tx('the KPIs')} onRetry={() => void q.refetch()} />
          ) : !data ? (
            <div aria-busy="true" aria-label={tx('Loading the KPIs')} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skeleton h-40 rounded-2xl" />
              ))}
            </div>
          ) : (
            <div className={`space-y-4 transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={tx('KPIs')}>
                {data.tiles.map((t) => (
                  <li key={t.metric} className="min-w-0">
                    <KpiTileCard
                      tile={t}
                      points={data.trend.points}
                      onOpen={(tile, from) => {
                        opener.current = from;
                        setSheet(tile);
                      }}
                    />
                  </li>
                ))}
              </ul>
              <TrendNote kind={data.trend.kind} points={data.trend.points} />
              <section className="card card-pad" aria-labelledby="perf-projects">
                <h2 id="perf-projects" className="eyebrow mb-2">
                  {tx('Projects counted')}</h2>
                {data.projects.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {data.projects.map((p) => (
                      <li key={p.id}>
                        <Link to={`/projects/${encodeURIComponent(p.id)}`} className="inline-flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-sm text-ink hover:bg-ground touch-wide:!min-h-11">
                          <ProjectAvatar project={p} size="xs" />
                          <bdi>{p.name}</bdi>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-2">{tx('No projects yet.')}</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
      {sheet && data ? (
        <KpiItemsSheet
          title={kpiWord(sheet.label)}
          queryKey={personKpiItemsKey(data.person.id, sheet.metric, period)}
          load={() => kpisApi(apiClient).personItems(data.person.id, sheet.metric, period)}
          onOpenTask={openTask}
          onClose={() => {
            setSheet(null);
            opener.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

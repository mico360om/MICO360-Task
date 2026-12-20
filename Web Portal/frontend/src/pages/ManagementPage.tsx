import { useEffect, useRef, useState } from 'react';
import { DepartmentFilter, useDepartmentList } from '../components/departments/DepartmentFilter';
import { projectsApi } from '../api/projects';
import { EMPTY_DEPARTMENT_FILTER, isFiltering, projectMatches, type DepartmentFilterValue } from '../lib/department-filter';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { managementAccessKey, managementApi, managementOverviewKey, type ItemQuery, type ManagementFilters as Filters, type ManagementOverview } from '../api/management';
import { ApiError } from '../lib/api-client';
import { queryRetryDelay, retriesLeft } from '../lib/queryRetry';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { LoadError } from '../components/ui/LoadError';
import { StatTile } from '../components/StatTile';
import { ManagementFilters } from '../components/management/ManagementFilters';
import { HealthSection } from '../components/management/HealthSection';
import { InspectionsSection } from '../components/management/InspectionsSection';
import { PeopleSection } from '../components/management/PeopleSection';
import { TrendsSection } from '../components/management/TrendsSection';
import { ApprovalsSection } from '../components/management/ApprovalsSection';
import { ItemsSheet } from '../components/management/ItemsSheet';
import { ManagementKpiTable } from '../components/kpis/ManagementKpiTable';
import { downloadBlob, fileNameOf } from '../lib/download';
import { dayMonth, filtersFromParams, notOffered, scopeWords, whyChosenHidden, withFilters } from '../lib/management';
import { useManagementAccess } from '../lib/useManagementAccess';
import { plural, t as tx } from '../lib/i18n';
import { clockText } from '../lib/day-words';

/** Read again every five minutes while open (and when the window comes back into focus). */
const REFRESH_MS = 5 * 60_000;

function Skeleton() {
  return (
    <div aria-busy="true" aria-label={tx('Loading the management overview')} className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="skeleton h-24 rounded-2xl" />
        ))}
      </div>
      <div className="skeleton h-64 rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="skeleton h-56 rounded-2xl" />
        <div className="skeleton h-56 rounded-2xl" />
      </div>
    </div>
  );
}

/** Someone who had the page and no longer runs a project: said plainly, with the way out. */
function NoLongerRuns() {
  return (
    <div role="alert" className="card card-pad text-sm text-ink">
      <p className="font-semibold">{tx('You no longer run any projects, so the Management page isn’t open to you.')}</p>
      <p className="mt-1 text-ink-2">{tx('It shows the projects you own or manage. An administrator can name you as a project’s manager.')}</p>
      <Link to="/dashboard" className="tap mt-2 font-semibold text-brand hover:underline touch-wide:!min-h-11">{tx('Go to the dashboard')}</Link>
    </div>
  );
}

/** "updated 10:00" in the company time zone. */
const clock = (at: string, timeZone: string) => clockText(at, timeZone);

/**
 * Management: one page for leadership — every project's health (red / amber / green with the reasons,
 * worst first), inspections, people's workload and weekly trends, with filters kept in the address, a
 * PDF for meetings, and every number opening the list behind it. Administrators see every project;
 * the people who run a project see the projects they run.
 */
export function ManagementPage() {
  const [params, setParams] = useSearchParams();
  // The filters live in the address, mirrored here so a tick box or a period responds at once: the
  // router applies address changes as a transition, which would leave a controlled control unticked
  // until it caught up. Back/forward (the address changing on its own) is picked up during render.
  const fromAddress = filtersFromParams(params);
  const addressKey = withFilters(new URLSearchParams(), fromAddress).toString();
  const [filters, setLocalFilters] = useState<Filters>(fromAddress);
  // Only an actual change of the address resets them (never the render before the address catches up).
  const [lastAddress, setLastAddress] = useState(addressKey);
  if (addressKey !== lastAddress) {
    setLastAddress(addressKey);
    setLocalFilters(fromAddress);
  }
  const setFilters = (f: Filters) => {
    setLocalFilters(f);
    setParams((prev) => withFilters(prev, f), { replace: true });
  };
  const openTask = (id: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('task', id);
      return next;
    });

  const qc = useQueryClient();
  const q = useQuery({
    queryKey: managementOverviewKey(filters),
    queryFn: () => managementApi(apiClient).overview(filters),
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    // A refusal is an answer, not a hiccup: don't ask again and again.
    // 1.23.23: a dropped read the API client already tried 3 times gets one more round, 4 s later.
    retry: (n, err) => !(err instanceof ApiError && err.status === 403) && retriesLeft(n, err, 2),
    retryDelay: (n, err) => queryRetryDelay(n, err, 400),
  });
  const data: ManagementOverview | undefined = q.data;
  // The server says no (they no longer run a project): the sidebar link goes too.
  const refused = q.error instanceof ApiError && q.error.status === 403;
  useEffect(() => {
    if (refused) void qc.invalidateQueries({ queryKey: managementAccessKey });
  }, [refused, qc]);
  const run = data?.scope === 'RUN';

  // A chosen project the server doesn't offer any more (another company picked in the top bar, a project deleted,
  // "Only my projects" turned on, an old link) leaves the address: the server leaves it out of the figures (16 Dec 2026;
  // it used to refuse with a 404, and the whole page said only "Couldn't load").
  const gone = data ? notOffered(filters, data.options.projects).join(',') : '';
  useEffect(() => {
    if (!gone) return;
    const drop = gone.split(',');
    setFilters({ ...filters, projectIds: filters.projectIds.filter((id) => !drop.includes(id)) });
    // Only when what is gone changes: setFilters and filters are read as they are now.
  }, [gone]);

  const [sheet, setSheet] = useState<{ query: ItemQuery; label: string } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const openList = (query: ItemQuery, from: HTMLElement, label = from.dataset.listLabel ?? from.getAttribute('aria-label') ?? tx('The list')) => {
    opener.current = from;
    setSheet({ query, label });
  };

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfProblem, setPdfProblem] = useState<string | null>(null);
  async function downloadPdf() {
    setPdfBusy(true);
    setPdfProblem(null);
    try {
      const blob = await managementApi(apiClient).pdf(filters);
      downloadBlob(fileNameOf(blob) ?? `management-overview-${data?.today ?? 'today'}.pdf`, blob);
    } catch {
      setPdfProblem(tx('Couldn’t make the PDF. Please try again.'));
    } finally {
      setPdfBusy(false);
    }
  }

  const t = data?.tiles;
  // now: a figure as it is now, which the 4 / 12 / 26 weeks don't change (said in its hint).
  const tile = (o: { label: string; value: number | string; hint?: string; now?: boolean; tone?: 'brand' | 'success' | 'warning' | 'info' | 'danger' | 'overdue' | 'late'; query?: ItemQuery; count: number; action: string }) => (
    <StatTile
      label={o.label}
      value={o.value}
      hint={o.now && o.hint ? tx('Now · {hint}', { hint: o.hint }) : o.hint}
      tone={o.tone}
      {...(o.query && o.count > 0 ? { onClick: () => setSheetFromTile(o.query!, o.action), actionLabel: tx('{label}: show the list', { label: o.action }) } : {})}
    />
  );
  function setSheetFromTile(query: ItemQuery, label: string) {
    opener.current = document.activeElement as HTMLElement | null;
    setSheet({ query, label });
  }

  return (
    <div data-page="management">
      <PageHeader
        eyebrow={tx('Workspace')}
        title={tx('Management')}
        learn="management"
        subtitle={tx('Every project’s health, inspections, people and trends.')}
        actions={
          <Button variant="secondary" size="sm" loading={pdfBusy} disabled={!data} onClick={() => void downloadPdf()} className="touch-wide:!min-h-11">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
            {tx('Download PDF')}</Button>
        }
      />
      {pdfProblem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{pdfProblem}</p> : null}
      {data ? (
        <p className="mb-3 text-sm text-ink-2">
          {scopeWords(data, filters)} ·{' '}
          {plural(data.period.weeks, { one: 'last {count} week ({from} – {to})', other: 'last {count} weeks ({from} – {to})' }, { from: dayMonth(data.period.from), to: dayMonth(data.period.to) })} ·{' '}
          <span>{tx('updated {time}', { time: clock(data.generatedAt, data.timeZone) })}</span>
        </p>
      ) : null}

      <ManagementFilters filters={filters} projects={data?.options.projects ?? []} owners={data?.options.owners ?? []} onChange={setFilters} />
      {data ? <ManagementDepartments options={data.options.projects.map((p) => p.id)} onPick={(projectIds) => setFilters({ ...filters, projectIds })} /> : null}

      {refused ? (
        <NoLongerRuns />
      ) : q.isError && !data ? (
        <LoadError what={tx('the management overview')} onRetry={() => void q.refetch()} />
      ) : !data || !t ? (
        <Skeleton />
      ) : (
        <div className={`space-y-4 transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {q.isError ? <LoadError what={tx('the latest figures')} onRetry={() => void q.refetch()} /> : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tile({ label: tx('Projects'), now: true, value: t.projects, hint: tx('{red} red · {amber} amber · {green} green', { red: t.red, amber: t.amber, green: t.green }), tone: 'brand', query: { metric: 'projects' }, count: t.projects, action: plural(t.projects, { one: '{count} project', other: '{count} projects' }) })}
            {tile({ label: tx('In red'), now: true, value: t.red, hint: tx('Need attention now'), tone: 'late', query: { metric: 'projects', rag: 'RED' }, count: t.red, action: plural(t.red, { one: '{count} project in red', other: '{count} projects in red' }) })}
            {tile({
              label: tx('Late tasks'),
              now: true,
              value: t.lateTasks,
              hint: tx('Open and past their due day'),
              tone: 'overdue',
              query: { metric: 'late-tasks' },
              count: t.lateTasks,
              action: run
                ? plural(t.lateTasks, { one: '{count} late task in the projects you run', other: '{count} late tasks in the projects you run' })
                : plural(t.lateTasks, { one: '{count} late task in all projects', other: '{count} late tasks in all projects' }),
            })}
            {tile({ label: tx('Missing checks'), now: true, value: t.missingChecks, hint: tx('Inspections not done on time'), tone: 'warning', query: { metric: 'missing-checks' }, count: t.missingChecks, action: plural(t.missingChecks, { one: '{count} missing check', other: '{count} missing checks' }) })}
            {tile({
              label: tx('Checks done'),
              value: tx('{done} of {due}', { done: t.checksDone, due: t.checksDue }),
              hint: t.checksDoneLate ? tx('{count} done late', { count: t.checksDoneLate }) : tx('In the period'),
              tone: 'success',
              query: { metric: 'checks-due' },
              count: t.checksDue,
              action: plural(t.checksDue, { one: '{done} of {count} check done', other: '{done} of {count} checks done' }, { done: t.checksDone }),
            })}
            {/* A percentage, not a list: shown, not a button. */}
            {tile({ label: tx('Pass rate'), value: t.passRate === null ? '—' : `${t.passRate}%`, hint: tx('Items passed in the period'), tone: 'info', count: 0, action: '' })}
            {tile({ label: tx('Overloaded this week'), value: t.overloadedPeople, hint: tx('Over the daily limit of {limit}', { limit: data.workload.limit }), tone: 'warning', query: { metric: 'people-overloaded' }, count: t.overloadedPeople, action: plural(t.overloadedPeople, { one: '{count} person overloaded this week', other: '{count} people overloaded this week' }) })}
            {tile({ label: tx('Open follow-ups'), now: true, value: t.openFollowUps, hint: tx('From failed inspection items'), tone: 'brand', query: { metric: 'follow-ups' }, count: t.openFollowUps, action: plural(t.openFollowUps, { one: '{count} open follow-up', other: '{count} open follow-ups' }) })}
          </div>

          <HealthSection rows={data.projects} today={data.today} timeZone={data.timeZone} onOpen={openList} onOpenTask={openTask} chosenHidden={whyChosenHidden(filters, data.options.projects)} noneAtAll={data.options.projects.length === 0} />
          {/* Project KPIs: each project's KPIs with lights, for the period (this month by default). */}
          <ManagementKpiTable filters={filters} today={data.today} />
          {data.approvals ? <ApprovalsSection approvals={data.approvals} onOpen={openList} /> : null}
          <div className="grid gap-4 xl:grid-cols-2">
            <InspectionsSection data={data.inspections} onOpen={openList} />
            <PeopleSection people={data.people} week={data.workload.week} limit={data.workload.limit} onOpen={openList} />
          </div>
          <TrendsSection weeks={data.trends} />
        </div>
      )}

      {sheet ? (
        <ItemsSheet
          filters={filters}
          query={sheet.query}
          label={sheet.label}
          timeZone={data?.timeZone ?? 'UTC'}
          workloadWeek={data?.workload.week ?? ''}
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

/** /management: the page for administrators and the people who run a project; anyone else goes to the dashboard. */
export function ManagementRoute() {
  const { allowed, ready, failed, retry } = useManagementAccess();
  // Someone who had the page here and lost it (no longer runs a project) is told why, not moved away.
  const hadIt = useRef(false);
  if (allowed) hadIt.current = true;
  if (failed) {
    // A network problem is not a "no": say so, and offer to try again.
    return (
      <div role="alert" className="card mx-auto mt-8 max-w-md p-5 text-sm text-ink">
        <p className="font-semibold">{tx('Couldn’t check whether you can see this page.')}</p>
        <p className="mt-1 text-ink-2">{tx('Check your connection, then try again.')}</p>
        <Button variant="secondary" size="sm" className="mt-3 touch-wide:!min-h-11" onClick={retry}>
          {tx('Try again')}</Button>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="grid min-h-[40vh] place-items-center text-sm text-ink-3" role="status" aria-live="polite">
        <span className="animate-pulse motion-reduce:animate-none">{tx('Loading…')}</span>
      </div>
    );
  }
  if (allowed) return <ManagementPage />;
  if (hadIt.current) {
    return (
      <div>
        <PageHeader eyebrow={tx('Workspace')} title={tx('Management')} learn="management" />
        <NoLongerRuns />
      </div>
    );
  }
  return <Navigate to="/dashboard" replace />;
}

/**
 * Department Management (20 Dec 2026): a Department choice on Management picks the projects for the figures — the
 * chosen departments' projects (or those without any), among the ones offered here — through the Projects filter, so
 * the figures, PDF and lists follow it as they follow any chosen projects.
 */
function ManagementDepartments({ options, onPick }: { options: string[]; onPick: (projectIds: string[]) => void }) {
  const [value, setValue] = useState<DepartmentFilterValue>(EMPTY_DEPARTMENT_FILTER);
  const [notice, setNotice] = useState<string | null>(null);
  const list = useDepartmentList();
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  const departments = Array.isArray(list.data) ? list.data : [];
  if (!departments.length) return null;
  const change = (v: DepartmentFilterValue) => {
    setValue(v);
    setNotice(null);
    if (!isFiltering(v)) return onPick([]);
    const offered = new Set(options);
    const ids = (Array.isArray(projectsQ.data) ? projectsQ.data : []).filter((p) => offered.has(p.id) && projectMatches(v, (p.departments ?? []).map((d) => d.id))).map((p) => p.id);
    if (ids.length) onPick(ids);
    else setNotice(tx('No project here is in those departments.'));
  };
  return (
    <div className="-mt-2 mb-4 flex flex-wrap items-center gap-2" data-management-departments>
      <DepartmentFilter value={value} onChange={change} departments={departments} />
      {notice ? <p role="status" className="text-sm text-ink-2">{notice}</p> : null}
    </div>
  );
}

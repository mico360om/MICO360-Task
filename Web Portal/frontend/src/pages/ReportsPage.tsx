import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { StatTile } from '../components/StatTile';
import { BarChart } from '../components/BarChart';
import { LineChart } from '../components/LineChart';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { apiClient } from '../api/client';
import { filterParams, reportsApi, type ReportFilters, type ReportFormat, type ReportKind } from '../api/reports';
import { TOUCH_TALL } from '../lib/touch';
import { projectsApi } from '../api/projects';
import { downloadBlob, fileNameOf } from '../lib/download';
import { RoomReportsSection } from '../components/rooms/RoomReportsSection';
import { DepartmentFilter, useDepartmentFilter } from '../components/departments/DepartmentFilter';
import { DepartmentReport } from '../components/departments/DepartmentReport';
import { departmentQuery } from '../lib/department-filter';
import { useRoomsEnabled } from '../lib/rooms-enabled';
import { useAuthStore } from '../stores/auth-store';
import { Link, useSearchParams } from 'react-router-dom';
import { kpiLinkState } from '../lib/kpi-from';
import { isBackwards, isWholeDate } from '../lib/date-box';
import { todayKey as companyTodayKey } from '../lib/due-date';
import { MAX_RANGE_DAYS, RANGE_CHOICES, isUsableRange, presetRange, rangeDays, rangeFromParams, rangeWords, withRange, type RangeChoice } from '../lib/report-range';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { namedProjectOption } from '../components/project-option';
import { OVERDUE_CLASS, OVERDUE_COLOUR, STATUS_CLASS, statusColour } from '../lib/colour-classes';
import { STATUS_META } from '../lib/taskStatus';
import { msg, plural, t as tx } from '../lib/i18n';
import { dayMonth } from '../lib/management';
import { fill } from '../components/management/parts';

// ── Date-range helpers: 'YYYY-MM-DD' day keys, where "today" is the company's today ──
/** "2000-01-05" → "5 Jan" (the day itself, day before month). */
const shortDay = (key: string) => dayMonth(key);
const cumulative = (vals: number[]) => {
  let sum = 0;
  return vals.map((v) => (sum += v));
};
/** A date box changed within this long of a key press was typed (else picked from the calendar). */
const TYPED_WITHIN_MS = 1000;
/** A typed date counts as finished after this long without another key. */
const TYPING_PAUSE_MS = 600;

// 1.23.8: the status colours are the one colour scheme's (lib/taskStatus / lib/colour-classes), as on the
// Kanban board and the Dashboard chart (theme-aware, the same in the PDF).
const CATEGORY: Record<string, { label: string; color: string }> = STATUS_META;

const EXPORT_REPORTS: { value: ReportKind; label: string; file: string }[] = [
  { value: 'export', label: msg('Full report (all sections)'), file: 'tasks-report' },
  { value: 'projects', label: msg('Project performance'), file: 'project-performance' },
  { value: 'status', label: msg('Task status'), file: 'status-breakdown' },
  { value: 'workload', label: msg('Employee workload'), file: 'user-workload' },
  { value: 'timeseries', label: msg('Completion trend'), file: 'completion-trend' },
];
const FORMATS: { format: ReportFormat; label: string; ext: string }[] = [
  { format: 'xlsx', label: msg('Excel'), ext: 'xlsx' },
  { format: 'pdf', label: msg('PDF'), ext: 'pdf' },
  { format: 'csv', label: msg('CSV'), ext: 'csv' },
];

const MINI_TONE: Record<string, string> = {
  brand: 'text-brand',
  success: 'text-success',
  info: 'text-info',
  danger: 'text-danger',
  /** 1.23.8: the scheme's overdue red and Done green. */
  overdue: OVERDUE_CLASS.text,
  done: STATUS_CLASS.DONE.text,
};
function MiniStat({ label, value, tone = 'brand' }: { label: string; value: string | number; tone?: keyof typeof MINI_TONE }) {
  return (
    <div className="rounded-xl border border-line bg-ground/40 p-3">
      <div className={`font-display text-2xl font-bold ${MINI_TONE[tone]}`}>{value}</div>
      <div className="mt-0.5 text-xs font-medium text-ink-2">{label}</div>
    </div>
  );
}

/** Every value of every line is 0 (or missing): a flat chart says nothing, and its scale would be made up. */
const flat = (series: { values: (number | null)[] }[]) => series.every((s) => s.values.every((v) => !v));

/** In a chart's place, the same height, when there is nothing to draw: what that means, in words. */
function QuietChart({ children }: { children: string }) {
  return <p className="grid h-[220px] place-items-center rounded-xl border border-dashed border-line px-4 text-center text-sm text-ink-2">{children}</p>;
}

function PctBar({ pct }: { pct: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 flex-none overflow-hidden rounded-full bg-ground">
        <div className="h-full rounded-full bg-brand-sheen" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="tabular-nums text-xs font-semibold text-ink">{pct}%</span>
    </div>
  );
}

export function ReportsPage() {
  // Dec 2026: Reports › Rooms is hidden while meeting rooms are turned off (System Settings).
  // Manager role (10 Dec 2026): the rooms reports cover every building — administrators only.
  const companyManager = useAuthStore((st) => st.isCompanyManager());
  const myId = useAuthStore((st) => st.user?.id);
  const roomsOn = useRoomsEnabled() && !companyManager;
  const timeZone = useCompanyTimeZone();
  const todayKey = () => companyTodayKey(timeZone);

  const [exportKind, setExportKind] = useState<ReportKind>('export');
  const [exporting, setExporting] = useState<ReportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [projectFilter, setProjectFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  // Task archive: archived tasks are left out of every report unless ticked (off by default).
  const [includeArchived, setIncludeArchived] = useState(false);
  // Reports date range (owner, 16 Dec 2026): one period drives the whole page — every tile, table, chart and export.
  // It opens on This month (the 1st to today, company days), or on the period kept in the address.
  const [params, setParams] = useSearchParams();
  const [start] = useState(() => rangeFromParams(params, todayKey()));
  const [choice, setChoice] = useState<RangeChoice>(start.choice);
  const [to, setTo] = useState(start.to);
  const [from, setFrom] = useState(start.from);
  // What the two date boxes show. A box may hold an unfinished date while it is being typed (the
  // browser reports that as empty, and it must stay empty or the next digits land in the wrong
  // place); the report follows `from`/`to`, which change only for a finished range: two whole dates
  // in order, ending today at the latest.
  const [fromBox, setFromBox] = useState(from);
  const [toBox, setToBox] = useState(to);
  const boxes = useRef({ from, to });
  // The boxes as they were when last finished: what the message under them speaks of. While a date
  // is being typed it passes through dates never meant (typing 21/10 goes by 02/10 and 21/01), so a
  // typed date counts once it is finished: on Enter, on leaving the box, or after a short pause.
  // A date picked from the calendar counts at once.
  const [finished, setFinished] = useState({ from, to });
  const rangeProblem = isBackwards(finished.from, finished.to)
    ? 'backwards'
    : isWholeDate(finished.to) && finished.to > todayKey()
      ? 'future'
      : isWholeDate(finished.from) && isWholeDate(finished.to) && rangeDays(finished) > MAX_RANGE_DAYS
        ? 'long'
        : null;
  const typedAt = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current);
  }, []);

  function showRange(nextFrom: string, nextTo: string) {
    if (pending.current) clearTimeout(pending.current);
    boxes.current = { from: nextFrom, to: nextTo };
    setFrom(nextFrom);
    setTo(nextTo);
    setFromBox(nextFrom);
    setToBox(nextTo);
    setFinished({ from: nextFrom, to: nextTo });
  }
  /** The boxes are finished: show their range if it is one (else the message says why not). */
  function finishRange() {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
    const { from: f, to: t } = boxes.current;
    setFinished({ from: f, to: t });
    if (isUsableRange({ from: f, to: t }, todayKey())) {
      setFrom(f);
      setTo(t);
    }
  }
  function editRange(nextFrom: string, nextTo: string) {
    boxes.current = { from: nextFrom, to: nextTo };
    setFromBox(nextFrom);
    setToBox(nextTo);
    if (pending.current) clearTimeout(pending.current);
    // A key pressed just now: typed, so wait for the pause. Else a calendar pick: at once.
    if (Date.now() - typedAt.current < TYPED_WITHIN_MS) pending.current = setTimeout(finishRange, TYPING_PAUSE_MS);
    else finishRange();
  }
  const dateBoxKeys = {
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      typedAt.current = Date.now();
      if (e.key === 'Enter') finishRange();
    },
    onBlur: () => {
      if (pending.current) finishRange();
    },
  };

  /** A quick choice: its days, seen from today; Custom keeps the days shown and opens the two date boxes. */
  function pickChoice(next: RangeChoice) {
    setChoice(next);
    if (next === 'custom') showRange(from, to);
    else {
      const r = presetRange(next, todayKey());
      showRange(r.from, r.to);
    }
  }

  // If the company zone arrives after first render, a quick choice re-anchors on the company's "today" (This month
  // by default); a custom range keeps its days.
  const zoneUsed = useRef(timeZone);
  useEffect(() => {
    if (zoneUsed.current === timeZone) return;
    zoneUsed.current = timeZone;
    if (choice === 'custom') return;
    const r = presetRange(choice, companyTodayKey(timeZone));
    showRange(r.from, r.to);
  }, [timeZone]);

  // The period in the address (as Management keeps its filters), so a reload or a shared link keeps it.
  useEffect(() => {
    const next = withRange(params, choice, { from, to });
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [choice, from, to]);

  // One filter object drives every chart, tile, table and export on the page — the period included.
  // Department Management: the chosen departments narrow every report and export to their projects and people.
  const dept = useDepartmentFilter('reports');
  const departmentIds = departmentQuery(dept.value) || undefined;
  const filters: ReportFilters = { projectId: projectFilter || undefined, userId: teamFilter || undefined, ...(includeArchived ? { includeArchived: true } : {}), from, to, ...(departmentIds ? { departmentIds } : {}) };
  const keep = { placeholderData: keepPreviousData };
  const projectsQ = useQuery({ queryKey: ['report-projects', filters], queryFn: () => reportsApi(apiClient).projectPerformance(filters), ...keep });
  const statusQ = useQuery({ queryKey: ['report-status', filters], queryFn: () => reportsApi(apiClient).status(filters), ...keep });
  const workloadQ = useQuery({ queryKey: ['report-workload', filters], queryFn: () => reportsApi(apiClient).workload(filters), ...keep });
  const completionQ = useQuery({ queryKey: ['report-completion', filters], queryFn: () => reportsApi(apiClient).completion(filters), ...keep });
  // Activity count (owner, 21 Dec 2026): what the Activity page recorded, for the same period and filters.
  const activityQ = useQuery({ queryKey: ['report-activity', filters], queryFn: () => reportsApi(apiClient).activity(filters), ...keep });
  // Speed (Dec 2026, audit fix 5): the project picker lists the projects the viewer can see (the project list). The people
  // picker lists the scoped workload's people — exactly whom the reports accept (a company Manager's colleagues, a picked
  // company's people) — read for the same period and project but without the person filter (no person filter: the
  // same request as the workload card). Review fix: never the chat directory, whose strangers the reports refuse.
  const peopleFilters: ReportFilters = { ...filters, userId: undefined };
  const peopleQ = useQuery({ queryKey: ['report-workload', peopleFilters], queryFn: () => reportsApi(apiClient).workload(peopleFilters), ...keep });

  const trendsQ = useQuery({
    queryKey: ['report-timeseries', filters],
    queryFn: () => reportsApi(apiClient).timeSeries(filters),
    ...keep,
  });

  async function exportReport(format: ReportFormat, ext: string) {
    setExporting(format);
    setExportError(null);
    try {
      // Every export honours the filters and the period on screen (the file names it).
      const blob = await reportsApi(apiClient).exportFile(exportKind, format, filterParams(filters));
      const file = EXPORT_REPORTS.find((r) => r.value === exportKind)?.file ?? exportKind;
      // The server's name (report + filters + the company's day), else report + the company's today.
      downloadBlob(fileNameOf(blob) ?? `${file}-${todayKey()}.${ext}`, blob);
    } catch {
      setExportError(tx('Couldn’t export the report. Please try again.'));
    } finally {
      setExporting(null);
    }
  }

  // The project list (usually cached already): the project picker, and each report row's picture.
  const projectLooksQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  const looks = Array.isArray(projectLooksQ.data) ? projectLooksQ.data : null;
  const optionRows = [...(looks ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const projectOptions = [{ value: '', label: tx('All projects') }, ...optionRows.map((p) => namedProjectOption(p.id, p.name, looks))];
  const projectLabel = (id: string) => optionRows.find((p) => p.id === id)?.name ?? (Array.isArray(projectsQ.data) ? projectsQ.data.find((r) => r.projectId === id)?.projectName : undefined) ?? tx('Selected project');
  const allRows = Array.isArray(projectsQ.data) ? projectsQ.data : [];
  // Also narrow on the client, so the table is right even before the server applies the filter.
  const rows = projectFilter ? allRows.filter((r) => r.projectId === projectFilter) : allRows;
  const totals = rows.reduce(
    (a, r) => ({ total: a.total + r.total, completed: a.completed + r.completed, overdue: a.overdue + r.overdue }),
    { total: 0, completed: 0, overdue: 0 },
  );
  const completionPct = totals.total ? Math.round((totals.completed / totals.total) * 100) : 0;
  const completion = completionQ.data;
  /** Done tasks that had a due date: the on-time rate means something only once there is one. */
  const rated = !!completion && completion.onTime + completion.late > 0;
  const statusBars = Object.entries(statusQ.data ?? {})
    .map(([cat, n]) => ({ label: CATEGORY[cat] ? tx(CATEGORY[cat].label) : cat, value: n, color: CATEGORY[cat]?.color }))
    .sort((a, b) => b.value - a.value);
  const allWorkload = [...(Array.isArray(workloadQ.data) ? workloadQ.data : [])].sort((a, b) => b.assigned - a.assigned);
  const memberName = (w: { name?: string; username: string }) => w.name || w.username;
  // The people in the reports' scope, by full name, else username.
  const teamRows = [...(Array.isArray(peopleQ.data) ? peopleQ.data : [])]
    .sort((a, b) => memberName(a).localeCompare(memberName(b), 'en'));
  const teamOptions = [{ value: '', label: tx('All team') }, ...teamRows.map((w) => ({ value: w.userId, label: memberName(w) }))];
  const teamLabel = (id: string) => {
    const w = teamRows.find((r) => r.userId === id) ?? allWorkload.find((r) => r.userId === id);
    return w ? memberName(w) : tx('Selected member');
  };
  const workload = teamFilter ? allWorkload.filter((w) => w.userId === teamFilter) : allWorkload;
  const workloadBars = workload.map((w) => ({ label: memberName(w), value: w.assigned }));
  const filtersActive = !!(projectFilter || teamFilter);
  /** 12 Dec 2026: a person's performance page (yours: My performance), marked as opened from Reports. */
  const performanceLink = (userId: string) => (userId === myId ? { to: '/performance' } : { to: `/performance/${encodeURIComponent(userId)}`, state: kpiLinkState('/reports') });

  // ── Time series (trends, burndown, velocity) ──
  const points = trendsQ.data?.points ?? [];
  const trendLabels = points.map((p) => shortDay(p.date));
  const completedCum = cumulative(points.map((p) => p.completed));
  const createdCum = cumulative(points.map((p) => p.created));
  const completionSeries = [
    { name: tx('Completed'), color: statusColour('DONE'), values: completedCum, area: true },
    { name: tx('Created'), color: 'rgb(var(--c-ink-3))', values: createdCum },
  ];
  const overdueSeries = [{ name: tx('Overdue'), color: OVERDUE_COLOUR, values: points.map((p) => p.overdue), area: true }];
  const burndownSeries = [
    { name: tx('Remaining'), color: 'rgb(var(--c-brand))', values: points.map((p) => p.remaining), area: true },
    { name: tx('Ideal'), color: 'rgb(var(--c-ink-3))', values: points.map((p) => p.ideal), dashed: true },
  ];
  const velocityBars = (trendsQ.data?.velocity ?? []).map((w) => ({ label: shortDay(w.weekStart), value: w.completed }));
  const totalCompletedInRange = points.reduce((s, p) => s + p.completed, 0);
  const totalCreatedInRange = points.reduce((s, p) => s + p.created, 0);
  const latestOverdue = points.length ? points[points.length - 1]!.overdue : 0;
  const periodWords = rangeWords({ from, to });
  const velocityPerWeek = trendsQ.data?.velocityPerWeek ?? 0;

  const isLoading = projectsQ.isLoading || statusQ.isLoading;
  const isError = projectsQ.isError || statusQ.isError;

  return (
    <div>
      <PageHeader
        eyebrow={tx('Reporting')}
        title={tx('Reports')}
        learn="reports"
        subtitle={tx('Task delivery, project progress and team workload — with exports.')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-xs font-medium text-ink-2 sm:inline">{tx('Export')}</span>
            <div className="w-56">
              <SearchableSelect ariaLabel={tx('Report to export')} value={exportKind} onChange={(v) => setExportKind(v as ReportKind)} options={EXPORT_REPORTS.map((r) => ({ ...r, label: tx(r.label) }))} />
            </div>
            {FORMATS.map(({ format, label, ext }) => (
              <Button
                key={format}
                variant="secondary"
                size="sm"
                onClick={() => exportReport(format, ext)}
                // CSV is one table: it suits a single report, not the full report's several sections.
                disabled={exporting !== null || (format === 'csv' && exportKind === 'export')}
                title={format === 'csv' && exportKind === 'export' ? tx('Choose a single report for CSV') : undefined}
                loading={exporting === format}
              >
                {exporting !== format ? (
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
                ) : null}
                {exporting === format ? tx('Exporting…') : tx(label)}
              </Button>
            ))}
          </div>
        }
      />

      {exportError ? (
        <p role="alert" className="mb-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{exportError}</p>
      ) : null}

      {isError ? (
        <p role="alert" className="text-danger">
          {tx('Couldn’t load reports (admin only).')}{' '}<button className="font-semibold underline" onClick={() => { projectsQ.refetch(); statusQ.refetch(); workloadQ.refetch(); completionQ.refetch(); }}>{tx('Retry')}</button>
        </p>
      ) : isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-24 rounded-2xl" />)}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Filters */}
          {/* On a phone the two filters sit side by side under their label; one wrapping line from sm up. */}
          <div className="card grid grid-cols-2 items-center gap-2 p-2.5 sm:flex sm:flex-wrap">
            {/* Reports date range (owner, 16 Dec 2026): the period, on its own line above the other filters — it drives
                every tile, table, chart and export (as the Management page's period buttons). */}
            <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 border-b border-line pb-2 sm:basis-full">
              <span aria-hidden="true" className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-2">{tx('Period')}</span>
              <fieldset className="flex min-w-0 flex-wrap items-center gap-1 rounded-lg border border-line p-0.5">
                <legend className="sr-only">{tx('Period')}</legend>
                {RANGE_CHOICES.map((c) => (
                  <label
                    key={c.key}
                    className={`relative flex min-h-8 cursor-pointer items-center whitespace-nowrap rounded-md px-2.5 text-sm font-semibold transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] touch-wide:!min-h-11 ${
                      choice === c.key ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:text-ink'
                    }`}
                  >
                    {/* A see-through radio over its label: on a phone the label gets the 44px tap box (index.css). */}
                    <input type="radio" name="reports-period" className="absolute inset-0 cursor-pointer opacity-0" checked={choice === c.key} onChange={() => pickChoice(c.key)} />
                    {tx(c.label)}
                  </label>
                ))}
              </fieldset>
              {choice === 'custom' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input type="date" aria-label={tx('From date')} value={fromBox} max={isWholeDate(toBox) ? toBox : undefined} aria-invalid={rangeProblem === 'backwards' || rangeProblem === 'long' || undefined} aria-describedby={rangeProblem ? 'reports-range-problem' : undefined} onChange={(e) => editRange(e.target.value, toBox)} {...dateBoxKeys} className="min-h-8 rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink outline-none focus:border-brand touch-wide:!min-h-11" />
                  <span className="text-xs text-ink-3">{tx('to')}</span>
                  <input type="date" aria-label={tx('To date')} value={toBox} min={isWholeDate(fromBox) ? fromBox : undefined} max={todayKey()} aria-invalid={rangeProblem !== null || undefined} aria-describedby={rangeProblem ? 'reports-range-problem' : undefined} onChange={(e) => editRange(fromBox, e.target.value)} {...dateBoxKeys} className="min-h-8 rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink outline-none focus:border-brand touch-wide:!min-h-11" />
                </div>
              ) : null}
              <span className="px-1 text-sm font-semibold text-ink sm:ms-auto" data-period-words="">
                <bdi>{periodWords}</bdi>
              </span>
              {rangeProblem && choice === 'custom' ? (
                <p id="reports-range-problem" role="alert" className="basis-full px-1 text-xs font-medium text-danger">
                  {rangeProblem === 'backwards'
                    ? tx('The start date must be on or before the end date. Still showing {from} – {to}.', { from: shortDay(from), to: shortDay(to) })
                    : rangeProblem === 'future'
                      ? tx('The end date can’t be after today. Still showing {from} – {to}.', { from: shortDay(from), to: shortDay(to) })
                      : tx('Choose a period of a year or less. Still showing {from} – {to}.', { from: shortDay(from), to: shortDay(to) })}
                </p>
              ) : null}
            </div>
            <span className="col-span-2 px-1 text-xs font-semibold uppercase tracking-wide text-ink-2">{tx('Filter')}</span>
            <div className="min-w-0 sm:w-44"><SearchableSelect ariaLabel={tx('Filter by project')} value={projectFilter} onChange={setProjectFilter} options={projectOptions} /></div>
            <div className="min-w-0 sm:w-44"><SearchableSelect ariaLabel={tx('Filter by team member')} value={teamFilter} onChange={setTeamFilter} options={teamOptions} /></div>
            {dept.departments.length ? <div className="min-w-0"><DepartmentFilter value={dept.value} onChange={dept.change} departments={dept.departments} /></div> : null}
            {filtersActive ? (
              <button type="button" onClick={() => { setProjectFilter(''); setTeamFilter(''); }} className="justify-self-start rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-ground hover:text-ink">{tx('Clear')}</button>
            ) : null}
            {filtersActive ? (
              <span dir="auto" className="text-xs text-ink-3 max-sm:col-span-2 sm:ms-auto">
                {teamFilter
                  ? tx('Showing {projects} · {person}’s tasks — charts, tiles and exports', { projects: projectFilter ? projectLabel(projectFilter) : tx('all projects'), person: teamLabel(teamFilter) })
                  : tx('Showing {projects} — charts, tiles and exports', { projects: projectFilter ? projectLabel(projectFilter) : tx('all projects') })}
              </span>
            ) : null}
            {teamFilter ? (
              <Link {...performanceLink(teamFilter)} className="col-span-2 inline-flex items-center gap-1 justify-self-start rounded-lg px-1 text-sm font-semibold text-brand hover:underline sm:col-span-1 touch-wide:!min-h-11">
                <bdi>{tx('View {person}’s performance', { person: teamLabel(teamFilter) })}</bdi>
                <span aria-hidden="true" className="rtl:-scale-x-100">→</span>
              </Link>
            ) : null}
            {/* Task archive: a finished archived task always counts (archiving never lowers a %); ticked, the unfinished
                archived ones count too and every archived task is listed in the exports, marked Archived. */}
            <label
              title={tx('Finished archived tasks always count. Tick to count unfinished archived tasks too, and list every archived task in the exports (marked Archived).')}
              className={`col-span-2 flex cursor-pointer items-center gap-2 rounded-lg px-1 text-sm text-ink sm:col-span-1 ${TOUCH_TALL}`}
            >
              <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} className="h-4 w-4 flex-none accent-brand" />
              {tx('Include archived')}</label>
          </div>

          {/* Summary tiles: two to a row on a phone, five on a wide screen (the last one fills its row on a phone). */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5 [&>*:last-child]:max-lg:col-span-2">
            <StatTile label={tx('Total tasks')} value={totals.total} tone="brand" hint={plural(rows.length, { one: '{count} project', other: '{count} projects' })} />
            <StatTile label={tx('Completed')} value={totals.completed} tone="done" hint={tx('{percent}% completion', { percent: completionPct })} />
            <StatTile label={tx('Overdue')} value={totals.overdue} tone="overdue" hint={totals.total ? tx('{percent}% of tasks', { percent: Math.round((totals.overdue / totals.total) * 100) }) : '—'} />
            {/* A rate needs something to rate: "—" until a task with a due date is done, not a 0% that reads as a failure. */}
            <StatTile label={tx('On-time rate')} value={rated ? `${completion.onTimeRate}%` : '—'} tone="info" hint={rated ? tx('{onTime} on time · {late} late', { onTime: completion.onTime, late: completion.late }) : completion ? tx('Nothing delivered yet') : undefined} />
            <StatTile label={tx('Activity')} value={activityQ.data?.total ?? '—'} tone="brand" hint={tx('Changes recorded in this period')} />
          </div>

          {/* Status breakdown + completion timeliness */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card card-pad">
              <h2 className="eyebrow mb-3">{tx('Tasks by status')}</h2>
              <BarChart data={statusBars} ariaLabel={tx('Tasks by status')} />
            </section>
            <section className="card card-pad">
              <h2 className="eyebrow mb-4">{tx('On-time delivery')}</h2>
              {completionQ.isError && !completion ? (
                <p role="alert" className="text-sm text-danger">
                  {tx('Couldn’t load on-time data.')}{' '}<button className="font-semibold underline" onClick={() => void completionQ.refetch()}>{tx('Retry')}</button>
                </p>
              ) : completion ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-end gap-6">
                    <div><div className={`font-display text-3xl font-bold ${STATUS_CLASS.DONE.text}`}>{completion.onTime}</div><div className="text-xs text-ink-2">{tx('On time')}</div></div>
                    <div><div className={`font-display text-3xl font-bold ${OVERDUE_CLASS.text}`}>{completion.late}</div><div className="text-xs text-ink-2">{tx('Late')}</div></div>
                    <div><div className="font-display text-3xl font-bold text-ink-2">{completion.unclassified}</div><div className="text-xs text-ink-2">{tx('No due date')}</div></div>
                  </div>
                  <div className="h-3 overflow-hidden rounded-full bg-ground">
                    <div className="h-full bg-success" style={{ width: `${rated ? completion.onTimeRate : 0}%` }} />
                  </div>
                  {rated ? (
                    <p className="text-sm text-ink-2">
                      {fill(tx('{percent} of completed tasks with a due date were delivered on time.'), { percent: <span className="font-semibold text-ink">{completion.onTimeRate}%</span> })}
                    </p>
                  ) : (
                    <p className="text-sm text-ink-2">{tx('No completed tasks with a due date yet.')}</p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-ink-2">{tx('No completion data yet.')}</p>
              )}
            </section>
          </div>

          {/* Trends, burndown & velocity — the time dimension */}
          <section className="card card-pad">
            <div>
              <h2 className="eyebrow">{tx('Trends & burndown')}</h2>
              <p className="mt-0.5 text-xs text-ink-3">
                <bdi>{periodWords}</bdi>
                {projectFilter ? ` · ${projectLabel(projectFilter)}` : ` · ${tx('all projects')}`}
                {teamFilter ? ` · ${teamLabel(teamFilter)}` : ''}
              </p>
            </div>

            {trendsQ.isError ? (
              <p role="alert" className="mt-4 text-sm text-danger">{tx('Couldn’t load trends.')}{' '}<button className="font-semibold underline" onClick={() => trendsQ.refetch()}>{tx('Retry')}</button></p>
            ) : trendsQ.isLoading ? (
              <div className="mt-4 grid gap-4 lg:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-48 rounded-xl" />)}</div>
            ) : (
              <>
                {/* Window stats */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <MiniStat label={tx('Completed in range')} value={totalCompletedInRange} tone="done" />
                  <MiniStat label={tx('New tasks in range')} value={totalCreatedInRange} tone="info" />
                  <MiniStat label={tx('Velocity')} value={tx('{count}/wk', { count: velocityPerWeek })} tone="brand" />
                  {/* Overdue at the period's end: now for a period up to today, else on its last day (as the Overdue tile). */}
                  <MiniStat label={to === todayKey() ? tx('Overdue now') : tx('Overdue on {day}', { day: shortDay(to) })} value={latestOverdue} tone="overdue" />
                </div>

                {/* Charts */}
                <div className="mt-4 grid gap-5 lg:grid-cols-2">
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-ink">{tx('Completion over time')}</h3>
                    <p className="mb-2 text-xs text-ink-3">{tx('Cumulative tasks created vs completed — are we keeping up?')}</p>
                    {flat(completionSeries) ? <QuietChart>{tx('Nothing was created or completed in these days.')}</QuietChart> : <LineChart ariaLabel={tx('Completion over time')} labels={trendLabels} series={completionSeries} />}
                  </div>
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-ink">{tx('Overdue trend')}</h3>
                    <p className="mb-2 text-xs text-ink-3">{tx('Open tasks past their due date, each day.')}</p>
                    {flat(overdueSeries) ? <QuietChart>{tx('No task was overdue in these days.')}</QuietChart> : <LineChart ariaLabel={tx('Overdue trend')} labels={trendLabels} series={overdueSeries} />}
                  </div>
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-ink">{tx('Burndown')}</h3>
                    <p className="mb-2 text-xs text-ink-3">{tx('Remaining open work vs an ideal linear burn.')}</p>
                    {flat(burndownSeries) ? <QuietChart>{tx('No open work in these days.')}</QuietChart> : <LineChart ariaLabel={tx('Burndown')} labels={trendLabels} series={burndownSeries} />}
                  </div>
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-ink">{tx('Velocity')}</h3>
                    <p className="mb-2 text-xs text-ink-3">{tx('Tasks completed per week ({count}/wk average).', { count: velocityPerWeek })}</p>
                    <BarChart data={velocityBars} ariaLabel={tx('Tasks completed per week')} />
                  </div>
                </div>
              </>
            )}
          </section>

          {/* Project progress */}
          <section className="card table-scroll overflow-x-auto" tabIndex={0} aria-label={tx('Project progress')}>
            <h2 className="eyebrow p-4 pb-0">{tx('Project progress')}</h2>
            {rows.length === 0 ? (
              <p className="p-4 text-sm text-ink-2">{tx('No projects yet. Each project’s progress shows here once it has tasks.')}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                    <th className="p-3">{tx('Project')}</th>
                    <th className="p-3 text-end">{tx('Total')}</th>
                    <th className="p-3 text-end">{tx('Completed')}</th>
                    <th className="p-3 text-end">{tx('Pending')}</th>
                    <th className="p-3 text-end">{tx('Overdue')}</th>
                    <th className="p-3">{tx('Completion')}</th>
                    <th className="p-3 text-end">{tx('Activity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].sort((a, b) => b.completionPct - a.completionPct).map((r) => (
                    <tr key={r.projectId} className="border-b border-line last:border-0">
                      <td dir="auto" className="p-3 text-start font-medium text-ink">{r.projectName}</td>
                      <td className="p-3 text-end tabular-nums">{r.total}</td>
                      <td className={`p-3 text-end tabular-nums ${STATUS_CLASS.DONE.text}`}>{r.completed}</td>
                      <td className="p-3 text-end tabular-nums">{r.total - r.completed}</td>
                      <td className={`p-3 text-end tabular-nums ${OVERDUE_CLASS.text}`}>{r.overdue}</td>
                      <td className="p-3">
                        <PctBar pct={r.completionPct} />
                        {r.completionBy === 'WEIGHT' ? <span className="mt-0.5 block text-[11px] text-ink-2">{tx('by weight')}</span> : null}
                      </td>
                      <td className="p-3 text-end tabular-nums">{r.activity ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Employee workload */}
          <section className="card table-scroll overflow-x-auto" tabIndex={0} aria-label={tx('Employee workload')}>
            <h2 className="eyebrow p-4 pb-0">{tx('Employee workload')}{' '}{teamFilter ? `· ${teamLabel(teamFilter)}` : ''}</h2>
            {workloadQ.isError && workload.length === 0 ? (
              <p role="alert" className="p-4 text-sm text-danger">
                {tx('Couldn’t load workload.')}{' '}<button className="font-semibold underline" onClick={() => void workloadQ.refetch()}>{tx('Retry')}</button>
              </p>
            ) : workload.length === 0 ? (
              <p className="p-4 text-sm text-ink-2">{tx('No workload data.')}</p>
            ) : (
              <>
                <div className="border-b border-line p-4">
                  <p className="mb-2 text-xs font-medium text-ink-2">{tx('Assigned tasks by team member')}</p>
                  <BarChart data={workloadBars} ariaLabel={tx('Assigned tasks by team member')} />
                </div>
                <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                    <th className="p-3">{tx('Employee')}</th>
                    <th className="p-3 text-end">{tx('Assigned')}</th>
                    <th className="p-3 text-end">{tx('Completed')}</th>
                    <th className="p-3 text-end">{tx('Overdue')}</th>
                    <th className="p-3">{tx('Completion')}</th>
                    <th className="p-3 text-end">{tx('Activity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {workload.map((w) => (
                    <tr key={w.userId} className="border-b border-line last:border-0">
                      <td dir="auto" className="p-3 text-start font-medium text-ink">
                        {/* 12 Dec 2026: the person's performance, as on the Workload page (the rows are those you may see). */}
                        <Link {...performanceLink(w.userId)} aria-label={tx('{name}, open performance', { name: memberName(w) })} title={tx('{name}: performance', { name: memberName(w) })} className="hover:text-brand hover:underline [@media(pointer:coarse)]:inline-flex touch-wide:min-h-11 [@media(pointer:coarse)]:items-center">
                          {memberName(w)}
                        </Link>
                      </td>
                      <td className="p-3 text-end tabular-nums">{w.assigned}</td>
                      <td className={`p-3 text-end tabular-nums ${STATUS_CLASS.DONE.text}`}>{w.completed}</td>
                      <td className={`p-3 text-end tabular-nums ${OVERDUE_CLASS.text}`}>{w.overdue}</td>
                      <td className="p-3"><PctBar pct={w.assigned ? Math.round((w.completed / w.assigned) * 100) : 0} /></td>
                      <td className="p-3 text-end tabular-nums">{w.activity ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>
            )}
          </section>

          {/* Department Management: a row per department, with the same filters and period. */}
          <DepartmentReport filters={filters} />
        </div>
      )}
      {/* 1.28 Meeting rooms: usage, no-shows, bookings, door screens. */}
      {roomsOn ? <RoomReportsSection range={{ from, to }} /> : null}
    </div>
  );
}

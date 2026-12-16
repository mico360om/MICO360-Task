import { calendarOf, useWorkingTime } from '../lib/useWorkingTime';
import { daysOffRuns } from '../lib/days-off';
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { planningApi, timelineKey, type TimelineProject } from '../api/planning';
import { PageHeader } from '../components/ui/PageHeader';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { pagePdfApi } from '../api/page-pdfs';
import { EmptyState } from '../components/ui/EmptyState';
import { Button } from '../components/ui/Button';
import { LoadError } from '../components/ui/LoadError';
import { ProjectAvatar } from '../components/ProjectAvatar';
import { useMediaQuery } from '../components/calendar/calendar-ui';
import { TimelineChart, detailKey, type TimelineDetail } from '../components/timeline/TimelineChart';
import { TimelineDetails } from '../components/timeline/TimelineDetails';
import { PhoneTaskList } from '../components/timeline/TimelineTasks';
import { TaskDrawerContainer } from '../components/TaskDrawerContainer';
import { BAR_TONE, ExpandButton, Glyph, HEAT, HealthPill, ICONS } from '../components/timeline/parts';
import { useDateSettings } from '../lib/useDatePrefs';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { useNow } from '../lib/useNow';
import { todayKey } from '../lib/due-date';
import { weekDays } from '../lib/calendar';
import {
  TIMELINE_SORTS,
  TIMELINE_VIEWS,
  busyTotals,
  filterTimeline,
  heatScale,
  milestoneLine,
  ownerOptions,
  rangeFor,
  readTimelineState,
  shiftAnchor,
  shortDay,
  sortTimeline,
  statusLine,
  targetLine,
  timelineSummary,
  writeTimelineState,
  type TimelineShow,
  type TimelineSort,
  type TimelineState,
} from '../lib/timeline';
import { TOUCH_TALL } from '../lib/touch';
import { WaitingIcon } from '../components/approvals/ApprovalChip';
import { HEALTH_CLASS } from '../lib/colour-classes';
import { useFrameOffset, useRoomBelow } from '../lib/useFrameOffset';
import { t } from '../lib/i18n';

const iconButton = 'grid h-9 w-9 flex-none place-items-center rounded-xl border border-line bg-surface text-ink-2 transition-colors hover:border-brand hover:text-brand touch-wide:h-11 touch-wide:w-11';
const SELECT_BOX =
  'flex h-9 min-w-0 flex-[1_1_9rem] items-center gap-1.5 rounded-xl border border-line bg-surface ps-3 text-sm transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 sm:flex-none touch-wide:h-11';
const SELECT = 'h-full min-w-0 cursor-pointer rounded-xl bg-transparent pe-2 text-sm font-semibold text-ink outline-none';

/** "4 Oct 2026 – 2 Jan 2027". */
const period = (from: string, to: string) => t('{from} – {to}', { from: shortDay(from, '0000'), to: shortDay(to, '0000') });
/** 1.23.8 The least height the chart's card needs before the page fills the window: its months (about 4.25rem),
 *  the busy weeks (3.5rem), the key (up to 5.5rem on a narrow screen) and about three projects (4.3rem each). */
const CHART_ROOM_REM = 26;
const rootFontPx = () => (typeof document === 'undefined' ? 16 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);

function Card({ icon, tone, value, label, pressed, onToggle, ring, className = '' }: { icon: ReactNode; tone: string; value: number | string; label: string; pressed?: boolean; onToggle?: () => void; ring?: string; className?: string }) {
  const inner = (
    <>
      <span className={`grid h-9 w-9 flex-none place-items-center rounded-xl ${tone}`}>
        <Glyph size={18}>{icon}</Glyph>
      </span>
      <span className="min-w-0 text-start">
        <span className="block font-display text-xl font-extrabold leading-tight text-ink tabular-nums">{value}</span>
        <span className="block text-xs text-ink-2">{label}</span>
      </span>
    </>
  );
  const box = `flex min-w-0 items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card ${className}`;
  if (!onToggle) return <div className={box}>{inner}</div>;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={pressed}
      title={pressed ? t('Show every project again') : t('Show only these projects')}
      className={`${box} transition-colors hover:border-brand/30 ${pressed ? `ring-2 ${ring}` : ''}`}
    >
      {inner}
    </button>
  );
}

function PhoneList({
  projects,
  today,
  range,
  expanded,
  onExpand,
  onOpenTask,
}: {
  projects: TimelineProject[];
  today: string;
  range: { from: string; to: string };
  expanded: ReadonlySet<string>;
  onExpand: (projectId: string) => void;
  onOpenTask: (taskId: string) => void;
}) {
  return (
    <ul aria-label={t('Projects')} className="grid gap-2">
      {projects.map((p) => (
        <li key={p.id} className="card overflow-hidden">
          <Link to={`/projects/${p.id}`} className="block p-3.5 pb-2 transition-colors hover:bg-ground/40">
            <span className="flex items-center gap-2.5">
              <ProjectAvatar project={p} size="md" />
              <span dir="auto" className="min-w-0 flex-1 truncate text-start font-bold text-ink">{p.name}</span>
              <HealthPill health={p.health} />
            </span>
            <span className="mt-2.5 flex items-center gap-2">
              <span
                role="progressbar"
                aria-label={t('{name}: {progress}% done', { name: p.name, progress: p.progress })}
                aria-valuenow={p.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ground"
              >
                <span className={`block h-full rounded-full ${BAR_TONE[p.health].fill}`} style={{ width: `${p.progress}%` }} />
              </span>
              <span className="text-xs font-bold tabular-nums text-ink">{p.progress}%</span>
            </span>
            <span className="mt-2 block truncate text-xs text-ink-2">{milestoneLine(p, today)}</span>
            <span className={`block text-xs ${p.health === 'late' ? `font-semibold ${HEALTH_CLASS.LATE.text}` : 'text-ink-2'}`}>{targetLine(p, today)}</span>
          </Link>
          <div className="px-2 pb-1.5">
            <ExpandButton name={p.name} expanded={expanded.has(p.id)} onToggle={() => onExpand(p.id)} className={`min-h-[2rem] px-1.5 text-xs font-bold ${TOUCH_TALL}`}>
              {t('Tasks')}
            </ExpandButton>
          </div>
          {expanded.has(p.id) ? <PhoneTaskList projectId={p.id} name={p.name} range={range} today={today} onOpenTask={onOpenTask} /> : null}
        </li>
      ))}
    </ul>
  );
}

function Legend({ labels }: { labels: string[] }) {
  const sw = 'inline-block h-2.5 w-5 flex-none rounded-sm';
  return (
    <ul aria-label={t('Legend')} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line bg-surface-2 px-4 py-2.5 text-xs text-ink-2">
      {/* 1.23.8: health's own colours (the bars' and the health badges'). */}
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`${sw} ${HEALTH_CLASS.ON_TRACK.dot}`} /><Glyph size={12} className={HEALTH_CLASS.ON_TRACK.text}>{ICONS.check}</Glyph>{t('On track')}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`${sw} ${HEALTH_CLASS.AT_RISK.dot}`} /><Glyph size={12} className={HEALTH_CLASS.AT_RISK.text}>{ICONS.warning}</Glyph>{t('At risk — less done than time used')}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`${sw} hatch-late`} /><Glyph size={12} className={HEALTH_CLASS.LATE.text}>{ICONS.clock}</Glyph>{t('Late — hatched part is past the target')}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-2 w-2 rotate-45 bg-surface ring-2 ring-ink" />{t('Milestone (filled once reached)')}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-2 w-2 rounded-[2px] bg-meeting" />{t('Meeting')}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-2.5 w-5 rounded-sm border-[1.5px] border-dashed border-ink-2/70" />{t('Dates from its tasks')}</li>
      <li className="inline-flex items-center gap-1.5"><span className="text-warning"><WaitingIcon size={12} /></span>{t('Waiting for approval')}</li>
      {/* Notification & Scheduling: weekends and holidays (a holiday's name shows on hover at the top). */}
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`${sw} hatch-off`} />{t('Day off')}</li>
      <li className="ms-auto">{t('Busy weeks:')}</li>
      {labels.map((l, i) => (
        <li key={l} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={`inline-block h-2.5 w-3.5 rounded-sm ${HEAT[(i + 1) as 1 | 2 | 3 | 4]}`} />
          {l}
        </li>
      ))}
    </ul>
  );
}

/**
 * Timeline: every open project on one chart — its bar from start to target filled to the share done,
 * at risk when less is done than time used, late with the part past the target hatched, its
 * milestones and meetings — with five summary cards (Late and At risk filter the rows), the open
 * tasks due each week, and a plain list on a phone. A project's row opens to show its tasks under it
 * (read when opened). View, place, owner, sort and the card filter are kept in the address.
 */
export function TimelinePage() {
  const [params, setParams] = useSearchParams();
  const state = readTimelineState(params);
  const update = (changes: Partial<TimelineState>) => setParams((prev) => writeTimelineState(prev, changes));
  const { weekStart } = useDateSettings();
  const timeZone = useCompanyTimeZone();
  const now = useNow(60_000);
  const today = todayKey(timeZone, now);
  const thisWeek = weekDays(today, weekStart)[0]!;
  const anchor = state.at ?? thisWeek;
  const range = rangeFor(state.view, anchor);
  const phone = useMediaQuery('(max-width: 639px)');

  const query = useQuery({
    queryKey: timelineKey(range.from, range.to, weekStart, today),
    queryFn: () => planningApi(apiClient).timeline({ ...range, weekStart }),
    placeholderData: keepPreviousData,
    // Read again whenever the page is opened: meetings and project dates change on other pages.
    staleTime: 0,
  });
  const data = query.data;
  const all = useMemo(() => data?.projects ?? [], [data]);
  const owners = useMemo(() => ownerOptions(all), [all]);
  const owner = owners.some((o) => o.id === state.owner) ? state.owner : '';
  const byOwner = useMemo(() => filterTimeline(all, { owner, show: '' }), [all, owner]);
  const summary = timelineSummary(byOwner);
  const shown = sortTimeline(filterTimeline(byOwner, { owner: '', show: state.show }), state.sort);
  const busy = busyTotals(shown, data?.weeks.length ?? 0);
  // Notification & Scheduling: the scope's weekends and holidays, shaded on the chart.
  const workingTime = useWorkingTime({ from: data?.from ?? range.from, to: data?.to ?? range.to, enabled: !phone });
  const daysOff = useMemo(() => (workingTime.data && data ? daysOffRuns(data.from, data.to, calendarOf(workingTime.data)) : []), [workingTime.data, data]);
  const scale = heatScale(busy);

  // The open details and the bar or marker that opened them (they sit right after it; focus returns there).
  const [detail, setDetail] = useState<TimelineDetail | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const openKey = detail ? detailKey(detail) : null;
  const detailProject = detail ? shown.find((p) => p.id === detail.projectId) ?? null : null;

  function openDetail(next: TimelineDetail, el: HTMLElement) {
    if (openKey === detailKey(next)) {
      setDetail(null);
      return;
    }
    trigger.current = el;
    setDetail(next);
  }

  // The projects whose tasks show under them, and the task open in the side panel.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const expand = (projectId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(projectId)) next.add(projectId);
      return next;
    });
  const expandAll = () => setExpanded(shown.every((p) => expanded.has(p.id)) ? new Set() : new Set(shown.map((p) => p.id)));
  const openTask = (taskId: string) => {
    setDetail(null);
    setOpenTaskId(taskId);
  };

  const toggle = (show: Exclude<TimelineShow, ''>) => {
    setDetail(null);
    update({ show: state.show === show ? '' : show });
  };
  const loading = query.isLoading;
  const ready = !!data && !query.isError;
  // 1.23.8: on a computer the page is the window's height and the chart takes what is left, scrolling by
  // itself (more rows on a tall screen, no blank page under a short list). A phone lists the projects.
  const pageRef = useRef<HTMLDivElement>(null);
  // Only where the window is tall enough (640px, as the board): the header, the summary cards and the chart
  // need the room — a phone on its side or a 720px laptop scrolls the page instead.
  const tall = useMediaQuery('(min-height: 40em)');
  // And only where that leaves the chart room for a few projects under the summary (its months, the busy weeks,
  // the key and about three rows): at 1024×768 the summary cards take two rows and the chart would get two
  // projects' height, so the page keeps the whole chart and scrolls instead.
  const cardRef = useRef<HTMLDivElement>(null);
  const room = useRoomBelow(cardRef, pageRef, !phone && tall && ready && shown.length > 0);
  const fill = !phone && tall && (room === null || room >= CHART_ROOM_REM * rootFontPx());
  const pageTop = useFrameOffset(pageRef, fill);

  return (
    <div
      ref={pageRef}
      data-timeline-page
      className={fill ? 'page-fill flex flex-col' : undefined}
      style={fill && pageTop !== null ? ({ '--page-top': `${pageTop}px` } as CSSProperties) : undefined}
    >
      {/* 1.23.8: the one page header (components/ui/PageHeader), as on every list page. */}
      <PageHeader
        eyebrow={t('Workspace')}
        title={t('Timeline')}
        actions={
        <>
          <div role="group" aria-label={t('Show')} className="inline-flex rounded-xl border border-line bg-surface p-0.5">
            {TIMELINE_VIEWS.map((v) => (
              <button
                key={v.value}
                type="button"
                onClick={() => update({ view: v.value })}
                aria-pressed={state.view === v.value}
                className={`min-h-[2rem] rounded-lg px-3 text-sm font-semibold transition-colors ${TOUCH_TALL} ${state.view === v.value ? 'bg-ink text-surface dark:bg-brand dark:text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
              >
                {t(v.label)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => update({ at: shiftAnchor(state.view, anchor, -1) })} aria-label={t('Earlier')} title={t('Earlier')} className={iconButton}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <button type="button" onClick={() => update({ at: null })} className="h-9 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand touch-wide:h-11">
              {t('Today')}
            </button>
            <button type="button" onClick={() => update({ at: shiftAnchor(state.view, anchor, 1) })} aria-label={t('Later')} title={t('Later')} className={iconButton}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
          <div className={SELECT_BOX}>
            <label htmlFor="tl-owner" className="flex-none text-ink-2">{t('Owner')}</label>
            <select id="tl-owner" value={owner} onChange={(e) => update({ owner: e.target.value })} className={`${SELECT} flex-1 sm:max-w-[11rem]`}>
              <option value="">{t('Anyone')}</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
          <div className={SELECT_BOX}>
            <label htmlFor="tl-sort" className="flex-none text-ink-2">{t('Sort')}</label>
            <select id="tl-sort" value={state.sort} onChange={(e) => update({ sort: e.target.value as TimelineSort })} className={`${SELECT} flex-1`}>
              {TIMELINE_SORTS.map((s) => (
                <option key={s.value} value={s.value}>{t(s.label)}</option>
              ))}
            </select>
          </div>
          {/* 1.24.3: the weeks, owner, card filter and sort shown, and the projects whose tasks are open. */}
          <DownloadPdfButton
            make={() =>
              pagePdfApi(apiClient).timeline({
                from: data?.from ?? range.from,
                to: data?.to ?? range.to,
                weekStart,
                owner,
                show: state.show,
                sort: state.sort,
                expanded: shown.filter((p) => expanded.has(p.id)).map((p) => p.id),
              })
            }
            fallbackName="Timeline.pdf"
            disabled={!ready}
          />
        </>
        }
      />

      {/* Two to a row on a phone (the fifth across both), three then two wider ones from a small
          tablet (no empty slot), all five in a row on a wide screen. */}
      <section aria-label={t('Summary')} className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-6 xl:grid-cols-5">
        <Card icon={ICONS.list} tone="bg-info-soft text-info" value={ready ? summary.open : '–'} label={t('Open projects')} className="sm:col-span-2 xl:col-span-1" />
        <Card icon={ICONS.clock} tone={HEALTH_CLASS.LATE.chip} value={ready ? summary.late : '–'} label={t('Late · target passed')} pressed={state.show === 'late'} onToggle={() => toggle('late')} ring={HEALTH_CLASS.LATE.ring} className="sm:col-span-2 xl:col-span-1" />
        <Card icon={ICONS.warning} tone={HEALTH_CLASS.AT_RISK.chip} value={ready ? summary.atRisk : '–'} label={t('At risk')} pressed={state.show === 'at-risk'} onToggle={() => toggle('at-risk')} ring={HEALTH_CLASS.AT_RISK.ring} className="sm:col-span-2 xl:col-span-1" />
        <Card icon={ICONS.diamond} tone="bg-ground text-ink" value={ready ? summary.milestonesSoon : '–'} label={t('Milestones in 30 days')} className="sm:col-span-3 xl:col-span-1" />
        <Card icon={ICONS.meeting} tone="bg-meeting/15 text-meeting" value={ready ? summary.meetingsThisWeek : '–'} label={t('Meetings this week')} className="col-span-2 sm:col-span-3 xl:col-span-1" />
      </section>

      {/* Announced as the cards, owner or weeks change. */}
      <p role="status" className="mb-3 min-h-[1.25rem] text-sm text-ink-2">
        {ready ? t('{status} · {period}', { status: statusLine(summary, state.show, shown.length), period: period(data.from, data.to) }) : ''}
      </p>

      {loading ? (
        <div className="card card-pad" aria-busy="true" role="status" aria-label={t('Loading the timeline')}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <div className="skeleton h-8 w-8 flex-none rounded-lg" />
              <div className="skeleton h-4 w-40" />
              <div className="skeleton ms-6 h-5 flex-1" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <LoadError what={t('the timeline')} onRetry={() => void query.refetch()} />
      ) : !data ? null : all.length === 0 ? (
        <EmptyState
          title={t('No open projects')}
          description={t('Projects that are not completed or archived appear here, along their dates.')}
          action={
            <Link to="/projects" className={`inline-flex items-center justify-center rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>
              {t('Go to Projects')}
            </Link>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title={state.show === 'late' ? t('No late projects') : state.show === 'at-risk' ? t('No projects at risk') : t('No projects for this owner')}
          action={<Button variant="secondary" onClick={() => update({ show: '', owner: '' })}>{t('Show every project')}</Button>}
        />
      ) : phone ? (
        <PhoneList projects={shown} today={today} range={{ from: data.from, to: data.to }} expanded={expanded} onExpand={expand} onOpenTask={openTask} />
      ) : (
        <div ref={cardRef} data-timeline-card className="card flex min-h-[20rem] flex-1 flex-col overflow-hidden">
          <TimelineChart
            range={{ from: data.from, to: data.to, weeks: data.weeks }}
            today={today}
            currentWeek={data.currentWeek}
            projects={shown}
            busy={busy}
            scale={scale}
            open={openKey}
            onOpen={openDetail}
            expanded={expanded}
            onExpand={expand}
            onExpandAll={expandAll}
            onOpenTask={openTask}
            daysOff={daysOff}
            details={
              detail && detailProject ? (
                <TimelineDetails detail={detail} project={detailProject} today={today} timeZone={timeZone} trigger={trigger} onClose={() => setDetail(null)} />
              ) : null
            }
          />
          <Legend labels={scale.labels} />
        </div>
      )}
      {openTaskId ? <TaskDrawerContainer taskId={openTaskId} onClose={() => setOpenTaskId(null)} /> : null}
    </div>
  );
}

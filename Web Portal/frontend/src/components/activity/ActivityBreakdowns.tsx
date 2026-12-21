import { useState, type ReactNode } from 'react';
import type { ActivityKind, ActivityOverview, ActivityStatusFilter } from '../../api/activity';
import { insightText, trendBars } from '../../lib/activity-overview';
import { changesText } from '../../lib/activity-calendar';
import { STATUS_CLASS } from '../../lib/colour-classes';
import { STATUS_META, STATUS_ORDER } from '../../lib/taskStatus';
import { dayText } from '../../lib/i18n/day-words-l10n';
import { fmtNumber } from '../../lib/i18n/format';
import { rangeWords, type DayRange } from '../../lib/report-range';
import { TOUCH_TALL } from '../../lib/touch';
import { useDateSettings } from '../../lib/useDatePrefs';
import { msg, plural, t } from '../../lib/i18n';
import { ProjectAvatar } from '../ProjectAvatar';

/** This many projects before "Show all". */
const TOP_PROJECTS = 6;
const CARD = 'card flex min-w-0 flex-col p-4';

/**
 * What a period's figures are made of (21 Dec 2026): changes day by day, a few plain facts, and the breakdowns by
 * status, kind and project. Every number is the server's, over the same lines as the list and the tiles.
 */
export function ActivityBreakdowns({
  data,
  range,
  kind,
  status,
  projectId,
  onKind,
  onStatus,
  onProject,
}: {
  data: ActivityOverview;
  range: DayRange;
  kind: ActivityKind | '';
  status: ActivityStatusFilter | '';
  projectId: string;
  onKind: (kind: ActivityKind | '') => void;
  onStatus: (status: ActivityStatusFilter | '') => void;
  onProject: (id: string) => void;
}) {
  const [allProjects, setAllProjects] = useState(false);
  const f = data.figures;
  const insights = data.insights.map(insightText).filter(Boolean);
  const trend = range.from !== range.to;
  const tasksIn = new Map(data.statuses.map((s) => [s.category, s.tasks]));
  const kinds: { key: string; label: string; value: number; dot: string; kind?: ActivityKind }[] = [
    { key: 'created', label: t('Created'), value: f.created, dot: 'bg-info', kind: 'CREATED' },
    { key: 'completed', label: t('Completed'), value: f.completed, dot: 'bg-success', kind: 'COMPLETED' },
    { key: 'reopened', label: t('Reopened'), value: f.reopened, dot: 'bg-warning' },
    { key: 'moved', label: t('Moved'), value: f.moved, dot: 'bg-ink-3', kind: 'MOVED' },
    { key: 'assigned', label: t('Assigned'), value: f.assigned, dot: 'bg-brand', kind: 'ASSIGNED' },
    { key: 'other', label: t('Other changes'), value: f.other, dot: 'bg-ink-3/50' },
  ];
  const projects = allProjects ? data.projects : data.projects.slice(0, TOP_PROJECTS);
  return (
    <div className="flex flex-col gap-3">
      {trend || insights.length ? (
        <div className={`grid gap-3 ${trend && insights.length ? 'xl:grid-cols-3' : ''}`}>
          {trend ? <Trend className={insights.length ? 'xl:col-span-2' : ''} range={range} days={data.days} /> : null}
          {insights.length ? (
            <section className={CARD} aria-label={t('Worth knowing')} data-activity-insights>
              <h2 className="eyebrow mb-3">{t('Worth knowing')}</h2>
              <ul className="flex flex-col gap-2.5">
                {insights.map((text) => (
                  <li key={text} className="flex gap-2.5 text-sm leading-snug text-ink">
                    <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-brand" />
                    <span className="min-w-0">{text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Bars
          title={t('Tasks worked on, by status now')}
          name="status"
          unit={(n) => plural(n, { one: '{count} task', other: '{count} tasks' })}
          rows={STATUS_ORDER.map((s) => ({
            key: s,
            label: t(STATUS_META[s]!.label),
            value: tasksIn.get(s) ?? 0,
            dot: STATUS_CLASS[s].dot,
            pressed: status === s,
            onPress: () => onStatus(status === s ? '' : s),
          }))}
        />
        <Bars
          title={t('Changes by kind')}
          name="kind"
          unit={changesText}
          rows={kinds.map((k) => ({ ...k, ...(k.kind ? { pressed: kind === k.kind, onPress: () => onKind(kind === k.kind ? '' : k.kind!) } : {}) }))}
        />
        <Bars
          title={t('Changes by project')}
          name="project"
          className="md:max-xl:col-span-2"
          unit={changesText}
          total={data.projects.reduce((n, p) => n + p.changes, 0)}
          rows={projects.map((p) => ({
            key: p.project?.id ?? 'none',
            label: p.project?.name ?? t('No project'),
            value: p.changes,
            icon: p.project ? <ProjectAvatar project={p.project} size="xs" /> : undefined,
            dot: 'bg-brand',
            ...(p.project ? { pressed: projectId === p.project.id, onPress: () => onProject(projectId === p.project!.id ? '' : p.project!.id) } : {}),
          }))}
          footer={
            data.projects.length > TOP_PROJECTS ? (
              <button type="button" aria-expanded={allProjects} onClick={() => setAllProjects((a) => !a)} className={`mt-2 self-start rounded-lg px-1 text-xs font-semibold text-brand hover:underline ${TOUCH_TALL}`}>
                {allProjects ? t('Show fewer') : t('Show all {count} projects', { count: data.projects.length })}
              </button>
            ) : null
          }
        />
      </div>
    </div>
  );
}

interface BarRow {
  key: string;
  label: string;
  value: number;
  dot: string;
  icon?: ReactNode;
  /** With onPress: this row is the filter that is on. */
  pressed?: boolean;
  onPress?: () => void;
}

/** A breakdown: name, bar, count and share; a row that is a filter is a button. */
function Bars({ title, name, rows, unit, total, footer, className = '' }: { title: string; name: string; rows: BarRow[]; unit: (n: number) => string; total?: number; footer?: ReactNode; className?: string }) {
  const all = total ?? rows.reduce((n, r) => n + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className={`${CARD} ${className}`} aria-label={title} data-activity-breakdown={name}>
      <h2 className="eyebrow mb-2">{title}</h2>
      {all === 0 ? (
        <p className="py-3 text-sm text-ink-2">{t('Nothing in this period.')}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {rows.map((r) => {
            const share = Math.round((r.value / all) * 100);
            const body = (
              <>
                {r.icon ?? <span aria-hidden="true" className={`h-2.5 w-2.5 flex-none rounded-full ${r.dot}`} />}
                <span dir="auto" title={r.label} className={`${r.icon ? 'w-36 sm:w-40' : 'w-24 sm:w-28'} flex-none truncate text-start text-xs font-medium text-ink`}>{r.label}</span>
                <span className="relative h-2 min-w-8 flex-1 overflow-hidden rounded-full bg-ground" aria-hidden="true">
                  <span className={`absolute inset-y-0 start-0 rounded-full ${r.dot}`} style={{ width: `${(r.value / max) * 100}%` }} />
                </span>
                <span className="w-9 flex-none text-end text-xs font-semibold tabular-nums text-ink">{fmtNumber(r.value)}</span>
                <span className="w-10 flex-none text-end text-xs tabular-nums text-ink-2">{share}%</span>
              </>
            );
            const row = 'flex min-h-8 w-full items-center gap-2 rounded-lg px-2';
            return (
              <li key={r.key} data-bar-row={r.key} data-value={r.value}>
                {r.onPress && (r.value > 0 || r.pressed) ? (
                  <button
                    type="button"
                    aria-pressed={r.pressed}
                    aria-label={t('{name}: {count}, {share}%. Show only these', { name: r.label, count: unit(r.value), share })}
                    onClick={r.onPress}
                    className={`${row} transition-colors hover:bg-ground ${TOUCH_TALL} ${r.pressed ? 'bg-brand/10 ring-1 ring-inset ring-brand' : ''}`}
                  >
                    {body}
                  </button>
                ) : (
                  <div className={row}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {footer}
    </section>
  );
}

const TREND_TITLE = { day: msg('Changes each day'), week: msg('Changes each week') };

/** Changes over the period: a bar a day, or a week when it is long; the numbers as a table for a screen reader. */
function Trend({ range, days, className }: { range: DayRange; days: { day: string; count: number }[]; className: string }) {
  const { weekStart } = useDateSettings();
  const { unit, bars } = trendBars(range, days, weekStart);
  const title = t(TREND_TITLE[unit]);
  const max = Math.max(...bars.map((b) => b.count));
  const every = Math.ceil(bars.length / 7);
  const short = (day: string) => dayText(day, { year: false });
  // The number over each bar while there is room for it.
  const numbers = bars.length <= 14;
  return (
    <section className={`${CARD} ${className}`} aria-label={title} data-activity-trend={unit}>
      <h2 className="eyebrow mb-3">{title}</h2>
      {max === 0 ? (
        <p className="grid flex-1 place-items-center py-10 text-center text-sm text-ink-2">{t('Nothing in this period.')}</p>
      ) : (
        <>
          <div aria-hidden="true" className="flex flex-1 flex-col">
            <div className={`relative flex h-36 items-end border-b border-line ${bars.length > 31 ? 'gap-px' : 'gap-1 sm:gap-1.5'}`}>
              {numbers ? null : <span className="absolute start-0 top-0 z-10 rounded bg-surface/80 pe-1 text-[11px] tabular-nums text-ink-2">{fmtNumber(max)}</span>}
              {numbers ? null : <span className="absolute inset-x-0 top-0 border-t border-dashed border-line" />}
              {bars.map((b) => (
                <span key={b.from} data-trend-bar={b.from} title={`${rangeWords(b)}: ${changesText(b.count)}`} className="group/bar flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                  {numbers ? <span className="mb-1 text-[11px] font-semibold tabular-nums text-ink-2">{b.count ? fmtNumber(b.count) : ''}</span> : null}
                  <span className={`w-full max-w-12 rounded-t ${b.count ? 'bg-brand/80 group-hover/bar:bg-brand' : 'bg-line'}`} style={{ height: b.count ? `${Math.max(3, (b.count / max) * (numbers ? 84 : 100))}%` : '2px' }} />
                </span>
              ))}
            </div>
            <div className={`mt-1 flex ${bars.length > 31 ? 'gap-px' : 'gap-1 sm:gap-1.5'}`}>
              {bars.map((b, i) => (
                <span key={b.from} className="relative h-4 min-w-0 flex-1">
                  {i % every === 0 ? (
                    <span className={`absolute top-0 whitespace-nowrap text-[11px] text-ink-2 ${i === 0 && bars.length > 14 ? 'start-0' : 'start-1/2 -translate-x-1/2 rtl:translate-x-1/2'}`}>{short(b.from)}</span>
                  ) : null}
                </span>
              ))}
            </div>
          </div>
          <table className="sr-only">
            <caption>{title}</caption>
            <thead><tr><th scope="col">{unit === 'day' ? t('Day') : t('Week')}</th><th scope="col">{t('Changes')}</th></tr></thead>
            <tbody>{bars.map((b) => <tr key={b.from}><th scope="row">{rangeWords(b)}</th><td>{b.count}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </section>
  );
}

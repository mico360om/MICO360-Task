import { useEffect, useId, useState } from 'react';
import type { ActivityKind, ActivityStatusFilter } from '../../api/activity';
import type { DepartmentListItem } from '../../api/departments';
import { ACTIVITY_PERIODS, periodParams, type ActivityPeriod } from '../../lib/activity-period';
import { STATUS_CLASS } from '../../lib/colour-classes';
import { departmentQuery, type DepartmentFilterValue } from '../../lib/department-filter';
import { isBackwards, isWholeDate } from '../../lib/date-box';
import { MAX_RANGE_DAYS, isUsableRange, rangeDays, rangeWords, type DayRange } from '../../lib/report-range';
import { STATUS_META, STATUS_ORDER } from '../../lib/taskStatus';
import { TOUCH_TALL } from '../../lib/touch';
import { msg, t } from '../../lib/i18n';
import { DepartmentFilter } from '../departments/DepartmentFilter';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { Segmented } from '../ui/Segmented';
import { useMediaQuery } from '../../lib/useMediaQuery';

export const KIND_LABELS: Record<ActivityKind, string> = {
  CREATED: msg('Created'),
  MOVED: msg('Moved'),
  COMPLETED: msg('Completed'),
  ASSIGNED: msg('Assigned'),
};
export const statusLabel = (s: ActivityStatusFilter) => (s === 'OVERDUE' ? t('Overdue') : t(STATUS_META[s]!.label));

/** The page's filters, as read from the address. */
export interface ActivityFilterValues {
  q: string;
  projectId: string;
  personId: string;
  departments: DepartmentFilterValue;
  kind: ActivityKind | '';
  status: ActivityStatusFilter | '';
}
/** Changes to the address (an empty value takes the filter off). */
export type SetParams = (changes: Record<string, string>) => void;

/**
 * The Activity page's one filter bar (21 Dec 2026), for its figures and its List and Tasks views: the period, a search,
 * and pickers that sit behind one "Filters" button on a phone. What is on shows as chips under it.
 */
export function ActivityFilterBar({
  period,
  range,
  today,
  filters,
  projects,
  people,
  departments,
  onChange,
}: {
  period: ActivityPeriod;
  range: DayRange;
  today: string;
  filters: ActivityFilterValues;
  projects: SelectOption[];
  people: SelectOption[];
  departments: DepartmentListItem[];
  onChange: SetParams;
}) {
  const { q, projectId, personId, departments: chosen, kind, status } = filters;
  const wide = useMediaQuery('(min-width: 48em)', true);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const department = departmentQuery(chosen);
  const count = [projectId, personId, department, kind, status].filter(Boolean).length;
  const nameOf = (options: SelectOption[], id: string) => options.find((o) => o.value === id)?.label ?? '…';
  const departmentName = () =>
    [...chosen.ids.map((id) => departments.find((d) => d.id === id)?.name ?? '…'), ...(chosen.none ? [t('No department')] : [])].join(t(', ', undefined, 'list'));
  const chips = [
    q ? { key: 'q', label: t('Search: {words}', { words: q }) } : null,
    projectId ? { key: 'project', label: nameOf(projects, projectId) } : null,
    personId ? { key: 'person', label: nameOf(people, personId) } : null,
    department ? { key: 'department', label: departmentName() } : null,
    kind ? { key: 'kind', label: t(KIND_LABELS[kind]) } : null,
    status ? { key: 'status', label: status === 'OVERDUE' ? t('Overdue') : t('Status: {status}', { status: statusLabel(status) }) } : null,
  ].filter((c): c is { key: string; label: string } => c !== null);
  const clearAll = () => onChange({ q: '', project: '', person: '', department: '', kind: '', status: '' });

  const pickers = (
    <>
      <div className="min-w-0"><SearchableSelect ariaLabel={t('Filter by project')} value={projectId} onChange={(v) => onChange({ project: v })} options={[{ value: '', label: t('All projects') }, ...projects]} /></div>
      <div className="min-w-0"><SearchableSelect ariaLabel={t('Filter by person')} value={personId} onChange={(v) => onChange({ person: v })} options={[{ value: '', label: t('Anyone') }, ...people]} /></div>
      <div className="min-w-0">
        <SearchableSelect ariaLabel={t('Filter by kind of change')} value={kind} onChange={(v) => onChange({ kind: v })} options={[{ value: '', label: t('Every kind') }, ...(Object.keys(KIND_LABELS) as ActivityKind[]).map((k) => ({ value: k, label: t(KIND_LABELS[k]) }))]} />
      </div>
      <div className="min-w-0">
        <SearchableSelect
          ariaLabel={t('Filter by task status')}
          value={status}
          onChange={(v) => onChange({ status: v })}
          options={[
            { value: '', label: t('Any status') },
            ...STATUS_ORDER.map((s) => ({ value: s, label: statusLabel(s), icon: <span className={`block h-2.5 w-2.5 rounded-full ${STATUS_CLASS[s].dot}`} /> })),
            { value: 'OVERDUE', label: t('Overdue') },
          ]}
        />
      </div>
      <DepartmentFilter value={chosen} onChange={(v) => onChange({ department: departmentQuery(v) })} departments={departments} note={t('Activity in these departments’ projects.')} />
    </>
  );
  return (
    <section aria-label={t('Filters')} className="mb-4 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented label={t('Period')} value={period} options={ACTIVITY_PERIODS.map((p) => ({ value: p.value, label: t(p.label) }))} onPick={(p) => onChange(periodParams(p, range))} />
        <span data-activity-period className="text-sm font-semibold text-ink"><bdi>{rangeWords(range)}</bdi></span>
      </div>
      {period === 'custom' ? <CustomDays key={`${range.from}_${range.to}`} range={range} today={today} onPick={(r) => onChange(periodParams('custom', r))} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox q={q} onSearch={(words) => onChange({ q: words })} />
        {wide ? (
          <div className="grid basis-full grid-cols-3 items-center gap-2 lg:grid-cols-5 2xl:flex-[3_1_36rem]">{pickers}</div>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((o) => !o)}
            className={`inline-flex h-11 flex-none items-center rounded-xl border bg-surface px-3 text-sm font-semibold transition-colors hover:border-brand ${open || count ? 'border-brand/60 text-brand' : 'border-line text-ink'}`}
          >
            {count ? t('Filters ({count})', { count }) : t('Filters')}
          </button>
        )}
      </div>
      {!wide && open ? <div id={panelId} className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface p-3">{pickers}</div> : null}
      {chips.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <ul aria-label={t('Filters in use')} className="flex min-w-0 flex-wrap items-center gap-1.5">
            {chips.map((c) => (
              <li key={c.key} className="inline-flex min-w-0 max-w-full items-center rounded-full border border-brand/30 bg-brand/[0.06] ps-3 text-xs font-medium text-ink">
                <bdi className="truncate">{c.label}</bdi>
                <button type="button" onClick={() => onChange({ [c.key]: '' })} aria-label={t('Remove {label}', { label: c.label })} className="grid h-7 w-7 flex-none place-items-center rounded-full text-ink-2 hover:text-brand touch-wide:h-11 touch-wide:w-11">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={clearAll} className={`rounded-lg px-2 text-xs font-semibold text-brand hover:underline ${TOUCH_TALL}`}>{t('Clear all')}</button>
        </div>
      ) : null}
    </section>
  );
}

/** Searches once the typing stops for a moment (or on Enter). */
const SEARCH_PAUSE_MS = 350;
function SearchBox({ q, onSearch }: { q: string; onSearch: (words: string) => void }) {
  const [text, setText] = useState(q);
  // Taken off or changed elsewhere (a chip, Clear all, Back): the box follows — but a space just typed stays.
  useEffect(() => setText((cur) => (cur.trim() === q ? cur : q)), [q]);
  useEffect(() => {
    if (text.trim() === q) return;
    const timer = setTimeout(() => onSearch(text.trim()), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <input
      type="search"
      data-page-search
      aria-label={t('Search activity')}
      dir="auto"
      maxLength={200}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSearch(text.trim());
      }}
      placeholder={t('Search a task, project or person')}
      className="h-10 min-w-0 flex-[1_1_12rem] rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 max-md:h-11 touch-wide:h-11"
    />
  );
}

/** Days of one's own: two date boxes and Show (a date typed by hand passes through days never meant). */
function CustomDays({ range, today, onPick }: { range: DayRange; today: string; onPick: (r: DayRange) => void }) {
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const id = useId();
  const usable = isUsableRange({ from, to }, today);
  const problem = isBackwards(from, to)
    ? t('The first day must be on or before the last.')
    : isWholeDate(to) && to > today
      ? t('The last day can’t be after today.')
      : isWholeDate(from) && isWholeDate(to) && rangeDays({ from, to }) > MAX_RANGE_DAYS
        ? t('Choose a year at most.')
        : null;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (usable) onPick({ from, to });
      }}
    >
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">{t('From')}<input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} aria-describedby={problem ? id : undefined} className={fieldClass(!!problem, 'w-40')} /></label>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">{t('To')}<input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} aria-describedby={problem ? id : undefined} className={fieldClass(!!problem, 'w-40')} /></label>
      <Button type="submit" variant="secondary" size="sm" className={TOUCH_TALL} disabled={!usable || (from === range.from && to === range.to)}>{t('Show these days')}</Button>
      {problem ? <p id={id} role="alert" className="basis-full text-xs text-danger">{problem}</p> : null}
    </form>
  );
}

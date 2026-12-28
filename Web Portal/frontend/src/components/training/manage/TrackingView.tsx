import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { TRACK_SORT, type RemindTarget, type TrackQuery, type TrackRow, type TrackSort, type TrackStatus } from '../../../api/training';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { ApiError } from '../../../lib/api-client';
import { OVERDUE_CLASS, STATUS_CLASS } from '../../../lib/colour-classes';
import { plural, t } from '../../../lib/i18n';
import { useCompanyTimeZone } from '../../../lib/useCompanyTimeZone';
import { useMediaQuery } from '../../../lib/useMediaQuery';
import { StatTile } from '../../StatTile';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { fieldClass } from '../../ui/Field';
import { LoadError } from '../../ui/LoadError';
import { FilterField, NAME_COL, Notice, ScrollRegion, SectionCard, dayWords, instantWords, pct } from './manage-ui';
import { manageKeys, tc } from './manage-queries';
import { RemindDialog } from './RemindDialog';
import { TrackPersonDialog } from './TrackPersonDialog';
import { AGAIN_LABELS, SCOPE_LABELS, SKIP_ROW, SORT_LABELS, TRACK_FILTER_LABELS, TRACK_STATUS_LABELS, TRACK_STATUS_CLASS } from './tracking-words';

const CARDS_QUERY = '(max-width: 47.9375em)';
/** The open page follows the lessons people finish. */
const REFRESH_MS = 30_000;
/** Most rows one reminder may name one by one (the server's limit). */
const MAX_TICKED = 2000;
const CHECKBOX = 'h-4 w-4 flex-none accent-[rgb(var(--c-brand))] disabled:opacity-40';

/** A badge in the shared status colours. */
const CHIP = 'inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide';

export interface TrackView {
  q: string;
  sort: TrackSort;
  dir: 'asc' | 'desc';
}
export const rowKey = (r: Pick<TrackRow, 'userId' | 'courseId'>) => `${r.userId} ${r.courseId}`;

export function DueWords({ row }: { row: TrackRow }) {
  if (!row.dueDay) return <span className="text-ink-2">—</span>;
  if (!row.overdue) return <span className="whitespace-nowrap">{dayWords(row.dueDay)}</span>;
  return (
    <span>
      <span className="whitespace-nowrap">{dayWords(row.dueDay)}</span>
      <span className={`block whitespace-nowrap text-xs font-medium ${OVERDUE_CLASS.text}`}>{plural(row.daysLate, { one: '{count} day late', other: '{count} days late' })}</span>
    </span>
  );
}

export function StatusWords({ row }: { row: TrackRow }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className={`${CHIP} ${TRACK_STATUS_CLASS[row.status]}`}>{TRACK_STATUS_LABELS[row.status]}</span>
      {row.overdue ? <span className={`${CHIP} ${OVERDUE_CLASS.chip}`}>{t('Overdue')}</span> : null}
      {row.again ? <span className="basis-full text-xs text-ink-2">{AGAIN_LABELS[row.again]}</span> : null}
    </span>
  );
}

export function ProgressWords({ row }: { row: TrackRow }) {
  return (
    <span className="block min-w-[7rem]">
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ground">
          <span className={`block h-full rounded-full ${row.status === 'COMPLETED' ? STATUS_CLASS.DONE.dot : 'bg-brand'}`} style={{ width: `${row.progressPct}%` }} />
        </span>
        <span className="flex-none text-sm font-semibold tabular-nums text-ink">{pct(row.progressPct)}</span>
      </span>
      <span className="block text-xs text-ink-2">{t('{done} done · {left} left', { done: row.lessonsDone.toLocaleString('en-US'), left: row.lessonsLeft.toLocaleString('en-US') })}</span>
    </span>
  );
}

function PersonFacts({ row }: { row: TrackRow }) {
  const facts = [row.companies.join(', '), row.department].filter(Boolean).join(' · ');
  return (
    <>
      {row.client || !row.active ? (
        <span className="mt-0.5 flex flex-wrap gap-1">
          {row.client ? <Badge tone="info">{t('Client')}</Badge> : null}
          {!row.active ? <Badge>{t('Account turned off')}</Badge> : null}
        </span>
      ) : null}
      {facts ? <span dir="auto" className="block text-xs font-normal text-ink-2 [overflow-wrap:anywhere]">{facts}</span> : null}
    </>
  );
}

const LINK = 'rounded text-start font-semibold text-ink underline-offset-2 hover:text-brand hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [overflow-wrap:anywhere] touch-wide:!min-h-11';

/**
 * Learning Hub tracking (28 Dec 2026): every person × course this reader's reports cover, with where each one is —
 * status, progress, lessons left, due day, last activity and last reminder. The tiles are filters; a person opens
 * their courses; a course filters the list. Administrators and Training managers tick people and remind them.
 */
export function TrackingView({ filters, view, onView, onStatus, onCourse, readOnly }: { filters: Omit<TrackQuery, 'q' | 'sort' | 'dir' | 'page'>; view: TrackView; onView: (v: TrackView) => void; onStatus: (s: TrackStatus | '') => void; onCourse: (courseId: string) => void; readOnly: boolean }) {
  const ids = { search: useId(), sort: useId(), list: useId() };
  const timeZone = useCompanyTimeZone();
  const cards = useMediaQuery(CARDS_QUERY);
  const search = useDebouncedValue(view.q.trim(), 300);
  const [page, setPage] = useState(1);
  const [ticked, setTicked] = useState<Map<string, { userId: string; courseId: string }>>(new Map());
  const [everyone, setEveryone] = useState(false);
  const [remind, setRemind] = useState<RemindTarget | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const listed: TrackQuery = { ...filters, ...(search ? { q: search } : {}) };
  const which = JSON.stringify(listed);
  // Another list: from its first page, with nobody ticked.
  useEffect(() => {
    setPage(1);
    setTicked(new Map());
    setEveryone(false);
  }, [which]);
  useEffect(() => setPage(1), [view.sort, view.dir]);
  const query: TrackQuery = { ...listed, sort: view.sort, dir: view.dir, page };
  const q = useQuery({ queryKey: manageKeys.tracking(query), queryFn: () => tc().tracking(query), placeholderData: keepPreviousData, refetchInterval: REFRESH_MS, refetchOnWindowFocus: 'always' });
  const d = q.data;
  const canRemind = !readOnly && !!d?.canRemind;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  const open = useMemo(() => (d?.rows ?? []).filter((r) => !r.skip), [d]);
  const allOpenTicked = open.length > 0 && open.every((r) => ticked.has(rowKey(r)));

  const one = (r: TrackRow) => ({ userId: r.userId, courseId: r.courseId });
  function tick(rows: TrackRow[], on: boolean) {
    const next = new Map(ticked);
    for (const r of rows) {
      if (!on) next.delete(rowKey(r));
      else if (next.size < MAX_TICKED) next.set(rowKey(r), one(r));
    }
    setTicked(next);
  }
  function clearTicks() {
    setTicked(new Map());
    setEveryone(false);
  }
  function turn(to: number) {
    setPage(to);
    top.current?.scrollIntoView?.({ block: 'start' });
  }
  const sortBy = (sort: TrackSort) => onView({ ...view, sort, dir: view.sort === sort && view.dir === 'asc' ? 'desc' : 'asc' });
  const lastReminded = (r: TrackRow) =>
    r.lastReminded ? (
      <span>
        <span className="whitespace-nowrap">{instantWords(r.lastReminded.at, timeZone)}</span>
        <span className="block text-xs text-ink-2">{r.lastReminded.automatic ? t('Automatic') : t('By hand')}</span>
      </span>
    ) : (
      <span className="text-ink-2">{t('Never')}</span>
    );
  const box = (r: TrackRow) => (
    <input
      type="checkbox"
      checked={everyone ? !r.skip : ticked.has(rowKey(r))}
      disabled={!!r.skip || everyone}
      onChange={(e) => tick([r], e.target.checked)}
      aria-label={t('Choose {name}, {course}', { name: r.name, course: r.courseTitle })}
      className={CHECKBOX}
    />
  );
  const remindCell = (r: TrackRow) =>
    r.skip ? (
      r.skip === 'completed' ? null : <span className="text-xs text-ink-2">{SKIP_ROW[r.skip]}</span>
    ) : (
      <Button variant="secondary" size="sm" aria-label={t('Send a reminder to {name} about {course}', { name: r.name, course: r.courseTitle })} onClick={() => setRemind({ rows: [one(r)] })} className="touch-wide:!min-h-11">
        {t('Remind')}
      </Button>
    );
  const personButton = (r: TrackRow) => (
    <button type="button" dir="auto" onClick={() => setPerson(r.userId)} aria-label={t('{name}: all courses', { name: r.name })} className={LINK}>
      {r.name}
    </button>
  );
  const courseButton = (r: TrackRow) => (
    <>
      <button type="button" dir="auto" onClick={() => onCourse(r.courseId)} disabled={filters.courseId === r.courseId} aria-label={t('{course}: everyone who has it', { course: r.courseTitle })} className={`${LINK} !font-medium disabled:no-underline disabled:hover:text-ink`}>
        {r.courseTitle}
      </button>
      <span className="block text-xs text-ink-2">{!r.assigned ? t('Started it themselves') : r.mandatory ? t('Mandatory') : t('Optional')}</span>
    </>
  );
  const head = (key: TrackSort, label: string, className = '') => (
    <th key={key} scope="col" aria-sort={view.sort === key ? (view.dir === 'asc' ? 'ascending' : 'descending') : undefined} className={`px-2 py-1 text-start font-semibold ${className}`}>
      <button type="button" onClick={() => sortBy(key)} className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded uppercase tracking-wide hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand touch-wide:!min-h-11">
        {label}
        <span aria-hidden="true" className={view.sort === key ? 'text-brand' : 'opacity-40'}>{view.sort === key ? (view.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  );

  // Access taken away: what was shown goes too.
  const refused = q.error instanceof ApiError && q.error.status === 403;
  if (q.isError && (!d || refused)) return <LoadError what={t('the list')} onRetry={() => void q.refetch()} />;
  if (!d) return <div className="skeleton h-72 rounded-2xl" role="status" aria-label={t('Loading the list')} />;
  const tile = (status: TrackStatus, value: number, tone: 'brand' | 'info' | 'done' | 'overdue' | 'soon', hint?: string) => {
    const on = filters.status === status;
    const label = TRACK_FILTER_LABELS[status];
    return (
      <StatTile
        label={label}
        value={value}
        tone={tone}
        hint={hint}
        pressed={on}
        actionLabel={t('{label}: {count}', { label, count: value.toLocaleString('en-US') })}
        onClick={() => onStatus(on ? '' : status)}
      />
    );
  };
  const chosen = everyone ? d.total : ticked.size;
  return (
    <>
      {q.isError ? <Notice>{t('Couldn’t update the list. It shows what was loaded before.')}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-ink-2">{t('Showing')}</span>
        <Badge tone="brand">{SCOPE_LABELS[d.scope]}</Badge>
      </div>
      <div role="group" aria-label={t('Totals')} className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tile('assigned', d.totals.assigned, 'brand', d.totals.selfStarted ? plural(d.totals.selfStarted, { one: '{count} more started it themselves', other: '{count} more started it themselves' }) : undefined)}
        {tile('not_started', d.totals.notStarted, 'soon')}
        {tile('in_progress', d.totals.inProgress, 'info')}
        {tile('completed', d.totals.completed, 'done')}
        {tile('overdue', d.totals.overdue, 'overdue')}
        <StatTile label={t('Completion rate')} value={pct(d.totals.completionRate)} hint={plural(d.totals.people, { one: '{count} person', other: '{count} people' })} />
      </div>

      <div ref={top} className="min-w-0 scroll-mt-20">
        <SectionCard id={ids.list} title={t('People and courses')} actions={<span className="text-xs text-ink-2">{t('Updates every 30 seconds')}</span>}>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <FilterField label={t('Search by name or course')} htmlFor={ids.search} className="min-w-[12rem] flex-1 sm:max-w-sm">
              <input id={ids.search} type="search" value={view.q} maxLength={100} onChange={(e) => onView({ ...view, q: e.target.value })} className={fieldClass(false, 'w-full')} />
            </FilterField>
            <FilterField label={t('Sort by')} htmlFor={ids.sort} className="min-w-[12rem] flex-1 sm:max-w-[16rem]">
              <select id={ids.sort} value={view.sort} onChange={(e) => onView({ ...view, sort: e.target.value as TrackSort, dir: 'asc' })} className={fieldClass(false, 'w-full')}>
                {TRACK_SORT.map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
              </select>
            </FilterField>
            <p role="status" className="py-2 text-sm text-ink-2">{plural(d.total, { one: '{count} row', other: '{count} rows' })}</p>
          </div>

          {canRemind && d.total > 0 ? (
            <div role="group" aria-label={t('Reminders')} className="sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-ground px-3 py-2">
              <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium text-ink touch-wide:!min-h-11">
                <input type="checkbox" className={CHECKBOX} checked={everyone || allOpenTicked} disabled={everyone || open.length === 0} onChange={(e) => tick(open, e.target.checked)} />
                {t('Choose this page')}
              </label>
              {everyone ? (
                <span role="status" className="text-sm text-ink">{t('Everyone in this list is chosen, on every page.')}</span>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => { setTicked(new Map()); setEveryone(true); }} className="touch-wide:!min-h-11">
                  {plural(d.total, { one: 'Choose the whole list ({count} row)', other: 'Choose the whole list ({count} rows)' })}
                </Button>
              )}
              <span className="ms-auto flex flex-wrap items-center gap-2">
                {chosen ? (
                  <Button variant="ghost" size="sm" onClick={clearTicks} className="touch-wide:!min-h-11">{t('Clear choice')}</Button>
                ) : null}
                <Button size="sm" disabled={!chosen} onClick={() => setRemind(everyone ? { filter: listed } : { rows: [...ticked.values()] })} className="touch-wide:!min-h-11">
                  {everyone ? t('Send reminder') : ticked.size ? t('Send reminder ({count})', { count: ticked.size }) : t('Send reminder')}
                </Button>
              </span>
            </div>
          ) : null}

          {d.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-2">{t('Nobody matches these filters.')}</p>
          ) : cards ? (
            <ul aria-labelledby={ids.list} className="flex flex-col gap-2">
              {d.rows.map((r) => (
                <li key={rowKey(r)} className="rounded-xl border border-line p-3">
                  <div className="flex items-start gap-3">
                    {canRemind ? <span className="grid h-6 place-items-center">{box(r)}</span> : null}
                    <div className="min-w-0 flex-1">
                      {personButton(r)}
                      <PersonFacts row={r} />
                      <div className="mt-2 text-sm">{courseButton(r)}</div>
                    </div>
                  </div>
                  <div className="mt-2"><StatusWords row={r} /></div>
                  <div className="mt-2"><ProgressWords row={r} /></div>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-sm text-ink">
                    <div><dt className="text-xs text-ink-2">{t('Due date')}</dt><dd><DueWords row={r} /></dd></div>
                    <div><dt className="text-xs text-ink-2">{t('Last activity')}</dt><dd>{r.lastActivityAt ? instantWords(r.lastActivityAt, timeZone) : '—'}</dd></div>
                    <div><dt className="text-xs text-ink-2">{t('Last reminded')}</dt><dd>{lastReminded(r)}</dd></div>
                  </dl>
                  {canRemind && r.skip !== 'completed' ? <div className="mt-3">{remindCell(r)}</div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <ScrollRegion label={t('People and courses table')}>
              <table aria-labelledby={ids.list} className="w-full min-w-[62rem] text-sm">
                <thead>
                  <tr className="border-b border-line text-start text-xs text-ink-2">
                    {canRemind ? <th scope="col" className="w-8 py-1 text-start"><span className="sr-only">{t('Choose')}</span></th> : null}
                    {head('name', t('Person'), NAME_COL)}
                    {head('course', t('Course'), NAME_COL)}
                    {head('status', t('Status'))}
                    {head('progress', t('Progress'))}
                    {head('due', t('Due date'))}
                    {head('lastActivity', t('Last activity'))}
                    {head('lastReminded', t('Last reminded'))}
                    {canRemind ? <th scope="col" className="px-2 py-1"><span className="sr-only">{t('Remind')}</span></th> : null}
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={rowKey(r)} className="border-b border-line align-top last:border-0">
                      {canRemind ? <td className="py-2.5 pe-2">{box(r)}</td> : null}
                      <th scope="row" className="px-2 py-2 text-start font-normal">{personButton(r)}<PersonFacts row={r} /></th>
                      <td className="px-2 py-2">{courseButton(r)}</td>
                      <td className="px-2 py-2"><StatusWords row={r} /></td>
                      <td className="px-2 py-2"><ProgressWords row={r} /></td>
                      <td className="px-2 py-2 text-ink"><DueWords row={r} /></td>
                      <td className="whitespace-nowrap px-2 py-2 text-ink">{r.lastActivityAt ? instantWords(r.lastActivityAt, timeZone) : '—'}</td>
                      <td className="px-2 py-2 text-ink">{lastReminded(r)}</td>
                      {canRemind ? <td className="px-2 py-1.5 text-end">{remindCell(r)}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}

          {pages > 1 ? (
            <nav aria-label={t('Pages of the list')} className="mt-3 flex flex-wrap items-center justify-center gap-3">
              <Button variant="secondary" size="sm" disabled={d.page <= 1} onClick={() => turn(d.page - 1)} className="touch-wide:!min-h-11">{t('Previous')}</Button>
              <span className="text-sm text-ink-2">{t('Page {page} of {pages}', { page: d.page, pages })}</span>
              <Button variant="secondary" size="sm" disabled={d.page >= pages} onClick={() => turn(d.page + 1)} className="touch-wide:!min-h-11">{t('Next')}</Button>
            </nav>
          ) : null}
        </SectionCard>
      </div>

      {person ? (
        <TrackPersonDialog
          userId={person}
          onClose={() => setPerson(null)}
          onRemind={(rows) => {
            setPerson(null);
            setRemind({ rows });
          }}
        />
      ) : null}
      {remind ? (
        <RemindDialog
          target={remind}
          onClose={(sent) => {
            setRemind(null);
            if (sent) clearTicks();
          }}
        />
      ) : null}
    </>
  );
}

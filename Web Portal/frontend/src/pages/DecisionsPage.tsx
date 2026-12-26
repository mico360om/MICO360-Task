import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { projectsApi } from '../api/projects';
import { decisionsApi, type DecisionQuery, type DecisionRow } from '../api/decisions';
import { DecidedByLine } from '../components/meeting/DecidedBy';
import { MeetingProject } from '../components/meeting/MeetingCard';
import { fill } from '../components/i18n/fill';
import { namedProjectOption, projectOption } from '../components/project-option';
import { RichNoteView } from '../components/rich-text/RichNoteView';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { plural, t } from '../lib/i18n';
import { fmtDate } from '../lib/i18n/format';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { SEARCH_WIDTH, WIDE_CARD_GRID } from '../lib/wide-row';

/**
 * Decisions list (27 Dec 2026): what was decided, in every meeting the person can open in full — newest meeting
 * first, with search and filters by project, person and the meeting's day (kept in the address).
 */
const api = decisionsApi(apiClient);
const FILTERS = ['q', 'project', 'person', 'from', 'to'] as const;
type Filter = (typeof FILTERS)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function DecisionCard({ d, timeZone }: { d: DecisionRow; timeZone: string }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-surface p-3 shadow-soft sm:p-4">
      {d.bodyFormat === 'RICH' ? (
        <RichNoteView html={d.body} className="text-sm text-ink [overflow-wrap:anywhere]" />
      ) : (
        <p dir="auto" className="whitespace-pre-wrap text-start text-sm text-ink [overflow-wrap:anywhere]">{d.body}</p>
      )}
      <div className="mt-auto flex min-w-0 flex-col gap-1 border-t border-line pt-2 text-xs text-ink-2">
        {d.decidedBy.length ? (
          <DecidedByLine people={d.decidedBy} />
        ) : (
          <p className="[overflow-wrap:anywhere]">{fill(t('Written by {name}'), { name: <bdi className="font-medium text-ink">{d.writtenBy.name || t('Someone')}</bdi> })}</p>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Link
            to={`/meetings/${d.meeting.id}#note-${d.id}`}
            className="inline-flex min-h-6 min-w-0 max-w-full items-center rounded font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:min-h-11"
          >
            <bdi className="min-w-0 [overflow-wrap:anywhere]">{d.meeting.title}</bdi>
          </Link>
          <time dateTime={d.meeting.startAt} className="whitespace-nowrap">{fmtDate(d.meeting.startAt, { day: 'numeric', month: 'short', year: 'numeric', timeZone })}</time>
          {d.meeting.status === 'DRAFT' ? <Badge tone="neutral">{t('Draft')}</Badge> : null}
          <MeetingProject project={d.project} />
        </div>
      </div>
    </li>
  );
}

export function DecisionsPage() {
  const timeZone = useCompanyTimeZone();
  const [params, setParams] = useSearchParams();
  const value = (k: Filter) => params.get(k) ?? '';
  const set = (changes: Partial<Record<Filter, string>>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  const q = value('q');
  const project = value('project');
  const person = value('person');
  const from = DAY.test(value('from')) ? value('from') : '';
  const to = DAY.test(value('to')) ? value('to') : '';

  // What is typed goes to the address a moment later; an address changed elsewhere (Back, Clear) comes to the box.
  const [text, setText] = useState(q);
  const [sent, setSent] = useState(q);
  if (q !== sent) {
    setSent(q);
    setText(q);
  }
  useEffect(() => {
    const typed = text.trim();
    if (typed === q) return;
    const timer = setTimeout(() => {
      setSent(typed);
      set({ q: typed });
    }, 250);
    return () => clearTimeout(timer);
  });

  const query: DecisionQuery = { ...(q ? { q } : {}), ...(project ? { projectId: project } : {}), ...(person ? { person } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const listQ = useInfiniteQuery({
    queryKey: ['decisions', 'list', query],
    queryFn: ({ pageParam }) => api.list({ ...query, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const peopleQ = useQuery({ queryKey: ['decisions', 'people', project], queryFn: () => api.people(project || undefined) });
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });

  const items = listQ.data?.pages.flatMap((p) => p.items) ?? [];
  const total = listQ.data?.pages[0]?.total ?? null;
  const filtered = FILTERS.some((k) => value(k));

  const projectOptions = useMemo(() => {
    const list = (Array.isArray(projectsQ.data) ? projectsQ.data : []).slice().sort((a, b) => a.name.localeCompare(b.name, 'en'));
    return [{ value: '', label: t('All projects') }, { value: 'none', label: t('No project') }, ...list.map(projectOption)];
  }, [projectsQ.data]);
  // A project opened from its own page that isn't on the list (another company picked, say) keeps its name.
  const shownProject = items.find((d) => d.project?.id === project)?.project;
  const projects = project && !projectOptions.some((o) => o.value === project) ? [...projectOptions, namedProjectOption(project, shownProject?.name ?? t('This project'), shownProject ? [shownProject] : null)] : projectOptions;
  const listed = Array.isArray(peopleQ.data) ? peopleQ.data : [];
  const people = [
    { value: '', label: t('Anyone') },
    ...listed.map((p) => ({ value: p.key, label: p.name, ...(p.guest ? { hint: t('Guest') } : {}) })),
    ...(person && !listed.some((p) => p.key === person) ? [{ value: person, label: person.startsWith('g:') ? person.slice(2) : t('Someone') }] : []),
  ];

  return (
    <div data-decisions-page className="flex w-full flex-col">
      <PageHeader eyebrow={t('Meetings')} title={t('Decisions')} subtitle={t('What was decided in the meetings you can open, newest meeting first.')} />

      <div role="search" aria-label={t('Find decisions')} className="mb-4 flex flex-wrap items-end gap-2 lg:gap-3">
        <input
          type="search"
          aria-label={t('Search decisions')}
          data-page-search
          dir="auto"
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('Search the words of a decision')}
          className={`${fieldClass(false)} ${SEARCH_WIDTH}`}
        />
        <div className="w-full min-w-0 sm:w-56">
          <SearchableSelect ariaLabel={t('Project')} options={projects} value={project} onChange={(v) => set({ project: v, person: '' })} />
        </div>
        <div className="w-full min-w-0 sm:w-56">
          <SearchableSelect ariaLabel={t('Decided or written by')} options={people} value={person} onChange={(v) => set({ person: v })} />
        </div>
        <div className="flex w-full min-w-0 gap-2 sm:w-auto lg:gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-ink-2">
            {t('Meeting from')}
            <input type="date" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value })} className={fieldClass(false)} />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-ink-2">
            {t('Meeting to')}
            <input type="date" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value })} className={fieldClass(false)} />
          </label>
        </div>
        {filtered ? (
          <button type="button" onClick={() => set({ q: '', project: '', person: '', from: '', to: '' })} className="min-h-10 rounded-lg px-2 text-sm font-semibold text-brand hover:underline touch-wide:min-h-11">
            {t('Clear filters')}
          </button>
        ) : null}
      </div>

      <p role="status" className="mb-2 min-h-5 text-sm text-ink-2">
        {total ? plural(total, { one: '{count} decision', other: '{count} decisions' }) : ''}
      </p>

      {listQ.isError && !items.length ? (
        <LoadError what={t('the decisions')} onRetry={() => void listQ.refetch()} />
      ) : listQ.isPending ? (
        <div className={WIDE_CARD_GRID} role="status" aria-label={t('Loading decisions')}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState title={t('No decisions match')} description={t('Try other words, or clear the filters.')} />
        ) : (
          <EmptyState title={t('No decisions yet')} description={t('Notes marked “Decision” in a meeting are listed here.')} />
        )
      ) : (
        <>
          <ul aria-label={t('Decisions')} className={WIDE_CARD_GRID}>
            {items.map((d) => (
              <DecisionCard key={d.id} d={d} timeZone={timeZone} />
            ))}
          </ul>
          {listQ.isFetchNextPageError ? <LoadError what={t('more decisions')} onRetry={() => void listQ.fetchNextPage()} className="mt-3 text-center" /> : null}
          {listQ.hasNextPage && !listQ.isFetchNextPageError ? (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => void listQ.fetchNextPage()}
                disabled={listQ.isFetchingNextPage}
                className="h-9 rounded-lg border border-line px-3 text-xs font-semibold text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11"
              >
                {listQ.isFetchingNextPage ? t('Loading…') : t('Load more')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

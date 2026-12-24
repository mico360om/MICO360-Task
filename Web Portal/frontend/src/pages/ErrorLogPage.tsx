import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { Toggle } from '../components/ui/Toggle';
import { apiClient } from '../api/client';
import { errorLogApi, PartialDeleteError, type ErrorGroup, type ErrorKindFilter, type ErrorLogPage as ErrorLogPageData, type ErrorOccurrence, type ErrorRange } from '../api/error-log';
import { intlLocale } from '../lib/i18n/format';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { TOUCH_SQUARE, TOUCH_TALL } from '../lib/touch';
import { TrashIcon } from '../components/chat/icons';
import { ErrorLogExport } from '../components/admin/ErrorLogExport';
import { DatabaseCheckLine } from '../components/admin/DatabaseCheckLine';
import { KIND_FILTERS, KIND_WORDS, RANGES, browserText, databaseText, detailText, interactionWords, isNewSince, lastTimeText, groupNote, partsText, peopleText, personText, placeText, slowTimingText, timesText, topFrameText, triesText } from '../components/admin/error-log-words';
import { currentLang, plural, t as tx } from '../lib/i18n';
import { dateTimeTextL, relativeTimeL } from '../lib/i18n/day-words-l10n';

const segment = (active: boolean) =>
  `rounded-lg px-3 py-1 text-sm font-medium transition-colors ${TOUCH_SQUARE} ${active ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:bg-ground hover:text-ink'}`;
const chip = (active: boolean) =>
  `inline-flex flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors ${TOUCH_TALL} ${active ? 'bg-brand text-white shadow-brand' : 'border border-line text-ink-2 hover:bg-ground'}`;

/** The search box asks the server once typing pauses. */
function useSettled(value: string, ms = 300): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * System Settings → Error log (1.22.4, administrators only): what went wrong in people's browsers —
 * errors, requests blocked on the way, files and scripts that were blocked, slow pages — and on the
 * server (failed requests, background jobs). The same error is one row with a count; opening a row
 * shows the site's own file:line and the latest occurrences; "Mark as fixed" hides it until it
 * happens again in a newer version. Kept 30 days.
 */
export function ErrorLogPage() {
  const timeZone = useCompanyTimeZone();
  const qc = useQueryClient();
  const api = errorLogApi(apiClient);
  const [kind, setKind] = useState<ErrorKindFilter>('all');
  const [range, setRange] = useState<ErrorRange>('7d');
  const [search, setSearch] = useState('');
  const [showFixed, setShowFixed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useSettled(search);

  // The previous visit, asked once when the page opens (the server keeps this one as the next "previous").
  const visitQ = useQuery({ queryKey: ['error-log', 'visit'], queryFn: () => api.visit(), staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const previousVisit = visitQ.data ?? null;

  const listQ = useInfiniteQuery({
    queryKey: ['error-log', 'list', { kind, range, q, status: showFixed ? 'fixed' : 'open' }],
    queryFn: ({ pageParam }) => api.list({ kind, range, q, status: showFixed ? 'fixed' : 'open', before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const groups = useMemo(() => {
    const seen = new Set<string>();
    return (listQ.data?.pages ?? []).flatMap((p) => p.groups).filter((g) => (seen.has(g.id) ? false : (seen.add(g.id), true)));
  }, [listQ.data]);
  const counts = listQ.data?.pages[0]?.counts;
  // 1.23.1: the server's database self-check (null until it ran; absent from an older server).
  const databaseCheck = listQ.data?.pages[0]?.databaseCheck ?? null;
  // 1.23.2 "Check again": the check runs now; its result replaces the line in every list already loaded.
  const checkAgain = useMutation({
    mutationFn: () => api.checkDatabase(),
    onSuccess: (fresh) =>
      qc.setQueriesData<InfiniteData<ErrorLogPageData>>({ queryKey: ['error-log', 'list'] }, (old) =>
        old ? { ...old, pages: old.pages.map((p, i) => (i === 0 ? { ...p, databaseCheck: fresh } : p)) } : old,
      ),
  });
  // Delete: ticked rows (only ones still shown count), and the question being asked (one row, or all ticked).
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<{ rows: ErrorGroup[]; bulk: boolean } | null>(null);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const picked = useMemo(() => groups.filter((g) => ticked.has(g.id)), [groups, ticked]);
  const allRef = useRef<HTMLInputElement>(null);
  const allTicked = groups.length > 0 && picked.length === groups.length;
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = picked.length > 0 && !allTicked;
  }, [picked.length, allTicked]);
  const remove = useMutation({
    mutationFn: (rows: ErrorGroup[]) => (rows.length === 1 ? api.deleteOne(rows[0]!.id).then((n) => n) : api.deleteMany(rows.map((r) => r.id))),
    onSuccess: (_n, rows) => {
      setAsking(null);
      setDeleteProblem(null);
      setTicked(new Set());
      setOpenId(null);
      for (const r of rows) qc.removeQueries({ queryKey: ['error-log', 'detail', r.id] });
      void qc.invalidateQueries({ queryKey: ['error-log', 'list'] });
    },
    onError: (err, rows) => {
      if (err instanceof PartialDeleteError) {
        // Part of it went through: the list shows what is left.
        setDeleteProblem(tx('Deleted {deleted} of {total}. Couldn’t delete the rest. Please try again.', { deleted: err.deleted, total: rows.length }));
        void qc.invalidateQueries({ queryKey: ['error-log', 'list'] });
      } else setDeleteProblem(tx('Couldn’t delete. Please try again.'));
    },
  });
  // A selection never carries across a change of filter, time range, search or the fixed/open switch.
  useEffect(() => {
    setTicked(new Set());
  }, [kind, range, search, showFixed]);
  const toggleTick = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const newCount = groups.filter((g) => isNewSince(g, previousVisit)).length;
  const filtered = kind !== 'all' || q.trim() !== '' || range !== '7d';

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{tx('System Settings')}</Link>}
        title={tx('Error Log')}
        subtitle={tx('What went wrong in people’s browsers and on the server — kept 30 days.')}
        actions={<ErrorLogExport shown={{ kind, range, q: search, status: showFixed ? 'fixed' : 'open' }} />}
      />

      {databaseCheck ? (
        <DatabaseCheckLine
          check={databaseCheck}
          onCheckAgain={() => {
            if (!checkAgain.isPending) checkAgain.mutate();
          }}
          checking={checkAgain.isPending}
          checkFailed={checkAgain.isError}
        />
      ) : null}

      <div className="card mb-4 flex flex-col gap-3 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={tx('When')} className="inline-flex gap-0.5 rounded-xl border border-line bg-surface p-0.5">
            {RANGES.map((r) => (
              <button key={r.key} type="button" aria-pressed={range === r.key} onClick={() => setRange(r.key)} className={segment(range === r.key)}>
                {tx(r.label)}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <Toggle on={showFixed} onChange={() => setShowFixed((v) => !v)} label={tx('Show the ones marked fixed')} />
            <span aria-hidden="true">{tx('Marked fixed')}</span>
          </label>
        </div>
        {/* One line that scrolls sideways on a phone; wrapped from sm up. */}
        <div role="group" aria-label={tx('Kinds')} className="-my-1 flex gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden">
          {KIND_FILTERS.map((f) => {
            const n = counts?.[f.key] ?? 0;
            return (
              <button key={f.key} type="button" title={tx(f.hint)} aria-pressed={kind === f.key} aria-label={tx('{label}, {count}', { label: tx(f.label), count: n })} onClick={() => setKind(f.key)} className={chip(kind === f.key)}>
                <span>{tx(f.label)}</span>
                <span aria-hidden="true" className={`min-w-[1.25rem] rounded-full px-1.5 text-center text-[11px] font-semibold tabular-nums ${kind === f.key ? 'bg-black/20 text-white' : 'bg-ground text-ink-2'}`}>
                  {n > 999 ? '999+' : n}
                </span>
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={100}
          placeholder={tx('Search messages, files, pages and jobs')}
          aria-label={tx('Search the error log')}
          className={`w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand ${TOUCH_TALL}`}
        />
      </div>

      {previousVisit && newCount > 0 && !showFixed ? (
        <p role="status" className="mb-3 text-sm text-ink-2">
          <NewSince text={tx('{new} since your last visit on {when}.', { when: dateTimeTextL(previousVisit, timeZone) })} count={tx('{count} new', { count: newCount })} />
        </p>
      ) : null}

      {picked.length > 0 ? (
        <div role="status" aria-label={tx('Selected errors')} className="card mb-3 flex flex-wrap items-center gap-3 px-4 py-2">
          <span className="text-sm font-medium text-ink">{plural(picked.length, { other: '{count} selected' })}</span>
          <Button variant="danger" size="sm" className={TOUCH_TALL} onClick={() => { setDeleteProblem(null); setAsking({ rows: picked, bulk: true }); }}>
            {tx('Delete')}</Button>
          <Button variant="secondary" size="sm" className={TOUCH_TALL} onClick={() => setTicked(new Set())}>
            {tx('Cancel')}</Button>
        </div>
      ) : null}

      <div className="card overflow-hidden">
        {groups.length > 0 ? (
          <label className={`flex items-center gap-3 border-b border-line bg-ground/40 px-4 py-2 text-xs font-medium text-ink-2 ${TOUCH_TALL}`}>
            <input
              ref={allRef}
              type="checkbox"
              checked={allTicked}
              onChange={() => setTicked(allTicked ? new Set() : new Set(groups.map((g) => g.id)))}
              className="h-4 w-4 flex-none accent-[rgb(var(--c-brand))]"
              aria-label={tx('Select all shown')}
            />
            <span aria-hidden="true">{tx('Select all shown')}</span>
          </label>
        ) : null}
        {listQ.isLoading ? (
          <p className="p-4 text-ink-2">{tx('Loading…')}</p>
        ) : listQ.isError ? (
          <LoadError className="p-4" what={tx('the error log')} onRetry={() => void listQ.refetch()} />
        ) : groups.length === 0 ? (
          <EmptyState
            bare
            title={showFixed ? tx('Nothing marked fixed here') : filtered ? tx('Nothing matches') : tx('No errors — all quiet')}
            description={
              showFixed
                ? tx('Rows marked as fixed show here until they happen again in a newer version.')
                : filtered
                  ? tx('Try another kind, a longer time or other words.')
                  : tx('Errors in people’s browsers and on the server will show here.')
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {groups.map((g) => (
              <ErrorRow
                key={g.id}
                group={g}
                open={openId === g.id}
                isNew={isNewSince(g, previousVisit)}
                ticked={ticked.has(g.id)}
                onTick={() => toggleTick(g.id)}
                onDelete={() => { setDeleteProblem(null); setAsking({ rows: [g], bulk: false }); }}
                timeZone={timeZone}
                onToggle={() => setOpenId((id) => (id === g.id ? null : g.id))}
                onChanged={() => {
                  setOpenId(null);
                  void qc.invalidateQueries({ queryKey: ['error-log', 'list'] });
                  void qc.invalidateQueries({ queryKey: ['error-log', 'detail', g.id] });
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {asking ? (
        <ConfirmDialog
          title={
            asking.bulk
              ? asking.rows.length === 1
                ? tx('Delete 1 error and its occurrences? This can’t be undone.')
                : plural(asking.rows.length, { one: 'Delete {count} errors and their occurrences? This can’t be undone.', other: 'Delete {count} errors and their occurrences? This can’t be undone.' })
              : plural(asking.rows[0]!.count, { one: 'Delete this error and its {count} occurrence? This can’t be undone.', other: 'Delete this error and its {count} occurrences? This can’t be undone.' }, { count: asking.rows[0]!.count.toLocaleString(currentLang() === 'en' ? 'en-US' : intlLocale()) })
          }
          confirmLabel={tx('Delete')}
          keepLabel={tx('Cancel')}
          busy={remove.isPending}
          error={deleteProblem}
          onConfirm={() => remove.mutate(asking.rows)}
          onClose={() => setAsking(null)}
        >
          {asking.bulk ? null : <span dir="auto" className="break-words">{asking.rows[0]!.title}</span>}
        </ConfirmDialog>
      ) : null}

      {listQ.hasNextPage ? (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" size="sm" className={TOUCH_TALL} loading={listQ.isFetchingNextPage} onClick={() => void listQ.fetchNextPage()}>
            {tx('Show older ones')}</Button>
        </div>
      ) : null}
    </div>
  );
}

function ErrorRow({ group: g, open, isNew, ticked, onTick, onDelete, timeZone, onToggle, onChanged }: { group: ErrorGroup; open: boolean; isNew: boolean; ticked: boolean; onTick: () => void; onDelete: () => void; timeZone: string; onToggle: () => void; onChanged: () => void }) {
  const words = KIND_WORDS[g.kind] ?? KIND_WORDS.ERROR;
  const panelId = `error-row-${g.id}`;
  // 1.23.14: a page-show row says its times count only while the page is on screen. 1.34.2: a Network row and the
  // server-stuck row say what they mean (groupNote).
  const note = groupNote(g);
  return (
    <li>
      <div className="flex items-stretch">
      <label className={`flex flex-none cursor-pointer items-center ps-4 pe-1 ${TOUCH_SQUARE}`}>
        <input type="checkbox" checked={ticked} onChange={onTick} className="h-4 w-4 accent-[rgb(var(--c-brand))]" aria-label={tx('Select: {title}', { title: g.title })} />
      </label>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={`flex min-w-0 flex-1 flex-col gap-1.5 px-3 py-3 text-start transition-colors hover:bg-ground focus-visible:bg-ground ${TOUCH_TALL}`}
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone={words.tone}>{tx(words.label)}</Badge>
          {isNew ? <Badge tone="brand">{tx('New')}</Badge> : null}
          {g.reopenedAt && g.status === 'OPEN' ? <Badge tone="neutral">{tx('Back again')}</Badge> : null}
          <span className="ms-auto text-xs text-ink-3" title={dateTimeTextL(g.lastSeenAt, timeZone)}>
            {relativeTimeL(g.lastSeenAt)}
          </span>
        </span>
        <span dir="auto" className="line-clamp-2 break-words font-medium text-ink">{g.title}</span>
        {/* 1.23.3: a slow request — where the last time's wait went (the server, the database or the network). */}
        {g.timing ? <span className="break-words text-xs text-ink-2">{lastTimeText(g.timing, g.kind)}</span> : null}
        {note ? (
          <span role="note" className="break-words text-xs text-ink-3">
            {note}
          </span>
        ) : null}
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
          <span>{timesText(g.count)}</span>
          <span>{peopleText(g)}</span>
          {g.page ? <span dir="ltr" className="break-all font-mono text-[11px]">{g.page}</span> : null}
          {g.version ? <span>{tx('Version {version}', { version: g.version })}</span> : null}
          <span>{tx('First seen {when}', { when: dateTimeTextL(g.firstSeenAt, timeZone) })}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label={tx('Delete')}
        title={tx('Delete')}
        className={`flex flex-none items-center justify-center px-3 text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:bg-danger-soft focus-visible:text-danger ${TOUCH_SQUARE}`}
      >
        <TrashIcon size={18} />
      </button>
      </div>
      {open ? <ErrorDetails id={panelId} groupId={g.id} kind={g.kind} status={g.status} timeZone={timeZone} onChanged={onChanged} /> : null}
    </li>
  );
}

function ErrorDetails({ id, groupId, kind, status, timeZone, onChanged }: { id: string; groupId: string; kind: ErrorGroup['kind']; status: 'OPEN' | 'FIXED'; timeZone: string; onChanged: () => void }) {
  const api = errorLogApi(apiClient);
  const q = useQuery({ queryKey: ['error-log', 'detail', groupId], queryFn: () => api.detail(groupId) });
  const [problem, setProblem] = useState<string | null>(null);
  const fix = useMutation({
    mutationFn: () => (status === 'FIXED' ? api.notFixed(groupId) : api.markFixed(groupId)),
    onSuccess: () => {
      setProblem(null);
      onChanged();
    },
    onError: () => setProblem(tx('Couldn’t save that. Please try again.')),
  });
  const latest = q.data?.events[0];
  const frame = q.data ? topFrameText(q.data.group) : '';
  // A database error (1.22.5): what the database said the latest time it said something.
  const said = q.data?.events.find((e) => e.database)?.database ?? '';
  return (
    <div id={id} className="border-t border-line bg-ground/60 px-4 py-3">
      {q.isLoading ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : q.isError || !q.data ? (
        <LoadError what={tx('this error')} onRetry={() => void q.refetch()} />
      ) : (
        <div className="flex flex-col gap-3">
          {frame ? (
            <p className="text-sm text-ink-2">
              {tx('Where:')} <code dir="ltr" className="break-all rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-ink">{frame}</code>
            </p>
          ) : null}
          {said ? (
            <p role="note" aria-label={tx('What the database said (latest)')} className="text-sm text-ink-2">
              {tx('Database said:')} <code dir="ltr" className="break-all rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-ink">{said}</code>
            </p>
          ) : null}
          {latest?.stack ? (
            <div>
              <h3 className="eyebrow mb-1">{tx('Stack (latest)')}</h3>
              <pre className="max-h-64 overflow-auto whitespace-pre rounded-lg border border-line bg-surface p-2 font-mono text-[11px] leading-relaxed text-ink" tabIndex={0} aria-label={tx('Stack of the latest occurrence')}>
                {latest.stack}
              </pre>
            </div>
          ) : null}
          <div>
            <h3 className="eyebrow mb-1">{tx('Latest occurrences')}</h3>
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface">
              {q.data.events.map((e) => (
                <Occurrence key={e.id} e={e} timeZone={timeZone} />
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant={status === 'FIXED' ? 'secondary' : 'primary'} className={TOUCH_TALL} loading={fix.isPending} onClick={() => fix.mutate()}>
              {status === 'FIXED' ? tx('Not fixed') : tx('Mark as fixed')}
            </Button>
            <span className="text-xs text-ink-2">
              {kind === 'UPDATE'
                ? // 1.23.14: an update restart happens at every update — once marked, it stays down.
                  tx('Hidden once marked: later update restarts are still counted under “Marked fixed”.')
                : status === 'FIXED'
                  ? q.data.group.fixedInVersion
                    ? tx('Marked fixed in version {version}: it shows again if it happens in a newer version.', { version: q.data.group.fixedInVersion })
                    : tx('Marked fixed: it shows again if it happens in a newer version.')
                  : tx('It is hidden until it happens again in a newer version.')}
            </span>
            {problem ? (
              <span role="alert" className="text-sm text-danger">
                {problem}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** "3 new since your last visit on …": the count stands out; the sentence stays whole (Arabic word order). */
function NewSince({ text, count }: { text: string; count: string }) {
  const [before = '', after = ''] = text.split('{new}');
  return (
    <>
      {before}
      <span className="font-semibold text-brand">{count}</span>
      {after}
    </>
  );
}

function Occurrence({ e, timeZone }: { e: ErrorOccurrence; timeZone: string }) {
  const facts = [placeText(e), browserText(e), e.version ? tx('Version {version}', { version: e.version }) : '', e.screen ? tx('Window {size}', { size: e.screen.replace('x', '×') }) : '', e.count > 1 ? tx('{times} in one visit', { times: timesText(e.count) }) : '', detailText(e.detail), triesText(e)].filter(Boolean);
  return (
    <li className="flex flex-col gap-0.5 px-3 py-2 text-xs">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-ink">{dateTimeTextL(e.at, timeZone)}</span>
        <span dir="auto" className="text-ink-2">{personText(e)}</span>
      </span>
      {e.kind !== 'ERROR' && e.kind !== 'SERVER' ? <span dir="auto" className="break-words text-ink-2">{e.message}</span> : null}
      {e.timing ? <span className="break-words text-ink-2">{slowTimingText(e.timing, e.kind)}</span> : null}
      {/* 1.23.14: each part of the request's time, from the browser's own timing. */}
      {partsText(e.timing) ? <span className="break-words text-ink-3">{partsText(e.timing)}</span> : null}
      {/* 1.23.14: what a slow click or key press was on, in words. */}
      {interactionWords(e) ? <span className="break-words text-ink-2">{interactionWords(e)}</span> : e.resource ? <span className="break-all font-mono text-[11px] text-ink-3">{e.resource}</span> : null}
      {e.database ? <span className="break-all font-mono text-[11px] text-ink-3">{databaseText(e)}</span> : null}
      {e.ai ? <span className="break-all font-mono text-[11px] text-ink-3">{e.ai}</span> : null}
      <span className="break-words text-ink-3">{facts.join(' · ')}</span>
    </li>
  );
}

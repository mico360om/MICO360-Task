import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { projectsApi } from '../api/projects';
import { BOOKMARKS_KEY, NOTE_MAX, bookmarksApi, type BookmarkQuery, type BookmarkRow } from '../api/bookmarks';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { StatusPill } from '../components/ui/StatusPill';
import { BookmarkIcon } from '../components/bookmarks/TaskBookmarks';
import { failureMessage } from '../components/task-drawer/save-state';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { instantDayText } from '../lib/i18n/day-words-l10n';
import { msg, plural, t as tx } from '../lib/i18n';
import { fmtDate } from '../lib/i18n/format';
import { TaskKey } from '../components/TaskKey';
import { WIDE_CARD_GRID } from '../lib/wide-row';
import { fill } from '../components/i18n/fill';

/**
 * 1.25.0 Bookmarks: the person's own tasks and comments to come back to — search, filters (type, status,
 * project), sort, open (a comment opens the task at that comment), a private note, and Remove with Undo.
 */
const api = bookmarksApi(apiClient);
type TypeFilter = '' | 'task' | 'comment';
type StatusFilter = '' | 'open' | 'done';

const dayText = (iso: string) => fmtDate(iso, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg border border-line bg-surface p-0.5 text-xs">
      {options.map((o) => (
        <label
          key={o.value || 'all'}
          className={`flex min-h-8 cursor-pointer items-center rounded-md px-2.5 font-medium transition-colors focus-within:ring-2 focus-within:ring-brand/40 touch-wide:min-h-11 ${value === o.value ? 'bg-brand-gradient text-white' : 'text-ink-2 hover:text-ink'}`}
        >
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
          {tx(o.label)}
        </label>
      ))}
    </div>
  );
}

function NoteEditor({ initial, onSave, onCancel }: { initial: string; onSave: (note: string | null) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="mt-2 flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setProblem(null);
        try {
          await onSave(text.trim() || null);
        } catch (err) {
          setProblem(failureMessage(err, tx('Couldn’t save the note. Please try again.')));
        } finally {
          setSaving(false);
        }
      }}
    >
      <textarea
        aria-label={tx('Note (only you see it)')}
        dir="auto"
        rows={2}
        maxLength={NOTE_MAX}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
        }}
        placeholder={tx('Only you see it')}
        className="w-full resize-none rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
      />
      {problem ? <p role="alert" className="text-xs font-medium text-danger">{problem}</p> : null}
      <div className="flex items-center gap-2">
        <button type="submit" aria-label={tx('Save note')} disabled={saving} className="h-8 rounded-lg bg-brand-gradient px-3 text-xs font-semibold text-white disabled:opacity-60 touch-wide:h-11">
          {saving ? tx('Saving…') : tx('Save')}
        </button>
        <button type="button" onClick={onCancel} className="h-8 rounded-lg px-2.5 text-xs font-medium text-ink-2 hover:bg-ground touch-wide:h-11">
          {tx('Cancel')}</button>
      </div>
    </form>
  );
}

function BookmarkItem({ b, openSearch, onNote, onRemove, timeZone }: { b: BookmarkRow; openSearch: string; onNote: (note: string | null) => Promise<void>; onRemove: () => void; timeZone: string }) {
  const [editing, setEditing] = useState(false);
  const isComment = b.kind === 'comment' && b.comment;
  const name = isComment ? tx('Comment by {name} on {key}', { name: b.comment!.authorName, key: b.task.key }) : `${b.task.key} ${b.task.title}`;
  // The site's own status chip (its colours come from the scheme): done, or still open.
  const status = <StatusPill category={b.task.done ? 'DONE' : 'TODO'} label={b.task.done ? tx('Done') : tx('Open')} />;
  return (
    <article aria-label={name} className="flex min-w-0 flex-col rounded-xl border border-line bg-surface p-3 shadow-soft transition-shadow hover:shadow-card sm:p-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 flex-none text-brand" aria-hidden="true">
          {isComment ? (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z" />
            </svg>
          ) : (
            <BookmarkIcon filled size={18} />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col self-stretch">
          <Link to={{ search: openSearch }} aria-label={name} className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand/50">
            {isComment ? (
              <>
                <span className="block text-xs text-ink-3">
                  {fill(tx('{name} on {key}'), {
                    name: <bdi className="font-semibold text-ink">{b.comment!.authorName}</bdi>,
                    key: <span dir="ltr" className="font-mono">{b.task.key}</span>,
                  })}{' '}
                  · {instantDayText(b.comment!.createdAt, timeZone)}
                </span>
                {/* The quotes stay outside the words: an Arabic comment reads right to left inside them. */}
                <span className="mt-0.5 block text-sm text-ink line-clamp-2">
                  “<bdi>{b.comment!.snippet}</bdi>”
                </span>
              </>
            ) : (
              <span className="block text-sm">
                {/* The gap is on a box of the page’s own direction: the chip itself is always left to right. */}
                <span className="me-2 inline-block align-middle"><TaskKey value={b.task.key} /></span>
                <bdi className="font-semibold text-ink [overflow-wrap:anywhere]">{b.task.title}</bdi>
              </span>
            )}
          </Link>
          {editing ? (
            <NoteEditor
              initial={b.note ?? ''}
              onCancel={() => setEditing(false)}
              onSave={async (note) => {
                await onNote(note);
                setEditing(false);
              }}
            />
          ) : b.note ? (
            <p className="mt-2 max-w-2xl rounded-e-lg border-s-2 border-brand/40 bg-ground/70 px-2.5 py-1.5 text-sm text-ink">
              <span className="sr-only">{tx('Your note:')}{' '}</span>
              <bdi>{b.note}</bdi>
            </p>
          ) : null}
          {/* The task's facts and the card's two buttons on one line under the words, never a screen apart. */}
          <div className="mt-auto flex max-w-2xl flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-xs text-ink-2">
            {status}
            <bdi>{b.task.project.name}</bdi>
            {b.task.dueDate ? <span>{tx('Due {date}', { date: dayText(b.task.dueDate) })}</span> : null}
            <span className="ms-auto flex flex-none items-center gap-1">
          {!editing ? (
            <button type="button" onClick={() => setEditing(true)} className="h-8 rounded-lg px-2 text-xs font-medium text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11">
              {b.note ? tx('Edit note') : tx('Add note')}
            </button>
          ) : null}
          <button type="button" onClick={onRemove} aria-label={tx('Remove bookmark')} className="h-8 rounded-lg px-2 text-xs font-medium text-ink-2 hover:bg-danger/10 hover:text-danger touch-wide:h-11">
            {tx('Remove')}</button>
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

export function BookmarksPage() {
  const qc = useQueryClient();
  const timeZone = useCompanyTimeZone();
  const [params] = useSearchParams();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState<TypeFilter>('');
  const [status, setStatus] = useState<StatusFilter>('');
  const [projectId, setProjectId] = useState('');
  const [sort, setSort] = useState<'newest' | 'due'>('newest');
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<BookmarkRow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  const query: BookmarkQuery = useMemo(
    () => ({ ...(q ? { q } : {}), ...(type ? { type } : {}), ...(status ? { status } : {}), ...(projectId ? { projectId } : {}), ...(sort === 'due' ? { sort } : {}) }),
    [q, type, status, projectId, sort],
  );
  const listQ = useInfiniteQuery({
    queryKey: [...BOOKMARKS_KEY, 'list', query],
    queryFn: ({ pageParam }) => api.list({ ...query, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });

  const items = (listQ.data?.pages.flatMap((p) => p.items) ?? []).filter((b) => !removed.has(b.id));
  const otherCompanies = listQ.data?.pages[0]?.otherCompanies ?? 0;
  const filtered = Boolean(q || type || status || projectId);
  const refresh = () => qc.invalidateQueries({ queryKey: BOOKMARKS_KEY });

  const openSearch = (b: BookmarkRow) => {
    const next = new URLSearchParams(params);
    next.set('task', b.task.id);
    if (b.kind === 'comment' && b.comment) next.set('comment', b.comment.id);
    else next.delete('comment');
    return `?${next.toString()}`;
  };

  async function remove(b: BookmarkRow) {
    setProblem(null);
    setRemoved((s) => new Set(s).add(b.id));
    try {
      await api.remove(b.id);
      setUndo(b);
      // 1.25.2 (review M6): read the list again — its pages are by position, so "Load more" stays in step.
      void refresh();
    } catch (err) {
      setRemoved((s) => {
        const n = new Set(s);
        n.delete(b.id);
        return n;
      });
      setProblem(failureMessage(err, tx('Couldn’t remove the bookmark. Please try again.')));
    }
  }

  async function putBack(b: BookmarkRow) {
    setUndo(null);
    try {
      await api.create(b.kind === 'comment' && b.comment ? { commentId: b.comment.id, note: b.note } : { taskId: b.task.id, note: b.note });
      setRemoved((s) => {
        const n = new Set(s);
        n.delete(b.id);
        return n;
      });
      await refresh();
    } catch (err) {
      setProblem(failureMessage(err, tx('Couldn’t put the bookmark back.')));
    }
  }

  return (
    <div data-bookmarks-page className="flex w-full flex-col">
      <PageHeader eyebrow={tx('Workspace')} title={tx('Bookmarks')} subtitle={tx('The tasks and comments you saved to come back to. Only you see them.')} />

      <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:gap-3">
        <input
          type="search"
          aria-label={tx('Search bookmarks')}
          data-page-search
          dir="auto"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={tx('Search by task number, title, comment or note')}
          className="h-10 w-full rounded-lg border border-line bg-surface lg:h-9 lg:w-96 px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30 touch-wide:h-11"
        />
        <div className="-mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 py-1">
          <Chips<TypeFilter> label={tx('Type')} value={type} onChange={setType} options={[{ value: '', label: msg('All types') }, { value: 'task', label: msg('Tasks') }, { value: 'comment', label: msg('Comments') }]} />
          <Chips<StatusFilter> label={tx('Status')} value={status} onChange={setStatus} options={[{ value: '', label: msg('All') }, { value: 'open', label: msg('Open') }, { value: 'done', label: msg('Done') }]} />
          <select
            aria-label={tx('Project')}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="h-9 max-w-[14rem] shrink-0 rounded-lg border border-line bg-surface px-2 text-xs text-ink touch-wide:h-11"
          >
            <option value="">{tx('All projects')}</option>
            {(projectsQ.data ?? []).map((p) => (
              <option key={p.id} value={p.id} dir="auto">
                {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label={tx('Sort')}
            value={sort}
            onChange={(e) => setSort(e.target.value as 'newest' | 'due')}
            className="h-9 shrink-0 rounded-lg border border-line bg-surface px-2 text-xs text-ink touch-wide:h-11"
          >
            <option value="newest">{tx('Newest first')}</option>
            <option value="due">{tx('Due date')}</option>
          </select>
        </div>
      </div>

      {undo ? (
        <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-soft">
          <span>{tx('Bookmark removed.')}</span>
          <button type="button" onClick={() => void putBack(undo)} className="font-semibold text-brand underline">
            {tx('Undo')}</button>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {problem}
        </p>
      ) : null}

      {listQ.isError ? (
        <LoadError what={tx('your bookmarks')} onRetry={() => void listQ.refetch()} />
      ) : listQ.isPending ? (
        <div className={WIDE_CARD_GRID} aria-busy="true" aria-label={tx('Loading bookmarks')}>
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState title={tx('No bookmarks match')} description={tx('Try other words, or clear the filters.')} />
        ) : (
          <EmptyState
            icon={<BookmarkIcon size={22} />}
            title={tx('No bookmarks yet')}
            description={tx('Open a task and press Bookmark at the top, or Bookmark under any comment. They show up here, only for you.')}
          />
        )
      ) : (
        <div className={WIDE_CARD_GRID}>
          {items.map((b) => (
            <BookmarkItem
              key={b.id}
              b={b}
              openSearch={openSearch(b)}
              onNote={async (note) => {
                await api.setNote(b.id, note);
                await refresh();
              }}
              onRemove={() => void remove(b)}
              timeZone={timeZone}
            />
          ))}
          {listQ.hasNextPage ? (
            <div className="col-span-full flex justify-center">
              <button
                type="button"
                onClick={() => void listQ.fetchNextPage()}
                disabled={listQ.isFetchingNextPage}
                className="h-9 rounded-lg border border-line px-3 text-xs font-semibold text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11"
              >
                {listQ.isFetchingNextPage ? tx('Loading…') : tx('Load more')}
              </button>
            </div>
          ) : null}
        </div>
      )}
      {otherCompanies > 0 ? <p className="mt-3 text-xs text-ink-3">{plural(otherCompanies, { one: '{count} more in other companies', other: '{count} more in other companies' })}</p> : null}
    </div>
  );
}

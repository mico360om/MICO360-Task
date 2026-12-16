import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { BOOKMARKS_KEY, NOTE_MAX, bookmarkIdsKey, bookmarksApi, type TaskBookmarkIds } from '../../api/bookmarks';
import { failureMessage } from '../task-drawer/save-state';
import { useShortcutHint } from '../shortcuts/ShortcutProvider';
import { t as tx } from '../../lib/i18n';

/** 1.25.0 Bookmarks: the bookmark mark — an outline ribbon, filled when bookmarked. */
export function BookmarkIcon({ filled = false, size = 14 }: { filled?: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z" />
    </svg>
  );
}

const api = bookmarksApi(apiClient);
const PENDING = 'pending';

export interface TaskBookmarks {
  /** The task's own bookmark (its id), or null. */
  taskBookmarkId: string | null;
  isCommentBookmarked(commentId: string): boolean;
  toggleTask(): void;
  toggleComment(commentId: string): void;
  setNote(id: string, note: string | null): Promise<void>;
  /** A task bookmark just made: the note offer is shown for it. */
  offerNoteFor: string | null;
  dismissNote(): void;
  /** Why the last change didn't save. */
  error: string | null;
  clearError(): void;
}

/**
 * One opened task's bookmarks — one request for the task and all its comments. A change shows at once and is
 * put back (with the reason) if it doesn't save; the Bookmarks page's list is refreshed after it.
 */
export function useTaskBookmarks(taskId: string): TaskBookmarks {
  const qc = useQueryClient();
  const key = bookmarkIdsKey(taskId);
  const { data } = useQuery({ queryKey: key, queryFn: () => api.ids(taskId), staleTime: 30_000 });
  // An answer without the expected shape (an older server, a failed read) counts as no bookmarks.
  const ids: TaskBookmarkIds = {
    task: typeof data?.task === 'string' ? data.task : null,
    comments: data?.comments && typeof data.comments === 'object' && !Array.isArray(data.comments) ? data.comments : {},
  };
  const [error, setError] = useState<string | null>(null);
  const [offerNoteFor, setOfferNoteFor] = useState<string | null>(null);

  const refreshLists = () => qc.invalidateQueries({ queryKey: BOOKMARKS_KEY, predicate: (q) => q.queryKey[1] !== 'ids' });
  const patchIds = (fn: (cur: TaskBookmarkIds) => TaskBookmarkIds) =>
    qc.setQueryData<TaskBookmarkIds>(key, (cur) => fn({ task: typeof cur?.task === 'string' ? cur.task : null, comments: cur?.comments && typeof cur.comments === 'object' && !Array.isArray(cur.comments) ? cur.comments : {} }));

  // 1.25.2 (review M5): each task or comment saves on its own — a second one while the first is saving is not
  // dropped; only a second tap on the same one waits for the first.
  const busy = useRef<Set<string>>(new Set());
  type Target = { commentId?: string; current: string | null };
  const setTarget = (t: Target, value: string | null) =>
    patchIds((cur) => {
      if (!t.commentId) return { ...cur, task: value };
      const comments = { ...cur.comments };
      if (value) comments[t.commentId] = value;
      else delete comments[t.commentId];
      return { ...cur, comments };
    });
  const toggle = useMutation({
    mutationFn: async (t: Target) => {
      if (t.current && t.current !== PENDING) {
        await api.remove(t.current);
        return { removed: true as const, t };
      }
      const row = await api.create(t.commentId ? { commentId: t.commentId } : { taskId });
      return { removed: false as const, t, id: row.id };
    },
    onMutate: async (t) => {
      setError(null);
      await qc.cancelQueries({ queryKey: key });
      setTarget(t, t.current ? null : PENDING);
    },
    onError: (err, t) => {
      // Put back only this one: another save may be on its way.
      setTarget(t, t.current);
      setError(failureMessage(err, tx('Couldn’t save the bookmark. Please try again.')));
    },
    onSuccess: (res) => {
      if (!res.removed) {
        setTarget(res.t, res.id);
        if (!res.t.commentId) setOfferNoteFor(res.id);
      } else if (!res.t.commentId) {
        setOfferNoteFor(null);
      }
      void refreshLists();
    },
    onSettled: (_res, _err, t) => {
      busy.current.delete(t.commentId ?? 'task');
    },
  });
  const run = (commentId?: string) => {
    const slot = commentId ?? 'task';
    if (busy.current.has(slot)) return;
    busy.current.add(slot);
    toggle.mutate({ ...(commentId ? { commentId } : {}), current: (commentId ? ids.comments[commentId] : ids.task) ?? null });
  };

  return {
    taskBookmarkId: ids.task,
    isCommentBookmarked: (commentId) => Boolean(ids.comments[commentId]),
    toggleTask: () => run(),
    toggleComment: (commentId) => run(commentId),
    setNote: async (id, note) => {
      try {
        await api.setNote(id, note);
        void refreshLists();
      } catch (err) {
        setError(failureMessage(err, tx('Couldn’t save the note. Please try again.')));
        throw err;
      }
    },
    offerNoteFor,
    dismissNote: () => setOfferNoteFor(null),
    error,
    clearError: () => setError(null),
  };
}

const buttonClass =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors sm:h-8 touch-wide:h-11';

/** The task panel's header button: bookmark the task (then, if wanted, a private note) or remove it. */
export function TaskBookmarkButton({ bm, className = '' }: { bm: TaskBookmarks; className?: string }) {
  const on = Boolean(bm.taskBookmarkId);
  const hint = useShortcutHint('bookmark');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const noteId = useId();
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // 1.25.2 (review M4): closing the note (Save, Not now, Escape) gives the focus back to the button.
  const closeNote = () => {
    bm.dismissNote();
    buttonRef.current?.focus();
  };
  useEffect(() => {
    if (bm.offerNoteFor) {
      setNote('');
      boxRef.current?.focus();
    }
  }, [bm.offerNoteFor]);

  async function saveNote() {
    if (!bm.offerNoteFor || saving) return;
    setSaving(true);
    try {
      await bm.setNote(bm.offerNoteFor, note.trim() || null);
      closeNote();
    } catch {
      // The reason shows below.
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={bm.toggleTask}
        aria-pressed={on}
        aria-label={on ? tx('Remove bookmark') : tx('Bookmark this task')}
        title={hint ? hint.title(on ? tx('Remove bookmark') : tx('Bookmark this task')) : on ? tx('Remove bookmark') : tx('Bookmark this task')}
        aria-keyshortcuts={hint?.aria}
        className={`${buttonClass} ${on ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-ink-2 hover:border-brand hover:text-brand'}`}
      >
        <BookmarkIcon filled={on} />
        <span aria-hidden="true" className="hidden sm:inline">
          {on ? tx('Bookmarked') : tx('Bookmark')}
        </span>
      </button>
      {bm.offerNoteFor || bm.error ? (
        <div className="absolute end-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-3 text-start shadow-soft">
          {bm.error ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {bm.error}
              <button type="button" onClick={bm.clearError} className="ms-2 underline">
                {tx('OK')}</button>
            </p>
          ) : null}
          {bm.offerNoteFor ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveNote();
              }}
              className="flex flex-col gap-2"
            >
              <label htmlFor={noteId} className="text-xs font-semibold text-ink">
                {tx('Bookmarked. Add a note?')}</label>
              <textarea
                id={noteId}
                ref={boxRef}
                aria-label={tx('Note (only you see it)')}
                dir="auto"
                rows={2}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  // Escape closes the note only — not the task panel around it.
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    closeNote();
                  }
                }}
                placeholder={tx('Only you see it')}
                className="w-full resize-none rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
              />
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={closeNote} className="h-8 rounded-lg px-2.5 text-xs font-medium text-ink-2 hover:bg-ground touch-wide:h-11">
                  {tx('Not now')}</button>
                <button type="submit" disabled={saving} aria-label={tx('Save note')} className="h-8 rounded-lg bg-brand-gradient px-3 text-xs font-semibold text-white disabled:opacity-60 touch-wide:h-11">
                  {saving ? tx('Saving…') : tx('Save')}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

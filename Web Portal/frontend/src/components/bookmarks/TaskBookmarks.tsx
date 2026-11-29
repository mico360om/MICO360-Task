import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { BOOKMARKS_KEY, NOTE_MAX, bookmarkIdsKey, bookmarksApi, type TaskBookmarkIds } from '../../api/bookmarks';
import { failureMessage } from '../task-drawer/save-state';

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
const EMPTY: TaskBookmarkIds = { task: null, comments: {} };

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

  const toggle = useMutation({
    mutationFn: async (target: { commentId?: string }) => {
      const current = target.commentId ? ids.comments[target.commentId] : ids.task;
      if (current && current !== PENDING) {
        await api.remove(current);
        return { removed: true as const, target };
      }
      const row = await api.create(target.commentId ? { commentId: target.commentId } : { taskId });
      return { removed: false as const, target, id: row.id };
    },
    onMutate: async (target) => {
      setError(null);
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<TaskBookmarkIds>(key);
      const on = target.commentId ? !ids.comments[target.commentId] : !ids.task;
      patchIds((cur) => {
        if (target.commentId) {
          const comments = { ...cur.comments };
          if (on) comments[target.commentId] = PENDING;
          else delete comments[target.commentId];
          return { ...cur, comments };
        }
        return { ...cur, task: on ? PENDING : null };
      });
      return { before };
    },
    onError: (err, _target, ctx) => {
      qc.setQueryData(key, ctx?.before ?? EMPTY);
      setError(failureMessage(err, 'Couldn’t save the bookmark. Please try again.'));
    },
    onSuccess: (res) => {
      if (!res.removed) {
        patchIds((cur) => (res.target.commentId ? { ...cur, comments: { ...cur.comments, [res.target.commentId]: res.id } } : { ...cur, task: res.id }));
        if (!res.target.commentId) setOfferNoteFor(res.id);
      } else if (!res.target.commentId) {
        setOfferNoteFor(null);
      }
      void refreshLists();
    },
  });

  return {
    taskBookmarkId: ids.task,
    isCommentBookmarked: (commentId) => Boolean(ids.comments[commentId]),
    toggleTask: () => {
      if (!toggle.isPending) toggle.mutate({});
    },
    toggleComment: (commentId) => {
      if (!toggle.isPending) toggle.mutate({ commentId });
    },
    setNote: async (id, note) => {
      try {
        await api.setNote(id, note);
        void refreshLists();
      } catch (err) {
        setError(failureMessage(err, 'Couldn’t save the note. Please try again.'));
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
  'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors sm:h-8 [@media(pointer:coarse)]:h-11';

/** The task panel's header button: bookmark the task (then, if wanted, a private note) or remove it. */
export function TaskBookmarkButton({ bm, className = '' }: { bm: TaskBookmarks; className?: string }) {
  const on = Boolean(bm.taskBookmarkId);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const noteId = useId();
  const boxRef = useRef<HTMLTextAreaElement>(null);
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
      bm.dismissNote();
    } catch {
      // The reason shows below.
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        onClick={bm.toggleTask}
        aria-pressed={on}
        aria-label={on ? 'Remove bookmark' : 'Bookmark this task'}
        title={on ? 'Remove bookmark' : 'Bookmark this task'}
        className={`${buttonClass} ${on ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-ink-2 hover:border-brand hover:text-brand'}`}
      >
        <BookmarkIcon filled={on} />
        <span aria-hidden="true" className="hidden sm:inline">
          {on ? 'Bookmarked' : 'Bookmark'}
        </span>
      </button>
      {bm.offerNoteFor || bm.error ? (
        <div className="absolute end-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-3 text-start shadow-soft">
          {bm.error ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {bm.error}
              <button type="button" onClick={bm.clearError} className="ms-2 underline">
                OK
              </button>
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
                Bookmarked. Add a note?
              </label>
              <textarea
                id={noteId}
                ref={boxRef}
                aria-label="Note (only you see it)"
                dir="auto"
                rows={2}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') bm.dismissNote();
                }}
                placeholder="Only you see it"
                className="w-full resize-none rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
              />
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={bm.dismissNote} className="h-8 rounded-lg px-2.5 text-xs font-medium text-ink-2 hover:bg-ground [@media(pointer:coarse)]:h-11">
                  Not now
                </button>
                <button type="submit" disabled={saving} aria-label="Save note" className="h-8 rounded-lg bg-brand-gradient px-3 text-xs font-semibold text-white disabled:opacity-60 [@media(pointer:coarse)]:h-11">
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

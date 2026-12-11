import type { QueryClient } from '@tanstack/react-query';
import { noteCreatedId } from './created-ids';
import { applyChange, keysOf, reapplyPending, replaceCreated, revertChange, takeAnswer, type ApplyContext } from './optimistic';
import type { Outbox, OutboxItem, SettleHow } from './outbox';

/** Roots whose fresh reads may cover a waiting change (their rows carry it); a meeting's parts and My Action Items: Task 12. */
const COVERED = new Set(['task', 'tasks', 'my-tasks', 'project-tasks', 'board', 'calendar', 'comments', 'checklist', 'assignees', 'meeting', 'my-action-items', 'attachments']);
const WAITING_STATES = new Set(['pending', 'sending', 'clash']);
/** Meeting changes whose answer is the server's row: it replaces what was shown (Task 12). */
const MEETING_SENT = new Set(['note.add', 'note.edit', 'actionItem.add', 'actionItem.update']);

/** `key` is `read` or a prefix of it (['tasks'] covers ['tasks', 'all']; ['task', 't1'] only t1's). */
const covers = (key: readonly unknown[], read: readonly unknown[]) => key.length <= read.length && key.every((part, i) => part === read[i]);

/**
 * Offline app: the page's copy follows the person's outbox.
 * - A server read landing in a covered key (a refetch after reconnecting, a page's own read) gets the changes that
 *   still wait put back on top, so no read — whenever it lands — hides an unsent change.
 * - A change refused, discarded or settled "Keep theirs" is taken back off the screen and its keys read again.
 * - A create that was sent becomes the server's row (its client id's rows swapped, an open panel moved to it).
 */
export function followOutbox(qc: QueryClient, outbox: Outbox, ctx: ApplyContext = {}): () => void {
  let waiting: OutboxItem[] = [];
  const stillWaiting = (items: OutboxItem[]) => items.filter((i) => WAITING_STATES.has(i.state) && !i.discardRequested);

  const unsubscribeItems = outbox.subscribe((items) => {
    waiting = stillWaiting(items);
  });

  const refetch = (item: OutboxItem) => {
    for (const queryKey of keysOf(qc, item)) void qc.invalidateQueries({ queryKey }).catch(() => {});
  };

  const unsubscribeSettle = outbox.onSettle((item: OutboxItem, how: SettleHow, answer?: unknown) => {
    waiting = waiting.filter((i) => i.id !== item.id);
    try {
      switch (how) {
        case 'sent': {
          if (MEETING_SENT.has(item.kind)) {
            // The server's row (new version, the note's words as it cleaned them) in place of mine, unmarked;
            // what still waits goes back on top.
            if (item.clientId) {
              const realId = replaceCreated(qc, item, answer);
              if (realId) noteCreatedId(item.clientId, realId);
            } else {
              takeAnswer(qc, item, answer);
            }
            reapplyPending(qc, waiting, ctx);
            return;
          }
          if (!item.clientId) return;
          const realId = replaceCreated(qc, item, answer);
          // A task, comment or checklist item made offline: a page still holding its client id can move to the real one.
          if (realId) noteCreatedId(item.clientId, realId);
          return;
        }
        case 'failed':
        case 'discarded':
          revertChange(qc, item);
          reapplyPending(qc, waiting, ctx);
          refetch(item);
          return;
        case 'resolved':
          // Less of it is sent now (some fields kept as theirs): what the server has is read again, mine put back.
          waiting = [...waiting, item];
          reapplyPending(qc, waiting, ctx);
          refetch(item);
          return;
        case 'retried':
          waiting = [...waiting, item];
          applyChange(qc, item, ctx);
          return;
      }
    } catch {
      // The copy is put right on the next sync.
    }
  });

  const unsubscribeCache = qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
    const read = event.query.queryKey;
    const root = read[0];
    if (typeof root !== 'string' || !COVERED.has(root) || !waiting.length) return;
    // Only the changes this read covers (its own task's keys, or a list that may hold it).
    const covered = waiting.filter((it) => keysOf(qc, it).some((k) => covers(k, read)));
    for (const it of covered.sort((a, b) => a.queuedAt - b.queuedAt)) {
      try {
        // Each change puts itself on (or leaves alone what already shows it): the same change twice is the same.
        applyChange(qc, it, ctx);
      } catch {
        // One change that doesn't fit never stops the others.
      }
    }
  });

  return () => {
    unsubscribeItems();
    unsubscribeSettle();
    unsubscribeCache();
  };
}

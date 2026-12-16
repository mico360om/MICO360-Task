import { dateTimeText } from '../../lib/i18n/day-words-l10n';
import { useMemo, useState } from 'react';
import { apiClient } from '../../api/client';
import { activityActorName, activityApi, TASK_ACTIVITY_PAGE, type ApiActivity } from '../../api/activity';
import { setActivityDayFormat, type FeedEntry, type TimelineKind } from '../../lib/activity-feed';
import { buildTaskTimeline } from '../../lib/task-history-extra';
import { relativeTime } from './comments';
import { t } from '../../lib/i18n';
import { tParts } from '../i18n/fill';
import { dayText } from '../../lib/i18n/day-words-l10n';

// Arabic version (1.42.0): days in the timeline ("moved the due date from … to …") in the reader's language.
setActivityDayFormat((key) => dayText(key));

export type DrawerActivity = FeedEntry;

/** How many lines show at first, and how many more each "Load more" adds. */
const FIRST = 5;
const MORE = 10;

const DOT: Record<TimelineKind, string> = {
  created: 'bg-info',
  moved: 'bg-brand',
  completed: 'bg-success',
  reopened: 'bg-warning',
  assigned: 'bg-brand-3',
  unassigned: 'bg-ink-3',
  updated: 'bg-ink-2',
  checklist: 'bg-success',
  comment: 'bg-info',
  file: 'bg-warning',
  blocker: 'bg-danger',
  external: 'bg-brand-2',
  other: 'bg-ink-3',
};

/** An older page of a task's history, as the panel shows its lines. */
export type OlderActivityPage = { rows: DrawerActivity[]; next: string | null };

const asDrawerLine = (a: ApiActivity): DrawerActivity => ({ id: a.id, action: a.action, actorName: activityActorName(a, t('Someone')), createdAt: a.createdAt, meta: a.meta ?? null });

/** 1.34.1 (review 7 Dec 2026, row 50): the lines before `before` (the last one shown), from the server. */
async function fetchOlderLines(taskId: string, before: string): Promise<OlderActivityPage> {
  const page = await activityApi(apiClient).forTaskPage(taskId, before);
  return { rows: page.data.map(asDrawerLine), next: page.next };
}

/** "Restore “Wiring” and its 3 sub-items", "Restore the checklist “Plumbing”" — from the line's own words. */
const restoreName = (text: string) => t('Restore {what}', { what: text.replace(/^deleted /, '').replace(/ \(\d+ items?\)$/, '') });

/**
 * A compact timeline of what happened to the task, newest first, repetitive runs collapsed.
 * `fromKeys` (1.23.1): history lines that came with a task merged into this one, by id — labelled "from MICO-14".
 * `restorable` + `onRestore` (1.23.3): a deleted checklist item or checklist has Restore while it can
 * still be restored (30 days).
 * `taskId` (1.34.1, review 7 Dec 2026, row 50): the server sends the newest 100 lines; with a full page, "Show older"
 * reads the ones before, a page at a time, down to "created". `fetchOlder` replaces the server call (tests).
 */
export function ActivityTimeline({
  activity,
  fromKeys,
  restorable,
  onRestore,
  taskId,
  fetchOlder = fetchOlderLines,
}: {
  activity: DrawerActivity[];
  fromKeys?: Record<string, string>;
  restorable?: ReadonlySet<string>;
  onRestore?: (batchId: string) => Promise<void> | void;
  taskId?: string;
  fetchOlder?: (taskId: string, before: string) => Promise<OlderActivityPage>;
}) {
  // 1.34.1 (row 50): older pages read with "Show older" — kept for this task only.
  const [older, setOlder] = useState<{ taskId: string; rows: DrawerActivity[]; next: string | null } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderProblem, setOlderProblem] = useState<string | null>(null);
  const olderHere = older && older.taskId === taskId ? older : null;
  const lines = useMemo(() => {
    if (!olderHere) return activity;
    const have = new Set(activity.map((a) => a.id));
    return [...activity, ...olderHere.rows.filter((a) => !have.has(a.id))];
  }, [activity, olderHere]);
  // 1.24: the shared timeline plus the guest ("assigned guest Ahmed (Acme)") and category lines.
  const items = useMemo(() => buildTaskTimeline(lines), [lines]);
  const [shown, setShown] = useState(FIRST);
  // A full first page may have older lines behind it; after that, the server says (`next`).
  const olderCursor = !taskId ? null : olderHere ? olderHere.next : activity.length >= TASK_ACTIVITY_PAGE ? (activity[activity.length - 1]?.id ?? null) : null;
  async function showOlder() {
    if (!taskId || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderProblem(null);
    try {
      const page = await fetchOlder(taskId, olderCursor);
      // The first page as it was is kept too: a new line pushing one out of the newest 100 leaves no gap.
      setOlder({ taskId, rows: [...(olderHere?.rows ?? activity), ...page.rows], next: page.next });
      setShown((n) => n + MORE);
    } catch {
      setOlderProblem(t('Couldn’t load older history. Please try again.'));
    } finally {
      setLoadingOlder(false);
    }
  }
  const [restoring, setRestoring] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ batchId: string; text: string } | null>(null);
  async function restore(batchId: string) {
    if (!onRestore || restoring) return;
    setRestoring(batchId);
    setProblem(null);
    try {
      await onRestore(batchId);
    } catch (err) {
      setProblem({ batchId, text: err instanceof Error && err.message ? err.message : t('Couldn’t restore it. Please try again.') });
    } finally {
      setRestoring(null);
    }
  }
  if (items.length === 0) return null;
  const visible = items.slice(0, shown);
  return (
    <section aria-labelledby="task-activity-heading">
      <h3 id="task-activity-heading" className="eyebrow mb-2">
        {t('Activity')}</h3>
      <ul aria-label={t('Activity')} className="relative flex flex-col gap-2.5 border-s border-line ps-4">
        {visible.map((item) => (
          <li key={item.id} className="relative text-[13px] leading-snug">
            <span aria-hidden="true" className={`absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${DOT[item.kind]}`} />
            <span className="text-ink">
              <span dir="auto" className="font-semibold">
                {item.actorName}
              </span>{' '}
              <span dir="auto" className="text-ink-2">{item.text}</span>
            </span>
            {item.path && item.path.length > 1 ? (
              <>
                <span aria-hidden="true" className="ms-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                  {item.path.map((s, i) => (
                    <span key={`${i}-${s}`} className="contents">
                      {i > 0 ? <span className="text-ink-3">→</span> : null}
                      <span className="rounded bg-ground px-1.5 py-px text-[11px] font-medium text-ink-2">{s}</span>
                    </span>
                  ))}
                </span>
                <span className="sr-only">: {item.path.join(t(', then '))}</span>
              </>
            ) : null}
            {item.createdAt ? (
              <time dateTime={item.createdAt} title={dateTimeText(item.createdAt)} className="ms-1.5 whitespace-nowrap text-[11px] text-ink-3">
                · {relativeTime(item.createdAt)}
              </time>
            ) : null}
            {fromKeys?.[item.id] ? (
              <span className="ms-1.5 whitespace-nowrap text-[11px] text-ink-3">
                · {tParts(t('from {key}'), { key: <span dir="ltr" translate="no" className="font-mono">{fromKeys[item.id]}</span> })}
              </span>
            ) : null}
            {item.batchId && onRestore && restorable?.has(item.batchId) ? (
              <button
                type="button"
                onClick={() => void restore(item.batchId!)}
                disabled={restoring !== null}
                aria-label={restoreName(item.text)}
                className="ms-2 inline-flex h-7 items-center rounded-md border border-line px-2 align-middle text-[11px] font-semibold text-brand transition-colors hover:border-brand disabled:opacity-50 touch-wide:h-11"
              >
                {restoring === item.batchId ? t('Restoring…') : t('Restore')}
              </button>
            ) : null}
            {problem && problem.batchId === item.batchId ? (
              <p role="alert" className="mt-1 text-xs font-medium text-danger">
                {problem.text}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {items.length > shown ? (
        <button type="button" onClick={() => setShown((n) => n + MORE)} className="mt-2 h-9 rounded-lg px-2 text-xs font-semibold text-brand hover:bg-ground sm:h-8 touch-wide:h-11">
          {t('Load more')}</button>
      ) : olderCursor ? (
        <button type="button" onClick={() => void showOlder()} disabled={loadingOlder} className="mt-2 h-9 rounded-lg px-2 text-xs font-semibold text-brand hover:bg-ground disabled:opacity-50 sm:h-8 touch-wide:h-11">
          {loadingOlder ? t('Loading…') : t('Show older')}
        </button>
      ) : null}
      {olderProblem ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
          {olderProblem}
        </p>
      ) : null}
    </section>
  );
}

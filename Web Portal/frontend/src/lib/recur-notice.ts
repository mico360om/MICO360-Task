import { plural, t } from './i18n';
import { fmtDate } from './i18n/format';
import { dueDayKey } from './due-date';
import { showTaskNotice, type TaskNotice } from './task-notice';

/**
 * 16 Dec 2026 (owner: "when a recurring task is moved to Done, automatically create the next occurrence … clearly
 * notify the user that a new task has been generated because it is a recurring task"). The API answers a move, an
 * edit, an approval or a bulk change with the next copy it made (`nextOccurrence`, `nextOccurrences` in a bulk
 * result); the tasks and bulk API calls hand it here, so every place a task is finished — the board, the task panel,
 * My Tasks, the dashboard, the table view, bulk changes — says so in the one task notice (TaskNoticeToast: 8 s, with
 * Open, which shows the new task in the task panel).
 */
export interface NextOccurrence {
  id: string;
  key: string;
  title: string;
  dueDate: string | null;
  startDate: string | null;
  projectId: string;
}

/**
 * A due day in words ("23 Dec 2026"). A copy is dated as a calendar day (UTC midnight, read as that date), so no zone
 * is needed — and this file stays free of the config query (the API layer imports it).
 */
function dueText(due: string): string | null {
  const key = dueDayKey(due, 'UTC');
  return key ? fmtDate(`${key}T12:00:00Z`, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
}

/** "This task repeats, so the next one was created: OPS-18 · Weekly rig check, due 23 Dec 2026." */
export function nextOccurrenceNotice(next: NextOccurrence): TaskNotice {
  const date = next.dueDate ? dueText(next.dueDate) : null;
  const text = date
    ? t('This task repeats, so the next one was created: {key} · {title}, due {date}.', { key: next.key, title: next.title, date })
    : t('This task repeats, so the next one was created: {key} · {title}.', { key: next.key, title: next.title });
  return { text, taskId: next.id, key: next.key };
}

/** Several at once (a bulk Done): "3 repeating tasks finished — their next ones were created." Open: the first. */
export function nextOccurrencesNotice(list: NextOccurrence[]): TaskNotice | null {
  const [first] = list;
  if (!first) return null;
  if (list.length === 1) return nextOccurrenceNotice(first);
  const text = plural(list.length, {
    one: '{count} repeating task finished — its next one was created.',
    other: '{count} repeating tasks finished — their next ones were created.',
  });
  return { text, taskId: first.id, key: first.key };
}

/** The answer of a move, an edit or an approval: say so when it made the next copy (null or absent: nothing). */
export function announceNextOccurrence(next: NextOccurrence | null | undefined): void {
  if (next) showTaskNotice(nextOccurrenceNotice(next));
}

/** A bulk change's copies, as one notice. */
export function announceNextOccurrences(list: NextOccurrence[] | null | undefined): void {
  showTaskNotice(nextOccurrencesNotice(list ?? []));
}

import { plural, t } from './i18n';
import { dayText } from './i18n/day-words-l10n';

/** Task dependencies (18 Dec 2026): a task's unfinished earlier tasks, as the warning and the Waiting badge show them. */

export interface EarlierRow {
  id: string;
  key: string;
  title: string;
  /** Its status (column) name. */
  status: string;
  assignees: string[];
  /** Its due date (ISO), when it has one. */
  dueDate?: string | null;
}

/** What the server says (the earlier tasks the person may open; the others only counted). */
export interface EarlierList {
  tasks: EarlierRow[];
  hidden: number;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The error's details (or GET /tasks/:id/earlier's data), read defensively. */
export function earlierOf(details: unknown): EarlierList {
  const d = (details && typeof details === 'object' ? details : {}) as { tasks?: unknown; hidden?: unknown };
  const tasks = Array.isArray(d.tasks)
    ? d.tasks
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { key?: unknown }).key === 'string')
        .map((x) => ({ id: text(x.id), key: text(x.key), title: text(x.title), status: text(x.status), dueDate: typeof x.dueDate === 'string' ? x.dueDate : null, assignees: Array.isArray(x.assignees) ? x.assignees.filter((a): a is string => typeof a === 'string') : [] }))
    : [];
  const hidden = typeof d.hidden === 'number' && d.hidden > 0 ? Math.floor(d.hidden) : 0;
  return { tasks, hidden };
}

/** "1 earlier task you can't see isn't finished either." */
export function hiddenLine(hidden: number, alsoNamed: boolean): string {
  return alsoNamed
    ? plural(hidden, { one: '{count} more earlier task you can’t see isn’t finished either.', other: '{count} more earlier tasks you can’t see aren’t finished either.' })
    : plural(hidden, { one: '{count} earlier task you can’t see isn’t finished yet.', other: '{count} earlier tasks you can’t see aren’t finished yet.' });
}

export function EarlierTaskList({ earlier }: { earlier: EarlierList }) {
  return (
    <>
      {earlier.tasks.length ? (
        <ul className="mt-2 space-y-1.5" data-testid="earlier-list">
          {earlier.tasks.map((e) => (
            <li key={e.id || e.key} className="rounded-lg border border-line px-3 py-2">
              <span className="font-mono text-xs font-semibold text-ink-3" dir="ltr">{e.key}</span> <span className="font-medium text-ink">{e.title}</span>
              <span className="block text-xs text-ink-3">
                {e.status}
                {e.assignees.length ? ` · ${e.assignees.join(', ')}` : ` · ${t('Unassigned')}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {earlier.hidden ? <p className="mt-2 text-ink-3" data-testid="earlier-hidden">{hiddenLine(earlier.hidden, earlier.tasks.length > 0)}</p> : null}
    </>
  );
}

/**
 * The task form's date warning (it never stops a save): the Start date is before the due day of an earlier task
 * that isn't finished — the latest such one is named. Only earlier tasks the person can open are used (a hidden
 * one's date is never told). `dayOf`: an ISO date → its 'YYYY-MM-DD' in the company's time zone.
 */
export function startBeforeEarlierText(start: string, earlier: EarlierList, dayOf: (iso: string) => string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  let latest: { key: string; day: string } | null = null;
  for (const e of earlier.tasks) {
    const day = e.dueDate ? dayOf(e.dueDate) : '';
    if (day && day > start && (!latest || day > latest.day)) latest = { key: e.key, day };
  }
  if (!latest) return null;
  return t('It starts before {key} is due ({day}), and {key} isn’t finished yet.', { key: latest.key, day: dayText(latest.day, { year: latest.day.slice(0, 4) !== today.slice(0, 4) }) });
}

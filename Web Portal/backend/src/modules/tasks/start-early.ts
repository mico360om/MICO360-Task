import { ConflictError } from '../../lib/http-errors';

/**
 * Task dependencies, warn only (owner, 18 Dec 2026): starting a task whose earlier tasks ("Blocked by") aren't
 * finished is allowed, but the website asks first and every early start is recorded in the task's activity.
 *
 *   - A start is a move from a not-started stage (Backlog, To Do, Blocked — owner, 18 Dec: a task parked in Blocked
 *     hasn't started) into In Progress, Review or Done. Moving into Blocked is not a start.
 *   - An earlier task counts as finished when it is Done or archived; one in the Recycle Bin (or merged) doesn't block.
 *   - The website opts in with the X-Start-Check header: `ask` answers 409 with the unfinished list; `confirmed`
 *     goes ahead. Without it (the Android app, the extension, offline replays, rules, imports, MICO AI) the change
 *     goes ahead too — nothing that worked before stops working — and the activity line records it.
 *   - Earlier tasks the reader can't open are counted, never named.
 */

/** Not started yet: Backlog, To Do and Blocked (owner, 18 Dec 2026). The Ready to start notice uses the same stages. */
export const NOT_STARTED_STAGES: readonly string[] = ['BACKLOG', 'TODO', 'BLOCKED'];
const NOT_STARTED = new Set(NOT_STARTED_STAGES);
const STARTED = new Set(['IN_PROGRESS', 'REVIEW', 'DONE']);

/** Moving from `from` to `to` starts the task. */
export function isStart(from: string | null | undefined, to: string | null | undefined): boolean {
  return Boolean(from && to && NOT_STARTED.has(from) && STARTED.has(to));
}

export const START_CHECK_HEADER = 'x-start-check';
export type StartCheck = 'ask' | 'confirmed';

/** The website's opt-in (the header's value); anything else is no opt-in. */
export function startCheckOf(value: unknown): StartCheck | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  return v === 'ask' || v === 'confirmed' ? v : undefined;
}

export const START_EARLY_CODE = 'EARLIER_TASKS_NOT_FINISHED';
export const START_EARLY_MESSAGE = 'Earlier tasks aren’t finished yet.';

/** An unfinished earlier task. */
export interface EarlierTask {
  id: string;
  key: string;
  title: string;
  projectId: string;
  /** Its column's name ("To Do") and stage. */
  status: string;
  category: string;
  dueDate: Date | null;
  /** Its assignees' names. */
  assignees: string[];
}

/** What a reader is told about one (no project id). */
export type EarlierTaskView = Omit<EarlierTask, 'projectId'>;

export interface EarlierForReader {
  tasks: EarlierTaskView[];
  /** Earlier tasks the reader can't open: counted, never named. */
  hidden: number;
}

/**
 * A start asked about (X-Start-Check: ask) while earlier tasks are unfinished. Its `details` name nothing until a
 * route filters `earlier` for the reader (visibleEarlier) — a route that forgets still leaks nothing.
 */
export class StartEarlyError extends ConflictError {
  readonly earlier: EarlierTask[];
  constructor(earlier: EarlierTask[], details: EarlierForReader = { tasks: [], hidden: earlier.length }) {
    super(START_EARLY_MESSAGE, START_EARLY_CODE, details);
    this.earlier = earlier;
  }
}

/** The earlier tasks as one reader may see them. A failed check counts as hidden. */
export async function visibleEarlier(earlier: EarlierTask[], canView: (taskId: string) => Promise<boolean>): Promise<EarlierForReader> {
  const seen = await Promise.all(earlier.map((t) => canView(t.id).catch(() => false)));
  const tasks = earlier.filter((_, i) => seen[i]).map(({ projectId: _p, ...rest }) => rest);
  return { tasks, hidden: earlier.length - tasks.length };
}

/** The STARTED_EARLY activity line's meta: each earlier task's id and key (hidden-blockers drops the unseen ones). */
export function startedEarlyMeta(earlier: EarlierTask[]): { earlier: { id: string; key: string }[] } {
  return { earlier: earlier.map((t) => ({ id: t.id, key: t.key })) };
}

export const STARTED_EARLY = 'STARTED_EARLY';

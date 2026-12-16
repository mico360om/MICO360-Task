/**
 * AI for projects · Early warnings (feature 6): patterns in a project's open work that the health colour doesn't
 * name yet, each with a suggested action. Pure: the facts are read by the source with the viewer's access, and
 * nothing here changes anything — every action is a person's click, after a confirm step.
 *
 *   SLIPPING_PERSON  3+ open tasks whose due date was moved later (last 60 days), all with one person
 *                    → suggest a handover · ask them for an update · a review meeting
 *   SLIPPING         3+ slipped open tasks spread over people → a review meeting · ask for an update
 *   STALE            tasks in progress (or in review) with no change for 10+ days → ask their people for an update
 *   NO_UPDATES       nothing in an active project changed for 10+ days → a review meeting with the team
 *   OVERLOADED       a team member over the daily limit in the next 10 working days → workload suggestions
 *
 * Worst first (red, then amber), in the order above.
 */
import type { Translator } from '../../lib/i18n-core';
import { tr, type Lang } from './lang';

export const SLIP_WINDOW_DAYS = 60;
export const SLIP_MIN_TASKS = 3;
export const STALE_DAYS = 10;
export const IDLE_DAYS = 10;
export const LOAD_WORKING_DAYS = 10;

export type WarningCode = 'SLIPPING_PERSON' | 'SLIPPING' | 'STALE' | 'NO_UPDATES' | 'OVERLOADED';

export interface WarningTask {
  id: string;
  key: string;
  title: string;
  assigneeIds: string[];
  /** Its column's kind (TODO, IN_PROGRESS, BLOCKED, REVIEW, BACKLOG). */
  category: string;
  /** How often its due date was moved later in the last SLIP_WINDOW_DAYS days. */
  slips: number;
  /** Whole days since it last changed (its own edits, moves, comments). */
  quietDays: number;
}

export interface WarningFacts {
  projectStatus: string;
  /** Days since anything in the project changed. */
  idleDays: number;
  /** Who runs it (named manager, MANAGER members, else the owner): invited to review meetings. */
  managerIds: string[];
  /** Its open tasks (not waiting for approval). */
  tasks: WarningTask[];
  /** Team members' open tasks due in the next LOAD_WORKING_DAYS working days (all projects), and their limit then. */
  loads: { userId: string; due: number; limit: number }[];
}

export type WarningAction =
  /** Open workload suggestions for these tasks of this person (feature 7). */
  | { kind: 'handover'; userId: string; taskIds: string[] }
  /** Ask these people for an update on these tasks (a bell notice). */
  | { kind: 'nudge'; userIds: string[]; taskIds: string[] }
  /** Set up a review meeting with these people. */
  | { kind: 'meeting'; attendeeIds: string[]; title: string };

export interface Warning {
  /** Stable while the pattern lasts (the page keys its rows by it). */
  id: string;
  code: WarningCode;
  level: 'RED' | 'AMBER';
  title: string;
  detail: string;
  personIds: string[];
  taskIds: string[];
  actions: WarningAction[];
}

const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x))];
const keysIn = (T: Translator) => (tasks: WarningTask[], shown = 3) => tasks.slice(0, shown).map((t) => t.key).join(', ') + (tasks.length > shown ? T.t(' and {count} more', { count: tasks.length - shown }) : '');
const byKey = (a: WarningTask, b: WarningTask) => a.key.localeCompare(b.key, 'en', { numeric: true });
const STARTED = new Set(['IN_PROGRESS', 'REVIEW']);
const RANK = { RED: 0, AMBER: 1 } as const;

export function earlyWarnings(f: WarningFacts, nameOf: (id: string) => string = (id) => id, lang: Lang = 'en'): Warning[] {
  // Owner, 16 Dec 2026: in the viewer's (or the notice's recipient's) language — Arabic words in locales/ar/e-sentences.json.
  const T = tr(lang);
  const keys = keysIn(T);
  const moved = (count: number, list: string) =>
    T.plural(count, { one: 'Their due dates were moved later {count} time in the last {days} days ({keys}).', other: 'Their due dates were moved later {count} times in the last {days} days ({keys}).' }, { days: SLIP_WINDOW_DAYS, keys: list });
  const out: Warning[] = [];
  const slipped = f.tasks.filter((t) => t.slips > 0).sort((a, b) => b.slips - a.slips || byKey(a, b));

  // One person holding most of the slipping work: everyone with SLIP_MIN_TASKS+ of them (a task shared by two counts for both).
  const byPerson = new Map<string, WarningTask[]>();
  for (const t of slipped) for (const u of t.assigneeIds) byPerson.set(u, [...(byPerson.get(u) ?? []), t]);
  const heavy = [...byPerson].filter(([, ts]) => ts.length >= SLIP_MIN_TASKS).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [userId, ts] of heavy) {
    const all = ts.length === slipped.length;
    const moves = ts.reduce((n, t) => n + t.slips, 0);
    out.push({
      id: `SLIPPING_PERSON:${userId}`,
      code: 'SLIPPING_PERSON',
      level: ts.length >= 5 || moves >= 2 * ts.length ? 'RED' : 'AMBER',
      title: all
        ? T.plural(ts.length, { one: '{count} task keeps slipping, all assigned to {name}', other: '{count} tasks keep slipping, all assigned to {name}' }, { name: nameOf(userId) })
        : T.plural(ts.length, { one: '{count} task keeps slipping, each assigned to {name}', other: '{count} tasks keep slipping, each assigned to {name}' }, { name: nameOf(userId) }),
      detail: moved(moves, keys(ts)),
      personIds: [userId],
      taskIds: ts.map((t) => t.id),
      actions: [
        { kind: 'handover', userId, taskIds: ts.map((t) => t.id) },
        { kind: 'nudge', userIds: [userId], taskIds: ts.map((t) => t.id) },
        { kind: 'meeting', attendeeIds: unique([userId, ...f.managerIds]), title: T.t('Review: slipping tasks with {name}', { name: nameOf(userId) }) },
      ],
    });
  }
  if (!heavy.length && slipped.length >= SLIP_MIN_TASKS) {
    const who = unique(slipped.flatMap((t) => t.assigneeIds));
    const moves = slipped.reduce((n, t) => n + t.slips, 0);
    out.push({
      id: 'SLIPPING',
      code: 'SLIPPING',
      level: 'AMBER',
      title: T.plural(slipped.length, { one: '{count} task keeps slipping', other: '{count} tasks keep slipping' }),
      detail: moved(moves, keys(slipped)),
      personIds: who,
      taskIds: slipped.map((t) => t.id),
      actions: [
        { kind: 'meeting', attendeeIds: unique([...who, ...f.managerIds]), title: T.t('Review: slipping tasks') },
        ...(who.length ? [{ kind: 'nudge' as const, userIds: who, taskIds: slipped.map((t) => t.id) }] : []),
      ],
    });
  }

  const stale = f.tasks.filter((t) => STARTED.has(t.category) && t.quietDays >= STALE_DAYS).sort((a, b) => b.quietDays - a.quietDays || byKey(a, b));
  if (stale.length) {
    const who = unique(stale.flatMap((t) => t.assigneeIds));
    const first = stale[0]!;
    out.push({
      id: 'STALE',
      code: 'STALE',
      level: 'AMBER',
      title: T.plural(stale.length, { one: '{count} task in progress with no update for {days}+ days', other: '{count} tasks in progress with no update for {days}+ days' }, { days: STALE_DAYS }),
      detail:
        stale.length === 1
          ? T.plural(first.quietDays, { one: '{key} hasn’t changed for {count} day.', other: '{key} hasn’t changed for {count} days.' }, { key: first.key })
          : T.plural(first.quietDays, { one: 'The quietest, {key}, hasn’t changed for {count} day ({keys}).', other: 'The quietest, {key}, hasn’t changed for {count} days ({keys}).' }, { key: first.key, keys: keys(stale) }),
      personIds: who,
      taskIds: stale.map((t) => t.id),
      actions: who.length ? [{ kind: 'nudge', userIds: who, taskIds: stale.map((t) => t.id) }] : [],
    });
  }

  if (f.projectStatus === 'ACTIVE' && f.idleDays >= IDLE_DAYS) {
    const team = unique([...f.managerIds, ...f.tasks.flatMap((t) => t.assigneeIds)]);
    out.push({
      id: 'NO_UPDATES',
      code: 'NO_UPDATES',
      level: f.idleDays >= 2 * IDLE_DAYS ? 'RED' : 'AMBER',
      title: T.plural(f.idleDays, { one: 'No updates in {count} day', other: 'No updates in {count} days' }),
      detail: T.t('Nothing in the project has changed. A short review keeps it moving.'),
      personIds: [],
      taskIds: [],
      actions: [{ kind: 'meeting', attendeeIds: team, title: T.t('Project review') }],
    });
  }

  for (const l of [...f.loads].filter((l) => l.due > l.limit).sort((a, b) => b.due - b.limit - (a.due - a.limit) || a.userId.localeCompare(b.userId))) {
    const here = f.tasks.filter((t) => t.assigneeIds.includes(l.userId));
    if (!here.length) continue;
    out.push({
      id: `OVERLOADED:${l.userId}`,
      code: 'OVERLOADED',
      level: l.due >= 2 * l.limit ? 'RED' : 'AMBER',
      title: T.t('{name} has more work than fits', { name: nameOf(l.userId) }),
      detail: T.plural(
        l.due,
        { one: '{count} open task due in the next {days} working days, against a limit of {limit}; {inHere}.', other: '{count} open tasks due in the next {days} working days, against a limit of {limit}; {inHere}.' },
        { days: LOAD_WORKING_DAYS, limit: l.limit, inHere: T.plural(here.length, { one: '{count} of them is in this project', other: '{count} of them are in this project' }) },
      ),
      personIds: [l.userId],
      taskIds: here.map((t) => t.id),
      actions: [{ kind: 'handover', userId: l.userId, taskIds: here.map((t) => t.id) }],
    });
  }

  return out.map((w, i) => ({ w, i })).sort((a, b) => RANK[a.w.level] - RANK[b.w.level] || a.i - b.i).map((x) => x.w);
}

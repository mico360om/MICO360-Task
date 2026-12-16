import { PRIORITY_CHIPS, type PriorityChip, type PriorityReason, type PriorityRow, type PriorityTask, type ReschedulePatch } from '../api/dashboard';
import { dayText } from './i18n/day-words-l10n';
import { msg, plural, t } from './i18n';
import { shiftDayKey } from './due-date';
import type { WeekStart } from './calendar';

/**
 * 1.23.4 Smarter Dashboard — "My Priorities Today" in words: each row's reasons, the filter chips, the
 * first ten, Reschedule's quick days, and what a reschedule (and its Undo) sends. The server decides the
 * rows and their order (modules/dashboard/priorities.ts); this only says them.
 */

export const PRIORITIES_TITLE = msg('My Priorities Today');
export const PRIORITIES_EMPTY = msg('Nothing urgent — you’re clear for today.');
export const PRIORITIES_CHIP_EMPTY = msg('Nothing here right now.');
/** The list shows the first ten, then "Show all (23)". */
export const SHOWN_FIRST = 10;

export const CHIP_LABEL: Record<'all' | PriorityChip, string> = {
  all: msg('All'),
  overdue: msg('Overdue'),
  today: msg('Today'),
  approvals: msg('Approvals'),
  blocked: msg('Blocked'),
  upcoming: msg('Upcoming'),
  team: msg('Team'),
};

/** The chips above the list: Team only for administrators and the people who run projects. */
export function chipsShown(manager: boolean): ('all' | PriorityChip)[] {
  return ['all', ...PRIORITY_CHIPS.filter((c) => manager || c !== 'team')];
}


/** Whose a team row is: "Omar Ahmed", "Omar Ahmed +1". */
function whose(people: readonly { id?: string; name: string }[] | undefined): string {
  if (!people || people.length === 0) return '';
  return people.length > 1 ? t(' · {name} +{more}', { name: people[0]!.name, more: people.length - 1 }) : t(' · {name}', { name: people[0]!.name });
}

/** One reason in words ("Overdue 2 days", "Blocked by RIG-4"); a team row's names its people. */
export function reasonText(r: PriorityReason, assignees?: readonly { id?: string; name: string }[]): string {
  switch (r.code) {
    case 'overdue':
      return plural(r.days, { one: 'Overdue {count} day', other: 'Overdue {count} days' });
    case 'approval':
      return t('Waiting for your approval');
    case 'blocking':
      return plural(r.count, { one: 'Blocks {count} task', other: 'Blocks {count} tasks' });
    case 'due-today':
      return t('Due today');
    case 'urgent':
      return t('Urgent');
    case 'team-overdue':
      return plural(r.days, { one: 'Overdue {count} day', other: 'Overdue {count} days' }) + whose(assignees);
    case 'team-blocked':
      return t('Blocked (status)') + whose(assignees);
    case 'unassigned':
      return t('No one assigned');
    case 'blocked-status':
      return t('Blocked (status)');
    case 'blocked-by': {
      const [first, ...rest] = r.blockers;
      const by = first?.key ?? t('another task');
      return rest.length ? t('Blocked by {key} and {count} more', { key: by, count: rest.length }) : t('Blocked by {key}', { key: by });
    }
    case 'due-soon':
      return r.days === 1 ? t('Due tomorrow') : plural(r.days, { one: 'Due in {count} day', other: 'Due in {count} days' });
  }
}

/** A row's reasons in words: the strongest first, then the small tags. */
export function tagsOf(row: PriorityRow): string[] {
  return [row.reason, ...row.also].map((r) => reasonText(r, row.task?.assignees));
}

/**
 * How a reason looks, in the one colour scheme (1.23.8): late in the overdue red, blocked in the Blocked red,
 * due today in the due-soon amber, urgent in the Urgent red; waiting approvals keep the approvals' amber; the
 * rest quiet. (components/dashboard/PrioritiesWidget turns these into classes.)
 */
export type ReasonTone = 'overdue' | 'blocked' | 'soon' | 'urgent' | 'approval' | 'info' | 'neutral';
export function reasonTone(r: PriorityReason): ReasonTone {
  if (r.code === 'overdue' || r.code === 'team-overdue') return 'overdue';
  if (r.code === 'blocked-by' || r.code === 'blocked-status' || r.code === 'team-blocked') return 'blocked';
  if (r.code === 'due-today') return 'soon';
  if (r.code === 'urgent') return 'urgent';
  if (r.code === 'approval') return 'approval';
  if (r.code === 'blocking' || r.code === 'unassigned') return 'info';
  return 'neutral';
}

/** The rows a chip shows, the first ten unless all are asked for. */
export function rowsFor(rows: readonly PriorityRow[], chip: 'all' | PriorityChip, all: boolean): PriorityRow[] {
  const kept = chip === 'all' ? [...rows] : rows.filter((r) => r.chips.includes(chip));
  return all ? kept : kept.slice(0, SHOWN_FIRST);
}

/** The first day of next week in the company week (on the week's first day itself: a week later). */
export function nextWeekStart(today: string, weekStart: WeekStart): string {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const ahead = (weekStart - dow + 7) % 7 || 7;
  return shiftDayKey(today, ahead);
}

/** Reschedule's quick days: Today, Tomorrow, Next week — each with its day in words. */
export function rescheduleChoices(today: string, weekStart: WeekStart): { label: string; day: string; hint: string }[] {
  const at = (label: string, day: string) => ({ label, day, hint: dayText(day, { weekday: 'short', year: false }) });
  return [at(t('Today'), today), at(t('Tomorrow'), shiftDayKey(today, 1)), at(t('Next week'), nextWeekStart(today, weekStart))];
}

/**
 * A task's reschedule from the copy the row shows: the new due day; a start date after it moves to it
 * (the start ≤ due rule); a repeating task's newest copy moves only this occurrence (the calendar's "This
 * occurrence": the rule notes the day it replaced). `undo(version)` puts all of it back, from the saved copy.
 */
export function planTaskReschedule(task: PriorityTask, toDay: string): { patch: ReschedulePatch; undo: (version: number) => ReschedulePatch } {
  const patch: ReschedulePatch = { dueDate: toDay };
  const back: ReschedulePatch = { dueDate: task.dueDate };
  if (task.startDate && task.startDate > toDay) {
    patch.startDate = toDay;
    back.startDate = task.startAt;
  }
  if (task.recurrenceRule && task.dueDate) {
    patch.recurrenceRule = { ...task.recurrenceRule, resumeFrom: task.recurrenceRule.resumeFrom ?? task.dueDate };
    back.recurrenceRule = task.recurrenceRule;
  }
  return { patch: { ...patch, expectedVersion: task.version }, undo: (version) => ({ ...back, expectedVersion: version }) };
}

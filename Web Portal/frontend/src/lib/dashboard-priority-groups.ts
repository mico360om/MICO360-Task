import type { PriorityRow } from '../api/dashboard';
import { dayText } from './i18n/day-words-l10n';
import { shiftDayKey } from './due-date';
import { msg, plural, t } from './i18n';

/**
 * 1.23.41 "My Priorities Today" as a compact grouped list (owner, 18 Nov 2026): the groups in the owner's
 * order — Today · Overdue · Approvals · Blocked (only if any) · Upcoming · Team — five rows each, the
 * one-line row's due words, and the Overdue group's "Move all to today" / "Reschedule…". The server still
 * decides the rows and their ranking (modules/dashboard/priorities.ts); a group keeps that order.
 */

export type PriorityGroupId = 'today' | 'overdue' | 'approvals' | 'blocked' | 'upcoming' | 'team' | 'other';

export const GROUP_ORDER: readonly PriorityGroupId[] = ['today', 'overdue', 'approvals', 'blocked', 'upcoming', 'team', 'other'];

export const GROUP_LABEL: Record<PriorityGroupId, string> = {
  today: msg('Today'),
  overdue: msg('Overdue'),
  approvals: msg('Approvals'),
  blocked: msg('Blocked'),
  upcoming: msg('Upcoming'),
  team: msg('Team'),
  other: msg('Other priorities'),
};

/** What an empty group says. */
export const GROUP_EMPTY: Record<PriorityGroupId, string> = {
  today: msg('Nothing due today.'),
  overdue: msg('Nothing late.'),
  approvals: msg('Nothing waiting for your approval.'),
  blocked: msg('Nothing blocked.'),
  upcoming: msg('Nothing due in the next few days.'),
  team: msg('Nothing needs you on the team.'),
  other: msg('Nothing else.'),
};

/** A group shows five rows, then "Show more" (five more) and "Show all N". */
export const GROUP_FIRST = 5;

/**
 * The one group a row is under: approvals by kind; other people's work (the server's Team chip) under Team;
 * otherwise the first of Today, Overdue, Blocked, Upcoming it counts under; a row with no chip ("Urgent",
 * "Blocks 2 tasks" alone) under Other priorities.
 */
export function groupOf(row: PriorityRow): PriorityGroupId {
  if (row.kind === 'approval') return 'approvals';
  if (row.chips.includes('team')) return 'team';
  for (const g of ['today', 'overdue', 'blocked', 'upcoming'] as const) if (row.chips.includes(g)) return g;
  return 'other';
}

export interface PriorityGroup {
  id: PriorityGroupId;
  label: string;
  rows: PriorityRow[];
}

/** The groups to show, in order: Blocked and Other only when they have rows, Team only for the people who run projects. */
export function groupRows(rows: readonly PriorityRow[], { manager }: { manager: boolean }): PriorityGroup[] {
  const by = new Map<PriorityGroupId, PriorityRow[]>(GROUP_ORDER.map((g) => [g, []]));
  for (const r of rows) by.get(groupOf(r))!.push(r);
  return GROUP_ORDER.filter((g) => {
    const n = by.get(g)!.length;
    if (g === 'blocked' || g === 'other') return n > 0;
    if (g === 'team') return manager || n > 0;
    return true;
  }).map((g) => ({ id: g, label: t(GROUP_LABEL[g]), rows: by.get(g)! }));
}

/**
 * Redesign (24 Dec 2026): why the Overdue chip can say 16 while the Overdue group says 5. A chip counts every row that
 * is late — the person's own, their team's, an approval — but a row is drawn once, under one group. This says where
 * the rest of a group's chip is ("11 more under Team"), so the group and the note add up to the chip.
 */
export function moreUnder(rows: readonly PriorityRow[], id: PriorityGroupId): { id: PriorityGroupId; label: string; count: number }[] {
  if (id !== 'today' && id !== 'overdue' && id !== 'blocked' && id !== 'upcoming') return [];
  const n = new Map<PriorityGroupId, number>();
  for (const r of rows) {
    const g = groupOf(r);
    if (g !== id && r.chips.includes(id)) n.set(g, (n.get(g) ?? 0) + 1);
  }
  return GROUP_ORDER.filter((g) => n.has(g)).map((g) => ({ id: g, label: t(GROUP_LABEL[g]), count: n.get(g)! }));
}

/** Days between two 'YYYY-MM-DD' keys (b − a). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** A row's due day in a few words: "Today", "Tomorrow", "27 days late" (late: shown red), "Thu 20 Nov". */
export function dueLabel(due: string | null | undefined, today: string): { text: string; late: boolean } | null {
  if (!due) return null;
  const day = due.slice(0, 10);
  if (day === today) return { text: t('Today'), late: false };
  if (day === shiftDayKey(today, 1)) return { text: t('Tomorrow'), late: false };
  if (day < today) return { text: plural(daysBetween(day, today), { one: '{count} day late', other: '{count} days late' }), late: true };
  return { text: dayText(day, { weekday: 'short', year: day.slice(0, 4) !== today.slice(0, 4) }), late: false };
}

/** The task number a row shows (a checklist item: its task's), or null (an action item). */
export function rowKey(row: PriorityRow): string | null {
  return row.task?.key ?? row.checklistItem?.task.key ?? null;
}

/** What the row is called: the task's title, the action item, the checklist item. */
export function rowTitle(row: PriorityRow): string {
  return row.task?.title ?? row.actionItem?.description ?? row.checklistItem?.text ?? '';
}

/** "RIG-4: Pump check" — what the tick, the title and the ⋯ menu are named after. */
export function rowName(row: PriorityRow): string {
  const key = rowKey(row);
  const title = rowTitle(row);
  return key ? `${key}: ${title}` : title;
}

/** The rows the Overdue group's "Move all" changes (the ones the person may reschedule; never an approval), and how many stay. */
export function movableOverdue(rows: readonly PriorityRow[]): { movable: PriorityRow[]; staying: number; allTasks: boolean } {
  const can = (r: PriorityRow) =>
    r.kind === 'task' ? !!r.task?.can.reschedule : r.kind === 'action-item' ? !!r.actionItem?.can.reschedule : r.kind === 'checklist-item' ? !!r.checklistItem?.can.reschedule : false;
  const movable = rows.filter(can);
  return { movable, staying: rows.length - movable.length, allTasks: movable.every((r) => r.kind === 'task') };
}

/** The confirmation: "Move 22 tasks to today? 2 you can’t change will stay." */
export function bulkConfirmText({ count, staying, allTasks, day, today }: { count: number; staying: number; allTasks: boolean; day: string; today: string }): string {
  const when = dayText(day, { weekday: 'short', year: day.slice(0, 4) !== today.slice(0, 4) });
  const ask =
    day === today
      ? allTasks
        ? plural(count, { one: 'Move {count} task to today?', other: 'Move {count} tasks to today?' })
        : plural(count, { one: 'Move {count} item to today?', other: 'Move {count} items to today?' })
      : allTasks
        ? plural(count, { one: 'Move {count} task to {day}?', other: 'Move {count} tasks to {day}?' }, { day: when })
        : plural(count, { one: 'Move {count} item to {day}?', other: 'Move {count} items to {day}?' }, { day: when });
  return staying > 0 ? `${ask} ${plural(staying, { one: '{count} you can’t change will stay.', other: '{count} you can’t change will stay.' })}` : ask;
}

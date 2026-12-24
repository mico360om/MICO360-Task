import type { ActionItem } from '../api/meetings';
import { shiftDayKey, todayKey } from './due-date';
import { msg } from './i18n';
import { isActionItemOverdue } from './meetingFormat';
import { normalizeForSearch } from './text-normalize';

/**
 * My Action Items, grouped by when they are due (redesign, 24 Dec 2026): Overdue, Today, This week (the next seven
 * days), Later, No due date and — on "All" — Finished. Days are the company's, as everywhere on the page; the soonest
 * first inside a group. An empty group isn't there.
 */
export type ActionGroupId = 'overdue' | 'today' | 'week' | 'later' | 'none' | 'done';

const LABELS: Record<ActionGroupId, string> = {
  overdue: msg('Overdue'),
  today: msg('Today'),
  week: msg('Next 7 days'),
  later: msg('Later'),
  none: msg('Without a date'),
  done: msg('Finished'),
};
const ORDER: ActionGroupId[] = ['overdue', 'today', 'week', 'later', 'none', 'done'];

type Item = Pick<ActionItem, 'status' | 'dueDate'>;

export function actionGroupOf(item: Item, timeZone: string, now: Date = new Date()): ActionGroupId {
  if (item.status === 'COMPLETED' || item.status === 'CANCELLED') return 'done';
  if (!item.dueDate) return 'none';
  if (isActionItemOverdue(item, timeZone, now)) return 'overdue';
  const today = todayKey(timeZone, now);
  const day = item.dueDate.slice(0, 10);
  if (day <= today) return 'today';
  return day <= shiftDayKey(today, 7) ? 'week' : 'later';
}

export function groupActionItems<T extends Item>(items: readonly T[], timeZone: string, now: Date = new Date()): { id: ActionGroupId; label: string; items: T[] }[] {
  const by = new Map<ActionGroupId, T[]>(ORDER.map((id) => [id, []]));
  for (const i of items) by.get(actionGroupOf(i, timeZone, now))!.push(i);
  return ORDER.filter((id) => by.get(id)!.length > 0).map((id) => ({
    id,
    label: LABELS[id],
    items: [...by.get(id)!].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '', 'en')),
  }));
}

/** Every word typed is in the item's words, its task number or its meeting's name (any case, Arabic forms alike). */
export function matchesActionItem(item: Pick<ActionItem, 'description' | 'taskKey'>, meeting: string | null, search: string): boolean {
  const words = normalizeForSearch(search).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const text = normalizeForSearch(`${item.taskKey ?? ''} ${item.description} ${meeting ?? ''}`);
  return words.every((w) => text.includes(w));
}

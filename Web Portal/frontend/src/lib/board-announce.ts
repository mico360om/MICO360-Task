import type { KanbanColumnData } from '../components/KanbanColumn';
import { afterLastShown, dropIndex } from './board';
import { msg, t } from './i18n';

/**
 * 12 Dec 2026 (owner): the Kanban board with the keyboard and a screen reader. What is said, in plain words, as a
 * card is picked up, moved, dropped or put back (a polite live region on the board), and how to move one (read when
 * a card gets focus).
 */
export const BOARD_INSTRUCTIONS = msg('Press Space to pick up. Use arrow keys to move. Space to drop, Escape to cancel.');

/** Where a lifted card is, or would land: its column and place in it ("position 2 of 5"). */
export interface BoardSpot {
  columnId: string;
  column: string;
  position: number;
  total: number;
}

/** A column's cards that count (one fading out after a live change is neither moved nor counted). */
const cardsOf = (c: KanbanColumnData) => c.tasks.filter((t) => !t.leaving);

/**
 * Where the card `activeKey` would land over `overId` (a card's key or a column's id) — the same rule the board's
 * drop uses (dropIndex across columns; the place of the card it is over within its own). Null over nothing.
 */
export function spotOf(columns: KanbanColumnData[], activeKey: string, overId: string | null, belowOver: boolean, isShown?: (key: string) => boolean): BoardSpot | null {
  if (overId === null) return null;
  const source = columns.find((c) => cardsOf(c).some((t) => t.key === activeKey));
  const dest = columns.find((c) => cardsOf(c).some((t) => t.key === overId)) ?? columns.find((c) => c.id === overId);
  if (!source || !dest) return null;
  const cards = cardsOf(dest);
  if (dest.id === source.id) {
    const keys = cards.map((t) => t.key);
    // Board speed: a long column's empty space is below its last drawn card (afterLastShown).
    const at = overId === dest.id ? (isShown ? afterLastShown(keys, isShown) : keys.length) - 1 : keys.indexOf(overId);
    return { columnId: dest.id, column: dest.name, position: at + 1, total: keys.length };
  }
  const total = cards.filter((t) => t.key !== activeKey).length + 1;
  return { columnId: dest.id, column: dest.name, position: dropIndex({ ...dest, tasks: cards }, overId, activeKey, belowOver, isShown) + 1, total };
}

export const pickedUpText = (task: { key: string; title: string }, spot: BoardSpot) =>
  t('Picked up task {key} {title}. Column {column}, position {position} of {total}.', { key: task.key, title: task.title, column: spot.column, position: spot.position, total: spot.total });
export const movedText = (spot: BoardSpot) => t('Moved to {column}, position {position} of {total}.', { column: spot.column, position: spot.position, total: spot.total });
export const droppedText = (column: string) => t('Dropped in {column}.', { column });
export const cancelledText = (column: string) => t('Cancelled. Back in {column}.', { column });
/** Dropped in its own column where cards keep their own order (All projects, a filtered board, Month view). */
export const keepsOrderText = (column: string) => t('Back in {column}. Cards keep their own order here.', { column });
export const cantMoveText = (task: { key: string; title: string }, reason: string) => t('{key} can’t be moved. {reason}', { key: task.key, reason });
/** Read when a card that can't be moved gets focus. */
export const cantMoveHint = (reason: string) => t('Can’t be moved. {reason}', { reason });
/** A read-only board's reason when the page gives none. */
export const DEFAULT_LOCKED_REASON = msg('Cards on this board can’t be moved.');

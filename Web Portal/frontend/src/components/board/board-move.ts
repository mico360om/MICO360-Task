import { msg } from '../../lib/i18n';
import type { ApiTask } from '../../api/tasks';

/** What a card dropped in another column sends: the move, then its column's new order. */
export interface MoveApi {
  move: (id: string, columnId: string) => Promise<ApiTask>;
  reorder: (columnId: string, orderedIds: string[]) => Promise<unknown>;
}

/** The move's answer, and whether the card's place in the column was saved too. */
export interface MoveResult {
  moved: ApiTask;
  orderSaved: boolean;
}

/** Said when the card moved but its place in the column couldn't be saved. */
export const ORDER_NOT_SAVED = msg('Moved, but its place in the column wasn’t saved. Drag it again to put it in place.');

/**
 * Move a card to another column, then re-sequence that column so the card stays where it was dropped.
 *
 * 1.34.1 (review 7 Dec 2026, row 29): the two steps are two requests. Once the move is saved the task IS in
 * the new column, so a failed second step must not be reported as "it was put back" (and the card must not
 * be rolled back): the move's answer comes back with `orderSaved: false` instead. Only the move failing
 * throws.
 */
export async function moveThenOrder(api: MoveApi, id: string, toColumnId: string, orderedIds: string[]): Promise<MoveResult> {
  const moved = await api.move(id, toColumnId);
  // It went to wait for approval instead: no reorder of the column it never reached.
  if (orderedIds.length <= 1 || moved.columnId !== toColumnId) return { moved, orderSaved: true };
  try {
    await api.reorder(toColumnId, orderedIds);
    return { moved, orderSaved: true };
  } catch {
    return { moved, orderSaved: false };
  }
}

/**
 * May cards be put in order inside a column? Not on All projects (a status mixes projects), not while
 * some cards are hidden (filtered, searched, undated left off), not read-only or in Select mode.
 *
 * 1.34.1 (review 7 Dec 2026, row 31): not in Month view either. A column has one order (task positions);
 * a day board numbers that day's cards 0, 1, 2… and Month view numbers the whole month's cards 0, 1, 2…,
 * so ordering in one view undid the order set in the other. The order is set on a day board.
 */
export function canReorderCards(b: { isAll: boolean; isMonth: boolean; hiding: boolean; locked: boolean; selecting: boolean }): boolean {
  return !(b.isAll || b.isMonth || b.hiding || b.locked || b.selecting);
}

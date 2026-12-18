/**
 * Board speed (18 Dec 2026, the speed check's item 4): a column draws its first 50 cards and a "Show more" button
 * instead of every card at once (a 2,000-task project drew 42,900 screen elements and froze a phone for seconds).
 * The column's list, its count, board search, filters and every move still use ALL its cards; only drawing is cut.
 */
export const BOARD_PAGE = 50;

/** The cards a column draws: its first `limit`, plus the one just moved or reordered (`pinnedKey`) wherever it is. */
export function shownCards<T extends { key: string }>(tasks: T[], limit: number, pinnedKey?: string | null): T[] {
  if (tasks.length <= limit) return tasks;
  return tasks.filter((t, i) => i < limit || t.key === pinnedKey);
}

/** "Show more": the next page, never past the column. */
export function nextShown(limit: number, total: number, page: number = BOARD_PAGE): number {
  return Math.min(total, limit + page);
}

import { describe, it, expect } from 'vitest';
import { BOARD_PAGE, shownCards, nextShown } from './board-paging';
import { dropIndex } from './board';
import type { KanbanColumnData } from '../components/KanbanColumn';

const card = (key: string) => ({ key, title: key, priority: 'NORMAL' as const, dueDate: null, progress: 0, assignees: [] });
const col = (n: number): KanbanColumnData => ({ id: 'c', name: 'To do', color: '#000', tasks: Array.from({ length: n }, (_, i) => card(`K-${i + 1}`)) });

describe('board paging (speed, 18 Dec 2026): 50 cards per column, then "Show more"', () => {
  it('shows the first 50 cards of a long column', () => {
    expect(BOARD_PAGE).toBe(50);
    const shown = shownCards(col(120).tasks, BOARD_PAGE);
    expect(shown).toHaveLength(50);
    expect(shown[49]!.key).toBe('K-50');
  });

  it('a short column shows every card', () => {
    expect(shownCards(col(7).tasks, BOARD_PAGE)).toHaveLength(7);
  });

  it('a card just moved or reordered past the limit still shows, in its place', () => {
    const shown = shownCards(col(120).tasks, 50, 'K-90');
    expect(shown).toHaveLength(51);
    expect(shown[50]!.key).toBe('K-90');
  });

  it('"Show more" adds the next 50, never past the column', () => {
    expect(nextShown(50, 120)).toBe(100);
    expect(nextShown(100, 120)).toBe(120);
  });

  it('a card dropped on a column’s empty space lands after its last SHOWN card, not after hidden ones', () => {
    const dest = col(120);
    const shown = new Set(shownCards(dest.tasks, 50).map((t) => t.key));
    expect(dropIndex(dest, 'c', 'X-1', false, (k) => shown.has(k))).toBe(50);
    // Dropped on a card: its slot in the FULL column, as before.
    expect(dropIndex(dest, 'K-10', 'X-1', true, (k) => shown.has(k))).toBe(10);
    // Without the shown rule (everything drawn): the end, as before.
    expect(dropIndex(dest, 'c', 'X-1', false)).toBe(120);
  });
});

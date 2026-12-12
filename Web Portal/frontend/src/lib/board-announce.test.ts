import { describe, it, expect } from 'vitest';
import { BOARD_INSTRUCTIONS, cancelledText, cantMoveText, droppedText, movedText, pickedUpText, spotOf } from './board-announce';
import type { KanbanColumnData } from '../components/KanbanColumn';

const card = (key: string, title = key) => ({ key, title, priority: 'NORMAL' as const, dueDate: null, progress: 0, assignees: [] });
const columns: KanbanColumnData[] = [
  { id: 'todo', name: 'To do', color: '#3A6EA5', tasks: [card('ACME-11'), card('ACME-12', 'Fix gate'), card('ACME-13'), card('ACME-14'), card('ACME-15')] },
  { id: 'doing', name: 'In progress', color: '#B7791F', tasks: [card('ACME-21'), card('ACME-22')] },
  { id: 'done', name: 'Done', color: '#2E7D53', tasks: [] },
];

describe('board announcements: where a lifted card is', () => {
  it('lifted: its own column and place', () => {
    expect(spotOf(columns, 'ACME-12', 'ACME-12', false)).toEqual({ columnId: 'todo', column: 'To do', position: 2, total: 5 });
  });

  it('over the first card of another column: that card’s place, the column one longer', () => {
    expect(spotOf(columns, 'ACME-12', 'ACME-21', false)).toEqual({ columnId: 'doing', column: 'In progress', position: 1, total: 3 });
    expect(spotOf(columns, 'ACME-12', 'ACME-22', true)).toEqual({ columnId: 'doing', column: 'In progress', position: 3, total: 3 });
  });

  it('over an empty column: position 1 of 1', () => {
    expect(spotOf(columns, 'ACME-12', 'done', false)).toEqual({ columnId: 'done', column: 'Done', position: 1, total: 1 });
  });

  it('within its own column: the place of the card it is over', () => {
    expect(spotOf(columns, 'ACME-12', 'ACME-14', false)).toEqual({ columnId: 'todo', column: 'To do', position: 4, total: 5 });
    expect(spotOf(columns, 'ACME-12', 'todo', false)).toEqual({ columnId: 'todo', column: 'To do', position: 5, total: 5 });
  });

  it('over nothing: nowhere', () => {
    expect(spotOf(columns, 'ACME-12', null, false)).toBeNull();
    expect(spotOf(columns, 'NOPE-1', 'ACME-21', false)).toBeNull();
  });
});

describe('board announcements: the words', () => {
  it('plain words for every step', () => {
    expect(BOARD_INSTRUCTIONS).toBe('Press Space to pick up. Use arrow keys to move. Space to drop, Escape to cancel.');
    expect(pickedUpText({ key: 'ACME-12', title: 'Fix gate' }, { columnId: 'todo', column: 'To do', position: 2, total: 5 })).toBe('Picked up task ACME-12 Fix gate. Column To do, position 2 of 5.');
    expect(movedText({ columnId: 'doing', column: 'In progress', position: 1, total: 3 })).toBe('Moved to In progress, position 1 of 3.');
    expect(droppedText('In progress')).toBe('Dropped in In progress.');
    expect(cancelledText('To do')).toBe('Cancelled. Back in To do.');
    expect(cantMoveText({ key: 'ACME-12', title: 'Fix gate' }, 'This project is archived — reopen it first.')).toBe('ACME-12 can’t be moved. This project is archived — reopen it first.');
  });
});

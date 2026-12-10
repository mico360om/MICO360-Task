import { describe, it, expect, vi } from 'vitest';
import type { ApiTask } from '../../api/tasks';
import { canReorderCards, moveThenOrder } from './board-move';

const task = (columnId: string) => ({ id: 't1', key: 'T-1', columnId }) as unknown as ApiTask;

describe('1.34.1 (review 7 Dec 2026, row 29): a card dropped in another column', () => {
  it('moves, then saves its place in the column', async () => {
    const api = { move: vi.fn(async () => task('c2')), reorder: vi.fn(async () => ({})) };
    await expect(moveThenOrder(api, 't1', 'c2', ['t9', 't1'])).resolves.toEqual({ moved: task('c2'), orderSaved: true });
    expect(api.reorder).toHaveBeenCalledWith('c2', ['t9', 't1']);
  });

  it('is still moved when only saving its place fails (no “it was put back”)', async () => {
    const api = { move: vi.fn(async () => task('c2')), reorder: vi.fn(async () => { throw new Error('500'); }) };
    await expect(moveThenOrder(api, 't1', 'c2', ['t9', 't1'])).resolves.toEqual({ moved: task('c2'), orderSaved: false });
  });

  it('fails when the move itself fails', async () => {
    const api = { move: vi.fn(async () => { throw new Error('409'); }), reorder: vi.fn() };
    await expect(moveThenOrder(api, 't1', 'c2', ['t9', 't1'])).rejects.toThrow('409');
    expect(api.reorder).not.toHaveBeenCalled();
  });

  it('does not order a column the task never reached (it waits for approval elsewhere)', async () => {
    const api = { move: vi.fn(async () => task('c1')), reorder: vi.fn() };
    await expect(moveThenOrder(api, 't1', 'c2', ['t9', 't1'])).resolves.toEqual({ moved: task('c1'), orderSaved: true });
    expect(api.reorder).not.toHaveBeenCalled();
  });
});

describe('1.34.1 (review 7 Dec 2026, row 31): putting cards in order', () => {
  const day = { isAll: false, isMonth: false, hiding: false, locked: false, selecting: false };
  it('works on a day board', () => expect(canReorderCards(day)).toBe(true));
  it('is off in Month view (one column order can’t serve both a day and a whole month)', () => expect(canReorderCards({ ...day, isMonth: true })).toBe(false));
  it('stays off on All projects, while cards are hidden, read-only, or in Select mode', () => {
    for (const k of ['isAll', 'hiding', 'locked', 'selecting'] as const) expect(canReorderCards({ ...day, [k]: true })).toBe(false);
  });
});

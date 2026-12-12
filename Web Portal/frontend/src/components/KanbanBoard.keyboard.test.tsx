import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KanbanBoard } from './KanbanBoard';
import type { KanbanColumnData } from './KanbanColumn';
import type { TaskCardTask } from './TaskCard';

/**
 * 12 Dec 2026 (owner): the board with the keyboard and a screen reader. Tab reaches a card, Space picks it up,
 * the arrows move it (left/right between columns, up/down within one), Space or Enter drops it, Escape puts it
 * back. Every step is said in a polite live region, and a drop calls the same onMove / onReorder as a drag.
 *
 * jsdom does no layout, so the columns and cards get boxes here: columns 300px apart, cards 100px apart in each.
 */
const mk = (key: string, title: string): TaskCardTask => ({ key, title, priority: 'NORMAL', dueDate: '2099-01-01', progress: 0, assignees: [] });
const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function cardBox(card: Element): DOMRect {
  const col = card.closest('section[aria-label]')!;
  const at = Array.from(col.querySelectorAll('[data-card-key]')).indexOf(card);
  const left = Array.from(document.querySelectorAll('section[aria-label]')).indexOf(col) * 300;
  return box(left + 10, 60 + at * 100, 260, 80);
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const overlay = this.matches('[data-drag-overlay]') ? this : this.querySelector(':scope > [data-drag-overlay]');
    if (overlay) {
      const card = document.querySelector(`[data-card-key="${overlay.getAttribute('data-drag-overlay')}"]`);
      return card ? cardBox(card) : box(0, 0, 0, 0);
    }
    if (this.matches('section[aria-label]')) return box(Array.from(document.querySelectorAll('section[aria-label]')).indexOf(this) * 300, 0, 280, 1000);
    if (this.matches('[data-card-key]')) return cardBox(this);
    return box(0, 0, 1200, 1000);
  });
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(() => vi.restoreAllMocks());

const board = (): KanbanColumnData[] => [
  { id: 'todo', name: 'To do', color: '#3A6EA5', tasks: [mk('ACME-11', 'Order cones'), mk('ACME-12', 'Fix gate'), mk('ACME-13', 'Paint fence')] },
  { id: 'doing', name: 'In progress', color: '#B7791F', tasks: [mk('ACME-21', 'Check pumps'), mk('ACME-22', 'Wire lights')] },
  { id: 'done', name: 'Done', color: '#2E7D53', tasks: [] },
];

const live = () => screen.getByTestId('board-live');
/** A key the way the KeyboardSensor hears it (on the card, then on the window while lifted). */
async function press(code: 'Space' | 'Enter' | 'Escape' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown') {
  const key = code === 'Space' ? ' ' : code;
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { code, key });
    await new Promise((r) => setTimeout(r, 0));
  });
}
const cardOf = (key: string) => screen.getByRole('button', { name: new RegExp(`^${key}:`) });

describe('Kanban board: keyboard moves with plain-words announcements', () => {
  it('Tab reaches a card, which says how to move it (and has a visible focus ring)', async () => {
    render(<KanbanBoard columns={board()} onMove={vi.fn()} onReorder={vi.fn()} />);
    await userEvent.tab(); // the board's scroll area
    await userEvent.tab(); // the first column's Collapse button
    await userEvent.tab();
    const card = cardOf('ACME-11');
    expect(card).toHaveFocus();
    const describedBy = card.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)).toHaveTextContent('Press Space to pick up. Use arrow keys to move. Space to drop, Escape to cancel.');
    expect(card.className).toMatch(/focus-visible:ring-2/);
  });

  it('the live region is polite', () => {
    render(<KanbanBoard columns={board()} onMove={vi.fn()} />);
    expect(live()).toHaveAttribute('aria-live', 'polite');
    expect(live()).toHaveAttribute('role', 'status');
  });

  it('Space picks up, Right moves to the next column, Space drops: the same onMove as a drag, each step said', async () => {
    const onMove = vi.fn();
    render(<KanbanBoard columns={board()} onMove={onMove} onReorder={vi.fn()} />);
    cardOf('ACME-12').focus();
    await press('Space');
    await waitFor(() => expect(live()).toHaveTextContent('Picked up task ACME-12 Fix gate. Column To do, position 2 of 3.'));
    expect(cardOf('ACME-12')).toHaveAttribute('data-picked-up', 'true');
    await press('ArrowRight');
    await waitFor(() => expect(live()).toHaveTextContent('Moved to In progress, position 1 of 3.'));
    await press('Space');
    await waitFor(() => expect(live()).toHaveTextContent('Dropped in In progress.'));
    expect(onMove).toHaveBeenCalledWith('ACME-12', 'doing', 0);
  });

  it('Enter drops too, and Left reaches an empty column', async () => {
    const onMove = vi.fn();
    const cols = board();
    cols.reverse(); // Done (empty) | In progress | To do
    render(<KanbanBoard columns={cols} onMove={onMove} />);
    cardOf('ACME-21').focus();
    await press('Space');
    await press('ArrowLeft');
    await waitFor(() => expect(live()).toHaveTextContent('Moved to Done, position 1 of 1.'));
    await press('Enter');
    await waitFor(() => expect(live()).toHaveTextContent('Dropped in Done.'));
    expect(onMove).toHaveBeenCalledWith('ACME-21', 'done', 0);
  });

  it('Down moves within the column: the same onReorder as a drag', async () => {
    const onReorder = vi.fn();
    render(<KanbanBoard columns={board()} onMove={vi.fn()} onReorder={onReorder} />);
    cardOf('ACME-11').focus();
    await press('Space');
    await press('ArrowDown');
    await waitFor(() => expect(live()).toHaveTextContent('Moved to To do, position 2 of 3.'));
    await press('Space');
    await waitFor(() => expect(onReorder).toHaveBeenCalledWith('todo', ['ACME-12', 'ACME-11', 'ACME-13']));
  });

  it('Escape cancels: nothing is moved, and it says where the card is', async () => {
    const onMove = vi.fn();
    const onReorder = vi.fn();
    render(<KanbanBoard columns={board()} onMove={onMove} onReorder={onReorder} />);
    cardOf('ACME-12').focus();
    await press('Space');
    await press('ArrowRight');
    await press('Escape');
    await waitFor(() => expect(live()).toHaveTextContent('Cancelled. Back in To do.'));
    expect(onMove).not.toHaveBeenCalled();
    expect(onReorder).not.toHaveBeenCalled();
    expect(cardOf('ACME-12')).not.toHaveAttribute('data-picked-up');
  });

  it('after a keyboard drop the keyboard stays on the card, in the column it landed in', async () => {
    const onMove = vi.fn();
    const view = render(<KanbanBoard columns={board()} onMove={onMove} />);
    cardOf('ACME-12').focus();
    await press('Space');
    await press('ArrowRight');
    await press('Space');
    await waitFor(() => expect(onMove).toHaveBeenCalled());
    // The page moves the card (its optimistic update): it is drawn again in In progress.
    const moved = board();
    const [card] = moved[0]!.tasks.splice(1, 1);
    moved[1]!.tasks.unshift(card!);
    view.rerender(<KanbanBoard columns={moved} onMove={onMove} />);
    await waitFor(() => expect(cardOf('ACME-12')).toHaveFocus());
    expect(cardOf('ACME-12').closest('section')).toHaveAttribute('aria-label', 'In progress');
  });

  it('Enter on a card at rest still opens it (it is not picked up)', async () => {
    const onTaskClick = vi.fn();
    render(<KanbanBoard columns={board()} onMove={vi.fn()} onTaskClick={onTaskClick} />);
    cardOf('ACME-12').focus();
    await press('Enter');
    expect(onTaskClick).toHaveBeenCalledWith('ACME-12');
    expect(live()).toHaveTextContent('');
  });
});

describe('Kanban board: cards that can’t be moved say so', () => {
  it('a read-only board: Space says why instead of picking the card up; focus tells it too', async () => {
    render(<KanbanBoard columns={board()} lockedReason="This project is archived — reopen it first." />);
    const card = cardOf('ACME-12');
    expect(document.getElementById(card.getAttribute('aria-describedby')!)).toHaveTextContent('Can’t be moved. This project is archived — reopen it first.');
    card.focus();
    await press('Space');
    await waitFor(() => expect(live()).toHaveTextContent('ACME-12 can’t be moved. This project is archived — reopen it first.'));
    expect(card).not.toHaveAttribute('data-picked-up');
  });
});

describe('Kanban board: “Move to column…” in each card’s menu (no dragging needed)', () => {
  it('chooses a column and calls the same onMove, at the end of that column; the column it is in can’t be chosen', async () => {
    const onMove = vi.fn();
    render(<KanbanBoard columns={board()} onMove={onMove} />);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for ACME-12' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move to column…' }));
    const dialog = screen.getByRole('dialog', { name: 'Move ACME-12 to…' });
    expect(within(dialog).getByRole('button', { name: /To do/ })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'In progress' }));
    expect(onMove).toHaveBeenCalledWith('ACME-12', 'doing', 2);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(live()).toHaveTextContent('Moved ACME-12 to In progress.');
  });

  it('keeps the board’s own menu items', async () => {
    const dup = vi.fn();
    render(<KanbanBoard columns={board()} onMove={vi.fn()} cardMenu={() => [{ label: 'Duplicate…', onSelect: dup }]} />);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for ACME-12' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Duplicate…', 'Move to column…']);
  });

  it('not on a read-only board', () => {
    render(<KanbanBoard columns={board()} />);
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });
});

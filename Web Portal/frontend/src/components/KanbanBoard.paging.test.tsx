import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KanbanBoard } from './KanbanBoard';
import type { KanbanColumnData } from './KanbanColumn';
import type { TaskCardTask } from './TaskCard';

const mk = (key: string): TaskCardTask => ({ key, title: `Title ${key}`, priority: 'NORMAL', dueDate: '2099-01-01', progress: 0, assignees: [] });
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => mk(`${prefix}-${i + 1}`));
const cards = (region: HTMLElement) => region.querySelectorAll('[data-card-key]').length;

describe('Board speed (18 Dec 2026): a long column draws 50 cards, then "Show more"', () => {
  const board = (): KanbanColumnData[] => [
    { id: 'todo', name: 'To do', color: '#3A6EA5', tasks: many('ACME', 120) },
    { id: 'done', name: 'Done', color: '#2E7D53', tasks: many('DONE', 3) },
  ];

  it('draws the first 50, keeps the count of all, and shows more on request until the column is done', async () => {
    render(<KanbanBoard columns={board()} onMove={vi.fn()} onReorder={vi.fn()} />);
    const todo = screen.getByRole('region', { name: 'To do' });
    expect(cards(todo)).toBe(50);
    expect(within(todo).getByTestId('column-count')).toHaveTextContent('120');
    await userEvent.click(within(todo).getByRole('button', { name: 'Show 50 more' }));
    expect(cards(todo)).toBe(100);
    await userEvent.click(within(todo).getByRole('button', { name: 'Show 20 more' }));
    expect(cards(todo)).toBe(120);
    expect(within(todo).queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull();
    // A short column has no button.
    expect(within(screen.getByRole('region', { name: 'Done' })).queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull();
  });

  it('board search: the page passes every match, so a match past the first 50 shows', () => {
    const found = [mk('ACME-97'), mk('ACME-118')];
    render(<KanbanBoard columns={[{ id: 'todo', name: 'To do', color: '#3A6EA5', tasks: found, total: 120 }]} />);
    expect(screen.getByText('Title ACME-118')).toBeInTheDocument();
  });

  it('“Move to column…” into a long column: moved to its end, and the card still shows there (not hidden past 50)', async () => {
    const onMove = vi.fn();
    const cols: KanbanColumnData[] = [
      { id: 'todo', name: 'To do', color: '#3A6EA5', tasks: many('ACME', 60) },
      { id: 'done', name: 'Done', color: '#2E7D53', tasks: [mk('DONE-1')] },
    ];
    const { rerender } = render(<KanbanBoard columns={cols} onMove={onMove} />);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for DONE-1' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move to column…' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'To do' }));
    expect(onMove).toHaveBeenCalledWith('DONE-1', 'todo', 60);
    // The page moves it (as Board does): last in To do, card 61 of 61.
    rerender(<KanbanBoard columns={[{ ...cols[0]!, tasks: [...cols[0]!.tasks, mk('DONE-1')] }, { ...cols[1]!, tasks: [] }]} onMove={onMove} />);
    const todo = screen.getByRole('region', { name: 'To do' });
    expect(within(todo).getByText('Title DONE-1')).toBeInTheDocument();
    expect(cards(todo)).toBe(51);
    expect(within(todo).getByRole('button', { name: 'Show 10 more' })).toBeInTheDocument();
  });
});

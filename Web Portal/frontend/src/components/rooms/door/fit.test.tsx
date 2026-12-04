import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FitList, FitPager } from './fit';

// Owner rule (4 Dec 2026): a door screen never scrolls — a list shows the rows that fit its box and "+N more" (or
// pages with Previous / Next for the names at the door). jsdom has no layout, so the boxes are given here: the list
// 100 px tall, each row 28 px with 30 px steps, the "+N more" line 20 px.
const rectOf = (el: Element): DOMRect => {
  const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 200, width: 200, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  if (el.hasAttribute('data-fit-list')) return box(0, 100);
  if (el.hasAttribute('data-fit-probe')) return box(0, 20);
  if (el.hasAttribute('data-fit-item')) return box([...el.parentElement!.children].filter((c) => c.hasAttribute('data-fit-item')).indexOf(el) * 30, 28);
  return box(0, 0);
};
let restore: Array<() => void> = [];
beforeEach(() => {
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    return rectOf(this);
  };
  const ch = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get() { return (this as Element).hasAttribute('data-fit-list') ? 100 : 0; } });
  restore = [() => (Element.prototype.getBoundingClientRect = rect), () => Object.defineProperty(Element.prototype, 'clientHeight', ch)];
});
afterEach(() => restore.forEach((r) => r()));

const items = ['a', 'b', 'c', 'd', 'e'];

describe('door lists that fit', () => {
  it('shows the rows that fit, leaving room for "+N more"', () => {
    render(<FitList items={items} keyOf={(x) => x} label="Today" render={(x) => <span>row {x}</span>} more={(n) => <span>+{n} more later today</span>} />);
    // 3 rows end inside 100 px, but then "+N more" (20 px) wouldn't: 2 rows and "+3 more".
    expect(screen.getAllByText(/^row /).map((e) => e.textContent)).toEqual(['row a', 'row b']);
    expect(screen.getByText('+3 more later today')).toBeTruthy();
  });

  it('all rows fit: no "+N more"; a cap before the list still counts', () => {
    const { rerender } = render(<FitList items={['a', 'b']} keyOf={(x) => x} render={(x) => <span>row {x}</span>} more={(n) => <span>+{n} more</span>} />);
    expect(screen.getAllByText(/^row /)).toHaveLength(2);
    expect(screen.queryByText(/more/)).toBeNull();
    rerender(<FitList items={['a', 'b']} extra={4} keyOf={(x) => x} render={(x) => <span>row {x}</span>} more={(n) => <span>+{n} more</span>} />);
    expect(screen.getByText('+4 more')).toBeTruthy();
  });

  it('the names at the door page with Previous / Next instead of scrolling', async () => {
    const people = Array.from({ length: 10 }, (_, i) => `Person ${i + 1}`);
    render(<FitPager items={people} keyOf={(x) => x} label="People" render={(x) => <button type="button">{x}</button>} />);
    // 3 rows end inside 100 px: pages of 3.
    expect(screen.getAllByRole('button', { name: /^Person/ }).map((b) => b.textContent)).toEqual(['Person 1', 'Person 2', 'Person 3']);
    expect(screen.getByText('Page 1 of 4')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getAllByRole('button', { name: /^Person/ }).map((b) => b.textContent)).toEqual(['Person 4', 'Person 5', 'Person 6']);
    expect(screen.getByText('Page 2 of 4')).toBeTruthy();
  });
});

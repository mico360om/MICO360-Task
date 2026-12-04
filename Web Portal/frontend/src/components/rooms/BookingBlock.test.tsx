import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookingBlock } from './BookingBlock';

// 1.28.1 (owner): on the Rooms page timeline a short booking on a long day is a thin, cut-off block. Its full
// title and time show on hover, on keyboard focus and on a tap (a title attribute alone never shows on touch).
const block = () =>
  render(
    <ul>
      <BookingBlock title="Weekly site coordination with the contractor" time="10:00 AM – 10:15 AM" mine left={40} width={2} />
    </ul>,
  );

describe('a booking on the Rooms timeline', () => {
  it('is a focusable control named with its full title and time', () => {
    block();
    const b = screen.getByRole('button', { name: 'Weekly site coordination with the contractor, 10:00 AM – 10:15 AM' });
    expect(b.tabIndex).toBe(0);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('keyboard focus shows the full title and time; Escape and moving away hide it', async () => {
    block();
    await userEvent.tab();
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('Weekly site coordination with the contractor');
    expect(tip.textContent).toContain('10:00 AM – 10:15 AM');
    expect(screen.getByRole('button').getAttribute('aria-describedby')).toBe(tip.id);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
    await userEvent.tab({ shift: true });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('hover shows it; leaving hides it', () => {
    block();
    fireEvent.mouseEnter(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.mouseLeave(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('a tap shows it, a second tap hides it, and a tap elsewhere hides it', () => {
    block();
    const b = screen.getByRole('button');
    fireEvent.click(b);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.click(b);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.click(b);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('a real tap (pointer down, the browser’s stand-in mouse enter, focus, click) leaves it shown', () => {
    block();
    const b = screen.getByRole('button');
    // jsdom has no PointerEvent: a plain event that says it came from a finger.
    const down = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(down, 'pointerType', { value: 'touch' });
    fireEvent(b, down);
    fireEvent.mouseEnter(b);
    b.focus();
    fireEvent.click(b);
    expect(screen.getByRole('tooltip')).toBeTruthy();
  });

  it('owner 4 Dec: a finished booking stays on the timeline, faded, saying how it finished', async () => {
    render(
      <ul>
        <BookingBlock title="Site review" time="9:00 AM – 9:40 AM" mine={false} left={10} width={5} note="Ended early" finished />
      </ul>,
    );
    const b = screen.getByRole('button', { name: 'Site review, 9:00 AM – 9:40 AM, Ended early' });
    expect(b.getAttribute('data-finished')).toBe('true');
    await userEvent.tab();
    expect(screen.getByRole('tooltip').textContent).toContain('Ended early');
  });
});


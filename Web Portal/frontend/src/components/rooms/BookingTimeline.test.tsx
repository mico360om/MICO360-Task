import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookingTimeline } from './BookingTimeline';

// Owner, 5 Dec 2026 ("drag can be zoomed"): the whole day makes a 15-minute booking a sliver — zoom in to 6 hours or
// 2 hours around the booking, move earlier / later, and zoom back out to the whole day.
const day = { from: 0, to: 24 };
const slider = () => screen.getByRole('slider', { name: 'Booking time' });
const leftOf = (el: HTMLElement) => parseFloat(el.style.insetInlineStart);

describe('BookingTimeline zoom', () => {
  it('starts on the whole day; zooming in shows 6 hours, then 2 hours, around the booking', async () => {
    const user = userEvent.setup();
    render(<BookingTimeline hours={day} start={23 * 60 + 15} end={23 * 60 + 30} clash={false} others={[]} onChange={vi.fn()} />);
    expect(screen.getByText('Whole day')).toBeTruthy();
    expect(leftOf(slider())).toBeCloseTo((23.25 / 24) * 100, 1);
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('6 hours')).toBeTruthy();
    // 6 hours ending at midnight (the day's end): 6 PM – 12 AM, the booking at 5¼ of 6 hours.
    expect(leftOf(slider())).toBeCloseTo((5.25 / 6) * 100, 1);
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('2 hours')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    expect(leftOf(slider())).toBeCloseTo((1.25 / 2) * 100, 1);
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByText('Whole day')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });

  it('Earlier and Later move the zoomed view; another booking outside it is left out', async () => {
    const user = userEvent.setup();
    // Another booking 9–10 AM (37.5% … 41.67% of the day).
    const others = [{ id: 'o1', left: 37.5, width: 100 / 24, time: '9:00 AM – 10:00 AM' }];
    const { container } = render(<BookingTimeline hours={day} start={12 * 60} end={13 * 60} clash={false} others={others} onChange={vi.fn()} />);
    expect(container.querySelectorAll('[data-other-booking]')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    // 2 hours around 12–1 PM: 11:30 AM – 1:30 PM; 9–10 AM is outside.
    expect(container.querySelectorAll('[data-other-booking]')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    // Each Earlier moves half the view (1 hour): 9:30 – 11:30 AM shows the 9–10 AM booking.
    expect(container.querySelectorAll('[data-other-booking]')).toHaveLength(1);
    expect(screen.getByText(/9:30 AM – 11:30 AM/)).toBeTruthy();
  });

  it('dragging while zoomed moves by the zoomed scale', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<BookingTimeline hours={day} start={12 * 60} end={13 * 60} clash={false} others={[]} onChange={onChange} />);
    const track = container.querySelector('[data-booking-track]') as HTMLElement;
    track.getBoundingClientRect = () => ({ left: 0, right: 600, width: 600, top: 0, bottom: 56, height: 56, x: 0, y: 0, toJSON: () => ({}) });
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    // 2 hours over 600 px: 100 px = 20 minutes → snaps to 15.
    const ev = (type: string, x: number) => Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }), { pointerType: 'mouse', pointerId: 1 });
    slider().dispatchEvent(ev('pointerdown', 300));
    track.dispatchEvent(ev('pointermove', 400));
    expect(onChange).toHaveBeenLastCalledWith({ start: 12 * 60 + 15, end: 13 * 60 + 15 }, 'move');
  });
});

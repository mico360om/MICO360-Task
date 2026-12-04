import { describe, expect, it } from 'vitest';
import { bookingStartFor, clockLabel, dragTimes, hhmm, minutesOf, nowMinutes, slotAt } from './room-slot';
import { hourLabelStep } from './room-slot';

const DAY = { from: 7, to: 20 };

describe('room-slot (1.29.1 click and drag a booking time)', () => {
  it('reads and writes times', () => {
    expect(hhmm(930)).toBe('15:30');
    expect(hhmm(0)).toBe('00:00');
    expect(minutesOf('09:45')).toBe(585);
    expect(minutesOf('')).toBeNull();
    expect(clockLabel(930)).toBe('3:30 PM');
    expect(clockLabel(0)).toBe('12:00 AM');
    expect(clockLabel(720)).toBe('12:00 PM');
  });

  it('the slot under the pointer is rounded down to 15 minutes and stays on the day', () => {
    // 7 AM–8 PM is 780 minutes: half way is 1:30 PM.
    expect(slotAt(0.5, DAY)).toBe(13 * 60 + 30);
    // 8:44 AM → 8:30 AM.
    expect(slotAt((104 / 780), DAY)).toBe(8 * 60 + 30);
    expect(slotAt(0, DAY)).toBe(7 * 60);
    expect(slotAt(1, DAY)).toBe(20 * 60 - 15);
    expect(slotAt(-3, DAY)).toBe(7 * 60);
    expect(slotAt(Number.NaN, DAY)).toBe(7 * 60);
  });

  it('a clicked time already gone today starts at the next 15 minutes from now', () => {
    expect(bookingStartFor('2027-01-12', '2027-01-12', 9 * 60, 10 * 60 + 7)).toBe(10 * 60 + 15);
    expect(bookingStartFor('2027-01-12', '2027-01-12', 15 * 60, 10 * 60 + 7)).toBe(15 * 60);
    // Another day: the clicked time as it is.
    expect(bookingStartFor('2027-01-13', '2027-01-12', 9 * 60, 10 * 60 + 7)).toBe(9 * 60);
    expect(bookingStartFor('2027-01-12', '2027-01-12', 9 * 60, 10 * 60)).toBe(10 * 60);
  });

  it('now in the room’s time zone', () => {
    expect(nowMinutes('Asia/Muscat', new Date('2027-01-12T06:20:00Z'))).toBe(10 * 60 + 20);
  });

  it('dragging the block keeps its length; dragging an edge changes it; both snap and stay on the day', () => {
    const at = { start: 600, end: 660 };
    const b = { min: 420, max: 1200 };
    expect(dragTimes('move', at, 37, b)).toEqual({ start: 630, end: 690 });
    expect(dragTimes('move', at, -500, b)).toEqual({ start: 420, end: 480 });
    expect(dragTimes('move', at, 900, b)).toEqual({ start: 1140, end: 1200 });
    expect(dragTimes('start', at, -30, b)).toEqual({ start: 570, end: 660 });
    expect(dragTimes('start', at, 120, b)).toEqual({ start: 645, end: 660 });
    expect(dragTimes('end', at, 44, b)).toEqual({ start: 600, end: 705 });
    expect(dragTimes('end', at, -120, b)).toEqual({ start: 600, end: 615 });
  });
});

describe('owner 4 Dec: hour labels on a whole-day timeline', () => {
  it('every hour on a short day; every 3 hours on a whole day (every 6 on a phone)', () => {
    expect(hourLabelStep(13, false)).toBe(1);
    expect(hourLabelStep(24, false)).toBe(3);
    expect(hourLabelStep(24, true)).toBe(6);
    expect(hourLabelStep(13, true)).toBe(2);
  });
});

import { describe, it, expect } from 'vitest';
import { blockOf, dayOf, dayRange, defaultSlot, timeRange } from './room-day';

// 1.28 Rooms page: the day's timeline (7 AM–8 PM, room time) and a new booking's first times.
const TZ = 'Asia/Muscat'; // UTC+4

describe('room day timeline', () => {
  it('places a 10–11 AM booking a ninth of the way along a 13-hour day', () => {
    const b = blockOf({ startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z' }, '2027-01-12', TZ)!;
    expect(b.left).toBeCloseTo((180 / 780) * 100);
    expect(b.width).toBeCloseTo((60 / 780) * 100);
  });
  it('cuts a booking to the timeline, and leaves out one outside it', () => {
    expect(blockOf({ startAt: '2027-01-12T01:00:00Z', endAt: '2027-01-12T04:00:00Z' }, '2027-01-12', TZ)!.left).toBe(0); // 5–8 AM
    expect(blockOf({ startAt: '2027-01-12T17:00:00Z', endAt: '2027-01-12T18:00:00Z' }, '2027-01-12', TZ)).toBeNull(); // 9–10 PM
  });
  it('a booking running past midnight fills to the end of its first day', () => {
    const b = blockOf({ startAt: '2027-01-12T14:00:00Z', endAt: '2027-01-12T21:00:00Z' }, '2027-01-12', TZ)!; // 6 PM – 1 AM
    expect(b.left + b.width).toBeCloseTo(100);
  });
  it('review: a booking ending at 7 AM sits before the timeline; one ending at midnight runs to its end', () => {
    expect(blockOf({ startAt: '2027-01-12T02:00:00Z', endAt: '2027-01-12T03:00:00Z' }, '2027-01-12', TZ)).toBeNull(); // 6–7 AM
    const late = blockOf({ startAt: '2027-01-12T15:00:00Z', endAt: '2027-01-12T20:00:00Z' }, '2027-01-12', TZ)!; // 7 PM – midnight
    expect(late.left).toBeCloseTo((720 / 780) * 100);
    expect(late.left + late.width).toBeCloseTo(100);
  });
  it('words and days in the room’s time zone', () => {
    expect(timeRange('2027-01-12T06:00:00Z', '2027-01-12T07:00:00Z', TZ)).toBe('10:00 AM–11:00 AM');
    expect(dayOf('2027-01-12T21:00:00Z', TZ)).toBe('2027-01-13');
  });
  it('a new booking: the next half hour today, else 9 AM; half an hour long', () => {
    expect(defaultSlot('2027-01-12', '2027-01-12', TZ, new Date('2027-01-12T06:10:00Z'))).toEqual({ start: '2027-01-12T10:30', end: '2027-01-12T11:00' });
    expect(defaultSlot('2027-01-14', '2027-01-12', TZ)).toEqual({ start: '2027-01-14T09:00', end: '2027-01-14T09:30' });
  });

  it('QA: the timeline widens to show bookings outside 7 AM–8 PM (whole hours), never narrower', () => {
    const at = (b: { startAt: string; endAt: string }) => ({ ...b, timeZone: TZ });
    expect(dayRange([], '2027-01-12')).toEqual({ from: 7, to: 20 });
    expect(dayRange([at({ startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z' })], '2027-01-12')).toEqual({ from: 7, to: 20 });
    // 10:30–11:15 PM, and 5:45–6:30 AM
    const late = at({ startAt: '2027-01-12T18:30:00Z', endAt: '2027-01-12T19:15:00Z' });
    const early = at({ startAt: '2027-01-12T01:45:00Z', endAt: '2027-01-12T02:30:00Z' });
    expect(dayRange([late, early], '2027-01-12')).toEqual({ from: 5, to: 24 });
    // From the day before / into the next day: the whole of this day's side.
    expect(dayRange([at({ startAt: '2027-01-11T18:00:00Z', endAt: '2027-01-12T21:00:00Z' })], '2027-01-12')).toEqual({ from: 0, to: 24 });
    // A 10:30 PM booking now shows on the widened timeline.
    const range = dayRange([late], '2027-01-12');
    const b = blockOf(late, '2027-01-12', TZ, range)!;
    expect(b).not.toBeNull();
    expect(b.left).toBeCloseTo((((22.5 - 7) * 60) / (17 * 60)) * 100);
    expect(b.left + b.width).toBeCloseTo((((23.25 - 7) * 60) / (17 * 60)) * 100);
  });
});

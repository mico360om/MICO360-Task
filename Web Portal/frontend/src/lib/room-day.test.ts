import { describe, it, expect } from 'vitest';
import { blockOf, dayOf, dayRange, defaultSlot, timeRange } from './room-day';

// 1.28 Rooms page: the day's timeline (owner 4 Dec: the whole day, 12 AM to 12 AM, room time) and a new booking's first times.
const TZ = 'Asia/Muscat'; // UTC+4
const WORK = { from: 7, to: 20 }; // a part of the day, for the cutting rules

describe('room day timeline', () => {
  it('places a 10–11 AM booking at 10/24 of the whole day, an hour wide', () => {
    const b = blockOf({ startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z' }, '2027-01-12', TZ)!;
    expect(b.left).toBeCloseTo((10 / 24) * 100);
    expect(b.width).toBeCloseTo((1 / 24) * 100);
  });
  it('cuts a booking to the hours shown, and leaves out one outside them', () => {
    expect(blockOf({ startAt: '2027-01-12T01:00:00Z', endAt: '2027-01-12T04:00:00Z' }, '2027-01-12', TZ, WORK)!.left).toBe(0); // 5–8 AM
    expect(blockOf({ startAt: '2027-01-12T17:00:00Z', endAt: '2027-01-12T18:00:00Z' }, '2027-01-12', TZ, WORK)).toBeNull(); // 9–10 PM
  });
  it('a booking running past midnight fills to the end of its first day', () => {
    const b = blockOf({ startAt: '2027-01-12T14:00:00Z', endAt: '2027-01-12T21:00:00Z' }, '2027-01-12', TZ)!; // 6 PM – 1 AM
    expect(b.left + b.width).toBeCloseTo(100);
  });
  it('review: a booking ending at 7 AM sits before a 7 AM start; one ending at midnight runs to the end', () => {
    expect(blockOf({ startAt: '2027-01-12T02:00:00Z', endAt: '2027-01-12T03:00:00Z' }, '2027-01-12', TZ, WORK)).toBeNull(); // 6–7 AM
    const late = blockOf({ startAt: '2027-01-12T15:00:00Z', endAt: '2027-01-12T20:00:00Z' }, '2027-01-12', TZ)!; // 7 PM – midnight
    expect(late.left).toBeCloseTo((19 / 24) * 100);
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
  it('owner 4 Dec: the timeline always shows the whole day, 12 AM to 12 AM', () => {
    const at = (b: { startAt: string; endAt: string }) => ({ ...b, timeZone: TZ });
    expect(dayRange([], '2027-01-12')).toEqual({ from: 0, to: 24 });
    const late = at({ startAt: '2027-01-12T18:30:00Z', endAt: '2027-01-12T19:15:00Z' });
    const early = at({ startAt: '2027-01-12T01:45:00Z', endAt: '2027-01-12T02:30:00Z' });
    expect(dayRange([late, early], '2027-01-12')).toEqual({ from: 0, to: 24 });
    // 10:30–11:15 PM sits near the end of the day.
    const b = blockOf(late, '2027-01-12', TZ, dayRange([late], '2027-01-12'))!;
    expect(b.left).toBeCloseTo((22.5 / 24) * 100);
    expect(b.left + b.width).toBeCloseTo((23.25 / 24) * 100);
  });
});

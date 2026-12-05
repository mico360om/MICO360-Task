import { describe, expect, it } from 'vitest';
import { bookingLength, groupMyBookings, inUseNote } from './my-bookings';

// 1.34.0 (owner, 6 Dec 2026 "Improve this page design"): My bookings grouped by day — Today, Tomorrow, then the date.
const tz = 'Asia/Muscat'; // UTC+4
const b = (id: string, startAt: string, endAt: string) => ({ id, startAt, endAt, status: 'CONFIRMED' as const });
const now = Date.parse('2027-01-12T05:00:00Z'); // 9:00 AM Tuesday 12 Jan in Muscat

describe('groupMyBookings', () => {
  it('groups by the booking’s own day: Today, Tomorrow, then the long date, in time order', () => {
    const groups = groupMyBookings(
      [
        b('c', '2027-01-14T06:00:00Z', '2027-01-14T07:00:00Z'),
        b('b', '2027-01-13T06:00:00Z', '2027-01-13T07:00:00Z'),
        b('a2', '2027-01-12T10:00:00Z', '2027-01-12T11:00:00Z'),
        b('a1', '2027-01-12T06:00:00Z', '2027-01-12T07:00:00Z'),
      ],
      () => tz,
      now,
    );
    expect(groups.map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([
      ['Today', ['a1', 'a2']],
      ['Tomorrow', ['b']],
      ['Thursday 14 January', ['c']],
    ]);
  });

  it('a booking still running that started on an earlier day is under Today', () => {
    const groups = groupMyBookings([b('x', '2027-01-11T18:00:00Z', '2027-01-12T06:00:00Z')], () => tz, now);
    expect(groups[0]).toMatchObject({ label: 'Today', key: '2027-01-12' });
  });

  it('uses each booking’s building time: 11 PM UTC is already tomorrow in Muscat', () => {
    const groups = groupMyBookings([b('late', '2027-01-12T21:00:00Z', '2027-01-12T22:00:00Z')], () => tz, now);
    expect(groups[0]!.label).toBe('Tomorrow');
  });
});

describe('bookingLength / inUseNote', () => {
  it('length in plain words', () => {
    expect(bookingLength('2027-01-12T06:00:00Z', '2027-01-12T07:30:00Z')).toBe('1 h 30 min');
    expect(bookingLength('2027-01-12T06:00:00Z', '2027-01-12T06:45:00Z')).toBe('45 min');
  });

  it('in use: ends in N min (or h) while it runs; null otherwise', () => {
    expect(inUseNote(b('r', '2027-01-12T04:30:00Z', '2027-01-12T05:25:00Z'), now)).toBe('In use · ends in 25 min');
    expect(inUseNote(b('r', '2027-01-12T04:30:00Z', '2027-01-12T07:00:00Z'), now)).toBe('In use · ends in 2 h');
    expect(inUseNote(b('f', '2027-01-12T06:00:00Z', '2027-01-12T07:00:00Z'), now)).toBeNull();
    expect(inUseNote({ ...b('p', '2027-01-12T04:30:00Z', '2027-01-12T07:00:00Z'), status: 'PENDING' }, now)).toBeNull();
  });
});

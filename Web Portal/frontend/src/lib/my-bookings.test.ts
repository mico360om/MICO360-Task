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
    expect(groups[0]).toMatchObject({ label: 'Today', key: '2027-01-12-today' });
  });

  it('uses each booking’s building time: 11 PM UTC is already tomorrow in Muscat', () => {
    const groups = groupMyBookings([b('late', '2027-01-12T21:00:00Z', '2027-01-12T22:00:00Z')], () => tz, now);
    expect(groups[0]!.label).toBe('Tomorrow');
  });
});

describe('review 1.34.0: buildings on different dates right now', () => {
  it('a date that is Today in one building and Tomorrow in another stays two groups, each rightly named', () => {
    // 21:00 UTC on 12 Jan: 13 Jan 01:00 in Muscat (UTC+4), 12 Jan 16:00 in New York (UTC-5).
    const late = Date.parse('2027-01-12T21:00:00Z');
    const muscat = { ...b('m', '2027-01-13T05:00:00Z', '2027-01-13T06:00:00Z'), tz: 'Asia/Muscat' };
    const ny = { ...b('n', '2027-01-13T15:00:00Z', '2027-01-13T16:00:00Z'), tz: 'America/New_York' };
    const groups = groupMyBookings([muscat, ny], (x) => x.tz, late);
    expect(groups.map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([
      ['Today', ['m']],
      ['Tomorrow', ['n']],
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(2);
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

import { describe, it, expect } from 'vitest';
import { noShowRates, outcomeOf, repeatSeries, riskOf, seriesKeyOf, type PastBooking } from './room-no-shows';

const NOW = new Date('2026-12-16T06:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const past = (over: Partial<PastBooking> & { n: number }): PastBooking => {
  const startAt = day(over.n);
  return { organizerId: 'u1', seriesKey: null, status: 'CHECKED_IN', startAt, endAt: new Date(startAt.getTime() + 3600_000), checkedInAt: startAt, freedAt: null, ...over };
};

describe('what became of a booking (rooms with check-in)', () => {
  it('checked in (or ended early after check-in) is a show; released or ended unchecked is a no-show', () => {
    expect(outcomeOf(past({ n: 2 }), NOW)).toBe('show');
    expect(outcomeOf(past({ n: 2, status: 'ENDED_EARLY' }), NOW)).toBe('show');
    expect(outcomeOf(past({ n: 2, status: 'RELEASED', checkedInAt: null, freedAt: new Date(day(2).getTime() + 10 * 60_000) }), NOW)).toBe('no-show');
    expect(outcomeOf(past({ n: 2, status: 'CONFIRMED', checkedInAt: null }), NOW)).toBe('no-show');
  });
  it('released before its start (let go by the organiser), cancelled, still to come: not counted', () => {
    expect(outcomeOf(past({ n: 2, status: 'RELEASED', checkedInAt: null, freedAt: day(3) }), NOW)).toBeNull();
    expect(outcomeOf(past({ n: 2, status: 'CANCELLED' }), NOW)).toBeNull();
    expect(outcomeOf({ ...past({ n: 0 }), startAt: new Date(NOW.getTime() + 3600_000), endAt: new Date(NOW.getTime() + 7200_000), status: 'CONFIRMED', checkedInAt: null }, NOW)).toBeNull();
  });
});

describe('risk: 50% or more no-shows over at least 4 bookings (the series first, else the organiser)', () => {
  const list: PastBooking[] = [
    // u1's weekly series s1: 3 of 4 not checked in.
    past({ n: 7, seriesKey: 's1', status: 'RELEASED', checkedInAt: null }),
    past({ n: 14, seriesKey: 's1', status: 'RELEASED', checkedInAt: null }),
    past({ n: 21, seriesKey: 's1', status: 'CONFIRMED', checkedInAt: null }),
    past({ n: 28, seriesKey: 's1' }),
    // u1's single bookings: all checked in.
    past({ n: 3 }), past({ n: 4 }), past({ n: 5 }), past({ n: 6 }),
    // u2: 2 of 3 — too few to say.
    past({ n: 2, organizerId: 'u2', status: 'RELEASED', checkedInAt: null }),
    past({ n: 3, organizerId: 'u2', status: 'RELEASED', checkedInAt: null }),
    past({ n: 4, organizerId: 'u2' }),
    // Older than 60 days: left out.
    past({ n: 61, organizerId: 'u2', status: 'RELEASED', checkedInAt: null }),
  ];
  const rates = noShowRates(list, NOW);

  it('counts per organiser and per series over the last 60 days', () => {
    expect(rates.byOrganizer.get('u1')).toEqual({ samples: 8, noShows: 3 });
    expect(rates.bySeries.get('s1')).toEqual({ samples: 4, noShows: 3 });
    expect(rates.byOrganizer.get('u2')).toEqual({ samples: 3, noShows: 2 });
  });

  it('a date of the series is risky; u1’s own booking is not (3 of 8); u2 has too few', () => {
    expect(riskOf({ organizerId: 'u1', seriesKey: 's1' }, rates)).toEqual({ basis: 'series', samples: 4, noShows: 3, rate: 0.75 });
    expect(riskOf({ organizerId: 'u1', seriesKey: null }, rates)).toBeNull();
    expect(riskOf({ organizerId: 'u2', seriesKey: null }, rates)).toBeNull();
    // A new series with no history of its own goes by its organiser.
    expect(riskOf({ organizerId: 'u1', seriesKey: 'new' }, rates)).toBeNull();
  });

  it('the weekly list: repeating meetings with 50% or more no-shows over 4 or more dates', () => {
    expect(repeatSeries(rates)).toEqual([{ seriesKey: 's1', samples: 4, noShows: 3, rate: 0.75 }]);
  });
});

describe('a meeting’s series', () => {
  it('a repeat date belongs to its first meeting; a repeating first meeting to itself; a single meeting to none', () => {
    expect(seriesKeyOf({ id: 'm2', recurrenceParentId: 'm1', recurrenceRule: null })).toBe('m1');
    expect(seriesKeyOf({ id: 'm1', recurrenceParentId: null, recurrenceRule: { freq: 'WEEKLY' } })).toBe('m1');
    expect(seriesKeyOf({ id: 'm3', recurrenceParentId: null, recurrenceRule: null })).toBeNull();
    expect(seriesKeyOf(null)).toBeNull();
  });
});

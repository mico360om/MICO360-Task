import { describe, it, expect } from 'vitest';
import { checkSentences, factsText, monthNumbers, numbersHash, templateSentences, type InsightRoom, type InsightRow } from './room-insights';
import { wallInstant } from './room-find';

const TZ = 'Asia/Muscat';
const NOW = new Date('2026-12-16T06:00:00Z');
const room = (id: string, over: Partial<InsightRoom> = {}): InsightRoom => ({ id, name: id, capacity: 10, openFrom: 8 * 60, openUntil: 18 * 60, openDays: [0, 1, 2, 3, 4], checkIn: true, timeZone: TZ, ...over });
const at = (day: string, time: string) => wallInstant(day, time, TZ);
const row = (roomId: string, day: string, from: string, to: string, over: Partial<InsightRow> = {}): InsightRow => ({
  roomId, status: 'CHECKED_IN', startAt: at(day, from), endAt: at(day, to), freedAt: null, checkedInAt: at(day, from), people: null, ...over,
});

// November 2026: Sundays 1, 8, 15, 22, 29; Mondays 2, 9, 16, 23, 30; Tuesdays 3, 10, 17, 24.
const sundays = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'];
const mondays = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'];
const tuesdays = ['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24'];
const rooms = [room('Big Hall', { capacity: 40 }), room('Room 2', { capacity: 6 }), room('Focus', { capacity: 4, checkIn: false })];
const rows: InsightRow[] = [
  // Big Hall: full mornings Sunday to Tuesday, 3 people each time.
  ...[...sundays, ...mondays, ...tuesdays].map((d) => row('Big Hall', d, '08:00', '12:00', { people: 3 })),
  // Room 2: two no-shows and one show.
  row('Room 2', '2026-11-04', '10:00', '11:00', { status: 'RELEASED', checkedInAt: null, freedAt: at('2026-11-04', '10:10') }),
  row('Room 2', '2026-11-05', '10:00', '11:00', { status: 'CONFIRMED', checkedInAt: null }),
  row('Room 2', '2026-11-11', '10:00', '11:00'),
  // Cancelled and another month: left out.
  row('Focus', '2026-11-11', '10:00', '11:00', { status: 'CANCELLED' }),
  row('Focus', '2026-10-28', '10:00', '11:00'),
];

describe('a month’s room numbers', () => {
  const n = monthNumbers(rooms, rows, '2026-11', NOW);

  it('totals, each room’s booked share of its open hours, no-shows in check-in rooms', () => {
    expect(n.monthLabel).toBe('November 2026');
    expect(n.bookings).toBe(17);
    expect(n.rooms.find((r) => r.name === 'Big Hall')).toMatchObject({ bookings: 14, bookedPercent: 25, capacity: 40 });
    expect(n.rooms.find((r) => r.name === 'Focus')).toMatchObject({ bookings: 0, bookedPercent: 0 });
    expect(n.noShows).toEqual({ count: 2, of: 17, percent: 12 });
  });

  it('busy spots (70% or more) as a run of weekdays, and under-used rooms (under 20%)', () => {
    expect(n.busy[0]).toEqual({ room: 'Big Hall', percent: 100, from: 0, to: 2, band: 'morning' });
    expect(n.underUsed.map((u) => u.room)).toEqual(['Focus', 'Room 2']);
  });

  it('the busiest hour and day, and group size against seats', () => {
    expect(n.peakHour).toBe(10);
    expect(n.busiestDay).toBe(0);
    expect(n.groups).toEqual({ people: 3, seats: 40 });
  });

  it('standard sentences in English and Arabic (Western digits), each number from the facts', () => {
    const en = templateSentences(n, 'en');
    expect(en[0]).toBe('In November 2026, the 3 meeting rooms had 17 bookings and were booked 9% of their open hours.');
    expect(en).toContain('Big Hall is 100% booked Sunday–Tuesday mornings.');
    expect(en.join(' ')).toMatch(/Focus and Room 2 are under-used \(0% and 1% booked\)\./);
    expect(en.join(' ')).toContain('smaller rooms would often do');
    expect(en.length).toBeGreaterThanOrEqual(4);
    expect(en.length).toBeLessThanOrEqual(6);
    const ar = templateSentences(n, 'ar');
    expect(ar[0]).toContain('17');
    expect(ar.join(' ')).toMatch(/[؀-ۿ]/);
    expect(checkSentences(en, n)).toBe(true);
    expect(checkSentences(ar, n)).toBe(true);
  });

  it('one room and one booking read as one', () => {
    const one = { ...n, roomCount: 1, bookings: 1 };
    expect(templateSentences(one, 'en')[0]).toBe('In November 2026, the meeting room had 1 booking and was booked 9% of its open hours.');
    expect(templateSentences({ ...one, bookings: 0 }, 'en')).toEqual(['In November 2026, the meeting room was not booked.']);
    expect(templateSentences(one, 'ar')[0]).toContain('قاعة الاجتماعات،');
  });

  it('AI sentences must use only the numbers given', () => {
    expect(checkSentences(['Big Hall is 100% booked Sunday–Tuesday mornings.', 'Rooms had 17 bookings.', 'Focus is under-used.'], n)).toBe(true);
    expect(checkSentences(['Big Hall is 85% booked.', 'Rooms had 17 bookings.', 'Fine.'], n)).toBe(false);
    expect(checkSentences(['Only one sentence with 17.'], n)).toBe(false);
    expect(factsText(n)).toContain('Big Hall (40 seats)');
  });

  it('the hash changes with the numbers', () => {
    expect(numbersHash(n)).toBe(numbersHash(monthNumbers(rooms, rows, '2026-11', NOW)));
    expect(numbersHash(n)).not.toBe(numbersHash(monthNumbers(rooms, rows.slice(1), '2026-11', NOW)));
  });

  it('a month with no bookings says so', () => {
    const empty = monthNumbers(rooms, [], '2026-11', NOW);
    expect(templateSentences(empty, 'en')[0]).toBe('In November 2026, none of the 3 meeting rooms was booked.');
  });
});

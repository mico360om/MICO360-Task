import { describe, it, expect } from 'vitest';
import { bookingClash, lengthLabel, ruleHints, zoneNote } from './room-booking';

describe('room booking helpers (design pass)', () => {
  it('lengths read plainly', () => {
    expect([15, 60, 90, 120].map(lengthLabel)).toEqual(['15 min', '1 h', '1 h 30 min', '2 h']);
  });
  it('a clash is an overlap; touching ends are free', () => {
    const b = [{ startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z' }];
    expect(bookingClash(b, '2027-01-12T05:00:00.000Z', '2027-01-12T06:00:00.000Z')).toBeNull();
    expect(bookingClash(b, '2027-01-12T07:00:00.000Z', '2027-01-12T07:30:00.000Z')).toBeNull();
    expect(bookingClash(b, '2027-01-12T06:30:00.000Z', '2027-01-12T07:30:00.000Z')).toBe(b[0]);
  });
  it('rules become hints, amber when the time breaks them', () => {
    const h = ruleHints({ openFrom: 8 * 60, openUntil: 18 * 60, minLength: 15, maxLength: 120, bookAheadDays: 30 }, { startAt: '2027-01-12T03:00:00.000Z', minutes: 180, timeZone: 'Asia/Muscat' }, new Date('2027-01-10T00:00:00Z'));
    expect(h.open).toEqual({ text: 'Open 8:00 AM–6:00 PM', broken: true }); // 7 AM in Muscat
    expect(h.length).toEqual({ text: '15 min to 2 h', broken: true });
    expect(h.ahead).toEqual({ text: 'Up to 30 days ahead', broken: false });
    expect(ruleHints({}, { startAt: null, minutes: null, timeZone: 'Asia/Muscat' }).open.text).toBeNull();
  });
  it('names the zone', () => {
    expect(zoneNote('Asia/Muscat')).toBe('Times are Oman time (Asia/Muscat, GMT+4).');
    expect(zoneNote('America/New_York')).toMatch(/^Times are New York time \(America\/New_York, GMT-[45]\)\.$/);
  });
});

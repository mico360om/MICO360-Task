import { describe, expect, it } from 'vitest';
import { DEFAULT_NIGHT, isNight } from './night';

// Muscat is UTC+4. 2027-01-12 is a Tuesday (2), 2027-01-15 a Friday (5).
const at = (iso: string) => new Date(iso);
const TZ = 'Asia/Muscat';

describe('isNight: dim outside the room’s hours', () => {
  const hours = { openFrom: 8 * 60, openUntil: 18 * 60, openDays: [0, 1, 2, 3, 4] };
  it('inside the hours on an open day: bright', () => {
    expect(isNight(at('2027-01-12T06:00:00Z'), TZ, hours)).toBe(false); // 10 AM Tue
  });
  it('before opening and after closing: dim', () => {
    expect(isNight(at('2027-01-12T03:00:00Z'), TZ, hours)).toBe(true); // 7 AM
    expect(isNight(at('2027-01-12T14:00:00Z'), TZ, hours)).toBe(true); // 6 PM sharp
  });
  it('a closed weekday: dim all day', () => {
    expect(isNight(at('2027-01-15T06:00:00Z'), TZ, hours)).toBe(true); // 10 AM Fri
  });
  it('days only (no hours): bright all day on open days', () => {
    expect(isNight(at('2027-01-12T20:00:00Z'), TZ, { openFrom: null, openUntil: null, openDays: [3] })).toBe(false); // 00:00 Wed
  });
  it('no hours at all: the default night (7 PM – 7 AM)', () => {
    const none = { openFrom: null, openUntil: null, openDays: null };
    expect(DEFAULT_NIGHT).toEqual({ from: 19 * 60, until: 7 * 60 });
    expect(isNight(at('2027-01-12T06:00:00Z'), TZ, none)).toBe(false); // 10 AM
    expect(isNight(at('2027-01-12T16:00:00Z'), TZ, none)).toBe(true); // 8 PM
    expect(isNight(at('2027-01-12T01:00:00Z'), TZ, none)).toBe(true); // 5 AM
    expect(isNight(at('2027-01-12T06:00:00Z'), TZ, undefined)).toBe(false); // old server: no hours field
  });
  it('a room open until midnight (only "from" set)', () => {
    const late = { openFrom: 9 * 60, openUntil: null, openDays: null };
    expect(isNight(at('2027-01-12T19:30:00Z'), TZ, late)).toBe(false); // 11:30 PM
    expect(isNight(at('2027-01-12T04:00:00Z'), TZ, late)).toBe(true); // 8 AM
  });
});

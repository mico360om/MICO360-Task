import { describe, expect, it } from 'vitest';
import { clock, wallClock } from './clock';

// Muscat is UTC+4, New York UTC-5 in January.
describe('clock: 12-hour time in the building’s time zone', () => {
  it('morning, afternoon, noon and midnight', () => {
    expect(clock('2027-01-12T06:05:00Z', 'Asia/Muscat')).toBe('10:05 AM');
    expect(clock('2027-01-12T10:30:00Z', 'Asia/Muscat')).toBe('2:30 PM');
    expect(clock('2027-01-12T08:00:00Z', 'Asia/Muscat')).toBe('12:00 PM');
    expect(clock('2027-01-12T20:00:00Z', 'Asia/Muscat')).toBe('12:00 AM');
  });
  it('another zone shows its own time', () => {
    expect(clock('2027-01-12T15:00:00Z', 'America/New_York')).toBe('10:00 AM');
  });
  it('an unknown zone falls back to UTC instead of crashing', () => {
    expect(clock('2027-01-12T15:00:00Z', 'Mars/Olympus')).toBe('3:00 PM');
  });
  it('accepts a Date', () => {
    expect(clock(new Date('2027-01-12T06:05:00Z'), 'Asia/Muscat')).toBe('10:05 AM');
  });
});

describe('wallClock: weekday and minutes after midnight there', () => {
  it('Tuesday 10:05 in Muscat', () => {
    expect(wallClock(new Date('2027-01-12T06:05:00Z'), 'Asia/Muscat')).toEqual({ weekday: 2, minutes: 605 });
  });
  it('crosses midnight into the next day', () => {
    expect(wallClock(new Date('2027-01-12T21:00:00Z'), 'Asia/Muscat')).toEqual({ weekday: 3, minutes: 60 });
  });
});

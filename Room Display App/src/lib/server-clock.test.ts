import { describe, expect, it } from 'vitest';
import type { DoorStatus } from './door-types';
import { doorView } from './door-view';
import { isNight } from './night';
import { clockOffset, serverTime } from './server-clock';

const status = (now: string, over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Room 3', label: 'Room 3', colour: null, timeZone: 'Asia/Muscat', capacity: null },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
  now,
  state: 'BUSY',
  current: { id: 'b1', title: 'Review', organizerName: null, startAt: '2027-01-12T05:00:00Z', endAt: '2027-01-12T06:00:00Z', status: 'CHECKED_IN', private: false, people: [], company: null, atDoor: false },
  next: null,
  today: [],
  bookNow: [],
  checkInId: null,
  extend: [],
  ...over,
});

describe('the server’s clock, not the tablet’s', () => {
  it('a tablet 20 minutes slow shows the server’s time and minutes left', () => {
    const local = Date.parse('2027-01-12T05:10:00Z'); // the tablet thinks 9:10
    const s = status('2027-01-12T05:30:00Z'); // the server says 9:30
    const offset = clockOffset(s, local);
    expect(offset).toBe(20 * 60_000);
    // 15 seconds later on the tablet.
    const now = serverTime(offset, local + 15_000);
    expect(now.toISOString()).toBe('2027-01-12T05:30:15.000Z');
    const v = doorView(s, now);
    expect(v.timeNow).toBe('9:30 AM');
    expect(v.timeLeft).toBe('30 min left');
  });
  it('night dimming follows the server’s time (tablet says 6:50 PM, server 7:05 PM)', () => {
    const local = Date.parse('2027-01-12T14:50:00Z');
    const s = status('2027-01-12T15:05:00Z');
    expect(isNight(new Date(local), 'Asia/Muscat', undefined)).toBe(false);
    expect(isNight(serverTime(clockOffset(s, local), local), 'Asia/Muscat', undefined)).toBe(true);
  });
  it('a missing or broken server time leaves the tablet’s clock', () => {
    expect(clockOffset(status('not a time'), 1000)).toBe(0);
    expect(serverTime(0, 1000).getTime()).toBe(1000);
  });
});

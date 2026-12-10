import { describe, expect, it } from 'vitest';
import type { DoorStatus } from './door-types';
import { isNight } from './night';
import { alarmAtLocal, clockOffset, serverTime, wokenUntil } from './server-clock';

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
  it('a tablet 20 minutes slow shows the server’s time', () => {
    const local = Date.parse('2027-01-12T05:10:00Z'); // the tablet thinks 9:10
    const s = status('2027-01-12T05:30:00Z'); // the server says 9:30
    const offset = clockOffset(s, local);
    expect(offset).toBe(20 * 60_000);
    // 15 seconds later on the tablet.
    const now = serverTime(offset, local + 15_000);
    expect(now.toISOString()).toBe('2027-01-12T05:30:15.000Z');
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

describe('one clock for waking and the alarm (1.34.1, review 7 Dec 2026, row 45)', () => {
  const local = Date.parse('2027-01-12T05:10:00Z'); // the tablet thinks 9:10
  const offset = 20 * 60_000; // the server says 9:30
  it('"lit for a minute" after a wake is a minute of server time (it is compared with server time)', () => {
    expect(wokenUntil(offset, 60_000, local)).toBe(Date.parse('2027-01-12T05:31:00Z'));
  });
  it('the wake alarm runs on the tablet clock: the next hours at 9:00 server time ring at 8:40 tablet time', () => {
    expect(alarmAtLocal(Date.parse('2027-01-13T05:00:00Z'), offset)).toBe(Date.parse('2027-01-13T04:40:00Z'));
    expect(alarmAtLocal(Date.parse('2027-01-13T05:00:00Z'), -offset)).toBe(Date.parse('2027-01-13T05:20:00Z'));
  });
});

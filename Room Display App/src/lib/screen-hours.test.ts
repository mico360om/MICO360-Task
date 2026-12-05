import { describe, expect, it } from 'vitest';
import { keepScreenOn, nextHoursStart, parseRoomHours } from './screen-hours';

// Muscat is UTC+4. 2027-01-12 is a Tuesday (2), 2027-01-14 a Thursday (4), 2027-01-15 a Friday (5).
const at = (iso: string) => new Date(iso);
const TZ = 'Asia/Muscat';
const office = { timeZone: TZ, hours: { openFrom: 8 * 60, openUntil: 18 * 60, openDays: [0, 1, 2, 3, 4] } };

describe('keepScreenOn: the screen stays on during the room’s hours', () => {
  it('inside the hours: on; outside: off', () => {
    expect(keepScreenOn({ now: at('2027-01-12T06:00:00Z'), room: office, wokenUntil: 0, adminOpen: false })).toBe(true); // 10 AM
    expect(keepScreenOn({ now: at('2027-01-12T15:00:00Z'), room: office, wokenUntil: 0, adminOpen: false })).toBe(false); // 7 PM
  });
  it('a tap lights it for its minute; the administrator’s box keeps it on', () => {
    const now = at('2027-01-12T15:00:00Z');
    expect(keepScreenOn({ now, room: office, wokenUntil: now.getTime() + 30_000, adminOpen: false })).toBe(true);
    expect(keepScreenOn({ now, room: office, wokenUntil: now.getTime() - 1, adminOpen: false })).toBe(false);
    expect(keepScreenOn({ now, room: office, wokenUntil: 0, adminOpen: true })).toBe(true);
  });
  it('hours not known yet: kept on', () => {
    expect(keepScreenOn({ now: at('2027-01-12T22:00:00Z'), room: null, wokenUntil: 0, adminOpen: false })).toBe(true);
  });
  it('no hours set (or an older server): on from 7 AM to 7 PM', () => {
    const plain = { timeZone: TZ };
    expect(keepScreenOn({ now: at('2027-01-12T03:30:00Z'), room: plain, wokenUntil: 0, adminOpen: false })).toBe(true); // 7:30 AM
    expect(keepScreenOn({ now: at('2027-01-12T15:30:00Z'), room: plain, wokenUntil: 0, adminOpen: false })).toBe(false); // 7:30 PM
  });
});

describe('nextHoursStart: when the alarm wakes the screen', () => {
  it('in the evening: tomorrow at opening time, to the minute', () => {
    expect(nextHoursStart(at('2027-01-12T15:00:00Z'), office)?.toISOString()).toBe('2027-01-13T04:00:00.000Z'); // Wed 8 AM
  });
  it('early morning: today at opening time', () => {
    expect(nextHoursStart(at('2027-01-12T01:00:00Z'), office)?.toISOString()).toBe('2027-01-12T04:00:00.000Z');
  });
  it('during the hours: the next day’s start (after tonight’s close)', () => {
    expect(nextHoursStart(at('2027-01-12T06:00:00Z'), office)?.toISOString()).toBe('2027-01-13T04:00:00.000Z');
  });
  it('closed days are skipped: Thursday evening → Sunday 8 AM', () => {
    expect(nextHoursStart(at('2027-01-14T15:00:00Z'), office)?.toISOString()).toBe('2027-01-17T04:00:00.000Z');
  });
  it('odd minutes: opening at 7:47', () => {
    const odd = { timeZone: TZ, hours: { openFrom: 7 * 60 + 47, openUntil: 17 * 60, openDays: null } };
    expect(nextHoursStart(at('2027-01-12T15:00:00Z'), odd)?.toISOString()).toBe('2027-01-13T03:47:00.000Z');
  });
  it('no hours set: 7 AM (the default night ends)', () => {
    expect(nextHoursStart(at('2027-01-12T16:00:00Z'), { timeZone: TZ })?.toISOString()).toBe('2027-01-13T03:00:00.000Z');
  });
  it('another time zone (London, winter = UTC)', () => {
    expect(nextHoursStart(at('2027-01-12T20:00:00Z'), { timeZone: 'Europe/London', hours: { openFrom: 9 * 60, openUntil: 17 * 60, openDays: null } })?.toISOString()).toBe('2027-01-13T09:00:00.000Z');
  });
  it('open all the time, or never: no alarm', () => {
    expect(nextHoursStart(at('2027-01-12T06:00:00Z'), { timeZone: TZ, hours: { openFrom: null, openUntil: null, openDays: [0, 1, 2, 3, 4, 5, 6] } })).toBeNull();
    expect(nextHoursStart(at('2027-01-12T06:00:00Z'), { timeZone: TZ, hours: { openFrom: 8 * 60, openUntil: 18 * 60, openDays: [] } })).toBeNull();
  });
});

describe('parseRoomHours: the hours kept on the tablet', () => {
  it('reads what was kept; anything else is null', () => {
    expect(parseRoomHours(JSON.stringify(office))).toEqual(office);
    expect(parseRoomHours(JSON.stringify({ timeZone: TZ }))).toEqual({ timeZone: TZ });
    expect(parseRoomHours(null)).toBeNull();
    expect(parseRoomHours('{oops')).toBeNull();
    expect(parseRoomHours(JSON.stringify({ hours: office.hours }))).toBeNull();
    expect(parseRoomHours(JSON.stringify({ timeZone: TZ, hours: { openFrom: 'x', openUntil: null, openDays: null } }))).toBeNull();
  });
});

import { describe, it, expect } from 'vitest';
import { canBookRoom, checkInWindow, doorState, ruleProblem, beyondBookAhead, openHoursOf, type RoomRules } from './room-rules';

// 1.28 stage 1b: per-room rules (hours and days, length, book-ahead, who may book) and the door's state.
// Muscat is UTC+4: 10:00 Muscat = 06:00 UTC. 2027-01-12 is a Tuesday.
const TZ = 'Asia/Muscat';
const utc = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);
const slot = (a: string, b: string, day?: string) => ({ startAt: utc(a, day), endAt: utc(b, day) });
const rules = (over: Partial<RoomRules> = {}): RoomRules => ({
  openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null, name: 'Room 3', ...over,
});
const now = utc('04:00', '2027-01-10');

describe('ruleProblem: the room’s hours, days, length and book-ahead', () => {
  it('no rules: anything goes', () => {
    expect(ruleProblem(rules(), slot('06:00', '07:00'), { now, timeZone: TZ })).toBeNull();
  });
  it('hours: 8:00 AM–6:00 PM in the building’s time', () => {
    const r = rules({ openFrom: 8 * 60, openUntil: 18 * 60 });
    expect(ruleProblem(r, slot('04:00', '05:00'), { now, timeZone: TZ })).toBeNull(); // 8–9 AM
    expect(ruleProblem(r, slot('03:30', '04:30'), { now, timeZone: TZ })).toBe('Room 3 can be booked from 8:00 AM to 6:00 PM.');
    expect(ruleProblem(r, slot('13:30', '14:30'), { now, timeZone: TZ })).toBe('Room 3 can be booked from 8:00 AM to 6:00 PM.');
    expect(ruleProblem(r, slot('13:00', '14:00'), { now, timeZone: TZ })).toBeNull(); // 5–6 PM
  });
  it('days: Sunday to Thursday only', () => {
    const r = rules({ openDays: [0, 1, 2, 3, 4] });
    expect(ruleProblem(r, slot('06:00', '07:00'), { now, timeZone: TZ })).toBeNull(); // Tuesday
    expect(ruleProblem(r, slot('06:00', '07:00', '2027-01-15'), { now, timeZone: TZ })).toBe('Room 3 can’t be booked on Friday.');
  });
  it('length: at least 30 minutes, at most 2 hours', () => {
    const r = rules({ minLength: 30, maxLength: 120 });
    expect(ruleProblem(r, slot('06:00', '06:15'), { now, timeZone: TZ })).toBe('Room 3 is booked for at least 30 minutes.');
    expect(ruleProblem(r, slot('06:00', '09:00'), { now, timeZone: TZ })).toBe('Room 3 can be booked for up to 2 hours.');
    expect(ruleProblem(r, slot('06:00', '06:15'), { now, timeZone: TZ, ignoreMin: true })).toBeNull();
  });
  it('book-ahead: up to 7 days ahead', () => {
    const r = rules({ bookAheadDays: 7 });
    expect(ruleProblem(r, slot('06:00', '07:00'), { now, timeZone: TZ })).toBeNull();
    expect(ruleProblem(r, slot('06:00', '07:00', '2027-01-20'), { now, timeZone: TZ })).toBe('Room 3 can be booked up to 7 days ahead.');
    expect(beyondBookAhead(r, utc('06:00', '2027-01-20'), now)).toBe(true);
    expect(ruleProblem(r, slot('06:00', '07:00', '2027-01-20'), { now, timeZone: TZ, ignoreAhead: true })).toBeNull();
  });
});

describe('canBookRoom: who may book (stage 1b)', () => {
  const room = (over: Record<string, unknown> = {}) => ({ companies: ['contoso'], bookable: true, archivedAt: null as Date | null, whoMayBook: 'everyone', bookerIds: null as unknown, bookerRoles: null as unknown, ...over });
  const staff = (id: string, roles = ['EMPLOYEE']) => ({ id, roles, companyIds: ['contoso'] });
  it('chosen people only', () => {
    const r = room({ whoMayBook: 'people', bookerIds: ['u1'] });
    expect(canBookRoom(r, staff('u1'))).toBe(true);
    expect(canBookRoom(r, staff('u2'))).toBe(false);
    expect(canBookRoom(r, { id: 'a', roles: ['ADMIN'], companyIds: null })).toBe(true);
  });
  it('roles only', () => {
    const r = room({ whoMayBook: 'roles', bookerRoles: ['MANAGER'] });
    expect(canBookRoom(r, staff('u1', ['EMPLOYEE', 'MANAGER']))).toBe(true);
    expect(canBookRoom(r, staff('u2'))).toBe(false);
  });
  it('still only in the room’s companies', () => {
    expect(canBookRoom(room({ whoMayBook: 'people', bookerIds: ['u1'] }), { id: 'u1', roles: ['EMPLOYEE'], companyIds: ['fabrikam'] })).toBe(false);
  });
});

describe('doorState and the check-in window', () => {
  const b = (a: string, e: string, status = 'CONFIRMED') => ({ startAt: utc(a), endAt: utc(e), status });
  it('Free, Starting soon (15 minutes), Busy', () => {
    expect(doorState([b('06:00', '07:00')], utc('05:30')).state).toBe('FREE');
    expect(doorState([b('06:00', '07:00')], utc('05:50')).state).toBe('SOON');
    const busy = doorState([b('06:00', '07:00'), b('07:00', '08:00')], utc('06:10'));
    expect(busy.state).toBe('BUSY');
    expect(busy.current?.startAt).toEqual(utc('06:00'));
    expect(busy.next?.startAt).toEqual(utc('07:00'));
  });
  it('check-in is open from 10 minutes before the start until the grace time after it', () => {
    const w = checkInWindow(b('06:00', '07:00'), 10);
    expect(w.opens).toEqual(utc('05:50'));
    expect(w.closes).toEqual(utc('06:10'));
  });
  // 1.34.1 (review 7 Dec 2026, row 4).
  it('a booking made after its start: the grace time counts from when it was made', () => {
    const w = checkInWindow({ ...b('06:00', '07:00'), createdAt: utc('06:12') }, 10);
    expect(w.opens).toEqual(utc('05:50'));
    expect(w.closes).toEqual(utc('06:22'));
    expect(checkInWindow({ ...b('06:00', '07:00'), createdAt: utc('05:00') }, 10).closes).toEqual(utc('06:10'));
  });
});

describe('openHoursOf: the hours the door app dims outside (stage 2)', () => {
  it('passes the hours and keeps only real weekdays', () => {
    expect(openHoursOf(rules({ openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 'x', 9, 3] }))).toEqual({ openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 3] });
  });
  it('no rules: nulls', () => {
    expect(openHoursOf(rules())).toEqual({ openFrom: null, openUntil: null, openDays: null });
  });
});

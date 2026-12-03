import { describe, it, expect } from 'vitest';
import { HOLDING, bookingEnd, canBookRoom, overlaps, roomLabel, validateSlot } from './room-rules';

// 1.28 Meeting rooms: the rules every booking follows (design v2, "Booking rules").
const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00Z`);
const slot = (a: string, b: string) => ({ startAt: at(a), endAt: at(b) });

describe('overlaps: does a booking get in the way of another (with the room’s buffer)?', () => {
  it('back-to-back bookings don’t clash without a buffer', () => {
    expect(overlaps(slot('10:00', '11:00'), slot('11:00', '12:00'), 0)).toBe(false);
  });
  it('back-to-back bookings clash with a 15-minute buffer', () => {
    expect(overlaps(slot('10:00', '11:00'), slot('11:00', '12:00'), 15)).toBe(true);
    expect(overlaps(slot('11:00', '12:00'), slot('10:00', '10:50'), 15)).toBe(true);
    expect(overlaps(slot('11:00', '12:00'), slot('10:00', '10:45'), 15)).toBe(false);
  });
  it('one inside another clashes; far apart doesn’t', () => {
    expect(overlaps(slot('10:00', '12:00'), slot('10:30', '11:00'), 0)).toBe(true);
    expect(overlaps(slot('10:00', '11:00'), slot('13:00', '14:00'), 0)).toBe(false);
  });
});

describe('canBookRoom: who may book a room', () => {
  const room = (over: Record<string, unknown> = {}) => ({ companyId: 'contoso', sharedWith: null as unknown, bookable: true, archivedAt: null as Date | null, ...over });
  const staff = (companyIds: string[] | null) => ({ roles: ['EMPLOYEE'], companyIds });
  it('staff of the room’s own company', () => {
    expect(canBookRoom(room(), staff(['contoso']))).toBe(true);
    expect(canBookRoom(room(), staff(['fabrikam']))).toBe(false);
  });
  it('shared with all companies, or with a list', () => {
    expect(canBookRoom(room({ sharedWith: 'all' }), staff(['fabrikam']))).toBe(true);
    expect(canBookRoom(room({ sharedWith: ['fabrikam'] }), staff(['fabrikam']))).toBe(true);
    expect(canBookRoom(room({ sharedWith: ['northwind'] }), staff(['fabrikam']))).toBe(false);
  });
  it('a person in every company (null) may book any company’s room', () => {
    expect(canBookRoom(room(), staff(null))).toBe(true);
  });
  it('nobody books a room switched off for booking or archived — not even an administrator', () => {
    expect(canBookRoom(room({ bookable: false }), staff(['contoso']))).toBe(false);
    expect(canBookRoom(room({ archivedAt: new Date() }), { roles: ['ADMIN'], companyIds: null })).toBe(false);
    expect(canBookRoom(room({ bookable: false }), { roles: ['ADMIN'], companyIds: [] })).toBe(false);
  });
  it('an administrator may book any bookable room', () => {
    expect(canBookRoom(room(), { roles: ['ADMIN'], companyIds: [] })).toBe(true);
  });
});

describe('bookingEnd, roomLabel, validateSlot', () => {
  it('a booking always has an end: the room’s default length when none is given', () => {
    expect(bookingEnd(at('10:00'), null, 60)).toEqual(at('11:00'));
    expect(bookingEnd(at('10:00'), at('10:30'), 60)).toEqual(at('10:30'));
  });
  it('the label names the room and its building', () => {
    expect(roomLabel({ name: 'Room 3' }, { name: 'HQ' })).toBe('Room 3 · HQ');
  });
  it('the end must be after the start, and a booking lasts at most 24 hours', () => {
    expect(validateSlot(at('10:00'), at('10:00'))).toBe('The end time must be after the start time.');
    expect(validateSlot(at('10:00'), new Date(at('10:00').getTime() + 25 * 3600_000))).toBe('A room can be booked for up to 24 hours.');
    expect(validateSlot(at('10:00'), at('11:00'))).toBeNull();
  });
  it('only pending, confirmed and checked-in bookings hold a room', () => {
    expect([...HOLDING].sort()).toEqual(['CHECKED_IN', 'CONFIRMED', 'PENDING']);
  });
});

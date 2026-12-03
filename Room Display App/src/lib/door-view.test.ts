import { describe, expect, it } from 'vitest';
import type { DoorBooking, DoorStatus } from './door-types';
import { FALLBACK_COLOUR, asksForPin, backPress, doorButtons, doorView, pinReady } from './door-view';

const TZ = 'Asia/Muscat';
const booking = (over: Partial<DoorBooking> = {}): DoorBooking => ({
  id: 'b1',
  title: 'Fabrikam site review',
  organizerName: 'Omar Said',
  startAt: '2027-01-12T06:00:00Z',
  endAt: '2027-01-12T07:00:00Z',
  status: 'CONFIRMED',
  private: false,
  people: [],
  ...over,
});
const status = (over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Room 3', label: 'Room 3 · Contoso Tower', colour: '#1F6F8B', timeZone: TZ, capacity: 8 },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
  now: '2027-01-12T05:00:00Z',
  state: 'FREE',
  current: null,
  next: null,
  today: [],
  bookNow: [15, 30, 60],
  bookNowUntil: null,
  checkInId: null,
  extend: [],
  ...over,
});

describe('doorView: what the big panel says', () => {
  it('free with nothing else today', () => {
    const v = doorView(status(), new Date('2027-01-12T05:00:00Z'));
    expect(v).toMatchObject({ stateWord: 'Free', colour: '#1F6F8B', dark: false, headline: null, detail: 'Nothing else booked today.' });
    expect(v.timeNow).toBe('9:00 AM');
    expect(v.subtitle).toBe('9:00 AM · 8 seats');
  });
  it('free with a meeting later: Next … at …', () => {
    const v = doorView(status({ next: booking(), today: [booking()] }), new Date('2027-01-12T05:00:00Z'));
    expect(v.detail).toBe('Next: Fabrikam site review at 10:00 AM');
    expect(v.later.map((b) => b.when)).toEqual(['10:00 AM – 11:00 AM']);
  });
  it('busy: title, times, organizer and minutes left; darker panel; the current one left out of the list', () => {
    const cur = booking({ startAt: '2027-01-12T04:30:00Z', endAt: '2027-01-12T05:40:00Z' });
    const v = doorView(status({ state: 'BUSY', current: cur, today: [cur, booking({ id: 'b2', title: 'Budget' })] }), new Date('2027-01-12T05:00:00Z'));
    expect(v.stateWord).toBe('Busy');
    expect(v.dark).toBe(true);
    expect(v.headline).toBe('Fabrikam site review');
    expect(v.detail).toBe('8:30 AM – 9:40 AM · Omar Said');
    expect(v.timeLeft).toBe('40 min left');
    expect(v.later.map((b) => b.title)).toEqual(['Budget']);
  });
  it('private: just "Booked", no organizer', () => {
    const cur = booking({ title: 'Booked', organizerName: null, private: true });
    const v = doorView(status({ state: 'BUSY', current: cur, today: [cur] }), new Date('2027-01-12T06:10:00Z'));
    expect(v.headline).toBe('Booked');
    expect(v.detail).toBe('10:00 AM – 11:00 AM');
  });
  it('starting soon', () => {
    expect(doorView(status({ state: 'SOON', next: booking() }), new Date('2027-01-12T05:55:00Z')).stateWord).toBe('Starting soon');
  });
  it('a missing or odd colour falls back to the brand green', () => {
    expect(doorView(status({ room: { ...status().room, colour: null } }), new Date()).colour).toBe(FALLBACK_COLOUR);
    expect(doorView(status({ room: { ...status().room, colour: 'red;' } }), new Date()).colour).toBe(FALLBACK_COLOUR);
  });
  it('time left never goes below zero', () => {
    const cur = booking({ endAt: '2027-01-12T05:00:00Z' });
    expect(doorView(status({ state: 'BUSY', current: cur }), new Date('2027-01-12T05:03:00Z')).timeLeft).toBe('0 min left');
  });
});

describe('PIN rooms: tap your name, then your PIN (owner change 3 Dec)', () => {
  const omar = { id: 'u1', name: 'Omar Said' };
  const sara = { id: 'u2', name: 'Sara Ali' };
  it('each button carries the people who may do it: Check in → that booking (now or next), Extend / End now → the booking now', () => {
    const cur = booking({ people: [omar] });
    const next = booking({ id: 'b2', people: [sara] });
    const s = status({ state: 'BUSY', current: cur, next, bookNow: [], checkInId: 'b2', extend: [15] });
    expect(doorButtons(s, { online: true, busy: false }).map((b) => [b.action, b.people.map((p) => p.id)])).toEqual([
      ['CHECK_IN', ['u2']],
      ['EXTEND', ['u1']],
      ['END_EARLY', ['u1']],
    ]);
  });
  it('Book now never asks for a PIN; the rest ask in a PIN room only', () => {
    expect(asksForPin('PIN', 'BOOK_NOW')).toBe(false);
    expect(asksForPin('PIN', 'CHECK_IN')).toBe(true);
    expect(asksForPin('PIN', 'EXTEND')).toBe(true);
    expect(asksForPin('ANYONE', 'END_EARLY')).toBe(false);
    expect(asksForPin('QR', 'CHECK_IN')).toBe(false);
  });
  it('a PIN is 4 to 6 digits', () => {
    expect(pinReady('123')).toBe(false);
    expect(pinReady('1234')).toBe(true);
    expect(pinReady('123456')).toBe(true);
    expect(pinReady('1234567')).toBe(false);
  });
});

describe('doorButtons: only the actions the room and the moment allow', () => {
  it('free: Book 15 / 30 / 60', () => {
    expect(doorButtons(status(), { online: true, busy: false }).map((b) => b.label)).toEqual(['Book 15 min', 'Book 30 min', 'Book 60 min']);
  });
  it('QA 1.28 #6: less than the shortest length free → "Book until <time>" (no minutes), the same as the website', () => {
    const s = status({ state: 'SOON', bookNow: [], bookNowUntil: '2027-01-12T05:07:00Z' });
    expect(doorButtons(s, { online: true, busy: false }).map((b) => [b.action, b.minutes, b.label])).toEqual([['BOOK_NOW', null, 'Book until 9:07 AM']]);
    // An older server without the field: just the lengths.
    const { bookNowUntil: _, ...old } = status();
    expect(doorButtons(old as DoorStatus, { online: true, busy: false }).map((b) => b.label)).toEqual(['Book 15 min', 'Book 30 min', 'Book 60 min']);
  });
  it('a booking to check in to, then Extend and End now while it runs', () => {
    const cur = booking();
    const s = status({ state: 'BUSY', current: cur, bookNow: [], checkInId: 'b1', extend: [15, 30] });
    expect(doorButtons(s, { online: true, busy: false }).map((b) => [b.action, b.minutes, b.label])).toEqual([
      ['CHECK_IN', null, 'Check in'],
      ['EXTEND', 15, 'Extend +15'],
      ['EXTEND', 30, 'Extend +30'],
      ['END_EARLY', null, 'End now'],
    ]);
  });
  it('End now only when the room has it turned on', () => {
    const s = status({ state: 'BUSY', current: booking(), bookNow: [], door: { ...status().door, endEarly: false } });
    expect(doorButtons(s, { online: true, busy: false })).toEqual([]);
  });
  it('offline or busy: shown but not usable (never queued)', () => {
    expect(doorButtons(status(), { online: false, busy: false }).every((b) => !b.enabled)).toBe(true);
    expect(doorButtons(status(), { online: true, busy: true }).every((b) => !b.enabled)).toBe(true);
    expect(doorButtons(status(), { online: true, busy: false }).every((b) => b.enabled)).toBe(true);
  });
  it('display only: no buttons', () => {
    const s = status({ bookNow: [], door: { bookNow: false, checkIn: false, endEarly: false, extend: false, identify: 'ANYONE', checkInGrace: 10 } });
    expect(doorButtons(s, { online: true, busy: false })).toEqual([]);
  });
});

describe('backPress: the Android back button', () => {
  it('QA 1.28 #5: closes the open “Who are you?” / PIN / QR dialog, then the unpair dialog; otherwise does nothing special', () => {
    expect(backPress({ asking: true, unpairing: false })).toBe('CLOSE_ASK');
    expect(backPress({ asking: false, unpairing: true })).toBe('CLOSE_UNPAIR');
    expect(backPress({ asking: false, unpairing: false })).toBeNull();
  });
});

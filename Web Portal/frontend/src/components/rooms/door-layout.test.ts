import { describe, it, expect } from 'vitest';
import { STATE_LOOK, SEATING_WORDS, agendaOf, bookNowOffers, countdownOf, doorDate, doorPlan, filterPeople, initialsColour, initialsOf, logoSource, progressOf, roomSubtitle, stateLook, timelineOf, type LayoutStatus } from './door-layout';
import { SEATING_STYLE_OPTIONS } from './seating-styles';

// Door design (4 Dec): the door's state colours, panel, Next up, progress, timeline and initials.
// 2027-01-12 is a Tuesday; Asia/Muscat is UTC+4, so 06:00Z = 10:00 AM.
const contoso = { id: 'c1', name: 'Contoso Ltd', logoUrl: '/uploads/company-logos/c1.png' };
const b = (id: string, start: string, end: string, extra: Partial<LayoutStatus['today'][number]> = {}) => ({
  id,
  title: `Meeting ${id}`,
  organizerName: 'Omar Haddad',
  startAt: `2027-01-12T${start}:00.000Z`,
  endAt: `2027-01-12T${end}:00.000Z`,
  private: false,
  company: contoso,
  ...extra,
});
const status = (over: Partial<LayoutStatus> = {}): LayoutStatus => ({
  room: { name: 'Room 3', label: 'Room 3 · HQ', timeZone: 'Asia/Muscat', capacity: 8 },
  state: 'FREE',
  current: null,
  next: null,
  today: [],
  ...over,
});
const at = (hhmm: string) => new Date(`2027-01-12T${hhmm}:00.000Z`);

describe('the state’s colour (owner 4 Dec: “Busy” was shown on a green room)', () => {
  it('In use is always the MICO360 red, Free green, Starting soon amber — never the room’s colour', () => {
    expect(stateLook('BUSY')).toMatchObject({ word: 'In use', solid: '#8B1E1E' });
    expect(stateLook('FREE')).toMatchObject({ word: 'Free', solid: '#256F4B' });
    expect(stateLook('SOON')).toMatchObject({ word: 'Starting soon' });
    const hue = (hex: string) => {
      const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return { r: r!, g: g!, b: bl! };
    };
    for (const k of ['from', 'to', 'solid'] as const) {
      const red = hue(STATE_LOOK.BUSY[k]);
      expect(red.r).toBeGreaterThan(red.g * 2);
      const green = hue(STATE_LOOK.FREE[k]);
      expect(green.g).toBeGreaterThan(green.r);
    }
  });
});

describe('doorPlan', () => {
  it('in use: the booking now in the panel, the next one in Next up, the rest after', () => {
    const now = b('1', '06:00', '07:00');
    const s = status({ state: 'BUSY', current: now, next: b('2', '08:00', '09:00'), today: [now, b('2', '08:00', '09:00'), b('3', '10:00', '11:00')] });
    const p = doorPlan(s, at('06:20'));
    expect(p.featured?.id).toBe('1');
    expect(p.nextUp?.id).toBe('2');
    expect(p.later.map((x) => x.id)).toEqual(['3']);
    expect(p.freeLine).toBeNull();
  });

  it('starting soon: the next booking is in the panel; Next up is the one after', () => {
    const s = status({ state: 'SOON', next: b('2', '06:30', '07:00'), today: [b('2', '06:30', '07:00'), b('3', '10:00', '11:00')] });
    const p = doorPlan(s, at('06:20'));
    expect(p.featured?.id).toBe('2');
    expect(p.nextUp?.id).toBe('3');
  });

  it('free: “Until <next>” or “For the rest of today”', () => {
    expect(doorPlan(status({ next: b('2', '10:00', '11:00'), today: [b('2', '10:00', '11:00')] }), at('06:00')).freeLine).toBe('Until 2:00 PM');
    expect(doorPlan(status(), at('06:00')).freeLine).toBe('For the rest of today');
  });
});

describe('progress, words and names', () => {
  it('time used and left', () => {
    expect(progressOf(b('1', '06:00', '07:00'), at('06:15'))).toEqual({ fraction: 0.25, words: '45 min left' });
    expect(progressOf(b('1', '06:00', '08:00'), at('06:10')).words).toBe('1 h 50 min left');
    expect(progressOf(b('1', '06:30', '07:00'), at('06:22'))).toEqual({ fraction: 0, words: 'Starts in 8 min' });
  });

  it('the date, the room’s building and seats', () => {
    expect(doorDate(at('06:00'), 'Asia/Muscat')).toBe('Tuesday, 12 January');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: 8 })).toBe('HQ · 8 seats');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: null })).toBe('HQ');
  });

  it('a company without a logo: initials in a colour that stays the same', () => {
    expect(initialsOf('Contoso Ltd')).toBe('CL');
    expect(initialsOf('Fabrikam')).toBe('FA');
    expect(initialsOf('Northwind & Co.')).toBe('NC');
    expect(initialsOf('  ')).toBe('?');
    expect(initialsColour('c1')).toBe(initialsColour('c1'));
    expect(initialsColour('c1')).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('a logo: our own /uploads/… after the server’s address; a web address as it is; anything else none', () => {
    expect(logoSource('/uploads/company-logos/c1.png', 'https://rooms.example.com/')).toBe('https://rooms.example.com/uploads/company-logos/c1.png');
    expect(logoSource('https://cdn.example.com/x.png', 'https://rooms.example.com')).toBe('https://cdn.example.com/x.png');
    expect(logoSource('javascript:x', 'https://rooms.example.com')).toBeNull();
    expect(logoSource(null, 'https://rooms.example.com')).toBeNull();
  });

  it('“Who are you?” for a door booking: typed words match the start of the name’s words, by name', () => {
    const people = [{ name: 'Sara Nasser' }, { name: 'Omar Haddad' }, { name: 'Omar Said' }];
    expect(filterPeople(people, '').map((p) => p.name)).toEqual(['Omar Haddad', 'Omar Said', 'Sara Nasser']);
    expect(filterPeople(people, 'om s').map((p) => p.name)).toEqual(['Omar Said']);
    expect(filterPeople(people, 'nas').map((p) => p.name)).toEqual(['Sara Nasser']);
  });

  it('owner decision (Dec 2026): typed words also match the start of the job title’s words (never a username)', () => {
    const people = [{ name: 'Sara Nasser', jobTitle: 'Site Engineer' }, { name: 'Omar Said', jobTitle: 'Quantity surveyor' }, { name: 'Layla Khan', jobTitle: null }];
    expect(filterPeople(people, 'eng').map((p) => p.name)).toEqual(['Sara Nasser']);
    expect(filterPeople(people, 'surv').map((p) => p.name)).toEqual(['Omar Said']);
    expect(filterPeople(people, 'omar quantity').map((p) => p.name)).toEqual(['Omar Said']);
    expect(filterPeople([{ name: 'Sara Nasser', username: 'snasser' }], 'snas')).toEqual([]);
  });
});

describe('the mini timeline', () => {
  it('7 AM to 8 PM by default, every 2 hours, now marked, a block per booking (no company on a private one)', () => {
    const now = b('1', '06:00', '07:00');
    const secret = b('2', '08:00', '09:00', { private: true, title: 'Booked', organizerName: null, company: null });
    const t = timelineOf(status({ state: 'BUSY', current: now, today: [now, secret] }), at('06:30'));
    expect([t.from, t.to]).toEqual([7 * 60, 20 * 60]);
    expect(t.marks[0]).toEqual({ left: 0, label: '7 AM' });
    expect(t.marks.map((m) => m.label)).toContain('1 PM');
    expect(t.now).toBeCloseTo(((10.5 - 7) / 13) * 100, 1);
    expect(t.blocks[0]).toMatchObject({ id: '1', isNow: true, company: contoso, when: '10:00 AM – 11:00 AM' });
    expect(t.blocks[0]!.left).toBeCloseTo((3 / 13) * 100, 1);
    expect(t.blocks[0]!.width).toBeCloseTo((1 / 13) * 100, 1);
    expect(t.blocks[1]).toMatchObject({ private: true, company: null });
  });

  it('stretches to an early first booking and a late last one', () => {
    const t = timelineOf(status({ today: [b('1', '02:30', '03:00'), b('2', '17:00', '18:15')] }), at('02:00'));
    expect(t.from).toBe(6 * 60);
    expect(t.to).toBe(23 * 60);
    expect(t.now).toBeCloseTo(0, 1);
  });
});

describe('door redesign (Dec 2026): the countdown, Book now lengths, the Today list and the top bar', () => {
  it('the countdown under the state word', () => {
    // Free with a booking later: how long until it.
    expect(countdownOf(status({ next: b('2', '10:00', '11:00'), today: [b('2', '10:00', '11:00')] }), at('09:42'))).toBe('Next meeting in 18 min');
    expect(countdownOf(status({ next: b('2', '10:00', '11:00') }), at('08:40'))).toBe('Next meeting in 1 h 20 min');
    // Free all day: nothing (the line above already says "For the rest of today").
    expect(countdownOf(status(), at('09:42'))).toBeNull();
    // In use: when it ends.
    const now = b('1', '06:00', '07:00');
    expect(countdownOf(status({ state: 'BUSY', current: now, today: [now] }), at('06:35'))).toBe('Ends in 25 min');
    // Starting soon: when it starts.
    expect(countdownOf(status({ state: 'SOON', next: b('2', '06:30', '07:00') }), at('06:22'))).toBe('Starts in 8 min');
    // Past its start but not yet checked in (still "Starting soon"): no negative time.
    expect(countdownOf(status({ state: 'SOON', next: b('2', '06:30', '07:00') }), at('06:33'))).toBe('Starting now');
  });

  it('Book now: only the lengths that end before the next booking starts', () => {
    expect(bookNowOffers([15, 30, 60], null, at('09:00'))).toEqual([15, 30, 60]);
    expect(bookNowOffers([15, 30, 60], b('2', '09:40', '10:00'), at('09:00'))).toEqual([15, 30]);
    expect(bookNowOffers([15, 30, 60], b('2', '09:20', '10:00'), at('09:00'))).toEqual([15]);
    expect(bookNowOffers([15, 30, 60], b('2', '09:10', '10:00'), at('09:00'))).toEqual([]);
    // Exactly to the minute fits; a next booking already started is ignored (the server decides).
    expect(bookNowOffers([15, 30], b('2', '09:30', '10:00'), at('09:00'))).toEqual([15, 30]);
    expect(bookNowOffers([15], b('2', '08:30', '10:00'), at('09:00'))).toEqual([15]);
  });

  it('the Today list: what is left of today, the one now marked, the next one marked, private ones as “Booked”', () => {
    const past = b('0', '04:00', '05:00');
    const now = b('1', '06:00', '07:00');
    const secret = b('2', '08:00', '09:00', { private: true, title: 'Secret', organizerName: 'Hidden Person' });
    const later = b('3', '10:00', '11:00', { organizerName: null, company: null });
    const rows = agendaOf(status({ state: 'BUSY', current: now, today: [past, now, secret, later] }), at('06:30'));
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3']);
    expect(rows[0]).toMatchObject({ isNow: true, isNext: false, title: 'Meeting 1', organizerName: 'Omar Haddad', company: contoso, when: '10:00 AM – 11:00 AM' });
    expect(rows[1]).toMatchObject({ isNow: false, isNext: true, title: 'Booked', organizerName: null, company: null });
    expect(rows[2]).toMatchObject({ isNow: false, isNext: false, organizerName: null, company: null });
    expect(agendaOf(status(), at('06:30'))).toEqual([]);
  });

  it('the top bar: building, seats and seating style', () => {
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: 12, seatingStyle: 'BOARDROOM' })).toBe('HQ · 12 seats · Boardroom');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: null, seatingStyle: 'U_SHAPE' })).toBe('HQ · U-shape');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: 1, seatingStyle: 'NOT_A_STYLE' })).toBe('HQ · 1 seat');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: 6, seatingStyle: 'TABLE_SOFA' })).toBe('HQ · 6 seats · Table and sofa');
    expect(roomSubtitle({ name: 'Room 3', label: 'Room 3 · HQ', capacity: null, seatingStyle: 'L_SHAPE_LEFT' })).toBe('HQ · L-shape, left');
    // The same words as the room form's seating styles (door-layout.ts can't import that file: the app has a copy).
    for (const o of SEATING_STYLE_OPTIONS) if (o.value) expect(SEATING_WORDS[o.value]).toBe(o.label);
    expect(Object.keys(SEATING_WORDS)).toHaveLength(SEATING_STYLE_OPTIONS.length - 1);
  });
});

// Owner, 5 Dec 2026: Book now lengths read 15 min, 30 min, 45 min, 1 hour, 1.5 hours, 2 hours.
describe('bookNowLabel', () => {
  it('names each length the way the owner wrote them', async () => {
    const { bookNowLabel } = await import('./door-layout');
    expect([15, 30, 45, 60, 90, 120].map(bookNowLabel)).toEqual(['15 min', '30 min', '45 min', '1 hour', '1.5 hours', '2 hours']);
  });
});

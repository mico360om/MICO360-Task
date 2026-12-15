import { describe, it, expect } from 'vitest';
import { cleanCriteria, equipmentOf, matchRooms, parseRoomRequest, smallerRoom, wallInstant, wantsSmaller, type FindRoom, type RoomCriteria } from './room-find';

// Wednesday 16 Dec 2026, 09:20 in Muscat (UTC+4).
const NOW = new Date('2026-12-16T05:20:00Z');
const TZ = 'Asia/Muscat';
const ctx = { now: NOW, timeZone: TZ, buildings: [{ id: 'b1', name: 'Head Office' }, { id: 'b2', name: 'Annex' }] };
const parse = (text: string) => parseRoomRequest(text, ctx);

describe('the simple reading (no AI)', () => {
  it('reads the owner’s example: people, tomorrow afternoon, a screen', () => {
    const c = parse('Room for 8 people tomorrow afternoon with a screen');
    expect(c).toMatchObject({ date: '2026-12-17', start: '12:00', latestEnd: '17:00', minutes: 60, people: 8, equipment: ['screen'] });
  });

  it('today with no time starts at the next quarter hour; another day searches the working day', () => {
    expect(parse('a room for 4')).toMatchObject({ date: '2026-12-16', start: '09:30', latestEnd: '18:00', people: 4 });
    expect(parse('Friday')).toMatchObject({ date: '2026-12-18', start: '08:00', latestEnd: '18:00' });
    expect(parse('next Wednesday')).toMatchObject({ date: '2026-12-23' });
    expect(parse('wednesday')).toMatchObject({ date: '2026-12-16' });
  });

  it('reads exact times, ranges and lengths', () => {
    expect(parse('tomorrow at 10 for 2 hours')).toMatchObject({ start: '10:00', latestEnd: null, minutes: 120 });
    expect(parse('Monday 2pm for 30 minutes')).toMatchObject({ date: '2026-12-21', start: '14:00', latestEnd: null, minutes: 30 });
    expect(parse('tomorrow 10-11:30am')).toMatchObject({ start: '10:00', latestEnd: null, minutes: 90 });
    expect(parse('from 3 to 4 tomorrow')).toMatchObject({ start: '15:00', minutes: 60 });
    expect(parse('half an hour tomorrow at 9:15')).toMatchObject({ start: '09:15', minutes: 30 });
    expect(parse('an hour and a half on 20 Dec')).toMatchObject({ date: '2026-12-20', minutes: 90 });
    expect(parse('2026-12-28 noon')).toMatchObject({ date: '2026-12-28', start: '12:00' });
  });

  it('a "for 8" is people, never a time; words for numbers too', () => {
    expect(parse('room for 8 at 11')).toMatchObject({ people: 8, start: '11:00' });
    expect(parse('team of six tomorrow morning')).toMatchObject({ people: 6, start: '08:00', latestEnd: '12:00' });
  });

  it('reads equipment, seating, and a building by its name', () => {
    expect(parse('projector and whiteboard, boardroom style, in the Annex')).toMatchObject({ equipment: ['projector', 'whiteboard'], seatingStyle: 'BOARDROOM', building: 'b2' });
    expect(parse('video call with zoom').equipment).toEqual(['video']);
    expect(parse('boardroom').equipment).toEqual([]);
  });

  it('basic Arabic: tomorrow, people, a screen, an hour, at 10', () => {
    expect(parse('غرفة لـ ٨ أشخاص غداً الساعة 10 مع شاشة لمدة ساعتين')).toMatchObject({ date: '2026-12-17', start: '10:00', latestEnd: null, people: 8, equipment: ['screen'], minutes: 120 });
    expect(parse('اجتماع يوم الأحد بعد الظهر')).toMatchObject({ date: '2026-12-20', start: '12:00', latestEnd: '17:00' });
  });

  it('a morning already under way today starts from now', () => {
    expect(parse('this morning')).toMatchObject({ date: '2026-12-16', start: '09:30', latestEnd: '12:00' });
  });
});

describe('criteria from anywhere (the AI, edited chips) are cleaned', () => {
  it('keeps what is valid and replaces the rest with defaults', () => {
    const c = cleanCriteria({ date: 'soon', start: '25:00', minutes: 9999, people: -3, equipment: ['screen', 'laser'], building: 'nowhere', seatingStyle: 'PYRAMID' }, ctx);
    expect(c).toEqual({ date: '2026-12-16', start: '09:30', latestEnd: '18:00', minutes: 60, people: null, equipment: ['screen'], building: null, seatingStyle: null });
  });
  it('a window that ends before its start is dropped', () => {
    expect(cleanCriteria({ date: '2026-12-17', start: '15:00', latestEnd: '14:00', minutes: 60 }, ctx).latestEnd).toBeNull();
  });
});

describe('a room’s words for its equipment', () => {
  it('maps the room form’s facilities and older words', () => {
    expect(equipmentOf(['LCD / TV screen', 'Video conference system', 'Whiteboard', 'Wheelchair access'])).toEqual(['screen', 'video', 'whiteboard', 'access']);
    expect(equipmentOf(['TV', 'Projector', 'Conference phone', 'Microphones', 'Flip chart'])).toEqual(['screen', 'projector', 'phone', 'mic', 'flipchart']);
  });
});

const room = (id: string, over: Partial<FindRoom> = {}): FindRoom => ({
  id, name: id, buildingId: 'b1', capacity: 10, equipment: [], seatingStyle: null, timeZone: TZ, bufferMinutes: 0, needsApproval: false,
  rules: { name: id, openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null },
  ...over,
});
const criteria = (over: Partial<RoomCriteria> = {}): RoomCriteria => ({ date: '2026-12-17', start: '12:00', latestEnd: '17:00', minutes: 60, people: 8, equipment: ['screen'], building: null, seatingStyle: null, ...over });

describe('matching free rooms (the server decides, never the AI)', () => {
  it('seats closest above the people count, with the equipment, come first; too-small rooms are left out', () => {
    const list = matchRooms(
      [room('Big Hall', { capacity: 40, equipment: ['TV'] }), room('Room 2', { capacity: 10, equipment: ['LCD / TV screen'] }), room('Pod', { capacity: 4, equipment: ['TV'] }), room('Room 3', { capacity: 8 })],
      [],
      criteria(),
      { now: NOW, usualBuildingId: null },
    );
    expect(list.map((m) => m.roomId)).toEqual(['Room 2', 'Big Hall', 'Room 3']);
    expect(list[0]!.fits).toContain('Screen');
    expect(list[2]!.missing).toEqual(['Screen']);
    expect(list[0]!.startAt).toBe('2026-12-17T08:00:00.000Z');
  });

  it('finds each room’s first free time in the window (bookings and buffers in the way)', () => {
    const at = (h: string) => wallInstant('2026-12-17', h, TZ);
    const list = matchRooms(
      [room('A', { bufferMinutes: 15 }), room('B')],
      [{ roomId: 'A', startAt: at('12:00'), endAt: at('13:00') }, { roomId: 'B', startAt: at('11:00'), endAt: at('17:00') }],
      criteria({ equipment: [] }),
      { now: NOW, usualBuildingId: null },
    );
    expect(list.map((m) => [m.roomId, m.startAt])).toEqual([['A', at('13:15').toISOString()]]);
  });

  it('an exact time is that time only; the room’s own rules count (hours, longest booking)', () => {
    const c = criteria({ start: '19:00', latestEnd: null, equipment: [] });
    expect(matchRooms([room('A'), room('B', { rules: { ...room('B').rules, openUntil: 18 * 60 } })], [], c, { now: NOW, usualBuildingId: null }).map((m) => m.roomId)).toEqual(['A']);
    const long = criteria({ minutes: 180, equipment: [] });
    expect(matchRooms([room('A', { rules: { ...room('A').rules, maxLength: 120 } })], [], long, { now: NOW, usualBuildingId: null })).toEqual([]);
  });

  it('a named building keeps to it; the usual building and the seating style lift a room', () => {
    const rooms = [room('A', { buildingId: 'b2' }), room('B', { seatingStyle: 'BOARDROOM' }), room('C')];
    expect(matchRooms(rooms, [], criteria({ building: 'b2', equipment: [] }), { now: NOW, usualBuildingId: null }).map((m) => m.roomId)).toEqual(['A']);
    const ranked = matchRooms(rooms, [], criteria({ equipment: [], seatingStyle: 'BOARDROOM' }), { now: NOW, usualBuildingId: 'b2' });
    expect(ranked[0]!.roomId).toBe('B');
    expect(ranked[1]!.roomId).toBe('A');
    expect(ranked[1]!.fits).toContain('Your usual building');
  });

  it('at most five, and never a time already past', () => {
    const many = Array.from({ length: 8 }, (_, i) => room(`R${i}`));
    expect(matchRooms(many, [], criteria({ equipment: [] }), { now: NOW, usualBuildingId: null })).toHaveLength(5);
    expect(matchRooms([room('A')], [], criteria({ date: '2026-12-16', start: '08:00', latestEnd: null, equipment: [] }), { now: NOW, usualBuildingId: null })).toEqual([]);
  });
});

describe('right-size hint', () => {
  it('only when the people fill 40% or less of the seats and at least 4 seats would be empty', () => {
    expect(wantsSmaller(12, 2)).toBe(true);
    expect(wantsSmaller(12, 5)).toBe(false);
    expect(wantsSmaller(5, 2)).toBe(false); // 40%, but only 3 empty seats
    expect(wantsSmaller(null, 2)).toBe(false);
    expect(wantsSmaller(12, 0)).toBe(false);
  });

  it('the smallest free room in the same building that seats them', () => {
    const pick = smallerRoom({ id: 'Hall', capacity: 12, buildingId: 'b1' }, 2, [
      { id: 'Hall', capacity: 12, buildingId: 'b1', name: 'Hall' },
      { id: 'Pod', capacity: 1, buildingId: 'b1', name: 'Pod' },
      { id: 'Six', capacity: 6, buildingId: 'b1', name: 'Six' },
      { id: 'Four', capacity: 4, buildingId: 'b1', name: 'Four' },
      { id: 'Away', capacity: 2, buildingId: 'b2', name: 'Away' },
      { id: 'NoSeats', capacity: null, buildingId: 'b1', name: 'NoSeats' },
    ]);
    expect(pick?.id).toBe('Four');
    expect(smallerRoom({ id: 'Hall', capacity: 12, buildingId: 'b1' }, 6, [{ id: 'Four', capacity: 4, buildingId: 'b1', name: 'Four' }])).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { checkAiRequest, createMeetingScheduler, equipmentMatches, ruleReadRequest, type SchedulerDeps, type SchedulerRoom } from './meeting-scheduler';

const TZ = 'Asia/Muscat'; // UTC+4, no daylight saving
// Tuesday 15 Dec 2026, 09:00 in Muscat.
const NOW = new Date('2026-12-15T05:00:00Z');
const people = [
  { id: 'u-org', name: 'Hana Ali' },
  { id: 'u-omar', name: 'Omar Haddad' },
  { id: 'u-sara', name: 'Sara Khan' },
  { id: 'u-ahmed', name: 'أحمد سالم' },
  { id: 'u-mariam', name: 'Mariam Noor' },
  { id: 'u-ali', name: 'Ali Reza' },
  { id: 'u-zaid', name: 'Zaid Omari' },
];
const ctx = { today: '2026-12-15', weekStart: 0, people };

describe('ruleReadRequest', () => {
  it('reads people, next week and a room with a screen', () => {
    const r = ruleReadRequest('Find a time next week for Omar, Sara Khan and Mariam with a room that has a screen', ctx);
    expect(r.people.sort()).toEqual(['u-mariam', 'u-omar', 'u-sara']);
    expect(r.fromDay).toBe('2026-12-20');
    expect(r.toDay).toBe('2026-12-26');
    expect(r.room).toBe(true);
    expect(r.equipment).toEqual(['screen']);
  });

  it('reads a length, tomorrow and a part of the day', () => {
    const r = ruleReadRequest('1.5 hours tomorrow morning', ctx);
    expect(r).toEqual(expect.objectContaining({ minutes: 90, fromDay: '2026-12-16', toDay: '2026-12-16', latest: '12:00', earliest: null, room: false }));
    expect(ruleReadRequest('30 min after 2pm on Thursday', ctx)).toEqual(expect.objectContaining({ minutes: 30, earliest: '14:00', fromDay: '2026-12-17', toDay: '2026-12-17' }));
  });

  it('reads Arabic', () => {
    const r = ruleReadRequest('اجتماع ساعة الأسبوع القادم مع أحمد في قاعة فيها شاشة لـ 8 أشخاص', ctx);
    expect(r).toEqual(expect.objectContaining({ minutes: 60, fromDay: '2026-12-20', room: true, seats: 8 }));
    expect(r.people).toEqual(['u-ahmed']);
    expect(r.equipment).toEqual(['screen']);
  });

  it('starts from today for two weeks when no days are said', () => {
    expect(ruleReadRequest('a quick sync', ctx)).toEqual(expect.objectContaining({ fromDay: '2026-12-15', toDay: '2026-12-28', minutes: null, room: false, equipment: [] }));
  });
});

describe('checkAiRequest', () => {
  it('keeps what fits and matches names on the server', () => {
    const r = checkAiRequest(
      { people: ['Omar', 'Layla'], minutes: 45, fromDay: '2026-12-20', toDay: '2026-12-24', earliest: '09:00', latest: null, weekdays: [0, 1, 9], room: true, equipment: ['Screen'], seats: 6 },
      ctx,
    );
    expect(r).toEqual({
      request: expect.objectContaining({ people: ['u-omar'], minutes: 45, fromDay: '2026-12-20', toDay: '2026-12-24', earliest: '09:00', latest: null, weekdays: [0, 1], room: true, equipment: ['screen'], seats: 6 }),
      unmatched: ['Layla'],
    });
  });

  it('refuses a broken answer and keeps days in range', () => {
    expect(checkAiRequest(null, ctx)).toBeNull();
    expect(checkAiRequest({ people: 'x' }, ctx)).toBeNull();
    const r = checkAiRequest({ people: [], minutes: 5000, fromDay: '2026-01-01', toDay: '2027-12-01', earliest: '25:00', latest: null, weekdays: null, room: false, equipment: [], seats: null }, ctx);
    expect(r!.request).toEqual(expect.objectContaining({ minutes: null, fromDay: '2026-12-15', toDay: '2027-01-14', earliest: null }));
  });
});

describe('equipmentMatches', () => {
  it('knows a few other words for the same thing', () => {
    expect(equipmentMatches(['TV display', 'Whiteboard'], ['screen'])).toBe(true);
    expect(equipmentMatches(['Projector'], ['screen'])).toBe(true);
    expect(equipmentMatches(['Whiteboard'], ['screen'])).toBe(false);
    expect(equipmentMatches(['Video conference'], ['camera'])).toBe(true);
    expect(equipmentMatches([], [])).toBe(true);
  });
});

const room = (over: Partial<SchedulerRoom>): SchedulerRoom => ({
  id: 'r', name: 'Room', label: 'Room', capacity: 8, equipment: ['Screen'], needsApproval: false, free: true, timeZone: TZ,
  openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null, ...over,
});

function deps(over: Partial<SchedulerDeps> = {}): SchedulerDeps {
  return {
    timeZone: TZ,
    now: () => NOW,
    busy: async () => [],
    workingHours: async () => ({ days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' }),
    knownPeople: async () => people,
    weekStart: async () => 0,
    rooms: { enabled: async () => true, availability: async () => [room({ id: 'r1', label: 'Small', capacity: 4 }), room({ id: 'r2', label: 'Board room', capacity: 10 }), room({ id: 'r3', label: 'Hall', capacity: 30, needsApproval: true })] },
    ...over,
  };
}
const viewer = { id: 'u-org', roles: ['EMPLOYEE'] };

describe('createMeetingScheduler', () => {
  it('finds three times on different days with the smallest room that fits, no approval first', async () => {
    const s = createMeetingScheduler(deps());
    const out = await s.suggest(viewer, { text: 'next week with a room that has a screen', peopleIds: ['u-omar', 'u-sara', 'u-ahmed', 'u-mariam', 'u-ali'], minutes: 60 });
    expect(out.parsedBy).toBe('rules');
    expect(out.people.map((p) => p.id).sort()).toEqual(['u-ahmed', 'u-ali', 'u-mariam', 'u-omar', 'u-org', 'u-sara']);
    expect(out.options).toHaveLength(3);
    // Sunday, Monday, Tuesday of next week at 08:00 Muscat (04:00Z), in the board room (6 people: the small one is too small).
    expect(out.options.map((o) => o.startAt.toISOString())).toEqual(['2026-12-20T04:00:00.000Z', '2026-12-21T04:00:00.000Z', '2026-12-22T04:00:00.000Z']);
    expect(out.options.every((o) => o.room?.id === 'r2' && o.endAt.getTime() - o.startAt.getTime() === 3_600_000)).toBe(true);
  });

  it('skips busy people, rooms taken and rooms whose rules say no', async () => {
    const busy = vi.fn(async () => [{ meetingId: 'm1', userIds: ['u-omar'], start: new Date('2026-12-20T04:00:00Z'), end: new Date('2026-12-20T06:00:00Z') }]);
    const availability = vi.fn(async (_v: unknown, slot: { startAt: Date }) => [
      room({ id: 'r2', label: 'Board room', free: slot.startAt.toISOString() !== '2026-12-20T06:00:00.000Z' }),
      room({ id: 'r4', label: 'Annex', openDays: [1, 2, 3] }),
    ]);
    const s = createMeetingScheduler(deps({ busy, rooms: { enabled: async () => true, availability } }));
    const out = await s.suggest(viewer, { text: 'next week, room with a screen', peopleIds: ['u-omar'], minutes: 60 });
    // Sunday: Omar busy 08:00–10:00, the board room taken at 10:00 and the annex closed on Sundays → 10:30 in the board room.
    expect(out.options[0]!.startAt.toISOString()).toBe('2026-12-20T06:30:00.000Z');
    expect(out.options[0]!.room?.id).toBe('r2');
    expect(busy).toHaveBeenCalled();
  });

  it('offers a room that needs approval only when nothing else fits, and says so', async () => {
    const s = createMeetingScheduler(deps({ rooms: { enabled: async () => true, availability: async () => [room({ id: 'r3', label: 'Hall', capacity: 30, needsApproval: true })] } }));
    const out = await s.suggest(viewer, { text: 'tomorrow in a room', peopleIds: [], minutes: 30 });
    expect(out.options[0]!.room).toEqual(expect.objectContaining({ id: 'r3', needsApproval: true }));
  });

  it('gives times only when rooms are switched off or none was asked for', async () => {
    const availability = vi.fn(async () => []);
    const off = createMeetingScheduler(deps({ rooms: { enabled: async () => false, availability } }));
    const a = await off.suggest(viewer, { text: 'tomorrow with a room with a screen', peopleIds: [], minutes: 30 });
    expect(a.roomsOn).toBe(false);
    expect(a.options[0]!.room).toBeNull();
    const b = await createMeetingScheduler(deps({ rooms: { enabled: async () => true, availability } })).suggest(viewer, { text: 'tomorrow', peopleIds: [], minutes: 30 });
    expect(b.options[0]!.room).toBeNull();
    expect(availability).not.toHaveBeenCalled();
  });

  it('uses the AI reading when it answers, and the rules when it fails or is slow', async () => {
    const ai = vi.fn(async () => ({ people: ['Zaid'], minutes: 45, fromDay: '2026-12-16', toDay: '2026-12-16', earliest: '13:00', latest: null, weekdays: null, room: false, equipment: [], seats: null }));
    const out = await createMeetingScheduler(deps({ readWithAi: ai })).suggest(viewer, { text: 'Zaid tomorrow afternoon', peopleIds: [], minutes: 60 });
    expect(out.parsedBy).toBe('ai');
    expect(out.people.map((p) => p.id)).toContain('u-zaid');
    expect(out.options[0]!.startAt.toISOString()).toBe('2026-12-16T09:00:00.000Z');
    expect(out.options[0]!.endAt.getTime() - out.options[0]!.startAt.getTime()).toBe(45 * 60_000);

    const failing = await createMeetingScheduler(deps({ readWithAi: async () => { throw new Error('down'); } })).suggest(viewer, { text: 'tomorrow', peopleIds: [], minutes: 60 });
    expect(failing.parsedBy).toBe('rules');
    expect(failing.options).toHaveLength(3);
  });

  it('never adds someone the asker does not know', async () => {
    const out = await createMeetingScheduler(deps({ knownPeople: async () => people.filter((p) => p.id !== 'u-sara') })).suggest(viewer, { text: 'tomorrow', peopleIds: ['u-sara', 'u-omar'], minutes: 30 });
    expect(out.people.map((p) => p.id).sort()).toEqual(['u-omar', 'u-org']);
  });

  it('says so when nothing fits', async () => {
    const out = await createMeetingScheduler(deps({ workingHours: async () => ({ days: [5], start: '08:00', end: '09:00' }) })).suggest(viewer, { text: 'tomorrow', peopleIds: [], minutes: 30 });
    expect(out.options).toEqual([]);
    expect(out.note).toMatch(/no time/i);
  });
});

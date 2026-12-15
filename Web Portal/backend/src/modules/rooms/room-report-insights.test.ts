import { describe, it, expect } from 'vitest';
import { bookingInsights, bookingTimeline, bookingWay, type AuditFact, type InsightBooking, type TimelineBooking } from './room-report-insights';

// 1.34.0 (owner, 6 Dec 2026): "make a complete Room booking report" — the summaries and charts above the list, and
// each booking's history (the parts that need no database; the DB side is tests/integration/room-report-134.test.ts).
// 2027-01-12 is a Tuesday. Times are UTC; Asia/Muscat is UTC+4.
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);
const now = at('20:00');
const TZ = 'Asia/Muscat';

function ib(extra: Partial<InsightBooking> = {}): InsightBooking {
  return {
    id: 'b1', status: 'CONFIRMED', startAt: at('05:00'), endAt: at('06:00'), freedAt: null, tz: TZ,
    room: 'Room 1 · HQ', company: 'Contoso', project: null, organizer: 'Omar Said', way: 'Website', changed: false, ...extra,
  };
}

describe('summaries and charts', () => {
  it('totals by room, company, project and organizer: bookings, hours booked (held), hours used, no-shows', () => {
    const list = [
      ib({ id: 'a', status: 'CHECKED_IN' }),
      ib({ id: 'b', status: 'RELEASED', startAt: at('07:00'), endAt: at('07:30'), freedAt: at('07:10'), project: 'Northwind tower' }),
      ib({ id: 'c', status: 'CANCELLED', room: 'Room 2 · HQ', company: null, organizer: 'Sara Ali' }),
    ];
    const x = bookingInsights(list, { from: '2027-01-12', to: '2027-01-12' }, now);
    expect(x.totals).toEqual({ name: 'All bookings', bookings: 3, hoursBooked: 1.5, hoursUsed: 1, noShows: 1 });
    expect(x.byRoom).toEqual([
      { name: 'Room 1 · HQ', bookings: 2, hoursBooked: 1.5, hoursUsed: 1, noShows: 1 },
      { name: 'Room 2 · HQ', bookings: 1, hoursBooked: 0, hoursUsed: 0, noShows: 0 },
    ]);
    expect(x.byCompany.map((r) => [r.name, r.bookings])).toEqual([['Contoso', 2], ['No company', 1]]);
    expect(x.byProject.map((r) => [r.name, r.bookings])).toEqual([['No project', 2], ['Northwind tower', 1]]);
    expect(x.byOrganizer.map((r) => [r.name, r.bookings])).toEqual([['Omar Said', 2], ['Sara Ali', 1]]);
  });

  it('busiest days and hours: by weekday (Sunday first) and weekday × hour, in the building’s time; cancelled, declined and taken don’t count', () => {
    const list = [
      ib({ id: 'a', startAt: at('05:00'), endAt: at('06:30') }), // Tue 9:00–10:30 AM Muscat
      ib({ id: 'b', startAt: at('05:00', '2027-01-13'), endAt: at('05:30', '2027-01-13') }), // Wed 9:00–9:30
      ib({ id: 'c', status: 'CANCELLED' }),
      ib({ id: 'd', status: 'DECLINED' }),
      ib({ id: 'e', status: 'CLASH' }),
    ];
    const x = bookingInsights(list, { from: '2027-01-12', to: '2027-01-13' }, now);
    expect(x.weekdays.map((d) => d.day)).toEqual(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
    expect(x.weekdays.map((d) => d.bookings)).toEqual([0, 0, 1, 1, 0, 0, 0]);
    const tue = x.heat.rows.find((r) => r.day === 'Tuesday')!;
    const h = (hour: number) => tue.counts[x.heat.hours.indexOf(hour)];
    expect(h(9)).toBe(1);
    expect(h(10)).toBe(1); // 10:00–10:30 is in use too
    expect(h(11)).toBe(0);
    expect(x.heat.hours[0]).toBeLessThanOrEqual(7);
    expect(x.heat.hours.at(-1)).toBeGreaterThanOrEqual(18);
    expect(x.heat.max).toBe(1);
  });

  it('review 1.34.0: a booking past midnight counts its hours on the next weekday too', () => {
    // Tue 10:30 PM – Wed 1:30 AM Muscat.
    const x = bookingInsights([ib({ startAt: at('18:30'), endAt: at('21:30') })], { from: '2027-01-12', to: '2027-01-13' }, now);
    const row = (day: string) => x.heat.rows.find((r) => r.day === day)!;
    const h = (day: string, hour: number) => row(day).counts[x.heat.hours.indexOf(hour)];
    expect([h('Tuesday', 22), h('Tuesday', 23), h('Wednesday', 0), h('Wednesday', 1)]).toEqual([1, 1, 1, 1]);
    expect(h('Wednesday', 2)).toBe(0);
    expect(x.weekdays.map((d) => d.bookings)).toEqual([0, 0, 1, 0, 0, 0, 0]);
  });

  it('review 1.34.0: hours follow the wall clock across a DST change', () => {
    // Sun 29 Mar 2026 in London: clocks go 1:00 → 2:00 AM. 00:30–02:30 local is 23:30Z–01:30Z (one real hour short).
    const x = bookingInsights([ib({ tz: 'Europe/London', startAt: new Date('2026-03-29T00:30:00Z'), endAt: new Date('2026-03-29T01:30:00Z') })], { from: '2026-03-29', to: '2026-03-29' }, now);
    const sun = x.heat.rows.find((r) => r.day === 'Sunday')!;
    const h = (hour: number) => sun.counts[x.heat.hours.indexOf(hour)];
    // 00:30Z = 00:30 GMT; 01:30Z = 02:30 BST: hours 0 and 2 (1:00–2:00 never happened).
    expect([h(0), h(1), h(2), h(3)]).toEqual([1, 0, 1, 0]);
  });

  it('over time: per day up to 62 days, per week beyond (weeks from the first day of the period)', () => {
    const list = [ib({ id: 'a', startAt: at('05:00'), endAt: at('07:00') }), ib({ id: 'b', status: 'CANCELLED' })];
    const days = bookingInsights(list, { from: '2027-01-11', to: '2027-01-13' }, now).overTime;
    expect(days.unit).toBe('day');
    expect(days.points.map((p) => [p.key, p.label, p.bookings, p.hours])).toEqual([
      ['2027-01-11', '11 Jan', 0, 0],
      ['2027-01-12', '12 Jan', 1, 2],
      ['2027-01-13', '13 Jan', 0, 0],
    ]);
    const weeks = bookingInsights(list, { from: '2026-11-01', to: '2027-01-31' }, now).overTime;
    expect(weeks.unit).toBe('week');
    expect(weeks.points[0]).toMatchObject({ key: '2026-11-01', label: 'Week of 1 Nov' });
    expect(weeks.points.find((p) => p.bookings === 1)).toMatchObject({ key: '2027-01-10', label: 'Week of 10 Jan', hours: 2 });
    expect(weeks.points.reduce((n, p) => n + p.bookings, 0)).toBe(1);
  });

  it('how bookings were made, and how many were changed, cancelled, declined or released for no check-in', () => {
    const list = [
      ib({ id: 'a', way: 'Website', changed: true }),
      ib({ id: 'b', way: 'Door screen', status: 'CHECKED_IN' }),
      ib({ id: 'c', way: 'Meeting', status: 'CANCELLED' }),
      ib({ id: 'd', way: 'From the desk', status: 'RELEASED' }),
      ib({ id: 'e', way: 'Website', status: 'DECLINED', changed: true }),
    ];
    const x = bookingInsights(list, { from: '2027-01-12', to: '2027-01-12' }, now);
    expect(x.ways).toEqual([
      { way: 'Website', bookings: 2 },
      { way: 'Door screen', bookings: 1 },
      { way: 'Meeting', bookings: 1 },
      { way: 'From the desk', bookings: 1 },
    ]);
    expect(x.outcomes).toEqual({ changed: 2, cancelled: 1, declined: 1, released: 1 });
  });

  it('how it was made: a meeting, the door, Book now from the desk, else the website', () => {
    expect(bookingWay({ meetingId: 'm1', atDoor: false }, [])).toBe('Meeting');
    expect(bookingWay({ meetingId: null, atDoor: true }, [])).toBe('Door screen');
    expect(bookingWay({ meetingId: null, atDoor: false }, [{ action: 'room.booked_now' }])).toBe('From the desk');
    expect(bookingWay({ meetingId: null, atDoor: false }, [{ action: 'room.booked' }])).toBe('Website');
  });
});

// ── History ─────────────────────────────────────────────────────────────────
const names = new Map([
  ['u-omar', 'Omar Said'],
  ['u-sara', 'Sara Ali'],
  ['u-admin', 'Acme Admin'],
]);
const since = new Date('2026-12-09T00:00:00Z');
const recordedFrom = new Date('2026-12-06T10:00:00Z');

function tb(extra: Partial<TimelineBooking> = {}): TimelineBooking {
  return {
    id: 'b1', meetingId: null, atDoor: false, status: 'CONFIRMED', startAt: at('05:00'), endAt: at('06:00'), createdAt: at('03:00', '2027-01-10'), updatedAt: at('03:00', '2027-01-10'),
    createdById: 'u-omar', organizerId: 'u-omar', checkedInAt: null, freedAt: null, decidedAt: null, decidedById: null, declineReason: null,
    cancelledAt: null, cancelledById: null, tz: TZ, room: 'Room 1 · HQ', title: 'Catch-up', private: false, company: 'Contoso', project: null, ...extra,
  };
}
const fact = (action: string, atIso: Date, userId: string | null, newValue: unknown = {}, oldValue: unknown = null, module = 'rooms'): AuditFact => ({ action, at: atIso, userId, newValue, oldValue, module });

describe('a booking’s history', () => {
  it('booked on the website, changed (old → new), sent for approval again, approved, checked in, extended, ended early', () => {
    const booked = at('03:00', '2027-01-10');
    const facts = [
      fact('room.booked', booked, 'u-omar', { room: 'Room 1 · HQ', startAt: at('05:00').toISOString(), endAt: at('06:00').toISOString(), title: 'Catch-up', private: false, company: 'Contoso', project: null, status: 'CONFIRMED' }),
      fact(
        'room.changed',
        at('04:00', '2027-01-10'),
        'u-omar',
        { startAt: at('06:00').toISOString(), endAt: at('07:00').toISOString(), room: 'Room 2 · HQ', project: 'Northwind tower', status: 'PENDING' },
        { startAt: at('05:00').toISOString(), endAt: at('06:00').toISOString(), room: 'Room 1 · HQ', project: null },
      ),
      fact('room.approved', at('05:00', '2027-01-10'), 'u-admin', { room: 'Room 2 · HQ' }),
      fact('room.checked_in', at('06:01'), 'u-sara', { room: 'Room 2 · HQ', at: at('06:01').toISOString(), atDoor: true }),
      fact('room.extended', at('06:50'), null, { room: 'Room 2 · HQ', from: at('07:00').toISOString(), to: at('07:30').toISOString() }),
      fact('room.ended_early', at('07:10'), 'u-omar', { room: 'Room 2 · HQ', at: at('07:10').toISOString(), fromDesk: true }),
    ];
    const t = bookingTimeline(
      tb({ status: 'ENDED_EARLY', startAt: at('06:00'), endAt: at('07:30'), room: 'Room 2 · HQ', checkedInAt: at('06:01'), freedAt: at('07:10'), decidedAt: at('05:00', '2027-01-10'), decidedById: 'u-admin', project: 'Northwind tower' }),
      facts,
      names,
      { cancelRecordSince: since, changesRecordedFrom: recordedFrom },
    );
    expect(t.steps.map((s) => [s.what, s.who, s.where])).toEqual([
      ['Booked', 'Omar Said', 'Website'],
      ['Changed', 'Omar Said', 'Website'],
      ['Sent for approval again', 'Omar Said', 'Website'],
      ['Approved', 'Acme Admin', 'Website'],
      ['Checked in', 'Sara Ali', 'Door screen'],
      ['Extended', 'Someone at the door', 'Door screen'],
      ['Ended early', 'Omar Said', 'From the desk'],
    ]);
    expect(t.steps[0]!.details).toEqual(['Room 1 · HQ', 'Tue 12 Jan, 9:00 AM–10:00 AM', 'Title: Catch-up', 'Company: Contoso']);
    expect(t.steps[1]!.details).toEqual(['Time: Tue 12 Jan, 9:00 AM–10:00 AM → Tue 12 Jan, 10:00 AM–11:00 AM', 'Room: Room 1 · HQ → Room 2 · HQ', 'Project: None → Northwind tower']);
    expect(t.steps[5]!.details).toEqual(['Ends: 11:00 AM → 11:30 AM']);
    expect(t.steps[0]!.when).toBe('10 Jan 2027, 7:00 AM');
    expect(t.changed).toBe(true);
    expect(t.way).toBe('Website');
    expect(t.note).toBeNull();
  });

  it('from the booking row alone: sent for approval, declined with the reason by the system at the start', () => {
    const t = bookingTimeline(tb({ status: 'DECLINED', decidedAt: at('05:00'), decidedById: null, declineReason: 'Nobody decided in time' }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(t.steps.map((s) => [s.what, s.who, s.where])).toEqual([
      ['Booked', 'Omar Said', 'Website'],
      ['Sent for approval', 'Omar Said', 'Website'],
      ['Declined', 'The system', 'By itself'],
    ]);
    expect(t.steps[2]!.details).toEqual(['Reason: Nobody decided in time']);
  });

  it('released for no check-in, and a cancel: by a person on the website, by the system, or before the record began', () => {
    const released = bookingTimeline(tb({ status: 'RELEASED', freedAt: at('05:15') }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(released.steps.at(-1)).toMatchObject({ what: 'Released — nobody checked in', who: 'The system', where: 'By itself' });
    const byPerson = bookingTimeline(tb({ status: 'CANCELLED', cancelledAt: at('04:00'), cancelledById: 'u-sara' }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(byPerson.steps.at(-1)).toMatchObject({ what: 'Cancelled', who: 'Sara Ali', where: 'Website' });
    const bySystem = bookingTimeline(tb({ status: 'CANCELLED', cancelledAt: at('04:00') }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(bySystem.steps.at(-1)).toMatchObject({ who: 'The system', where: 'By itself' });
    const old = bookingTimeline(tb({ status: 'CANCELLED', createdAt: new Date('2026-11-19T08:00:00Z'), updatedAt: new Date('2026-11-20T08:00:00Z'), cancelledAt: new Date('2026-11-20T08:00:00Z') }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(old.steps.at(-1)).toMatchObject({ who: 'Not recorded', where: null });
  });

  it('a meeting’s booking: booked by the meeting, its meeting changes and the meeting’s room steps; a cancel is the meeting’s', () => {
    const t = bookingTimeline(
      tb({ meetingId: 'm1', title: 'Site review', status: 'CANCELLED', cancelledAt: at('04:00'), cancelledById: 'u-omar' }),
      [
        fact('meeting.updated', at('03:30'), 'u-sara', { startAt: at('06:00').toISOString(), location: 'Room 2 · HQ' }, { startAt: at('05:00').toISOString(), location: 'Room 1 · HQ' }, 'meetings'),
        fact('meeting.updated', at('03:40'), 'u-sara', { description: 'New words' }, { description: 'Old words' }, 'meetings'),
        fact('room.approved', at('03:50'), null, { room: 'Room 1 · HQ' }, null, 'meetings'),
      ],
      names,
      { cancelRecordSince: since, changesRecordedFrom: recordedFrom },
    );
    expect(t.way).toBe('Meeting');
    expect(t.steps.map((s) => [s.what, s.who, s.where])).toEqual([
      ['Booked', 'Omar Said', 'Meeting'],
      ['Sent for approval', 'Omar Said', 'Meeting'],
      ['Meeting changed', 'Sara Ali', 'Meeting'],
      ['Approved', 'The system', 'By itself'],
      ['Cancelled', 'Omar Said', 'Meeting'],
    ]);
    expect(t.steps[2]!.details).toEqual(['Starts: Tue 12 Jan, 9:00 AM → Tue 12 Jan, 10:00 AM', 'Place: Room 1 · HQ → Room 2 · HQ']);
    expect(t.note).toBeNull();
  });

  it('Book now at the door or from the desk: one "Booked now" step (checked in at once), not a separate check-in', () => {
    const door = bookingTimeline(tb({ atDoor: true, status: 'CHECKED_IN', checkedInAt: at('03:00', '2027-01-10') }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(door.steps.map((s) => [s.what, s.where])).toEqual([['Booked now', 'Door screen']]);
    expect(door.steps[0]!.details).toContain('Checked in at once');
    const desk = bookingTimeline(
      tb({ status: 'CHECKED_IN', checkedInAt: at('03:00', '2027-01-10'), title: 'Booked now' }),
      [fact('room.booked_now', at('03:00', '2027-01-10'), 'u-admin', { fromDesk: true })],
      names,
      { cancelRecordSince: since, changesRecordedFrom: recordedFrom },
    );
    expect(desk.way).toBe('From the desk');
    expect(desk.steps.map((s) => [s.what, s.where])).toEqual([['Booked now', 'From the desk']]);
  });

  // Several doors per room (Dec 2026): each step at a door says which door.
  it('which door: Book now, check in, extend and end early name the screen (older steps without it say nothing)', () => {
    const opts = { cancelRecordSince: since, changesRecordedFrom: recordedFrom };
    const booked = bookingTimeline(tb({ atDoor: true, status: 'CHECKED_IN', checkedInAt: at('03:00', '2027-01-10'), doorScreen: 'North door' }), [], names, opts);
    expect(booked.steps[0]!.details).toContain('At North door');
    const steps = bookingTimeline(
      tb({ status: 'ENDED_EARLY', checkedInAt: at('05:01'), freedAt: at('05:40') }),
      [
        fact('room.checked_in', at('05:01'), 'u-sara', { room: 'Room 1 · HQ', atDoor: true, screen: 'North door' }),
        fact('room.extended', at('05:30'), null, { room: 'Room 1 · HQ', from: at('06:00').toISOString(), to: at('06:15').toISOString(), screen: 'South door' }),
        fact('room.ended_early', at('05:40'), 'u-sara', { room: 'Room 1 · HQ', at: at('05:40').toISOString() }),
      ],
      names,
      opts,
    ).steps;
    expect(steps.slice(1).map((s) => [s.what, s.details])).toEqual([
      ['Checked in', ['At North door']],
      ['Extended', ['Ends: 10:00 AM → 10:15 AM', 'At South door']],
      ['Ended early', []],
    ]);
  });

  it('a website booking from before changes were recorded says so (when it could have been changed); a recorded one doesn’t', () => {
    const touched = new Date('2026-12-05T12:00:00Z');
    const legacy = bookingTimeline(tb({ createdAt: new Date('2026-12-01T08:00:00Z'), updatedAt: touched }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(legacy.note).toBe('Changes before 6 Dec 2026 weren’t recorded.');
    const untouched = bookingTimeline(tb({ createdAt: new Date('2026-11-01T08:00:00Z'), updatedAt: new Date('2026-11-01T08:00:00Z') }), [], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(untouched.note).toBeNull();
    const recorded = bookingTimeline(tb({ updatedAt: touched }), [fact('room.booked', at('03:00', '2027-01-10'), 'u-omar', { status: 'CONFIRMED' })], names, { cancelRecordSince: since, changesRecordedFrom: recordedFrom });
    expect(recorded.note).toBeNull();
  });
});

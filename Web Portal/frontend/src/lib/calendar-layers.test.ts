import { describe, expect, it } from 'vitest';
import { buildLayerItems, layerDays, layersByDay } from './calendar-layers';
import type { CalendarLayers } from '../api/calendar-layers';

const layers: CalendarLayers = {
  events: [
    { id: 'e1', title: 'Site visit', kind: 'SITE_VISIT', allDay: true, start: '2027-01-12', end: '2027-01-13', location: 'Block B', notes: null, projectId: 'p1', projectName: 'Northwind tower', companyId: null, companyName: null, canEdit: true },
    { id: 'e2', title: 'ISO audit', kind: 'AUDIT', allDay: false, start: '2027-01-12T05:00:00.000Z', end: '2027-01-12T07:00:00.000Z', location: null, notes: null, projectId: null, projectName: null, companyId: 'c1', companyName: 'Contoso', canEdit: false },
  ],
  milestones: [
    { taskId: 't1', key: 'NW-1', title: 'Handover', projectId: 'p1', projectName: 'Northwind tower', due: '2027-01-20T00:00:00.000Z', done: false },
    { taskId: 't2', key: 'NW-2', title: 'Shown already', projectId: 'p1', projectName: 'Northwind tower', due: '2027-01-21T00:00:00.000Z', done: false },
  ],
  projectDates: [{ projectId: 'p1', projectName: 'Northwind tower', color: '#8b1e1e', kind: 'end', day: '2027-01-30' }],
  bookings: [{ id: 'b1', title: null, roomName: 'Room 1', start: '2027-01-12T20:00:00.000Z', end: '2027-01-12T21:00:00.000Z', status: 'CONFIRMED' }],
  external: [{ id: 'x1', linkId: 'l1', calendarName: 'Personal', color: '#000000', title: 'Dentist', location: null, allDay: false, start: '2027-01-12T04:00:00.000Z', end: '2027-01-12T04:30:00.000Z' }],
  canAddEvents: true,
};
const all = { events: true, milestones: true, bookings: true, external: true };
const opts = { taskShown: (id: string) => id === 't2', colorOf: () => '#123456' };

describe('calendar layers', () => {
  it('every layer, a milestone already shown as a task not repeated', () => {
    const items = buildLayerItems(layers, all, opts);
    expect(items.map((i) => i.key)).toEqual(['ev:e1', 'ev:e2', 'ms:t1', 'pd:p1:end', 'bk:b1', 'ex:x1']);
  });

  it('each layer switched off on its own', () => {
    expect(buildLayerItems(layers, { ...all, events: false }, opts).some((i) => i.kind === 'event')).toBe(false);
    expect(buildLayerItems(layers, { ...all, milestones: false }, opts).some((i) => i.kind === 'milestone' || i.kind === 'end')).toBe(false);
    expect(buildLayerItems(layers, { ...all, bookings: false }, opts).some((i) => i.kind === 'booking')).toBe(false);
    expect(buildLayerItems(layers, { ...all, external: false }, opts).some((i) => i.kind === 'external')).toBe(false);
    expect(buildLayerItems(undefined, all, opts)).toEqual([]);
  });

  it('days in the person’s time zone: an evening booking in Dubai lands on the next day', () => {
    const items = buildLayerItems(layers, all, opts);
    const booking = items.find((i) => i.key === 'bk:b1')!;
    expect(layerDays(booking, 'Asia/Dubai')).toEqual(['2027-01-13']);
    expect(layerDays(booking, 'UTC')).toEqual(['2027-01-12']);
    expect(layerDays(items.find((i) => i.key === 'ev:e1')!, 'Asia/Dubai')).toEqual(['2027-01-12', '2027-01-13']);
  });

  it('a day’s list: all day first, then by time', () => {
    const day = layersByDay(buildLayerItems(layers, all, opts), 'UTC').get('2027-01-12')!;
    expect(day.map((i) => i.key)).toEqual(['ev:e1', 'ex:x1', 'ev:e2', 'bk:b1']);
  });

  // Review, 18 Dec 2026: a long all-day item shows on every visible day, whatever day it began.
  it('a three-month audit shows on each day of December (the visible range), not only its first 62 days', () => {
    const long = buildLayerItems({ ...layers, events: [{ ...layers.events[0]!, id: 'long', start: '2026-10-01', end: '2026-12-31' }] }, all, opts).find((i) => i.key === 'ev:long')!;
    const days = layerDays(long, 'UTC', { from: '2026-11-29', to: '2027-01-09' });
    expect(days[0]).toBe('2026-11-29');
    expect(days.at(-1)).toBe('2026-12-31');
    expect(days).toHaveLength(33);
    expect(layersByDay([long], 'UTC', { from: '2026-12-01', to: '2026-12-31' }).has('2026-12-15')).toBe(true);
  });

  it('a milestone due at a time lands on its day in the person’s time zone', () => {
    const timed = { ...layers, milestones: [{ ...layers.milestones[0]!, due: '2027-01-20T21:30:00.000Z' }] };
    const item = buildLayerItems(timed, all, { ...opts, timeZone: 'Asia/Muscat' }).find((i) => i.kind === 'milestone')!;
    expect(item.firstDay).toBe('2027-01-21');
    // A date-only due (midnight UTC) stays on its own day.
    expect(buildLayerItems(layers, all, { ...opts, timeZone: 'America/New_York' }).find((i) => i.kind === 'milestone')!.firstDay).toBe('2027-01-20');
  });
});

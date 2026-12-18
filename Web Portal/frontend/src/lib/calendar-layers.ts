import type { CalendarLayers, CalEvent, CalExternal, EventKind } from '../api/calendar-layers';
import { minutesAt } from './calendar-hours';

/**
 * Calendar integration (18 Dec 2026): the Calendar's extra layers as one kind of item — important events,
 * milestones, project start / target dates, the person's own room bookings and their own pasted calendars.
 * All read-only on the grid (an event opens its dialog; the rest open their page).
 */
export type LayerKind = 'event' | 'milestone' | 'start' | 'end' | 'booking' | 'external';

export interface LayerItem {
  key: string;
  kind: LayerKind;
  title: string;
  /** A second line: the project / company, the room, the calendar's name. */
  sub: string | null;
  color: string;
  allDay: boolean;
  /** All day: first and last day (inclusive). */
  firstDay: string;
  lastDay: string;
  /** Timed: the instants. */
  startAt: string | null;
  endAt: string | null;
  location: string | null;
  event?: CalEvent;
  external?: CalExternal;
  projectId?: string;
  taskId?: string;
  done?: boolean;
}

export interface LayerShow {
  events: boolean;
  milestones: boolean;
  bookings: boolean;
  external: boolean;
}

export const EVENT_COLORS: Record<EventKind, string> = {
  EVENT: '#2563eb',
  DEADLINE: '#dc2626',
  SITE_VISIT: '#d97706',
  AUDIT: '#7c3aed',
  OTHER: '#475569',
};
const BOOKING_COLOR = '#0d9488';
const MAX_DAYS = 62;

const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** A visible range of days ('YYYY-MM-DD', inclusive). */
export interface DayRange {
  from: string;
  to: string;
}

/**
 * The days an item covers in the person's time zone (an all-day one: each of its days), within `range` (the days on
 * screen) when given; at most 62 days either way.
 */
export function layerDays(item: LayerItem, timeZone: string, range?: DayRange): string[] {
  let first = item.firstDay;
  let last = item.lastDay;
  if (!item.allDay && item.startAt && item.endAt) {
    first = minutesAt(item.startAt, timeZone).day;
    // Ending at midnight: the day before is its last.
    last = minutesAt(new Date(Math.max(Date.parse(item.endAt) - 1, Date.parse(item.startAt))).toISOString(), timeZone).day;
  }
  if (range) {
    if (first < range.from) first = range.from;
    if (last > range.to) last = range.to;
  }
  const out: string[] = [];
  for (let d = first; d <= last && out.length < MAX_DAYS; d = dayAfter(d)) out.push(d);
  return out;
}

/** A due date's day: a date-only one (midnight UTC) is its own day; a timed one, its day in the person's zone. */
const dueDay = (value: string, timeZone: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) || value.endsWith('T00:00:00.000Z') ? value.slice(0, 10) : minutesAt(value, timeZone).day);

/**
 * The layers to show: each switched on or off in Show; a milestone already shown as a task isn't repeated.
 * `taskShown(id)`: is this task's chip already on the calendar?
 */
export function buildLayerItems(layers: CalendarLayers | undefined, show: LayerShow, opts: { taskShown: (taskId: string) => boolean; colorOf: (projectId: string) => string | undefined; timeZone?: string }): LayerItem[] {
  if (!layers || typeof layers !== 'object') return [];
  // An unexpected answer (an older server, a cached copy): each list read only when it is one.
  const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
  const out: LayerItem[] = [];
  if (show.events) {
    for (const e of list(layers.events)) {
      out.push({
        key: `ev:${e.id}`,
        kind: 'event',
        title: e.title,
        sub: e.projectName ?? e.companyName,
        color: EVENT_COLORS[e.kind] ?? EVENT_COLORS.OTHER,
        allDay: e.allDay,
        firstDay: e.allDay ? e.start : e.start.slice(0, 10),
        lastDay: e.allDay ? e.end : e.end.slice(0, 10),
        startAt: e.allDay ? null : e.start,
        endAt: e.allDay ? null : e.end,
        location: e.location,
        event: e,
        projectId: e.projectId ?? undefined,
      });
    }
  }
  if (show.milestones) {
    for (const m of list(layers.milestones)) {
      if (opts.taskShown(m.taskId)) continue;
      const day = dueDay(m.due, opts.timeZone ?? 'UTC');
      out.push({ key: `ms:${m.taskId}`, kind: 'milestone', title: m.title, sub: m.projectName, color: opts.colorOf(m.projectId) ?? '#334155', allDay: true, firstDay: day, lastDay: day, startAt: null, endAt: null, location: null, projectId: m.projectId, taskId: m.taskId, done: m.done });
    }
    for (const d of list(layers.projectDates)) {
      out.push({ key: `pd:${d.projectId}:${d.kind}`, kind: d.kind, title: d.projectName, sub: null, color: d.color || opts.colorOf(d.projectId) || '#334155', allDay: true, firstDay: d.day, lastDay: d.day, startAt: null, endAt: null, location: null, projectId: d.projectId });
    }
  }
  if (show.bookings) {
    for (const b of list(layers.bookings)) {
      out.push({ key: `bk:${b.id}`, kind: 'booking', title: b.title || b.roomName, sub: b.title ? b.roomName : null, color: BOOKING_COLOR, allDay: false, firstDay: b.start.slice(0, 10), lastDay: b.end.slice(0, 10), startAt: b.start, endAt: b.end, location: b.roomName });
    }
  }
  if (show.external) {
    for (const x of list(layers.external)) {
      out.push({
        key: `ex:${x.id}`,
        kind: 'external',
        title: x.title,
        sub: x.calendarName,
        color: x.color,
        allDay: x.allDay,
        firstDay: x.allDay ? x.start : x.start.slice(0, 10),
        lastDay: x.allDay ? x.end : x.end.slice(0, 10),
        startAt: x.allDay ? null : x.start,
        endAt: x.allDay ? null : x.end,
        location: x.location,
        external: x,
      });
    }
  }
  return out;
}

const KIND_ORDER: Record<LayerKind, number> = { event: 0, start: 1, end: 2, milestone: 3, booking: 4, external: 5 };

/** Each day's items: all-day first, then by time, then by kind and title. */
export function layersByDay(items: LayerItem[], timeZone: string, range?: DayRange): Map<string, LayerItem[]> {
  const days = new Map<string, LayerItem[]>();
  for (const item of items) for (const d of layerDays(item, timeZone, range)) days.set(d, [...(days.get(d) ?? []), item]);
  for (const list of days.values()) {
    list.sort(
      (a, b) =>
        Number(!a.allDay) - Number(!b.allDay) ||
        (a.startAt && b.startAt ? Date.parse(a.startAt) - Date.parse(b.startAt) : 0) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.title.localeCompare(b.title, 'en'),
    );
  }
  return days;
}

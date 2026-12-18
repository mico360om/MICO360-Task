import type { ApiClient } from '../lib/api-client';

/** Calendar integration (18 Dec 2026): important events, the Calendar's other layers and My settings' calendar links. */

export type EventKind = 'EVENT' | 'DEADLINE' | 'SITE_VISIT' | 'AUDIT' | 'OTHER';
export const EVENT_KINDS: EventKind[] = ['EVENT', 'DEADLINE', 'SITE_VISIT', 'AUDIT', 'OTHER'];

export interface CalEvent {
  id: string;
  title: string;
  kind: EventKind;
  allDay: boolean;
  /** All day: 'YYYY-MM-DD' (first and last day, inclusive); otherwise ISO instants. */
  start: string;
  end: string;
  location: string | null;
  notes: string | null;
  projectId: string | null;
  projectName: string | null;
  companyId: string | null;
  companyName: string | null;
  canEdit: boolean;
}

export interface CalMilestone { taskId: string; key: string; title: string; projectId: string; projectName: string; due: string; done: boolean }
export interface CalProjectDate { projectId: string; projectName: string; color: string; kind: 'start' | 'end'; day: string }
export interface CalBooking { id: string; title: string | null; roomName: string; start: string; end: string; status: string }
export interface CalExternal { id: string; linkId: string; calendarName: string; color: string; title: string; location: string | null; allDay: boolean; start: string; end: string }

export interface CalendarLayers {
  events: CalEvent[];
  milestones: CalMilestone[];
  projectDates: CalProjectDate[];
  bookings: CalBooking[];
  external: CalExternal[];
  canAddEvents: boolean;
}

export interface EventBody {
  title: string;
  kind: EventKind;
  allDay: boolean;
  start: string;
  end: string | null;
  location: string | null;
  notes: string | null;
}

export interface EventOptions {
  projects: Array<{ id: string; name: string }>;
  companies: Array<{ id: string; name: string }>;
}

export interface CalendarLink {
  id: string;
  name: string;
  color: string;
  /** The host only: the link itself is never shown again. */
  hint: string;
  status: 'new' | 'ok' | 'error';
  problem: string | null;
  lastTriedAt: string | null;
  lastOkAt: string | null;
  eventCount: number;
}

export const LAYERS_KEY = ['calendar', 'layers'] as const;
export const CALENDAR_LINKS_KEY = ['calendar-links'] as const;

export function calendarLayersApi(client: ApiClient) {
  return {
    layers: (from: string, to: string) => client.get<{ data: CalendarLayers }>(`/calendar/layers?from=${from}&to=${to}`).then((r) => r.data),
    get: (id: string) => client.get<{ data: CalEvent }>(`/calendar/events/${encodeURIComponent(id)}`).then((r) => r.data),
    options: () => client.get<{ data: EventOptions }>('/calendar/events/options').then((r) => r.data),
    create: (body: EventBody & { projectId?: string | null; companyId?: string | null }) => client.post<{ data: CalEvent }>('/calendar/events', body).then((r) => r.data),
    update: (id: string, body: Partial<EventBody>) => client.patch<{ data: CalEvent }>(`/calendar/events/${encodeURIComponent(id)}`, body).then((r) => r.data),
    remove: (id: string) => client.del<void>(`/calendar/events/${encodeURIComponent(id)}`),
    forProject: (projectId: string) => client.get<{ data: { events: CalEvent[]; canAdd: boolean } }>(`/projects/${encodeURIComponent(projectId)}/calendar-events`).then((r) => r.data),
  };
}

export function calendarLinksApi(client: ApiClient) {
  return {
    list: () => client.get<{ data: CalendarLink[] }>('/users/me/calendar-links').then((r) => r.data),
    add: (body: { name: string; color: string; url: string }) => client.post<{ data: CalendarLink }>('/users/me/calendar-links', body).then((r) => r.data),
    test: (url: string) => client.post<{ data: { ok: true; count: number } | { ok: false; problem: string } }>('/users/me/calendar-links/test', { url }).then((r) => r.data),
    update: (id: string, body: { name?: string; color?: string }) => client.patch<{ data: CalendarLink }>(`/users/me/calendar-links/${encodeURIComponent(id)}`, body).then((r) => r.data),
    refresh: (id: string) => client.post<{ data: CalendarLink }>(`/users/me/calendar-links/${encodeURIComponent(id)}/refresh`).then((r) => r.data),
    remove: (id: string) => client.del<void>(`/users/me/calendar-links/${encodeURIComponent(id)}`),
  };
}

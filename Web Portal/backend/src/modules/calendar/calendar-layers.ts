import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { ValidationError } from '../../lib/http-errors';
import type { CalendarEvents, EventView, Viewer } from './calendar-events';
import type { ExternalEventView } from '../calendar-links/calendar-link-service';

/**
 * Calendar integration (owner, 18 Dec 2026): what the Calendar shows besides tasks and meetings, for the visible days —
 *   - important events of the projects and companies the person can see (the list scope: the pick, "my projects only");
 *   - project milestones (milestone tasks, read-only here) and project start / target dates of those projects;
 *   - the person's OWN room bookings that aren't a meeting's (a meeting's booking shows as the meeting) — none at all
 *     while meeting rooms are switched off;
 *   - the person's OWN pasted Google / Outlook calendars' events (never anyone else's; there is no Team view of them).
 *
 *   list  GET /calendar/layers?from=YYYY-MM-DD&to=YYYY-MM-DD
 */

export interface MilestoneView {
  taskId: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  /** The task's due date as stored (a day's UTC midnight, or an instant). */
  due: string;
  done: boolean;
}

export interface ProjectDateView {
  projectId: string;
  projectName: string;
  color: string;
  kind: 'start' | 'end';
  day: string;
}

export interface BookingView {
  id: string;
  title: string | null;
  roomName: string;
  start: string;
  end: string;
  status: string;
}

export interface LayersSource {
  milestones(q: { from: Date; to: Date; projectIds: string[] | null }): Promise<MilestoneView[]>;
  projectDates(q: { from: Date; to: Date; projectIds: string[] | null }): Promise<ProjectDateView[]>;
  bookings(userId: string, from: Date, to: Date): Promise<BookingView[]>;
}

export interface CalendarLayers {
  events: EventView[];
  milestones: MilestoneView[];
  projectDates: ProjectDateView[];
  bookings: BookingView[];
  external: ExternalEventView[];
  /** May this person add an event at all (runs a project or leads a company, in the pick)? */
  canAddEvents: boolean;
}

export interface CalendarLayersDeps {
  events: CalendarEvents;
  source: LayersSource;
  /** The person's own pasted calendars' events (calendar-link-service eventsFor). */
  external?: (userId: string, from: Date, to: Date) => Promise<ExternalEventView[]>;
  /** Meeting rooms switched on site-wide? Off: no bookings. */
  roomsOn: () => Promise<boolean>;
  /** The list scope: projects (null: every one — an administrator without a pick) and companies (null: every one). */
  scope: (viewer: Viewer, pick: string | null) => Promise<{ projectIds: string[] | null; companyIds: string[] | null }>;
}

const DAY = 86_400_000;
export const MAX_LAYER_DAYS = 62;
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({ from: dayKey, to: dayKey });

export function createCalendarLayers(deps: CalendarLayersDeps) {
  return async function layers(viewer: Viewer, pick: string | null, fromKey: string, toKey: string): Promise<CalendarLayers> {
    const fromDay = Date.parse(`${fromKey}T00:00:00Z`);
    const toDay = Date.parse(`${toKey}T00:00:00Z`);
    if (Number.isNaN(fromDay) || Number.isNaN(toDay) || toDay < fromDay || (toDay - fromDay) / DAY > MAX_LAYER_DAYS) {
      throw new ValidationError(`Ask for 1 to ${MAX_LAYER_DAYS + 1} days, ending on or after the start.`);
    }
    // A day's margin either side: instants are placed in the person's own time zone by the page.
    const from = new Date(fromDay - DAY);
    const to = new Date(toDay + 2 * DAY);
    const scope = await deps.scope(viewer, pick);
    const [events, milestones, projectDates, roomsOn, external, options] = await Promise.all([
      deps.events.between(viewer, { from, to, ...scope }),
      deps.source.milestones({ from, to, projectIds: scope.projectIds }),
      deps.source.projectDates({ from, to, projectIds: scope.projectIds }),
      deps.roomsOn().catch(() => false),
      deps.external ? deps.external(viewer.id, from, to) : Promise.resolve([]),
      deps.events.options(viewer, pick),
    ]);
    const bookings = roomsOn ? await deps.source.bookings(viewer.id, from, to) : [];
    return { events, milestones, projectDates, bookings, external, canAddEvents: options.projects.length > 0 || options.companies.length > 0 };
  };
}

export async function registerCalendarLayerRoutes(
  app: FastifyInstance,
  deps: { layers: ReturnType<typeof createCalendarLayers>; guard: AuthGuard; pickOf?: (req: FastifyRequest) => Promise<string | null> },
): Promise<void> {
  app.get('/calendar/layers', { preHandler: deps.guard.authenticate }, async (req) => {
    const q = query.parse(req.query);
    const pick = deps.pickOf ? await deps.pickOf(req) : null;
    return { data: await deps.layers({ id: req.user!.id, roles: req.user!.roles ?? [] }, pick, q.from, q.to) };
  });
}

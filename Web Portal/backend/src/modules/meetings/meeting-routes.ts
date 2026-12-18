import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MeetingService } from './meeting-service';
import type { MeetingNotifyService } from './meeting-notify-service';
import type { MeetingRecord } from './meeting-repository';
import type { MeetingSeriesService } from './meeting-series-service';
import type { AttendeeService } from './attendee-service';
import type { AgendaService } from './agenda-service';
import { ruleProblem, seriesStarts } from './meeting-series';
import { findClashes, suggestTimes, type BusyBlock } from './free-times';
import { BUSY_ROWS_LIMIT, meetingListScope, type BusyMeetingsStore } from './meeting-repository';
import type { WorkingHours } from '../settings/settings-service';
import { zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { buildProjectMeetingsOverview, type MinutesState, type ProjectMeetingsData } from './project-meetings';
import { meetingsGlance } from './project-meetings-glance';

/** Where the project dashboard's meetings come from, and the company zone for "overdue". */
export interface ProjectMeetingsDeps {
  load(projectId: string, from: Date, to: Date): Promise<ProjectMeetingsData>;
  timeZone: string;
}
import type { AuthGuard } from '../auth/auth-guard';
import type { Logger } from '../../lib/logger';
import { onlineLinkField, timeZoneField } from './meeting-validation';
import { CompanyNotAvailableError, NO_PICK, type PickOf } from '../companies/company-pick';
import type { MeetingViewOf } from './invitee-view';
import type { MeetingCompanyRule } from './meeting-company';
import { inviteTargetOf, type MeetingInvitees } from './meeting-invitees';
import type { Viewer } from '../companies/company-access';
import type { NamedSeriesService } from './named-series-service';
import type { NoteTaskService } from './note-task-service';
import { detailChanges, type MeetingHistory } from './meeting-history';
import type { RoomClash, Rooms } from '../rooms/rooms';

/** companies: a standalone meeting's company (the project's company otherwise). */
const companyField = z.string().min(1).max(64).nullable().optional();
/** companies: who may be invited to a project's meeting, or to a company's meeting without a project. */
const inviteCandidatesQuery = z
  .object({ projectId: z.string().min(1).max(64).optional(), companyId: z.string().min(1).max(64).optional() })
  .refine((q) => !!q.projectId !== !!q.companyId, { message: 'Give a project or a company.' });

const statusEnum = z.enum(['DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const recurrenceSchema = z.object({
  freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
  interval: z.number().int().min(1),
  count: z.number().int().min(1).nullable().optional(),
  until: z.string().nullable().optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  nthWeekday: z.object({ week: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]), day: z.number().int().min(0).max(6) }).optional(),
  anchorDay: z.number().int().min(1).max(31).optional(),
  paused: z.boolean().optional(),
});

/** One meeting of a series (the default), or all its upcoming meetings. */
const scopeQuery = z.object({ scope: z.enum(['one', 'series']).optional() });

const createSchema = z.object({
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  status: statusEnum.optional(),
  projectId: z.string().min(1).nullable().optional(),
  companyId: companyField,
  organizerId: z.string().min(1).optional(),
  location: z.string().nullable().optional(),
  // 1.28 Meeting rooms: the room (organizers pick it; a picked room fills the place and an end time).
  roomId: z.string().min(1).max(64).nullable().optional(),
  // 1.28 stage 1b: "Private" — the door screen shows only "Booked" (organizers set it, with the room).
  roomPrivate: z.boolean().optional(),
  onlineLink: onlineLinkField,
  startAt: z.coerce.date(),
  endAt: z.coerce.date().nullable().optional(),
  timeZone: timeZoneField,
  recurrenceRule: recurrenceSchema.nullable().optional(),
  templateId: z.string().nullable().optional(),
  // 1.23: "Create a Teams link" — the organizer's own Microsoft account makes the online link.
  teamsLink: z.boolean().optional(),
  // The new-meeting form's People and Agenda, saved with the meeting (all or nothing).
  attendees: z
    .array(
      z
        .object({
          userId: z.string().min(1).optional(),
          externalName: z.string().trim().max(200).nullable().optional(),
          externalEmail: z.string().trim().email().max(320).nullable().optional(),
          role: z.enum(['REQUIRED', 'OPTIONAL']).optional(),
          /** 1.26: a co-organizer (staff only). */
          isOrganizer: z.boolean().optional(),
        })
        .refine((a) => !a.isOrganizer || !!a.userId, { message: 'Only someone with an account here can be a co-organizer (not an outside guest).' })
        .refine((a) => !!a.userId || !!a.externalEmail, { message: 'A guest needs a valid email address.' }),
    )
    .max(100)
    .optional(),
  agendaItems: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        ownerId: z.string().min(1).nullable().optional(),
        expectedMinutes: z.number().int().min(1).max(600).nullable().optional(),
      }),
    )
    .max(50)
    .optional(),
  // 1.23: "New meeting in this series" — the named series it joins (checked: same project, theirs to add).
  seriesId: z.string().min(1).max(64).optional(),
  // 1.28 "Make it a meeting": the room booked on its own that this meeting takes over (same room and time).
  fromBookingId: z.string().min(1).max(64).optional(),
});

const updateSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  status: statusEnum.optional(),
  projectId: z.string().min(1).nullable().optional(),
  companyId: companyField,
  organizerId: z.string().min(1).optional(),
  location: z.string().nullable().optional(),
  roomId: z.string().min(1).max(64).nullable().optional(),
  // 1.28 stage 1b: "Private" — the door screen shows only "Booked" (organizers set it, with the room).
  roomPrivate: z.boolean().optional(),
  onlineLink: onlineLinkField,
  startAt: z.coerce.date().optional(),
  endAt: z.coerce.date().nullable().optional(),
  timeZone: timeZoneField,
  recurrenceRule: recurrenceSchema.nullable().optional(),
  // 1.23: the "Create a Teams link" tick (left out by apps that don't show it: the link stays as it is).
  teamsLink: z.boolean().optional(),
});

/**
 * 1.23 Teams links (modules/integrations/microsoft/teams-meetings.ts): after a save, make the link when
 * it was ticked, take it away when unticked, or make it plain when another link was pasted over it.
 */
export interface MeetingTeamsLinks {
  /** Teams links are set up on this server. */
  available: boolean;
  afterSave(input: {
    meetingId: string;
    actor: { id: string };
    wanted?: boolean;
    before?: Pick<MeetingRecord, 'onlineLink' | 'onlineMeetingProvider'> | null;
  }): Promise<{ changed: boolean; notice: { code: string; message: string } | null }>;
}

const inviteBody = z.object({
  /** Only people who haven't had an invitation yet. */
  onlyNew: z.boolean().optional(),
  /** Send everyone a fresh invitation although invitations already went out. */
  resend: z.boolean().optional(),
});

const listQuery = z.object({
  projectId: z.string().optional(),
  status: statusEnum.optional(),
  // "Organized by me". Parsed explicitly: z.coerce.boolean() would read "false" as true.
  mine: z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1').optional(),
  // A calendar range: meetings starting in [from, to).
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export interface MeetingRouteDeps {
  meetingService: MeetingService;
  /** 1.28 Meeting rooms: a meeting's room and its booking (modules/rooms/rooms.ts). */
  rooms?: Pick<
    Rooms,
    'applyRoomToMeeting' | 'reconcile' | 'reconcileSeriesOf' | 'meetingRooms' | 'holdForMeeting' | 'attachHold' | 'dropHold' | 'checkOwnBooking' | 'cancelBooking' | 'releaseOrphans'
  > &
    Partial<Pick<Rooms, 'mayViewRoom'>>;
  /** Dec 2026 System Settings → Meeting rooms on/off: off, a meeting's room is neither shown nor changed (kept as it is). */
  roomsOn?: () => Promise<boolean>;
  guard: AuthGuard;
  /** 1.26: the meeting's History — every change kept (who, what, when). Absent: nothing kept. */
  history?: MeetingHistory;
  /** 1.26: names for the History page (people; a project's name). */
  userNames?: (ids: string[]) => Promise<Map<string, string>>;
  projectName?: (projectId: string) => Promise<string | null>;
  /**
   * Accepted for app wiring but unused: meeting events are broadcast once, by the meeting
   * service's onChanged hook (server.ts), so clients don't refetch twice per change.
   */
  broadcast?: (projectId: string, event: string, payload: unknown) => void;
  /** Object-level view authorization. */
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** Project ids the user may see (null = admin) — scopes the list + gates project meetings on create/move; with a pick, that company's. */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  /** companies: the request's picked company (X-Company-Id): the meetings list follows it, and it is a new standalone meeting's default company. Absent: no pick. */
  pickOf?: PickOf;
  /** 1.22: does this administrator list like a team member ("Show my projects only")? Absent: never. */
  myProjectsOnly?: (viewer: { id: string; roles: string[] }) => Promise<boolean>;
  /** Calendar invitations / cancellations (enables POST /meetings/:id/invites + automatic updates). */
  notify?: Pick<MeetingNotifyService, 'sendInvites' | 'sendCancellation'> & Partial<Pick<MeetingNotifyService, 'previewInvites'>>;
  /** Structured logger for best-effort background sends. */
  logger?: Pick<Logger, 'error'> & Partial<Pick<Logger, 'warn'>>;
  /** Attendee and open action-item counts per meeting id (one lookup for the whole list), and `viewerId`'s own row on each. */
  listCounts?: (meetingIds: string[], viewerId?: string) => Promise<Record<string, MeetingListCounts>>;
  /** Repeating meetings (creates a series' meetings; ?scope=series changes all upcoming ones). */
  series?: MeetingSeriesService;
  /** Enables GET /projects/:id/meetings-overview (the project dashboard's meetings). */
  projectMeetings?: ProjectMeetingsDeps;
  /** Enables POST /meetings/free-times (suggested times, clashes, the day's busy strip). */
  freeTimes?: FreeTimesDeps;
  /** Save the people and agenda sent with a new meeting. */
  attendeeService?: Pick<AttendeeService, 'addAttendee' | 'listAttendees'>;
  agendaService?: Pick<AgendaService, 'addItem' | 'listAgenda'>;
  /** Is this an existing, active user? Checks the people sent with a new meeting. */
  isActiveUser?: (userId: string) => Promise<boolean>;
  /**
   * companies: how a person sees a meeting — 'full', 'invitee' (invited from outside its project's
   * companies) or not at all. GET /meetings/:id serves the invitee view; `canViewMeeting` is the full one.
   */
  viewOf?: MeetingViewOf;
  /** companies: the company of a meeting without a project. */
  meetingCompany?: MeetingCompanyRule;
  /** companies: who may be invited (GET /meetings/invite-candidates; checked for the people sent with a new meeting). */
  invitees?: MeetingInvitees;
  /** companies: of these people, the ones the asker knows (free times show only them). */
  knownIds?: (viewer: Viewer, userIds: string[]) => Promise<string[]>;
  /** 1.23 Meeting series: a new meeting joining one ("New meeting in this series"), and the list's series names. */
  namedSeries?: Pick<NamedSeriesService, 'checkJoin' | 'names'>;
  /** 1.23: automatic Teams links (absent: the tick is accepted and does nothing). */
  teams?: MeetingTeamsLinks;
  /**
   * 1.25.3 Duplicate: how many tasks the meeting's notes and items are linked to (the website asks what to do with
   * them only when there are some), and "Create task" for the copy's notes ('new').
   */
  duplicate?: { linkedTaskCount(meetingId: string): Promise<number>; noteTasks?: Pick<NoteTaskService, 'createTaskFromNote'> };
}

const duplicateSchema = z.object({ tasks: z.enum(['none', 'link', 'new']).optional() }).nullable().optional();

/** Companies: what a meeting's working hours are asked for — its project, company or the meeting itself, and who asks. */
export interface FreeTimesHoursTarget {
  projectId: string | null;
  companyId: string | null;
  meetingId: string | null;
  viewer: { id: string; roles: string[] };
}

export interface FreeTimesDeps {
  busy: BusyMeetingsStore;
  /** The meeting hours: its project's main company's, else its company's, else the asker's (companies); the site's without a target. */
  workingHours: (target?: FreeTimesHoursTarget) => Promise<WorkingHours>;
  /** Display names for user ids (missing ones fall back to a neutral label). */
  userNames: (ids: string[]) => Promise<Map<string, string>>;
  /** Company time zone: working hours and days are in it. */
  timeZone: string;
}

const freeTimesBody = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(50),
  startAt: z.coerce.date(),
  minutes: z.number().int().min(5).max(720),
  recurrenceRule: recurrenceSchema.nullable().optional(),
  excludeMeetingId: z.string().min(1).optional(),
  // companies: the meeting's project or company (a new meeting), so its company's hours are used.
  projectId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});

const DAY_MS = 86_400_000;

export interface MeetingListCounts {
  attendeeCount: number;
  /** Action items still to do (not completed or cancelled). */
  openActionItemCount: number;
  /** The first few attendees' names (for the cards' faces). */
  attendees?: string[];
  /** Avatar hotfix: the same first few as faces — name and photo (null: initials). */
  attendeeFaces?: Array<{ name: string; avatarUrl: string | null }>;
  /** How far the minutes are. */
  minutes?: MinutesState;
  /** Notes recorded as decisions. */
  decisionCount?: number;
  /** The caller's own row on the meeting (its id and answer), or null when they aren't on it. */
  mine?: { attendeeId: string; response: string } | null;
}

/** Did a change alter what invitees see in their calendar (so an updated invitation is due)? */
function calendarChanged(before: MeetingRecord, after: MeetingRecord): boolean {
  const time = (d: Date | null) => (d ? d.getTime() : null);
  return (
    time(before.startAt) !== time(after.startAt) ||
    time(before.endAt) !== time(after.endAt) ||
    before.title !== after.title ||
    before.description !== after.description ||
    before.location !== after.location ||
    before.onlineLink !== after.onlineLink ||
    before.timeZone !== after.timeZone ||
    JSON.stringify(before.recurrenceRule ?? null) !== JSON.stringify(after.recurrenceRule ?? null)
  );
}

export async function registerMeetingRoutes(app: FastifyInstance, deps: MeetingRouteDeps): Promise<void> {
  const { meetingService, guard } = deps;
  const forbidden = { error: { code: 'FORBIDDEN', message: 'You do not have access to this meeting.' } };
  const cannotEdit = { error: { code: 'FORBIDDEN', message: 'Only the meeting’s organizers, the people invited to it, the project manager or an admin can change this meeting.' } };
  // 1.26: what only the organizers may do (organizer, co-organizers, creator, project manager, admin).
  const cannotManage = { error: { code: 'FORBIDDEN', message: 'Only the meeting’s organizers, the project manager or an admin can do this.' } };
  const cannotManageFields = { error: { code: 'FORBIDDEN', message: 'Only the meeting’s organizers, the project manager or an admin can change its organizer, project, room, status, repeat or Teams link.' } };
  const noProject = { error: { code: 'FORBIDDEN', message: 'You do not have access to this project.' } };
  const notFound = { error: { code: 'NOT_FOUND', message: 'Meeting not found.' } };
  const actor = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  /** 1.26: keep a change in the meeting's History (never fails the change). */
  const keep = (req: FastifyRequest, meetingId: string, action: string, values: { oldValue?: unknown; newValue?: unknown } = {}) =>
    deps.history ? deps.history.record({ meetingId, actorId: req.user!.id, action, ...values }) : Promise.resolve();
  const canView = (req: FastifyRequest, id: string): Promise<boolean> =>
    deps.canViewMeeting ? deps.canViewMeeting(req.user!.id, req.user!.roles ?? [], id) : Promise.resolve(true);
  const canEdit = (req: FastifyRequest, id: string): Promise<boolean> => meetingService.canEditMeeting(req.user!.id, req.user!.roles ?? [], id);
  const canManage = (req: FastifyRequest, id: string): Promise<boolean> => meetingService.canManageMeeting(req.user!.id, req.user!.roles ?? [], id);
  const notSeries = { error: { code: 'VALIDATION', message: 'This meeting is not part of a series.' } };
  const cannotEditSeries = { error: { code: 'FORBIDDEN', message: 'Only the series’ organizers, the project manager or an admin can change all its meetings.' } };
  /**
   * May this user change every meeting of the series? Whoever can change its first meeting, or every
   * meeting still to come — once a series has started, changes reach only those, so a series handed
   * to someone else (or moved to another project) is theirs. Running one meeting of it isn't enough.
   */
  async function canEditSeries(req: FastifyRequest, m: MeetingRecord): Promise<boolean> {
    if (!deps.series) return false;
    const { id: userId, roles } = actor(req);
    const { root, upcoming } = await deps.series.seriesEditFacts(m);
    // 1.26: organizer level (co-organizers too, read from their attendee rows); invited people change one meeting.
    const flags = await meetingService.editFlags(userId, roles, [root, ...upcoming]);
    if (flags.get(root.id)?.canManage) return true;
    if (upcoming.length === 0) return false;
    return upcoming.every((r) => flags.get(r.id)?.canManage);
  }
  const seriesIdOf = (m: MeetingRecord) => deps.series?.seriesIdOf(m) ?? null;
  /** A meeting with its series (first meeting's id, rule, zone) for the apps' repeat controls. */
  async function withSeries<T extends MeetingRecord>(m: T): Promise<T & { series: Awaited<ReturnType<MeetingSeriesService['describe']>> }> {
    return { ...m, series: deps.series ? await deps.series.describe(m) : null };
  }
  const badRule = (message: string) => ({ error: { code: 'VALIDATION', message } });
  /** companies: the picked company, or none when it can't be used (a write never fails on a stale pick). */
  async function pickFor(req: FastifyRequest): Promise<string | null> {
    if (!deps.pickOf) return null;
    try {
      return await deps.pickOf(req);
    } catch (err) {
      if (err instanceof CompanyNotAvailableError) return null;
      throw err;
    }
  }

  async function canUseProject(req: FastifyRequest, projectId: string): Promise<boolean> {
    if (!deps.accessibleProjectIds) return true;
    const allowed = await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? []);
    return !allowed || allowed.includes(projectId);
  }

  /** Attach `canEdit` (update it) and `canManage` (run it, 1.26) to each meeting — read for the whole list at once. */
  async function withEditFlags(req: FastifyRequest, list: MeetingRecord[]) {
    const { id: userId, roles } = actor(req);
    const flags = await meetingService.editFlags(userId, roles, list);
    return list.map((m) => ({ ...m, canEdit: flags.get(m.id)?.canEdit ?? false, canManage: flags.get(m.id)?.canManage ?? false }));
  }

  /** Dec 2026: the rooms, unless an administrator turned meeting rooms off (then a meeting's room is left alone). */
  async function roomsHere() {
    if (!deps.rooms) return undefined;
    return !deps.roomsOn || (await deps.roomsOn().catch(() => true)) ? deps.rooms : undefined;
  }
  /** 1.28: each meeting's room (its label) and booking state, for the meeting page and the form. */
  async function withRooms<T extends MeetingRecord>(m: T, req: FastifyRequest): Promise<T & { room?: { id: string; label: string; canViewDetails?: boolean } | null; roomBooking?: unknown }> {
    const rooms = await roomsHere();
    if (!rooms) return m;
    const found = (await rooms.meetingRooms([m.id])).get(m.id);
    // 1.28.1 review: whether this person may open the room's details (the page hides "Room details" when not).
    const room = found?.room ? { ...found.room, canViewDetails: rooms.mayViewRoom ? await rooms.mayViewRoom(actor(req), found.room.id) : true } : null;
    return { ...m, room, roomBooking: found?.roomBooking ?? null };
  }
  /** 1.28: after a save, bring the booking(s) in line — never fails the save (the daily job tries again). */
  async function syncRooms(meetingId: string, family: boolean, actorId?: string): Promise<RoomClash[]> {
    // Dec 2026: rooms turned off — bookings wait as they are (the daily job brings them in line once rooms are on).
    const rooms = await roomsHere();
    if (!rooms) return [];
    try {
      // 1.28 stage 1b: the person saving sees the dates with no room in the form, so isn't told by bell too.
      return (family ? await rooms.reconcileSeriesOf(meetingId, { actorId }) : await rooms.reconcile([meetingId], { actorId })).clashes;
    } catch (err) {
      deps.logger?.error('the meeting’s room booking could not be updated', { err, meetingId });
      return [];
    }
  }
  const clashField = (list: RoomClash[]) =>
    list.length ? { roomClashes: list.map((c) => ({ meetingId: c.meetingId, startAt: c.startAt.toISOString(), roomLabel: c.roomLabel })) } : {};

  /** 1.23: each listed meeting's series name (the cards' Series chip; anyone who sees the meeting may see it). */
  async function withSeriesNames<T extends MeetingRecord>(list: T[]): Promise<Array<T & { seriesName?: string | null }>> {
    if (!deps.namedSeries) return list;
    const ids = [...new Set(list.flatMap((m) => (m.seriesId ? [m.seriesId] : [])))];
    const names = ids.length ? await deps.namedSeries.names(ids) : new Map<string, string>();
    return list.map((m) => ({ ...m, seriesName: m.seriesId ? (names.get(m.seriesId) ?? null) : null }));
  }

  /** Fire a best-effort email job without failing (or slowing) the request. */
  function background(job: Promise<unknown>, what: string, meetingId: string): void {
    job.catch((err) => deps.logger?.error(what, { err, meetingId }));
  }

  app.get('/meetings', { preHandler: guard.authenticate }, async (req) => {
    const q = listQuery.parse(req.query);
    // companies: the plain list follows the picked company; one named project (its meetings tab,
    // opened from the project) is checked by its own rule, as opening it is.
    const pick = q.projectId ? null : await (deps.pickOf ?? NO_PICK)(req);
    const { id: userId, roles } = actor(req);
    // A project's tab is an object check (no pick: admin-wide); the plain list is a list (the pick named,
    // even null) — 1.22: an administrator's follows "Show my projects only", like a team member's.
    const access = deps.accessibleProjectIds;
    const projectIds = access ? await (q.projectId ? access(userId, roles) : access(userId, roles, pick)) : null;
    const admin = roles.includes('ADMIN');
    const mineOnly = admin && !q.projectId && !!deps.myProjectsOnly && (await deps.myProjectsOnly({ id: userId, roles }));
    const data = await meetingService.listMeetings({
      projectId: q.projectId,
      status: q.status,
      from: q.from,
      to: q.to,
      ...(q.mine ? { organizerId: userId } : {}),
      // 1.23: the plain list's scope is the one search uses too (meetingListScope).
      scope: !pick && q.mine ? { userId, projectIds: [] } : meetingListScope({ userId, projectIds, pick, admin, mineOnly }),
    });
    // Speed (Dec 2026): list rows leave out the transcript (a long text only the meeting's own page reads).
    const flagged = (await withSeriesNames(await withEditFlags(req, data))).map(({ transcript: _transcript, ...row }) => row);
    if (!deps.listCounts || flagged.length === 0) return { data: flagged };
    const counts = await deps.listCounts(flagged.map((m) => m.id), req.user!.id);
    return {
      data: flagged.map((m) => {
        const c = counts[m.id];
        return {
          ...m, attendeeCount: c?.attendeeCount ?? 0, openActionItemCount: c?.openActionItemCount ?? 0, attendees: c?.attendees ?? [], attendeeFaces: c?.attendeeFaces ?? [], minutes: c?.minutes ?? 'NONE', decisionCount: c?.decisionCount ?? 0,
          // Your own row and answer: a list shows them without reading each meeting's people.
          myAttendeeId: c?.mine?.attendeeId ?? null, myResponse: c?.mine?.response ?? null,
        };
      }),
    };
  });

  // The project dashboard: its meetings (six months back, four ahead) with people, minutes,
  // decisions and action items. Anyone who can see the project can see this.
  if (deps.projectMeetings) {
    const source = deps.projectMeetings;
    app.get('/projects/:id/meetings-overview', { preHandler: guard.authenticate }, async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!(await canUseProject(req, id))) return reply.status(403).send(noProject);
      const now = new Date();
      const data = await source.load(id, new Date(now.getTime() - 183 * DAY_MS), new Date(now.getTime() + 122 * DAY_MS));
      const overview = buildProjectMeetingsOverview(data, now, source.timeZone);
      // Speed (Dec 2026): the Overview tab asks for its one meeting and the figures only.
      return { data: (req.query as { view?: unknown } | undefined)?.view === 'glance' ? meetingsGlance(overview) : overview };
    });
  }

  app.post('/meetings', { preHandler: guard.authenticate }, async (req, reply) => {
    const { attendees: sentPeople = [], agendaItems = [], teamsLink, fromBookingId, ...body } = createSchema.parse(req.body);
    // Invitations go out in the organizer's name: only an admin may schedule on someone else's behalf.
    if (body.organizerId && body.organizerId !== req.user!.id && !actor(req).roles.includes('ADMIN')) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You can only schedule meetings that you organize.' } });
    }
    // Creating a *project* meeting requires access to that project (standalone meetings are always allowed).
    if (body.projectId && !(await canUseProject(req, body.projectId))) return reply.status(403).send(noProject);
    const problem = ruleProblem(body.recurrenceRule, body.startAt, body.timeZone || 'UTC');
    if (problem) return reply.status(400).send(badRule(problem));
    const organizerId = body.organizerId ?? req.user!.id;
    // companies: a meeting without a project belongs to a company (chosen, picked, or the organizer's primary).
    const { companyId: chosenCompany, seriesId: askedSeries, ...fields } = body;
    // 1.23: with "Create a Teams link" the Teams join link fills the online link (a pasted one is ignored) —
    // when the Teams link can be made here: the site has them and the person saving organizes it.
    if (teamsLink && deps.teams?.available && organizerId === req.user!.id) fields.onlineLink = null;
    // Dec 2026: meeting rooms turned off — a room sent is ignored (the place in words stays).
    if (!(await roomsHere())) {
      delete fields.roomId;
      delete fields.roomPrivate;
    }
    // 1.28: a room the person may book; it fills the place and an end time ("Make it a meeting": the booking
    // must be theirs). The room is held just before the meeting is saved.
    if (deps.rooms && fields.roomId) {
      const applied = await deps.rooms.applyRoomToMeeting(actor(req), fields.roomId, fields.startAt, fields.endAt ?? null);
      fields.endAt = applied.endAt;
      if (applied.location) fields.location = applied.location;
      if (fromBookingId) await deps.rooms.checkOwnBooking(actor(req), fromBookingId);
    } else if (!deps.rooms) delete fields.roomId;
    const companyId = deps.meetingCompany ? await deps.meetingCompany.forNew(actor(req), { projectId: body.projectId, companyId: chosenCompany, organizerId }, await pickFor(req)) : undefined;
    // 1.23: joining a series — its project (company), and the person may add the meeting to it.
    const seriesId = askedSeries && deps.namedSeries
      ? await deps.namedSeries.checkJoin(actor(req), askedSeries, { projectId: body.projectId ?? null, companyId: body.projectId ? null : (companyId ?? chosenCompany ?? null), organizerId })
      : undefined;

    // People and agenda are checked before anything is saved, so a bad one creates nothing.
    const { attendeeService, agendaService } = deps;
    if ((sentPeople.length && !attendeeService) || (agendaItems.length && !agendaService)) {
      return reply.status(400).send(badRule('People and agenda can’t be saved with a new meeting here.'));
    }
    const seen = new Set<string>();
    const people = sentPeople.filter((p) => {
      const key = p.userId ? `u:${p.userId}` : `e:${p.externalEmail!.toLowerCase()}`;
      return !seen.has(key) && !!seen.add(key);
    });
    const userIds = people.flatMap((p) => (p.userId ? [p.userId] : []));
    if (deps.isActiveUser) {
      const active = await Promise.all(userIds.map((id) => deps.isActiveUser!(id)));
      if (active.includes(false)) return reply.status(400).send(badRule('Everyone invited must be an active user.'));
    }
    // companies: colleagues in the meeting's project or company only (guests by email as before).
    if (deps.invitees && userIds.length) await deps.invitees.assertInvitable(actor(req), inviteTargetOf({ projectId: body.projectId ?? null, companyId }), userIds);
    const leads = new Set([organizerId, ...userIds]);
    if (agendaItems.some((g) => g.ownerId && !leads.has(g.ownerId))) {
      return reply.status(400).send(badRule('An agenda lead must be one of the meeting’s people or the organizer.'));
    }

    // 1.28: hold the room under its lock first — a save for it at the same moment is refused (409), nothing saved.
    const roomHold = deps.rooms && fields.roomId ? (await deps.rooms.holdForMeeting(actor(req), fields.roomId, fields.startAt, fields.endAt ?? null, { bookingId: fromBookingId ?? null }, { private: !!fields.roomPrivate })).bookingId : null;
    const letHoldGo = () => (roomHold && deps.rooms ? deps.rooms.dropHold(roomHold).catch(() => undefined) : Promise.resolve());
    let meeting = await meetingService
      .createMeeting({ ...fields, ...(companyId !== undefined ? { companyId } : {}), ...(seriesId ? { seriesId } : {}), organizerId, createdById: req.user!.id })
      .catch(async (err) => {
        await letHoldGo();
        throw err;
      });
    try {
      for (const p of people) {
        // A guest given only as an email is named from the part before the @.
        const externalName = p.userId ? null : p.externalName || p.externalEmail!.split('@')[0]!;
        await attendeeService!.addAttendee(meeting.id, { userId: p.userId ?? null, externalName, externalEmail: p.userId ? null : p.externalEmail, role: p.role, isOrganizer: !!p.isOrganizer });
      }
      for (const g of agendaItems) await agendaService!.addItem(meeting.id, { title: g.title, ownerId: g.ownerId ?? null, expectedMinutes: g.expectedMinutes ?? null });
    } catch (err) {
      // All or nothing: take the half-saved meeting back out.
      await meetingService.deleteMeeting(meeting.id).catch((e) => deps.logger?.error('could not remove a half-created meeting', { err: e, meetingId: meeting.id }));
      await letHoldGo();
      throw err;
    }
    // A repeating meeting is the first of its series: the next meetings are created now (with its people).
    // Until the hold is the meeting's booking, any failure lets it go (a hold with no meeting would keep the
    // room taken for good).
    // 1.34.1 (final review, 10 Dec 2026): "Make it a meeting" from a booking in use made that booking the meeting's own.
    let convertedBooking = false;
    try {
      if (deps.series && meeting.recurrenceRule && !meeting.recurrenceRule.paused) {
        await deps.series.start(meeting);
        meeting = await meetingService.getMeeting(meeting.id);
      }
      // 1.28: the hold becomes the meeting's booking.
      if (deps.rooms && roomHold) convertedBooking = (await deps.rooms.attachHold(roomHold, meeting.id, { actorId: req.user!.id, fromBookingId: fromBookingId ?? null }))?.converted === true;
    } catch (err) {
      await letHoldGo();
      throw err;
    }
    // "Make it a meeting": the booking it came from is done with (unless it became the meeting's own).
    if (deps.rooms && roomHold && !convertedBooking) {
      if (fromBookingId) await deps.rooms.cancelBooking(actor(req), fromBookingId).catch((err) => deps.logger?.warn?.('make it a meeting: the old booking could not be closed', { err: err instanceof Error ? err.message : String(err), meetingId: meeting.id }));
    }
    // 1.28: book the room (each repeat too; dates whose room is taken come back to the form).
    const createdClashes = meeting.roomId ? await syncRooms(meeting.id, !!meeting.recurrenceRule, req.user!.id) : [];
    // 1.23: the Teams link (one for a repeating meeting's family), made as the organizer — the meeting is saved either way.
    const teams = teamsLink && deps.teams ? await deps.teams.afterSave({ meetingId: meeting.id, actor: actor(req), wanted: true }) : null;
    if (teams?.changed) meeting = await meetingService.getMeeting(meeting.id);
    const lists = attendeeService && agendaService ? { attendees: await attendeeService.listAttendees(meeting.id), agendaItems: await agendaService.listAgenda(meeting.id) } : {};
    await keep(req, meeting.id, 'meeting.created', { newValue: { title: meeting.title } });
    return reply.status(201).send({
      data: { ...(await withSeries(await withRooms({ ...meeting, canEdit: true, canManage: true }, req))), ...lists, ...clashField(createdClashes), ...(teams?.notice ? { teamsNotice: teams.notice } : {}) },
    });
  });

  // Free times for a meeting being scheduled: three suggestions (working hours, everyone invited
  // free, the repeat's days), who clashes with the chosen time, and the chosen day's busy blocks. A
  // busy meeting's title is shown only to someone who may see that meeting; otherwise "Busy".
  if (deps.freeTimes) {
    const ft = deps.freeTimes;
    app.post('/meetings/free-times', { preHandler: guard.authenticate }, async (req) => {
      const body = freeTimesBody.parse(req.body);
      // companies: only the people the asker knows (colleagues, teammates, chat partners).
      const asked = [...new Set(body.userIds)];
      const userIds = deps.knownIds ? await deps.knownIds(actor(req), asked) : asked;
      const tz = ft.timeZone;
      const day = zonedDayKey(body.startAt, tz);
      const dayStart = zonedStartOfDay(day, tz);
      const rule = body.recurrenceRule ?? null;
      const length = body.minutes * 60_000;
      // Suggestions start at the chosen day, or now if that has passed, and look two weeks ahead.
      const from = new Date(Math.max(dayStart.getTime(), Date.now()));
      const searchStart = zonedStartOfDay(zonedDayKey(from, tz), tz);
      const searchEnd = new Date(searchStart.getTime() + 15 * DAY_MS);
      // Read only what is needed: the chosen day (the busy strip), the search, and each of a
      // repeat's first 4 meetings (the clashes) — never the whole stretch to a yearly repeat's 4th.
      const starts = rule ? seriesStarts(body.startAt, rule, tz, new Date(body.startAt.getTime() + 5 * 366 * DAY_MS)).slice(0, 4) : [body.startAt];
      const inSearch = (a: Date, b: Date) => a.getTime() >= searchStart.getTime() && b.getTime() <= searchEnd.getTime();
      const windows = [
        { from: searchStart, to: searchEnd },
        { from: dayStart, to: new Date(dayStart.getTime() + DAY_MS) },
        ...starts.map((s) => ({ from: s, to: new Date(s.getTime() + length) })),
      ].filter((w, i) => i === 0 || !inSearch(w.from, w.to));
      const [reads, hours, names] = await Promise.all([
        Promise.all(windows.map((w) => ft.busy.busyBetween(userIds, w.from, w.to, body.excludeMeetingId))),
        // companies: the hours of what the meeting belongs to (the server checks the asker may use it).
        ft.workingHours({ projectId: body.projectId ?? null, companyId: body.companyId ?? null, meetingId: body.excludeMeetingId ?? null, viewer: actor(req) }),
        ft.userNames(userIds),
      ]);
      if (reads.some((r) => r.length >= BUSY_ROWS_LIMIT)) deps.logger?.warn?.('meeting free times: busy list cut short', { limit: BUSY_ROWS_LIMIT, userCount: userIds.length });
      const rows = [...new Map(reads.flat().map((m) => [m.meetingId, m])).values()];
      // Which titles may be shown: in one look-up where the store can, else each meeting's own check.
      const ids = rows.map((m) => m.meetingId);
      const { id: me, roles } = actor(req);
      const visible =
        ft.busy.visibleTo && deps.accessibleProjectIds
          ? await ft.busy.visibleTo(ids, me, await deps.accessibleProjectIds(me, roles)).catch(() => new Set<string>())
          : new Set((await Promise.all(ids.map(async (id) => ((await canView(req, id).catch(() => false)) ? id : null)))).filter((id): id is string => id !== null));
      const busy: BusyBlock[] = rows.flatMap((m) => m.userIds.map((userId) => ({ userId, start: m.start, end: m.end, meetingId: m.meetingId, title: visible.has(m.meetingId) ? m.title : null })));
      const nameOf = (id: string) => names.get(id) ?? 'Someone';
      const suggestions = suggestTimes({ from, minutes: body.minutes, busy, hours, timeZone: tz, rule });
      const clashes = findClashes({ start: body.startAt, minutes: body.minutes, busy, timeZone: tz, rule }).map((c) => ({ ...c, name: nameOf(c.userId) }));
      const dayEnd = dayStart.getTime() + DAY_MS;
      const dayBlocks = userIds.map((userId) => ({
        userId,
        name: nameOf(userId),
        blocks: busy
          .filter((b) => b.userId === userId && b.start.getTime() < dayEnd && b.end.getTime() > dayStart.getTime())
          .map((b) => ({ start: b.start, end: b.end, title: b.title })),
      }));
      return { data: { suggestions, clashes, day: dayBlocks, workingHours: hours } };
    });
  }

  // companies: who may be invited — a project's meeting (its companies, as far as the asker can see)
  // or a company's meeting without a project.
  if (deps.invitees) {
    const invitees = deps.invitees;
    app.get('/meetings/invite-candidates', { preHandler: guard.authenticate }, async (req) => {
      const q = inviteCandidatesQuery.parse(req.query);
      return { data: await invitees.candidates(actor(req), q.projectId ? { projectId: q.projectId } : { companyId: q.companyId! }) };
    });
  }

  app.get('/meetings/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    // companies: `view` says which: 'full', or 'invitee' (invited from outside the project's companies).
    const view = deps.viewOf ? await deps.viewOf(req.user!.id, req.user!.roles ?? [], id) : (await canView(req, id)) ? 'full' : null;
    if (!view) return reply.status(404).send(notFound);
    const [meeting] = await withEditFlags(req, [await meetingService.getMeeting(id)]);
    // An invitee sees the meeting itself: not its transcript, and nothing they could change.
    const shown = view === 'invitee' ? { ...meeting!, transcript: null, canEdit: false, canManage: false } : meeting!;
    return { data: { ...(await withSeries(await withRooms(shown, req))), view } };
  });

  app.put('/meetings/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    if (!(await canEdit(req, id))) return reply.status(403).send(cannotEdit);
    const { scope } = scopeQuery.parse(req.query);
    const parsed = updateSchema.parse(req.body);
    let { teamsLink } = parsed;
    const { teamsLink: _tick, ...patch } = parsed;
    // Dec 2026: meeting rooms turned off — the meeting's room is kept as it is (a room sent is ignored, not cleared).
    const rooms = await roomsHere();
    if (!rooms) {
      delete patch.roomId;
      delete patch.roomPrivate;
    }
    const before = await meetingService.getMeeting(id);
    // 1.26: an invited employee updates this meeting's details; who runs it, where it belongs, its status,
    // repeat and Teams link stay with its organizers (a form's unchanged values pass, and are dropped).
    if (!(await canManage(req, id))) {
      const hasTeams = before.onlineMeetingProvider === 'TEAMS' || !!before.teamsLinkPending;
      const changes =
        (patch.organizerId !== undefined && patch.organizerId !== before.organizerId) ||
        (patch.projectId !== undefined && patch.projectId !== before.projectId) ||
        (patch.companyId !== undefined && patch.companyId !== (before.companyId ?? null)) ||
        // Cancelling (or bringing back) is the organizers'; moving it on (scheduled, started, done) isn't.
        (patch.status !== undefined && patch.status !== before.status && (patch.status === 'CANCELLED' || before.status === 'CANCELLED')) ||
        (patch.recurrenceRule !== undefined && JSON.stringify(patch.recurrenceRule) !== JSON.stringify(before.recurrenceRule ?? null)) ||
        // 1.28: the room is the organizers' (a time change is re-checked against it below).
        (patch.roomId !== undefined && (patch.roomId ?? null) !== (before.roomId ?? null)) ||
        (patch.roomPrivate !== undefined && patch.roomPrivate !== !!before.roomPrivate) ||
        (teamsLink !== undefined && teamsLink !== hasTeams) ||
        // Review: replacing or clearing a Teams meeting's link takes the Teams meeting away (the whole family's).
        (hasTeams && patch.onlineLink !== undefined && (patch.onlineLink ?? null) !== (before.onlineLink ?? null));
      if (changes) return reply.status(403).send(cannotManageFields);
      delete patch.organizerId;
      delete patch.projectId;
      delete patch.companyId;
      delete patch.recurrenceRule;
      delete patch.roomId;
      delete patch.roomPrivate;
      teamsLink = undefined;
    } else if (patch.organizerId !== undefined && patch.organizerId !== before.organizerId && !(await meetingService.canManageMeetingRecord(before, req.user!.id, req.user!.roles ?? []))) {
      // A co-organizer runs the meeting but doesn't hand over the main organizer's place (owner-approved).
      return reply.status(403).send(cannotManageFields);
    }
    // 1.23: with "Create a Teams link" ticked the Teams link fills the online link (a pasted one is ignored)
    // — when it can be made here: the site has Teams links and the person saving organizes the meeting.
    if (teamsLink && deps.teams?.available && (patch.organizerId ?? before.organizerId) === req.user!.id) delete patch.onlineLink;
    const seriesId = seriesIdOf(before);
    // 1.23: after the save — make, take away or make plain the Teams link (the meeting is saved either way).
    const teamsAfter = (meetingId: string) => (deps.teams ? deps.teams.afterSave({ meetingId, actor: actor(req), wanted: teamsLink, before }) : Promise.resolve(null));
    if (scope === 'series' && !seriesId) return reply.status(400).send(notSeries);
    if (scope === 'series' && !(await canEditSeries(req, before))) return reply.status(403).send(cannotEditSeries);
    if (patch.recurrenceRule) {
      const problem = ruleProblem(patch.recurrenceRule, patch.startAt ?? before.startAt, patch.timeZone || before.timeZone || 'UTC');
      if (problem) return reply.status(400).send(badRule(problem));
    }
    // Moving the meeting into a project requires access to that project.
    if (patch.projectId && patch.projectId !== before.projectId && !(await canUseProject(req, patch.projectId))) {
      return reply.status(403).send(noProject);
    }
    // companies: a meeting without a project keeps (or gets) a company; one in a project has none.
    if (deps.meetingCompany) {
      const companyId = await deps.meetingCompany.forChange(actor(req), before, patch, await pickFor(req));
      if (companyId === undefined) delete patch.companyId;
      else patch.companyId = companyId;
    } else delete patch.companyId;
    // The organizer can be handed over only to someone already in the meeting (attendee or project member).
    if (
      patch.organizerId &&
      patch.organizerId !== before.organizerId &&
      !actor(req).roles.includes('ADMIN') &&
      (deps.viewOf ? (await deps.viewOf(patch.organizerId, [], id)) === null : deps.canViewMeeting && !(await deps.canViewMeeting(patch.organizerId, [], id)))
    ) {
      return reply.status(400).send({ error: { code: 'VALIDATION', message: 'The new organizer must be an attendee or a member of the meeting’s project.' } });
    }
    // 1.28: the room — picked or kept — fills an end time; a single meeting's new time (or room) must be free
    // (a series change books what it can and lists the dates whose room is taken).
    let roomChange: { oldValue: { room: string | null }; newValue: { room: string | null } } | null = null;
    let roomHold: string | null = null;
    // 1.34.1 (final review, 10 Dec 2026): the held booking keeps its check-in — an In progress meeting stays so.
    let roomCheckedIn: boolean | undefined;
    if (rooms) {
      const roomNow = patch.roomId !== undefined ? patch.roomId : (before.roomId ?? null);
      const startAt = patch.startAt ?? before.startAt;
      const endAt = patch.endAt !== undefined ? patch.endAt : before.endAt;
      const roomChanged = patch.roomId !== undefined && (patch.roomId ?? null) !== (before.roomId ?? null);
      const timeChanged = startAt.getTime() !== before.startAt.getTime() || (endAt?.getTime() ?? null) !== (before.endAt?.getTime() ?? null);
      if (roomNow && (roomChanged || timeChanged)) {
        const applied = await rooms.applyRoomToMeeting(actor(req), roomNow, startAt, endAt, before.roomId ?? null);
        patch.endAt = applied.endAt;
        if (roomChanged && applied.location) patch.location = applied.location;
        // A single meeting's new time (or room) is held first: taken → 409, nothing saved.
        if (scope !== 'series') {
          const held = await rooms.holdForMeeting(actor(req), roomNow, startAt, applied.endAt, { meetingId: id }, { private: patch.roomPrivate ?? !!before.roomPrivate });
          roomHold = held.bookingId;
          roomCheckedIn = held.checkedIn === true;
        }
        if (roomChanged) roomChange = { oldValue: { room: null }, newValue: { room: applied.location ?? null } };
      } else if (roomChanged) roomChange = { oldValue: { room: null }, newValue: { room: null } };
      // History names the rooms (old → new), not their ids.
      if (roomChange) roomChange.oldValue.room = before.roomId ? ((await rooms.meetingRooms([id])).get(id)?.room?.label ?? null) : null;
    } else delete patch.roomId;
    /** 1.28: a meeting change with its room change (by name) for History. */
    const withRoomChange = (d: ReturnType<typeof detailChanges>) =>
      roomChange ? { oldValue: { ...(d?.oldValue ?? {}), ...roomChange.oldValue }, newValue: { ...(d?.newValue ?? {}), ...roomChange.newValue } } : d;
    const hadRoom = !!before.roomId || !!patch.roomId;
    if (scope === 'series' && deps.series) {
      const change = await deps.series.updateSeries(id, patch);
      // The edited meeting — or the series' next one when the new schedule had no place for it.
      let meeting = change.meeting ?? before;
      const seriesDiff = withRoomChange(detailChanges(before, meeting));
      if (seriesDiff) await keep(req, meeting.id, 'meeting.updated', { oldValue: seriesDiff.oldValue, newValue: { ...seriesDiff.newValue, scope: 'series' } });
      const teams = await teamsAfter(meeting.id);
      if (teams?.changed) meeting = await meetingService.getMeeting(meeting.id);
      if (before.invitesSentAt && deps.notify) {
        const notify = deps.notify;
        // A series that had started was split: its calendar series ends, and the new one is sent.
        // Everyone with the old series hears — people added to its later meetings included.
        if (change.endedMeeting) {
          const ended = change.endedMeeting;
          background(notify.sendCancellation(ended.id, { meeting: ended, scope: 'series', note: 'moved', alsoTo: change.changed }), 'meeting series update notice failed', ended.id);
        }
        if (patch.status === 'CANCELLED') background(notify.sendCancellation(meeting.id, { scope: 'series' }), 'meeting cancellation notice failed', meeting.id);
        // Only what calendars show is worth an email: dates, times, repeat, title, place, notes —
        // sent from a meeting still going ahead (a cancelled one carries no invitation).
        else if (change.scheduleChanged || calendarChanged(before, meeting)) {
          const from = meeting.status !== 'CANCELLED' ? meeting : change.changed.find((r) => r.status !== 'CANCELLED' && !r.deletedAt);
          if (from) background(notify.sendInvites(from.id, { scope: 'series' }), 'meeting series update notice failed', from.id);
        }
      }
      // A series cut short (or rescheduled) takes later meetings out of the family: free their rooms now.
      if (hadRoom && rooms) await rooms.releaseOrphans({ actorId: req.user!.id }).catch((err) => deps.logger?.error('meeting rooms: freeing left-behind bookings failed', { err, meetingId: id }));
      const seriesClashes = hadRoom ? await syncRooms(meeting.id, true, req.user!.id) : [];
      const [data] = await withEditFlags(req, [meeting]);
      return { data: { ...(await withSeries(await withRooms(data!, req))), ...clashField(seriesClashes), ...(teams?.notice ? { teamsNotice: teams.notice } : {}) } };
    }
    // One meeting of a series keeps the series' repeat (it changes with scope=series).
    if (seriesId) delete patch.recurrenceRule;
    let meeting = await meetingService.updateMeeting(id, patch, { roomCheckedIn }).catch(async (err) => {
      if (roomHold && deps.rooms) await deps.rooms.dropHold(roomHold).catch(() => undefined);
      throw err;
    });
    if (roomHold && deps.rooms) await deps.rooms.attachHold(roomHold, id, { actorId: req.user!.id });
    const diff = withRoomChange(detailChanges(before, meeting));
    if (diff) await keep(req, id, 'meeting.updated', diff);
    // A one-off meeting given a repeat becomes the first meeting of a series.
    let startedSeries = false;
    if (!seriesId && deps.series && meeting.recurrenceRule && !meeting.recurrenceRule.paused) {
      await deps.series.start(meeting);
      meeting = await meetingService.getMeeting(id);
      startedSeries = true;
    }
    const savedClashes = hadRoom ? await syncRooms(id, startedSeries, req.user!.id) : [];
    const teams = await teamsAfter(id);
    if (teams?.changed) meeting = await meetingService.getMeeting(id);
    // Keep invitees' calendars in step once invitations have gone out.
    if (before.invitesSentAt && deps.notify) {
      if (meeting.status === 'CANCELLED' && before.status !== 'CANCELLED') {
        background(deps.notify.sendCancellation(id), 'meeting cancellation notice failed', id);
      } else if (meeting.status !== 'CANCELLED' && calendarChanged(before, meeting)) {
        // 1.23: a Teams link made or taken away reaches the whole repeating family (one link for all).
        const scope = teams?.changed ? 'series' : 'one';
        background(seriesId ? deps.notify.sendInvites(id, { scope }) : deps.notify.sendInvites(id), 'meeting update notice failed', id);
      }
    }
    const [data] = await withEditFlags(req, [meeting]);
    return { data: { ...(await withSeries(await withRooms(data!, req))), ...clashField(savedClashes), ...(teams?.notice ? { teamsNotice: teams.notice } : {}) } };
  });

  // 1.25.3: what Duplicate would ask — how many board tasks the meeting's notes and action items are linked to.
  app.get('/meetings/:id/duplicate', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    await meetingService.getMeeting(id);
    return { data: { linkedTasks: deps.duplicate ? await deps.duplicate.linkedTaskCount(id) : 0 } };
  });

  app.post('/meetings/:id/duplicate', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const tasks = duplicateSchema.parse(req.body)?.tasks ?? 'none';
    // 1.34.1 (review 7 Dec 2026, row 35): the copy is filed under the same project, so the person copying
    // must be able to use that project — the check New meeting makes (a project meeting needs its project).
    const source = await meetingService.getMeeting(id);
    if (source.projectId && !(await canUseProject(req, source.projectId))) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You can’t copy this meeting: you are not on its project.' } });
    }
    // 1.34.1 (review 7 Dec 2026, row 17): a draft Final MOM comes along only for someone who may edit the
    // original — everyone else sees the minutes only once they are final (the Final MOM panel's rule).
    const draftMinutes = await canEdit(req, id);
    const { taskNotes, ...copy } = await meetingService.duplicateMeeting(id, req.user!.id, tasks, { draftMinutes });
    // 'new': each copied note that had a task gets a new one, as "Create task" makes it (with its action item).
    // The copy is already saved: a task that can't be made is counted, never undoes the copy.
    let tasksMade = 0;
    let tasksNotMade = 0;
    const noteTasks = deps.duplicate?.noteTasks;
    for (const t of taskNotes ?? []) {
      try {
        if (!noteTasks) throw new Error('unavailable');
        await noteTasks.createTaskFromNote(copy.id, t.noteId, req.user!.id, t.overrides, {
          canUseProject: async (projectId) => {
            if (!deps.accessibleProjectIds) return true;
            const allowed = await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? []);
            return !allowed || allowed.includes(projectId);
          },
        });
        tasksMade += 1;
      } catch (err) {
        tasksNotMade += 1;
        deps.logger?.warn?.('duplicate: a new task could not be made', { err: err instanceof Error ? err.message : String(err), meetingId: copy.id, noteId: t.noteId });
      }
    }
    await keep(req, copy.id, 'meeting.duplicated', { newValue: { fromId: id, fromTitle: (await meetingService.getMeeting(id).catch(() => null))?.title ?? null } });
    return reply.status(201).send({ data: { ...copy, canEdit: true, canManage: true, ...(tasks === 'new' ? { tasksMade, tasksNotMade } : {}) } });
  });

  app.post('/meetings/:id/cancel', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    if (!(await canManage(req, id))) return reply.status(403).send(cannotManage);
    const { scope } = scopeQuery.parse(req.query);
    const before = await meetingService.getMeeting(id);
    if (scope === 'series') {
      if (!deps.series || !seriesIdOf(before)) return reply.status(400).send(notSeries);
      if (!(await canEditSeries(req, before))) return reply.status(403).send(cannotEditSeries);
      const change = await deps.series.cancelSeries(id);
      await keep(req, id, 'meeting.cancelled', { newValue: { scope: 'series' } });
      await syncRooms(id, true); // 1.28: their rooms are free again
      if (before.invitesSentAt && deps.notify) background(deps.notify.sendCancellation(id, { scope: 'series' }), 'meeting cancellation notice failed', id);
      return { data: await withSeries({ ...(change.meeting ?? before), canEdit: true, canManage: true }) };
    }
    const meeting = await meetingService.cancelMeeting(id);
    if (before.status !== 'CANCELLED') await keep(req, id, 'meeting.cancelled');
    if (before.roomId) await syncRooms(id, false); // 1.28: its room is free again
    // If invitations went out, notify attendees with a cancelling calendar update (best-effort).
    if (meeting.invitesSentAt && before.status !== 'CANCELLED' && deps.notify) {
      background(deps.notify.sendCancellation(id), 'meeting cancellation notice failed', id);
    }
    return { data: { ...meeting, canEdit: true, canManage: true } };
  });

  // Who an invitation would go to and anything to fix first (sends nothing).
  app.get('/meetings/:id/invites/preview', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    if (!(await canManage(req, id))) return reply.status(403).send(cannotManage);
    if (!deps.notify?.previewInvites) return reply.status(503).send({ error: { code: 'UNAVAILABLE', message: 'Email is not configured.' } });
    return { data: await deps.notify.previewInvites(id) };
  });

  // Send calendar invitations with an .ics to the organizer + attendees — or only to people who
  // haven't had one yet. Sending everyone a second set needs { resend: true }, so a double click
  // or a stale page can't mail the whole list twice.
  app.post('/meetings/:id/invites', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    if (!(await canManage(req, id))) return reply.status(403).send(cannotManage);
    if (!deps.notify) return reply.status(503).send({ error: { code: 'UNAVAILABLE', message: 'Email is not configured.' } });
    const body = inviteBody.parse(req.body ?? {});
    if (body.onlyNew) {
      const sent = await deps.notify.sendInvites(id, { onlyNew: true });
      await keep(req, id, 'meeting.invites_sent', { newValue: { onlyNew: true } });
      return { data: sent };
    }
    const meeting = await meetingService.getMeeting(id);
    if (meeting.invitesSentAt && !body.resend) {
      return reply.status(409).send({
        error: { code: 'INVITES_ALREADY_SENT', message: 'Invitations were already sent. Confirm to send everyone an updated invitation.', invitesSentAt: meeting.invitesSentAt },
      });
    }
    const sent = await deps.notify.sendInvites(id);
    await keep(req, id, 'meeting.invites_sent', { newValue: { resend: !!meeting.invitesSentAt } });
    return { data: sent };
  });

  app.delete('/meetings/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    if (!(await canManage(req, id))) return reply.status(403).send(cannotManage);
    const { scope } = scopeQuery.parse(req.query);
    if (scope === 'series') {
      const before = await meetingService.getMeeting(id);
      if (!deps.series || !seriesIdOf(before)) return reply.status(400).send(notSeries);
      if (!(await canEditSeries(req, before))) return reply.status(403).send(cannotEditSeries);
      await deps.series.deleteSeries(id);
      await keep(req, id, 'meeting.deleted', { newValue: { scope: 'series' } });
      await syncRooms(id, true); // 1.28: their rooms are free again
      if (before.invitesSentAt && deps.notify) {
        background(deps.notify.sendCancellation(id, { meeting: before, scope: 'series' }), 'meeting cancellation notice failed', id);
      }
      return reply.status(204).send();
    }
    const deleted = await meetingService.deleteMeeting(id);
    await keep(req, id, 'meeting.deleted', { newValue: { title: deleted.title } });
    if (deleted.roomId) await syncRooms(id, false); // 1.28: its room is free again
    // Deleting an invited meeting removes it from everyone's calendar.
    if (deleted.invitesSentAt && deleted.status !== 'CANCELLED' && deps.notify) {
      background(deps.notify.sendCancellation(id, { meeting: deleted }), 'meeting cancellation notice failed', id);
    }
    return reply.status(204).send();
  });

  // 1.26: the meeting's History — who changed what, and when (newest first, in pages). Anyone who
  // sees the meeting in full; people's and projects' names come with it.
  const historyQuery = z.object({ before: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });
  app.get('/meetings/:id/history', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const view = deps.viewOf ? await deps.viewOf(req.user!.id, req.user!.roles ?? [], id) : (await canView(req, id)) ? 'full' : null;
    if (view !== 'full') return reply.status(404).send(notFound);
    const q = historyQuery.parse(req.query);
    const listed = deps.history ? await deps.history.list(id, { before: q.before, limit: q.limit }) : { entries: [], next: null };
    // Sign in as (12 Dec 2026): "(by Admin X)" is for administrators only — everyone else sees the change as the person's.
    const admin = (req.user!.roles ?? []).includes('ADMIN');
    const page = admin ? listed : { ...listed, entries: listed.entries.map(({ actedById: _by, ...e }) => e) };
    const userIds = new Set<string>();
    const projectIds = new Set<string>();
    for (const e of page.entries) {
      if (e.actorId) userIds.add(e.actorId);
      if ('actedById' in e && typeof e.actedById === 'string') userIds.add(e.actedById);
      for (const v of [e.oldValue, e.newValue] as Array<Record<string, unknown> | null>) {
        if (!v || typeof v !== 'object') continue;
        for (const k of ['organizerId', 'userId', 'ownerId', 'assigneeId', 'authorId']) if (typeof v[k] === 'string') userIds.add(v[k] as string);
        if (typeof v.projectId === 'string') projectIds.add(v.projectId);
      }
    }
    const names = userIds.size && deps.userNames ? Object.fromEntries(await deps.userNames([...userIds])) : {};
    const projects: Record<string, string> = {};
    // Review: only the projects this person may see are named (a meeting moved from another project says "another project").
    const visible = deps.accessibleProjectIds && projectIds.size ? await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? []) : null;
    if (deps.projectName) for (const pid of projectIds) if (!visible || visible.includes(pid)) projects[pid] = (await deps.projectName(pid).catch(() => null)) ?? '';
    return { data: { ...page, names, projects } };
  });
}

import { z } from 'zod';
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';

/**
 * Calendar integration (owner, 18 Dec 2026): important events — a site visit, an audit, a deadline — of one project or
 * of a whole company. Rules (owner: "managers of each level"):
 *   - a project's event: added, changed and deleted by whoever runs that project (its owner, named manager, Manager
 *     members), the company Managers of its companies and administrators (projectAuthz.canManageProject);
 *   - a company-wide event: by that company's administrators and Managers (canLeadCompany);
 *   - seen by everyone who can see the project / belongs to the (active) company; anyone else is told nothing (404).
 * No reminders or invitations (meetings do that). Every change goes in the audit log (module 'calendar').
 */

export const EVENT_KINDS = ['EVENT', 'DEADLINE', 'SITE_VISIT', 'AUDIT', 'OTHER'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface EventRow {
  id: string;
  title: string;
  kind: EventKind;
  allDay: boolean;
  startAt: Date;
  endAt: Date;
  location: string | null;
  notes: string | null;
  projectId: string | null;
  companyId: string | null;
  createdById: string;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewEvent = Omit<EventRow, 'id' | 'createdAt' | 'updatedAt' | 'updatedById'>;
export type EventPatch = Partial<Pick<EventRow, 'title' | 'kind' | 'allDay' | 'startAt' | 'endAt' | 'location' | 'notes' | 'updatedById'>>;

export interface CalendarEventStore {
  get(id: string): Promise<EventRow | null>;
  create(data: NewEvent): Promise<EventRow>;
  update(id: string, patch: EventPatch): Promise<EventRow>;
  remove(id: string): Promise<void>;
  /**
   * Events overlapping [from, to) of these projects or these companies (null: every one of that kind; [] none). Live
   * scopes only: not of a deleted project.
   */
  between(q: { from: Date; to: Date; projectIds: string[] | null; companyIds: string[] | null; limit?: number }): Promise<EventRow[]>;
}

export interface Viewer {
  id: string;
  roles: string[];
}

export interface EventAccessDeps {
  canSeeProject(viewer: Viewer, projectId: string): Promise<boolean>;
  runsProject(viewer: Viewer, projectId: string): Promise<boolean>;
  /** An administrator, or a member of this ACTIVE company. */
  inCompany(viewer: Viewer, companyId: string): Promise<boolean>;
  /** An administrator, or a company Manager of this ACTIVE company. */
  leadsCompany(viewer: Viewer, companyId: string): Promise<boolean>;
  /** Of these projects, the ones this person runs (live, seen) — one question for a whole list (review, 18 Dec 2026). */
  runsProjects?(viewer: Viewer, projectIds: string[]): Promise<Set<string>>;
  /** Of these companies, the ACTIVE ones this person leads. */
  leadsCompanies?(viewer: Viewer, companyIds: string[]): Promise<Set<string>>;
  /** Live projects this person runs (in the pick), for New event; `limit`: at most that many. */
  projectsRun(viewer: Viewer, pick: string | null, limit?: number): Promise<Array<{ id: string; name: string }>>;
  /** Active companies this person leads (in the pick), for New event. */
  companiesLed(viewer: Viewer, pick: string | null): Promise<Array<{ id: string; name: string }>>;
  projectNames(ids: string[]): Promise<Map<string, string>>;
  companyNames(ids: string[]): Promise<Map<string, string>>;
  /** The project's companies (its company-wide events show on its dashboard). */
  projectCompanyIds(projectId: string): Promise<string[]>;
}

export interface EventAudit {
  record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }): Promise<unknown>;
}

export interface EventView {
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

const DAY = 86_400_000;
const MAX_DAYS = 366;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayAt = (key: string) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  return DAY_RE.test(key) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === key ? d : null;
};

const text = (max: number) => z.string().trim().max(max).nullable().optional();
const fields = {
  title: z.string().trim().min(1, 'Give the event a title.').max(200),
  kind: z.enum(EVENT_KINDS),
  allDay: z.boolean(),
  start: z.string().min(1).max(40),
  end: z.string().max(40).nullable().optional(),
  location: text(200),
  notes: text(2000),
};
export const newEventSchema = z.object({ ...fields, kind: fields.kind.default('EVENT'), allDay: fields.allDay.default(true), projectId: z.string().min(1).max(191).nullable().optional(), companyId: z.string().min(1).max(191).nullable().optional() });
export const eventPatchSchema = z.object({ title: fields.title.optional(), kind: fields.kind.optional(), allDay: fields.allDay.optional(), start: fields.start.optional(), end: fields.end, location: fields.location, notes: fields.notes });

/** The event's dates from what was sent: all day 'YYYY-MM-DD' (end defaults to the start), else instants (end defaults to an hour on). */
export function eventDates(allDay: boolean, start: string, end: string | null | undefined): { startAt: Date; endAt: Date } {
  if (allDay) {
    const s = dayAt(start.slice(0, 10));
    const e = end ? dayAt(end.slice(0, 10)) : s;
    if (!s || !e) throw new ValidationError('Choose the event’s days.');
    if (e < s) throw new ValidationError('The event can’t end before it starts.');
    if ((e.getTime() - s.getTime()) / DAY >= MAX_DAYS) throw new ValidationError('An event can last up to a year.');
    return { startAt: s, endAt: e };
  }
  const s = new Date(start);
  const e = end ? new Date(end) : new Date(s.getTime() + 60 * 60_000);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || DAY_RE.test(start)) throw new ValidationError('Choose the event’s start and end times.');
  if (e.getTime() <= s.getTime()) throw new ValidationError('The event must end after it starts.');
  if ((e.getTime() - s.getTime()) / DAY > MAX_DAYS) throw new ValidationError('An event can last up to a year.');
  return { startAt: s, endAt: e };
}

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export function createCalendarEvents(deps: { store: CalendarEventStore; access: EventAccessDeps; audit?: EventAudit }) {
  const { store, access } = deps;

  async function maySee(viewer: Viewer, e: Pick<EventRow, 'projectId' | 'companyId'>): Promise<boolean> {
    if (e.projectId) return access.canSeeProject(viewer, e.projectId);
    if (e.companyId) return access.inCompany(viewer, e.companyId);
    return false;
  }
  async function mayEdit(viewer: Viewer, e: Pick<EventRow, 'projectId' | 'companyId'>): Promise<boolean> {
    if (e.projectId) return access.runsProject(viewer, e.projectId);
    if (e.companyId) return access.leadsCompany(viewer, e.companyId);
    return false;
  }

  async function views(viewer: Viewer, rows: EventRow[]): Promise<EventView[]> {
    const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => !!x))];
    const cIds = [...new Set(rows.map((r) => r.companyId).filter((x): x is string => !!x))];
    const [pNames, cNames] = await Promise.all([pIds.length ? access.projectNames(pIds) : new Map<string, string>(), cIds.length ? access.companyNames(cIds) : new Map<string, string>()]);
    // Edit rights: one question for all the list's projects and one for its companies (else once per scope).
    const [runSet, leadSet] = await Promise.all([
      access.runsProjects && pIds.length ? access.runsProjects(viewer, pIds).catch(() => new Set<string>()) : null,
      access.leadsCompanies && cIds.length ? access.leadsCompanies(viewer, cIds).catch(() => new Set<string>()) : null,
    ]);
    const edit = new Map<string, Promise<boolean>>();
    const editOf = (r: EventRow) => {
      if (r.projectId && runSet) return Promise.resolve(runSet.has(r.projectId));
      if (!r.projectId && r.companyId && leadSet) return Promise.resolve(leadSet.has(r.companyId));
      const key = r.projectId ? `p:${r.projectId}` : `c:${r.companyId}`;
      if (!edit.has(key)) edit.set(key, mayEdit(viewer, r).catch(() => false));
      return edit.get(key)!;
    };
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        title: r.title,
        kind: r.kind,
        allDay: r.allDay,
        start: r.allDay ? r.startAt.toISOString().slice(0, 10) : r.startAt.toISOString(),
        end: r.allDay ? r.endAt.toISOString().slice(0, 10) : r.endAt.toISOString(),
        location: r.location,
        notes: r.notes,
        projectId: r.projectId,
        projectName: r.projectId ? pNames.get(r.projectId) ?? null : null,
        companyId: r.companyId,
        companyName: r.companyId ? cNames.get(r.companyId) ?? null : null,
        canEdit: await editOf(r),
      })),
    );
  }

  /** The event, when this person may see it (else 404 — nothing is told). */
  async function visible(viewer: Viewer, id: string): Promise<EventRow> {
    const row = await store.get(id);
    if (!row || !(await maySee(viewer, row))) throw new NotFoundError('Event not found.');
    return row;
  }

  const auditView = (r: EventRow) => ({ title: r.title, kind: r.kind, allDay: r.allDay, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), location: r.location, projectId: r.projectId, companyId: r.companyId });
  const audited = (viewer: Viewer, ip: string | null, action: string, id: string, oldValue?: unknown, newValue?: unknown) =>
    deps.audit?.record({ userId: viewer.id, ip, module: 'calendar', action, entityId: id, oldValue, newValue }).catch(() => undefined);

  return {
    views,
    maySee,
    mayEdit,

    async get(viewer: Viewer, id: string): Promise<EventView> {
      return (await views(viewer, [await visible(viewer, id)]))[0]!;
    },

    /** May this person add any event (in the pick)? One project or one company is enough. */
    async canAdd(viewer: Viewer, pick: string | null): Promise<boolean> {
      const [projects, companies] = await Promise.all([access.projectsRun(viewer, pick, 1), access.companiesLed(viewer, pick)]);
      return projects.length > 0 || companies.length > 0;
    },

    async options(viewer: Viewer, pick: string | null) {
      const [projects, companies] = await Promise.all([access.projectsRun(viewer, pick), access.companiesLed(viewer, pick)]);
      return { projects, companies, kinds: EVENT_KINDS };
    },

    async create(viewer: Viewer, input: unknown, ip: string | null = null): Promise<EventView> {
      const body = newEventSchema.parse(input);
      const projectId = body.projectId ?? null;
      const companyId = body.companyId ?? null;
      if ((projectId ? 1 : 0) + (companyId ? 1 : 0) !== 1) throw new ValidationError('Choose a project or a company for the event.');
      const scope = { projectId, companyId };
      if (!(await maySee(viewer, scope))) throw new NotFoundError(projectId ? 'Project not found.' : 'Company not found.');
      if (!(await mayEdit(viewer, scope))) {
        throw new ForbiddenError(projectId ? 'Only whoever runs this project adds its events.' : 'Only the company’s administrators and Managers add company-wide events.');
      }
      const dates = eventDates(body.allDay, body.start, body.end);
      const row = await store.create({ title: body.title, kind: body.kind, allDay: body.allDay, ...dates, location: blank(body.location), notes: blank(body.notes), projectId, companyId, createdById: viewer.id });
      await audited(viewer, ip, 'calendar_event.created', row.id, undefined, auditView(row));
      return (await views(viewer, [row]))[0]!;
    },

    async update(viewer: Viewer, id: string, input: unknown, ip: string | null = null): Promise<EventView> {
      const before = await visible(viewer, id);
      if (!(await mayEdit(viewer, before))) throw new ForbiddenError('You can see this event but not change it.');
      const body = eventPatchSchema.parse(input);
      const allDay = body.allDay ?? before.allDay;
      const datesAsked = body.start !== undefined || body.end !== undefined || body.allDay !== undefined;
      const fmt = (d: Date) => (allDay ? d.toISOString().slice(0, 10) : d.toISOString());
      const sameKind = allDay === before.allDay;
      const startText = body.start ?? (sameKind ? fmt(before.startAt) : allDay ? before.startAt.toISOString().slice(0, 10) : `${before.startAt.toISOString().slice(0, 10)}T09:00:00.000Z`);
      let endText: string | null = body.end ?? null;
      if (body.end === undefined && sameKind) {
        // A new start without an end: the event keeps its length.
        const length = before.endAt.getTime() - before.startAt.getTime();
        endText = body.start === undefined ? fmt(before.endAt) : fmt(new Date(eventDates(allDay, startText, null).startAt.getTime() + length));
      }
      const dates = datesAsked ? eventDates(allDay, startText, endText) : {};
      const patch: EventPatch = {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.kind !== undefined ? { kind: body.kind } : {}),
        ...(datesAsked ? { allDay, ...dates } : {}),
        ...(body.location !== undefined ? { location: blank(body.location) } : {}),
        ...(body.notes !== undefined ? { notes: blank(body.notes) } : {}),
        updatedById: viewer.id,
      };
      const row = await store.update(id, patch);
      await audited(viewer, ip, 'calendar_event.updated', id, auditView(before), auditView(row));
      return (await views(viewer, [row]))[0]!;
    },

    async remove(viewer: Viewer, id: string, ip: string | null = null): Promise<void> {
      const before = await visible(viewer, id);
      if (!(await mayEdit(viewer, before))) throw new ForbiddenError('You can see this event but not delete it.');
      await store.remove(id);
      await audited(viewer, ip, 'calendar_event.deleted', id, auditView(before));
    },

    /** Events of these scopes in [from, to), as the viewer sees them (the caller has already scoped the lists). */
    async between(viewer: Viewer, q: { from: Date; to: Date; projectIds: string[] | null; companyIds: string[] | null }): Promise<EventView[]> {
      return views(viewer, await store.between({ ...q, limit: 1000 }));
    },

    /** The project dashboard's list: the project's events and its companies' company-wide ones, from today (20 at most). */
    async forProject(viewer: Viewer, projectId: string, from: Date): Promise<{ events: EventView[]; canAdd: boolean }> {
      if (!(await access.canSeeProject(viewer, projectId))) throw new NotFoundError('Project not found.');
      const companies = (await access.projectCompanyIds(projectId)).filter(Boolean);
      const seen: string[] = [];
      for (const c of companies) if (await access.inCompany(viewer, c)) seen.push(c);
      const rows = await store.between({ from, to: new Date(from.getTime() + 400 * DAY), projectIds: [projectId], companyIds: seen, limit: 20 });
      return { events: await views(viewer, rows), canAdd: await access.runsProject(viewer, projectId) };
    },
  };
}

export type CalendarEvents = ReturnType<typeof createCalendarEvents>;

/** In memory (tests). `deletedProjects` stand in for deleted projects (their events are not listed). */
export function createMemoryEventStore(deletedProjects: Set<string> = new Set()) {
  const rows = new Map<string, EventRow>();
  let seq = 0;
  const store: CalendarEventStore = {
    async get(id) {
      const r = rows.get(id);
      return r && !(r.projectId && deletedProjects.has(r.projectId)) ? { ...r } : null;
    },
    async create(data) {
      const at = new Date();
      const row: EventRow = { ...data, id: `ev${++seq}`, updatedById: null, createdAt: at, updatedAt: at };
      rows.set(row.id, row);
      return { ...row };
    },
    async update(id, patch) {
      const row = { ...rows.get(id)!, ...patch, updatedAt: new Date() };
      rows.set(id, row);
      return { ...row };
    },
    async remove(id) {
      rows.delete(id);
    },
    async between(q) {
      const inScope = (r: EventRow) =>
        (r.projectId !== null && !deletedProjects.has(r.projectId) && (q.projectIds === null || q.projectIds.includes(r.projectId))) ||
        (r.companyId !== null && (q.companyIds === null || q.companyIds.includes(r.companyId)));
      const end = (r: EventRow) => (r.allDay ? r.endAt.getTime() + DAY : r.endAt.getTime());
      return [...rows.values()]
        .filter((r) => inScope(r) && r.startAt < q.to && end(r) > q.from.getTime())
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime() || a.id.localeCompare(b.id))
        .slice(0, q.limit ?? 1000)
        .map((r) => ({ ...r }));
    },
  };
  return { store, rows };
}

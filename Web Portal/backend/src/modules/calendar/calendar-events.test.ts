import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createCalendarEvents, createMemoryEventStore, eventDates, type EventAccessDeps, type Viewer } from './calendar-events';
import { createCalendarLayers } from './calendar-layers';

// Calendar integration: important events — who adds them, who sees them (per role, incl. must-not-see cases).
// World: company C1 (Contoso) with projects P1 (run by pm) and P2; company C2 (Fabrikam) with project P3.
const people = {
  admin: { id: 'admin', roles: ['ADMIN'] },
  boss: { id: 'boss', roles: ['MANAGER'] }, // company Manager of C1
  pm: { id: 'pm', roles: ['EMPLOYEE'] }, // runs P1
  emp: { id: 'emp', roles: ['EMPLOYEE'] }, // on P1's team, in C1
  outsider: { id: 'outsider', roles: ['EMPLOYEE'] }, // in C2 only, on P3
} satisfies Record<string, Viewer>;
const projectCompany: Record<string, string> = { P1: 'C1', P2: 'C1', P3: 'C2' };
const sees: Record<string, string[]> = { boss: ['P1', 'P2'], pm: ['P1'], emp: ['P1'], outsider: ['P3'] };
const runs: Record<string, string[]> = { boss: ['P1', 'P2'], pm: ['P1'] };
const companies: Record<string, string[]> = { boss: ['C1'], pm: ['C1'], emp: ['C1'], outsider: ['C2'] };
const admin = (v: Viewer) => v.roles.includes('ADMIN');

const access: EventAccessDeps = {
  async canSeeProject(v, p) { return admin(v) || (sees[v.id] ?? []).includes(p); },
  async runsProject(v, p) { return admin(v) || (runs[v.id] ?? []).includes(p); },
  async inCompany(v, c) { return admin(v) || (companies[v.id] ?? []).includes(c); },
  async leadsCompany(v, c) { return admin(v) || (v.roles.includes('MANAGER') && (companies[v.id] ?? []).includes(c)); },
  async projectsRun(v) { return (admin(v) ? ['P1', 'P2', 'P3'] : runs[v.id] ?? []).map((id) => ({ id, name: `Project ${id}` })); },
  async companiesLed(v) { return (admin(v) ? ['C1', 'C2'] : v.roles.includes('MANAGER') ? companies[v.id] ?? [] : []).map((id) => ({ id, name: `Company ${id}` })); },
  async projectNames(ids) { return new Map(ids.map((id) => [id, `Northwind ${id}`])); },
  async companyNames(ids) { return new Map(ids.map((id) => [id, id === 'C1' ? 'Contoso' : 'Fabrikam'])); },
  async projectCompanyIds(p) { return [projectCompany[p]!]; },
};

function world() {
  const mem = createMemoryEventStore();
  const audit = { record: vi.fn(async () => undefined) };
  const events = createCalendarEvents({ store: mem.store, access, audit });
  return { events, mem, audit };
}
const siteVisit = (projectId: string) => ({ title: 'Site visit — block B', kind: 'SITE_VISIT', allDay: true, start: '2027-01-12', projectId });
const audit = (companyId: string) => ({ title: 'ISO audit', kind: 'AUDIT', allDay: false, start: '2027-01-14T06:00:00.000Z', end: '2027-01-14T09:00:00.000Z', location: 'Head office', companyId });

describe('important events: who adds them', () => {
  it('a project event: whoever runs the project, company Managers and administrators — not an employee', async () => {
    const { events } = world();
    expect((await events.create(people.pm, siteVisit('P1'))).canEdit).toBe(true);
    expect((await events.create(people.boss, siteVisit('P2'))).projectName).toBe('Northwind P2');
    expect((await events.create(people.admin, siteVisit('P3'))).kind).toBe('SITE_VISIT');
    await expect(events.create(people.emp, siteVisit('P1'))).rejects.toThrow('Only whoever runs this project');
    // A project they can't see: told nothing.
    await expect(events.create(people.pm, siteVisit('P3'))).rejects.toThrow('not found');
    await expect(events.create(people.outsider, siteVisit('P1'))).rejects.toThrow('not found');
  });

  it('a company-wide event: that company’s administrators and Managers only', async () => {
    const { events } = world();
    expect((await events.create(people.boss, audit('C1'))).companyName).toBe('Contoso');
    expect((await events.create(people.admin, audit('C2'))).companyId).toBe('C2');
    await expect(events.create(people.pm, audit('C1'))).rejects.toThrow('administrators and Managers');
    await expect(events.create(people.emp, audit('C1'))).rejects.toThrow('administrators and Managers');
    await expect(events.create(people.boss, audit('C2'))).rejects.toThrow('not found');
  });

  it('one scope exactly, real days and times, a title', async () => {
    const { events } = world();
    await expect(events.create(people.admin, { title: 'X', start: '2027-01-01' })).rejects.toThrow('project or a company');
    await expect(events.create(people.admin, { title: 'X', start: '2027-01-01', projectId: 'P1', companyId: 'C1' })).rejects.toThrow('project or a company');
    await expect(events.create(people.admin, { ...siteVisit('P1'), title: '  ' })).rejects.toThrow();
    await expect(events.create(people.admin, { ...siteVisit('P1'), start: '2027-02-30' })).rejects.toThrow('days');
    await expect(events.create(people.admin, { ...siteVisit('P1'), start: '2027-02-10', end: '2027-02-09' })).rejects.toThrow('end before');
    await expect(events.create(people.admin, { ...audit('C1'), end: '2027-01-14T05:00:00.000Z' })).rejects.toThrow('end after');
    expect(eventDates(true, '2027-01-12', null)).toEqual({ startAt: new Date('2027-01-12T00:00:00Z'), endAt: new Date('2027-01-12T00:00:00Z') });
    expect(eventDates(false, '2027-01-12T06:00:00Z', null).endAt).toEqual(new Date('2027-01-12T07:00:00Z'));
  });
});

describe('important events: who sees, changes and deletes them', () => {
  it('everyone of the project / company sees them; others are told nothing', async () => {
    const { events } = world();
    const p1 = await events.create(people.pm, siteVisit('P1'));
    const c1 = await events.create(people.boss, audit('C1'));
    expect((await events.get(people.emp, p1.id)).canEdit).toBe(false);
    expect((await events.get(people.emp, c1.id)).title).toBe('ISO audit');
    await expect(events.get(people.outsider, p1.id)).rejects.toThrow('not found');
    await expect(events.get(people.outsider, c1.id)).rejects.toThrow('not found');
  });

  it('change and delete: the same people who add them; each recorded in the audit log', async () => {
    const { events, audit: log } = world();
    const p1 = await events.create(people.pm, siteVisit('P1'));
    await expect(events.update(people.emp, p1.id, { title: 'Mine now' })).rejects.toThrow('not change');
    await expect(events.remove(people.emp, p1.id)).rejects.toThrow('not delete');
    await expect(events.update(people.outsider, p1.id, { title: 'x' })).rejects.toThrow('not found');
    const moved = await events.update(people.boss, p1.id, { start: '2027-01-15' });
    expect([moved.start, moved.end]).toEqual(['2027-01-15', '2027-01-15']);
    const timed = await events.update(people.pm, p1.id, { allDay: false, start: '2027-01-15T05:00:00.000Z', end: '2027-01-15T07:00:00.000Z' });
    expect(timed.allDay).toBe(false);
    // A new start alone keeps its length.
    expect((await events.update(people.pm, p1.id, { start: '2027-01-16T05:00:00.000Z' })).end).toBe('2027-01-16T07:00:00.000Z');
    await events.remove(people.admin, p1.id);
    await expect(events.get(people.pm, p1.id)).rejects.toThrow('not found');
    expect(log.record.mock.calls.map((c) => (c as unknown as [{ action: string; module: string }])[0]).map((e) => `${e.module}:${e.action}`)).toEqual([
      'calendar:calendar_event.created',
      'calendar:calendar_event.updated',
      'calendar:calendar_event.updated',
      'calendar:calendar_event.updated',
      'calendar:calendar_event.deleted',
    ]);
  });

  it('the project dashboard: its events and its company’s, from today; may add?', async () => {
    const { events } = world();
    await events.create(people.pm, siteVisit('P1'));
    await events.create(people.boss, audit('C1'));
    await events.create(people.admin, audit('C2'));
    await events.create(people.admin, siteVisit('P2'));
    const dash = await events.forProject(people.emp, 'P1', new Date('2027-01-01T00:00:00Z'));
    expect(dash.events.map((e) => e.title)).toEqual(['Site visit — block B', 'ISO audit']);
    expect(dash.canAdd).toBe(false);
    expect((await events.forProject(people.pm, 'P1', new Date('2027-01-01T00:00:00Z'))).canAdd).toBe(true);
    await expect(events.forProject(people.outsider, 'P1', new Date('2027-01-01T00:00:00Z'))).rejects.toThrow('not found');
  });
});

describe('important events: edit rights in one go (review, 18 Dec 2026)', () => {
  it('a list asks who may change its events once for all its projects and once for all its companies', async () => {
    const runsProject = vi.fn(access.runsProject);
    const leadsCompany = vi.fn(access.leadsCompany);
    const runsProjects = vi.fn(async (v: Viewer, ids: string[]) => new Set(ids.filter((id) => admin(v) || (runs[v.id] ?? []).includes(id))));
    const leadsCompanies = vi.fn(async (v: Viewer, ids: string[]) => new Set(ids.filter((id) => admin(v) || (v.roles.includes('MANAGER') && (companies[v.id] ?? []).includes(id)))));
    const mem = createMemoryEventStore();
    const events = createCalendarEvents({ store: mem.store, access: { ...access, runsProject, leadsCompany, runsProjects, leadsCompanies } });
    for (const pr of ['P1', 'P2', 'P3']) await events.create(people.admin, siteVisit(pr));
    for (const c of ['C1', 'C2']) await events.create(people.admin, audit(c));
    runsProject.mockClear();
    leadsCompany.mockClear();
    runsProjects.mockClear();
    leadsCompanies.mockClear();
    const list = await events.between(people.boss, { from: new Date('2027-01-01T00:00:00Z'), to: new Date('2027-02-01T00:00:00Z'), projectIds: null, companyIds: null });
    expect(list.map((e) => `${e.projectId ?? e.companyId}:${e.canEdit}`).sort()).toEqual(['C1:true', 'C2:false', 'P1:true', 'P2:true', 'P3:false']);
    expect(runsProject).not.toHaveBeenCalled();
    expect(leadsCompany).not.toHaveBeenCalled();
    expect(runsProjects).toHaveBeenCalledTimes(1);
    expect(leadsCompanies).toHaveBeenCalledTimes(1);
  });

  it('the Calendar asks only whether the person may add any event (one project is enough), not for the whole list', async () => {
    const projectsRun = vi.fn(access.projectsRun);
    const events = createCalendarEvents({ store: createMemoryEventStore().store, access: { ...access, projectsRun } });
    expect(await events.canAdd(people.pm, null)).toBe(true);
    expect(await events.canAdd(people.emp, null)).toBe(false);
    expect(projectsRun).toHaveBeenCalledWith(people.pm, null, 1);
  });
});

describe('calendar layers', () => {
  const source = {
    milestones: vi.fn(async () => [{ taskId: 't1', key: 'NW-1', title: 'Handover', projectId: 'P1', projectName: 'Northwind P1', due: '2027-01-20T00:00:00.000Z', done: false }]),
    projectDates: vi.fn(async () => [{ projectId: 'P1', projectName: 'Northwind P1', color: '#8b1e1e', kind: 'end' as const, day: '2027-01-30' }]),
    bookings: vi.fn(async (userId: string) => [{ id: `b-${userId}`, title: null, roomName: 'Room 1', start: '2027-01-12T06:00:00.000Z', end: '2027-01-12T07:00:00.000Z', status: 'CONFIRMED' }]),
  };
  const scope = async (v: Viewer) => (admin(v) ? { projectIds: null, companyIds: null } : { projectIds: sees[v.id] ?? [], companyIds: companies[v.id] ?? [] });

  it('events in the person’s scope only; own bookings and own pasted events; nothing of rooms while they are off', async () => {
    const { events } = world();
    await events.create(people.pm, siteVisit('P1'));
    await events.create(people.admin, siteVisit('P3'));
    await events.create(people.boss, audit('C1'));
    await events.create(people.admin, audit('C2'));
    let roomsOn = true;
    const external = vi.fn(async (userId: string) => (userId === 'emp' ? [{ id: 'x1', linkId: 'l1', calendarName: 'Personal', color: '#000000', title: 'Dentist', location: null, allDay: false, start: '2027-01-12T05:00:00.000Z', end: '2027-01-12T06:00:00.000Z' }] : []));
    const layers = createCalendarLayers({ events, source, external, roomsOn: async () => roomsOn, scope });
    const emp = await layers(people.emp, null, '2027-01-01', '2027-01-31');
    expect(emp.events.map((e) => `${e.projectId ?? e.companyId}`)).toEqual(['P1', 'C1']);
    expect(emp.bookings.map((b) => b.id)).toEqual(['b-emp']);
    expect(emp.external.map((e) => e.title)).toEqual(['Dentist']);
    expect(emp.canAddEvents).toBe(false);
    const outsider = await layers(people.outsider, null, '2027-01-01', '2027-01-31');
    expect(outsider.events.map((e) => `${e.projectId ?? e.companyId}`)).toEqual(['P3', 'C2']);
    expect(outsider.external).toEqual([]);
    expect(outsider.bookings.map((b) => b.id)).toEqual(['b-outsider']);
    expect((await layers(people.pm, null, '2027-01-01', '2027-01-31')).canAddEvents).toBe(true);
    roomsOn = false;
    expect((await layers(people.emp, null, '2027-01-01', '2027-01-31')).bookings).toEqual([]);
    await expect(layers(people.emp, null, '2027-01-31', '2027-01-01')).rejects.toThrow('Ask for');
    await expect(layers(people.emp, null, '2027-01-01', '2027-06-01')).rejects.toThrow('Ask for');
  });
});

describe('calendar event and layer routes', () => {
  const tokenService = createTokenService({
    accessSecret: 'ev-access',
    refreshSecret: 'ev-refresh',
    accessTtl: 900,
    refreshTtl: 1000,
    refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
  });
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const as = (v: Viewer) => ({ authorization: `Bearer ${tokenService.issueAccessToken({ id: v.id, roles: v.roles })}` });

  it('add (201), read, change, delete; an employee is refused (403); an outsider gets 404', async () => {
    const { events } = world();
    const layers = createCalendarLayers({ events, source: { milestones: async () => [], projectDates: async () => [], bookings: async () => [] }, roomsOn: async () => true, scope: async () => ({ projectIds: ['P1'], companyIds: ['C1'] }) });
    const app = await buildApp({ authService, tokenService, calendarEvents: events, calendarLayers: layers });
    const made = await app.inject({ method: 'POST', url: '/api/v1/calendar/events', headers: as(people.pm), payload: siteVisit('P1') });
    expect(made.statusCode).toBe(201);
    const id = made.json().data.id as string;
    expect((await app.inject({ method: 'POST', url: '/api/v1/calendar/events', headers: as(people.emp), payload: siteVisit('P1') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/v1/calendar/events/${id}`, headers: as(people.outsider) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/calendar/events/${id}`, headers: as(people.pm), payload: { title: 'Site visit 2' } })).json().data.title).toBe('Site visit 2');
    expect((await app.inject({ method: 'GET', url: '/api/v1/calendar/events/options', headers: as(people.emp) })).json().data).toMatchObject({ projects: [], companies: [] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/calendar/layers?from=2027-01-01&to=2027-01-31', headers: as(people.emp) })).json().data.events).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/calendar/layers?from=2027-01-01', headers: as(people.emp) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects/P1/calendar-events', headers: as(people.outsider) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/calendar/events/${id}`, headers: as(people.emp) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/calendar/events/${id}`, headers: as(people.pm) })).statusCode).toBe(204);
  });
});

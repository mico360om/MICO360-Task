import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createCompanyAccess } from '../../src/modules/companies/company-access';
import { createProjectAuthz } from '../../src/modules/projects/project-authz';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createCalendarEvents } from '../../src/modules/calendar/calendar-events';
import { createCalendarLayers } from '../../src/modules/calendar/calendar-layers';
import { createLayerScope, createPrismaCalendarEventStore, createPrismaEventAccess, createPrismaLayersSource } from '../../src/modules/calendar/prisma-calendar-integration';
import { createPrismaCalendarLinkStore } from '../../src/modules/calendar-links/prisma-calendar-link-store';
import { createPrismaCalendarFeedStore } from '../../src/modules/calendar-feed/prisma-calendar-feed-store';

// Calendar integration (18 Dec 2026) on a real database (TEST_DATABASE_URL, migrations applied): important events and
// who may add / see them (per role, including must-not-see), the Calendar's layers, pasted calendar links and the
// outgoing feed. Only this file's rows (emails @pcd-calint.test, project codes PCDCI, company codes PCDCI) are touched.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const DOMAIN = '@pcd-calint.test';
const companyAccess = createCompanyAccess(prisma);
const projectAuthz = createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) });
const access = createPrismaEventAccess(prisma, { companyAccess, runsProject: (v, p) => projectAuthz.canManageProject(v.id, v.roles, p), manageable: (v, ids) => projectAuthz.manageableProjectIds(v.id, v.roles, ids) });
const events = createCalendarEvents({ store: createPrismaCalendarEventStore(prisma), access });
const linkStore = createPrismaCalendarLinkStore(prisma);
let roomsOn = true;
const layers = createCalendarLayers({ events, source: createPrismaLayersSource(prisma), roomsOn: async () => roomsOn, scope: createLayerScope(companyAccess) });

async function clean() {
  const people = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } });
  const ids = people.map((p) => p.id);
  await prisma.calendarEvent.deleteMany({ where: { OR: [{ project: { code: { startsWith: 'PCDCI' } } }, { company: { code: { startsWith: 'PCDCI' } } }] } });
  await prisma.roomBooking.deleteMany({ where: { organizerId: { in: ids } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'PCDCI' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'PCDCI' } } } });
  await prisma.task.deleteMany({ where: { project: { code: { startsWith: 'PCDCI' } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: 'PCDCI' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'PCDCI' } } });
}
const person = (name: string) => prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `pcd-calint-${name}`, passwordHash: 'x', firstName: name, lastName: 'Calint' } });
const giveRole = async (userId: string, name: string) => {
  const role = await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
  await prisma.userRole.create({ data: { userId, roleId: role.id } });
};

/**
 * Contoso (C1): admin, boss (company Manager), pm (runs P1), emp (on P1's team), dan (Manager role elsewhere only).
 * Fabrikam (C2): out (on P3's team). P2 is Contoso's, nobody's team but the boss leads it as a company Manager.
 */
async function world() {
  // One at a time: five users made at once can deadlock on MySQL (seen under a loaded run).
  const made = [];
  for (const name of ['admin', 'boss', 'pm', 'emp', 'out']) made.push(await person(name));
  const [admin, boss, pm, emp, out] = made;
  await giveRole(admin!.id, 'ADMIN');
  await giveRole(boss!.id, 'MANAGER');
  const c1 = await prisma.company.create({ data: { name: 'Contoso', code: 'PCDCI1', members: { create: [boss!, pm!, emp!].map((u) => ({ userId: u.id })) } } });
  const c2 = await prisma.company.create({ data: { name: 'Fabrikam', code: 'PCDCI2', members: { create: [{ userId: out!.id }] } } });
  const project = (code: string, name: string, ownerId: string, companyId: string, extra: Record<string, unknown> = {}) =>
    prisma.project.create({ data: { code, name, createdById: ownerId, ownerId, companies: { create: [{ companyId }] }, ...extra } });
  const p1 = await project('PCDCI1', 'Northwind tower', pm!.id, c1.id, { startDate: new Date('2027-01-04T00:00:00Z'), targetDate: new Date('2027-01-29T00:00:00Z') });
  const p2 = await project('PCDCI2', 'Northwind depot', admin!.id, c1.id);
  const p3 = await project('PCDCI3', 'Fabrikam yard', admin!.id, c2.id);
  await prisma.projectMember.createMany({ data: [{ projectId: p1.id, userId: emp!.id }, { projectId: p3.id, userId: out!.id }] });
  const v = (u: { id: string }, roles: string[]) => ({ id: u.id, roles });
  return {
    c1, c2, p1, p2, p3,
    admin: v(admin!, ['ADMIN']), boss: v(boss!, ['MANAGER']), pm: v(pm!, ['EMPLOYEE']), emp: v(emp!, ['EMPLOYEE']), out: v(out!, ['EMPLOYEE']),
  };
}
const visit = (projectId: string) => ({ title: 'Site visit', kind: 'SITE_VISIT', allDay: true, start: '2027-01-12', end: '2027-01-13', projectId });
const audit = (companyId: string) => ({ title: 'ISO audit', kind: 'AUDIT', allDay: false, start: '2027-01-14T05:00:00.000Z', end: '2027-01-14T07:00:00.000Z', companyId });

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('important events on the database: who adds and sees them', () => {
  it('project events: whoever runs it, the company Manager, an administrator — not a team member, not another company', async () => {
    const w = await world();
    expect((await events.create(w.pm, visit(w.p1.id))).canEdit).toBe(true);
    expect((await events.create(w.boss, visit(w.p2.id))).projectName).toBe('Northwind depot');
    expect((await events.create(w.admin, visit(w.p3.id))).projectId).toBe(w.p3.id);
    await expect(events.create(w.emp, visit(w.p1.id))).rejects.toMatchObject({ status: 403 });
    await expect(events.create(w.out, visit(w.p1.id))).rejects.toMatchObject({ status: 404 });
    await expect(events.create(w.boss, visit(w.p3.id))).rejects.toMatchObject({ status: 404 });
    // An archived project's events are read-only.
    await prisma.project.update({ where: { id: w.p1.id }, data: { status: 'ARCHIVED' } });
    await expect(events.create(w.pm, visit(w.p1.id))).rejects.toMatchObject({ status: 403 });
  });

  it('company events: that company’s administrators and Managers only', async () => {
    const w = await world();
    expect((await events.create(w.boss, audit(w.c1.id))).companyName).toBe('Contoso');
    await expect(events.create(w.pm, audit(w.c1.id))).rejects.toMatchObject({ status: 403 });
    await expect(events.create(w.boss, audit(w.c2.id))).rejects.toMatchObject({ status: 404 });
    expect((await events.create(w.admin, audit(w.c2.id))).companyId).toBe(w.c2.id);
    // Review, 18 Dec 2026: an archived company's events are read-only, for administrators too.
    await prisma.company.update({ where: { id: w.c2.id }, data: { status: 'ARCHIVED' } });
    await expect(events.create(w.admin, audit(w.c2.id))).rejects.toMatchObject({ status: 403 });
  });

  it('edit rights for a whole list in one go match the one-by-one answers', async () => {
    const w = await world();
    const ids = [w.p1.id, w.p2.id, w.p3.id];
    for (const v of [w.admin, w.boss, w.pm, w.emp, w.out]) {
      const one = new Set<string>();
      for (const id of ids) if (await access.runsProject(v, id)) one.add(id);
      expect([...(await access.runsProjects!(v, ids))].sort(), v.id).toEqual([...one].sort());
      const led = new Set<string>();
      for (const c of [w.c1.id, w.c2.id]) if (await access.leadsCompany(v, c)) led.add(c);
      expect([...(await access.leadsCompanies!(v, [w.c1.id, w.c2.id]))].sort(), v.id).toEqual([...led].sort());
    }
    await prisma.project.update({ where: { id: w.p1.id }, data: { status: 'ARCHIVED' } });
    expect(await access.runsProjects!(w.pm, ids)).toEqual(new Set());
    expect((await access.projectsRun(w.admin, null, 1)).length).toBe(1);
  });

  it('the Calendar’s layers: each person sees their projects’ and companies’ events only', async () => {
    const w = await world();
    await events.create(w.pm, visit(w.p1.id));
    await events.create(w.admin, visit(w.p3.id));
    await events.create(w.boss, audit(w.c1.id));
    await events.create(w.admin, audit(w.c2.id));
    const scopes = async (v: { id: string; roles: string[] }) => (await layers(v, null, '2027-01-01', '2027-01-31')).events.map((e) => e.projectName ?? e.companyName).sort();
    expect(await scopes(w.emp)).toEqual(['Contoso', 'Northwind tower']);
    expect(await scopes(w.out)).toEqual(['Fabrikam', 'Fabrikam yard']);
    expect(await scopes(w.admin)).toEqual(['Contoso', 'Fabrikam', 'Fabrikam yard', 'Northwind tower']);
    // A Manager picking another company sees nothing of it.
    expect((await layers(w.boss, w.c2.id, '2027-01-01', '2027-01-31')).events).toEqual([]);
    expect((await layers(w.emp, null, '2027-01-01', '2027-01-31')).canAddEvents).toBe(false);
    expect((await layers(w.pm, null, '2027-01-01', '2027-01-31')).canAddEvents).toBe(true);
    // A deleted project's events are gone from everyone's Calendar.
    await prisma.project.update({ where: { id: w.p1.id }, data: { deletedAt: new Date() } });
    expect(await scopes(w.emp)).toEqual(['Contoso']);
  });

  it('milestones, project dates and own bookings (none while rooms are off; a meeting’s booking not repeated)', async () => {
    const w = await world();
    const col = await prisma.kanbanColumn.create({ data: { projectId: w.p1.id, name: 'To do', category: 'TODO', position: 0 } });
    await prisma.task.create({ data: { key: 'PCDCI1-1', title: 'Handover', projectId: w.p1.id, columnId: col.id, createdById: w.pm.id, isMilestone: true, dueDate: new Date('2027-01-20T00:00:00Z') } });
    await prisma.task.create({ data: { key: 'PCDCI1-2', title: 'Not a milestone', projectId: w.p1.id, columnId: col.id, createdById: w.pm.id, dueDate: new Date('2027-01-21T00:00:00Z') } });
    const building = await prisma.building.create({ data: { companyId: w.c1.id, name: 'Contoso HQ' } });
    const room = await prisma.room.create({ data: { companyId: w.c1.id, buildingId: building.id, name: 'Room 1', equipment: [] } });
    const book = (organizerId: string, start: string, extra: Record<string, unknown> = {}) =>
      prisma.roomBooking.create({ data: { roomId: room.id, organizerId, createdById: organizerId, startAt: new Date(start), endAt: new Date(Date.parse(start) + 3600_000), ...extra } });
    await book(w.emp.id, '2027-01-12T06:00:00Z', { title: 'Design review' });
    await book(w.emp.id, '2027-01-13T06:00:00Z', { status: 'CANCELLED' });
    await book(w.pm.id, '2027-01-12T08:00:00Z');
    const got = await layers(w.emp, null, '2027-01-01', '2027-01-31');
    expect(got.milestones.map((m) => m.title)).toEqual(['Handover']);
    expect(got.projectDates.map((d) => `${d.kind}:${d.day}`)).toEqual(['start:2027-01-04', 'end:2027-01-29']);
    expect(got.bookings.map((b) => b.title)).toEqual(['Design review']);
    expect((await layers(w.out, null, '2027-01-01', '2027-01-31')).milestones).toEqual([]);
    roomsOn = false;
    try {
      expect((await layers(w.emp, null, '2027-01-01', '2027-01-31')).bookings).toEqual([]);
    } finally {
      roomsOn = true;
    }
  });

  it('the outgoing feed holds the person’s projects’ and companies’ events, never another company’s', async () => {
    const w = await world();
    await events.create(w.pm, visit(w.p1.id));
    await events.create(w.admin, audit(w.c2.id));
    const feed = createPrismaCalendarFeedStore(prisma);
    const from = new Date('2027-01-01T00:00:00Z');
    const to = new Date('2027-02-01T00:00:00Z');
    expect((await feed.importantEvents!(w.emp.id, from, to)).map((e) => e.scopeName)).toEqual(['Northwind tower']);
    expect((await feed.importantEvents!(w.out.id, from, to)).map((e) => e.scopeName)).toEqual(['Fabrikam']);
  });
});

describe('pasted calendar links on the database', () => {
  it('kept per person; events replaced on each read; another person’s never listed; removing a link removes its events', async () => {
    const w = await world();
    const at = new Date('2027-01-10T00:00:00Z');
    const link = await linkStore.add({ userId: w.emp.id, name: 'Personal', color: '#2563eb', urlEnc: 'enc:v1:x', urlHint: 'calendar.example.com/…' });
    const other = await linkStore.add({ userId: w.out.id, name: 'Theirs', color: '#16a34a', urlEnc: 'enc:v1:y', urlHint: 'calendar.example.com/…' });
    const ev = (uid: string, start: string) => ({ uid, title: `Event ${uid}`, location: null, allDay: false, startAt: new Date(start), endAt: new Date(Date.parse(start) + 1800_000) });
    await linkStore.replaceEvents(link.id, [ev('a', '2027-01-12T05:00:00Z'), ev('b', '2027-01-13T05:00:00Z')], at);
    await linkStore.replaceEvents(other.id, [ev('z', '2027-01-12T05:00:00Z')], at);
    expect(await linkStore.count(w.emp.id)).toBe(1);
    expect((await linkStore.get(link.id))).toMatchObject({ status: 'ok', eventCount: 2 });
    const mine = await linkStore.eventsBetween(w.emp.id, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z'));
    expect(mine.map((e) => e.title)).toEqual(['Event a', 'Event b']);
    expect(mine[0]).toMatchObject({ linkName: 'Personal', linkColor: '#2563eb' });
    await linkStore.replaceEvents(link.id, [ev('c', '2027-01-14T05:00:00Z')], at);
    expect((await linkStore.eventsBetween(w.emp.id, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z'))).map((e) => e.title)).toEqual(['Event c']);
    // Review, 18 Dec 2026: one read of a link at a time (a lease), and a failing link waits before the next try.
    const t = new Date('2027-01-10T01:00:00Z');
    expect(await linkStore.claim(link.id, t, new Date(t.getTime() + 120_000))).toBe(true);
    expect(await linkStore.claim(link.id, t, new Date(t.getTime() + 120_000))).toBe(false);
    expect(await linkStore.claim(link.id, new Date(t.getTime() + 121_000), new Date(t.getTime() + 240_000))).toBe(true);
    await linkStore.markFailed(link.id, 'NOT_FOUND', at, { failures: 1, nextTryAt: new Date('2027-01-11T01:00:00Z') });
    expect(await linkStore.get(link.id)).toMatchObject({ status: 'error', problem: 'NOT_FOUND', failures: 1, readingUntil: null });
    expect((await linkStore.due(new Date('2027-01-11T00:00:00Z'), 10, new Date('2027-01-11T00:00:00Z'))).map((l) => l.id)).toEqual([other.id]);
    expect((await linkStore.due(new Date('2027-01-11T02:00:00Z'), 10, new Date('2027-01-11T02:00:00Z'))).map((l) => l.id).sort()).toEqual([link.id, other.id].sort());
    expect(await linkStore.claim(other.id, t, new Date('2027-01-11T03:00:00Z'))).toBe(true);
    expect((await linkStore.due(new Date('2027-01-11T02:00:00Z'), 10, new Date('2027-01-11T02:00:00Z'))).map((l) => l.id)).toEqual([link.id]);
    await linkStore.release(other.id);
    await linkStore.replaceEvents(link.id, [ev('d', '2027-01-15T05:00:00Z')], at);
    expect(await linkStore.get(link.id)).toMatchObject({ status: 'ok', failures: 0, nextTryAt: null, readingUntil: null });
    await linkStore.remove(link.id);
    expect(await prisma.calendarLinkEvent.count({ where: { linkId: link.id } })).toBe(0);
    expect(await prisma.calendarLinkEvent.count({ where: { linkId: other.id } })).toBe(1);
  });
});

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createDoor } from '../../src/modules/rooms/room-door';
import { DOOR_TEMPLATE_KEY, createDoorTemplates } from '../../src/modules/rooms/door-templates';
import { ForbiddenError, NotFoundError, ValidationError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Door screen templates (design 4 Dec 2026): a site default in system_settings and each room's own template
// (rooms.doorTemplate, null = the default); the door's data says which one to draw; changes are audited and the
// room's door screens are told at once.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'DTP');
const changed: string[][] = [];
const audits: Array<{ action: string; entityId: string; oldValue?: unknown; newValue?: unknown }> = [];
const companiesOf = new Map<string, string[] | null>();
const clock = new Date('2027-01-12T05:00:00Z');
const rooms = createRooms({
  prisma,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  onRoomChanged: (ids) => void changed.push(ids),
  audit: async (e) => void audits.push(e),
  now: () => clock,
});
const door = createDoor({ prisma, rooms, pinKey: 'k', appUrl: 'http://localhost', now: () => clock });
const templates = createDoorTemplates({ prisma, audit: async (e) => void audits.push(e), onRoomChanged: (ids) => void changed.push(ids) });

let contoso: Company;
let admin: RoomViewer;
let omar: RoomViewer;

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'DTP' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@dtp.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.projectCompany.deleteMany({ where: { company: { code: { startsWith: 'DTP' } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'DTP' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'DTP' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'DTP' } } });
  await prisma.systemSetting.deleteMany({ where: { key: DOOR_TEMPLATE_KEY } });
  await w.clean();
}
beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  changed.length = 0;
  audits.length = 0;
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `DTPC${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  companiesOf.set(a.id, null).set(o.id, [contoso.id]);
});

async function room(name: string, extra: Record<string, unknown> = {}) {
  const hq = (await prisma.building.findFirst({ where: { companyId: contoso.id } })) ?? (await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' }));
  return rooms.saveRoom(admin, { buildingId: hq.id, name, ...extra });
}

describe('door screen templates (database)', () => {
  it('a new room follows the default (Classic until one is chosen); the door data says the template and the room’s facts', async () => {
    const r = await room('Room 1', { floor: '2', capacity: 6, equipment: ['Display', 'Wi-Fi'], seatingStyle: 'BOARDROOM' });
    expect(r.doorTemplate).toBeNull();
    const s = await door.preview(admin, r.id);
    expect(s.template).toBe('classic');
    expect(s.room).toMatchObject({ floor: '2', capacity: 6, equipment: ['Display', 'Wi-Fi'], seatingStyle: 'BOARDROOM', coverUrl: null, floorPlanUrl: null });
  });

  it('1.34.0: the door data carries the building’s home company — its name and logo (none: null logo)', async () => {
    const r = await room('Room 1');
    expect((await door.preview(admin, r.id)).homeCompany).toEqual({ id: contoso.id, name: contoso.name, logoUrl: null });
    await prisma.company.update({ where: { id: contoso.id }, data: { logoUrl: '/uploads/company-logos/contoso.png' } });
    expect((await door.preview(admin, r.id)).homeCompany).toEqual({ id: contoso.id, name: contoso.name, logoUrl: '/uploads/company-logos/contoso.png' });
  });

  it('Use for all rooms: stored in system_settings, every room’s screen shows it, audited, screens told', async () => {
    const r1 = await room('Room 1');
    const r2 = await room('Room 2');
    changed.length = 0;
    audits.length = 0;
    await templates.setDefault(admin, 'timeline');
    expect((await prisma.systemSetting.findUnique({ where: { key: DOOR_TEMPLATE_KEY } }))?.value).toBe('timeline');
    expect((await door.preview(admin, r1.id)).template).toBe('timeline');
    expect((await door.preview(admin, r2.id)).template).toBe('timeline');
    expect(audits.map((a) => a.action)).toEqual(['door.template.default']);
    expect(changed.flat()).toEqual(expect.arrayContaining([r1.id, r2.id]));
  });

  it('a room’s own template wins over the default; null goes back to it; the overview lists both', async () => {
    const r1 = await room('Room 1');
    const r2 = await room('Room 2');
    await templates.setDefault(admin, 'agenda');
    await templates.setRoom(admin, r1.id, 'photo');
    expect((await door.preview(admin, r1.id)).template).toBe('photo');
    expect((await door.preview(admin, r2.id)).template).toBe('agenda');
    const o = await templates.overview(admin);
    expect(o.default).toBe('agenda');
    expect(o.rooms.filter((x) => [r1.id, r2.id].includes(x.id))).toEqual([
      { id: r1.id, name: 'Room 1', buildingName: 'HQ', doorTemplate: 'photo', effective: 'photo' },
      { id: r2.id, name: 'Room 2', buildingName: 'HQ', doorTemplate: null, effective: 'agenda' },
    ]);
    await templates.setRoom(admin, r1.id, null);
    expect((await door.preview(admin, r1.id)).template).toBe('agenda');
    expect((await rooms.listRooms(admin, {})).find((x) => x.id === r1.id)?.doorTemplate).toBeNull();
  });

  // Owner, 16 Dec 2026: template 13 "Split + Clock + Layout" — stored (fits the column), as default and per room,
  // and the door data carries the seating style and floor plan it draws.
  it('Split + Clock + Layout: chosen for a room or for all; the door data has the room’s seating style and floor plan', async () => {
    const r1 = await room('Room 1');
    await prisma.room.update({ where: { id: r1.id }, data: { seatingStyle: 'U_SHAPE', capacity: 10, floorPlanUrl: '/uploads/plans/r1.png' } });
    await templates.setRoom(admin, r1.id, 'splitlayout');
    const d = await door.preview(admin, r1.id);
    expect(d.template).toBe('splitlayout');
    expect(d.room).toMatchObject({ seatingStyle: 'U_SHAPE', capacity: 10, floorPlanUrl: '/uploads/plans/r1.png' });
    expect((await prisma.room.findUnique({ where: { id: r1.id } }))?.doorTemplate).toBe('splitlayout');
    await templates.setRoom(admin, r1.id, null);
    await templates.setDefault(admin, 'splitlayout');
    expect((await door.preview(admin, r1.id)).template).toBe('splitlayout');
  });

  it('a stored name that isn’t a template (removed later) shows Classic', async () => {
    const r = await room('Room 1');
    await prisma.room.update({ where: { id: r.id }, data: { doorTemplate: 'retired' } });
    expect((await door.preview(admin, r.id)).template).toBe('classic');
    await prisma.systemSetting.create({ data: { key: DOOR_TEMPLATE_KEY, value: 'retired' } });
    expect((await door.preview(admin, r.id)).template).toBe('classic');
  });

  it('the room’s Edit dialog: saving a template stores it, audits the change, keeps it on a save without it', async () => {
    const r = await room('Room 1');
    audits.length = 0;
    const saved = await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1', doorTemplate: 'ribbon' });
    expect(saved.doorTemplate).toBe('ribbon');
    expect(audits).toEqual([expect.objectContaining({ action: 'door.template.room', entityId: r.id, oldValue: { room: 'Room 1', template: 'Default' }, newValue: { room: 'Room 1', template: 'Ribbon' } })]);
    const again = await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1 renamed' });
    expect(again.doorTemplate).toBe('ribbon');
    await expect(rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1', doorTemplate: 'fancy' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('only administrators', async () => {
    const r = await room('Room 1');
    await expect(templates.overview(omar)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(templates.setDefault(omar, 'split')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(templates.setRoom(omar, r.id, 'split')).rejects.toBeInstanceOf(ForbiddenError);
  });

  // Owner request (4 Dec): Manage rooms → "View tablet screen" — exactly what the room's tablet shows now, for an
  // administrator, without a device token, read-only.
  it('View tablet screen: the same door data the paired tablet gets (private hidden), any company’s room, with or without a tablet', async () => {
    const r = await room('Room 1', { doorBookNow: true, doorEndEarly: true });
    await templates.setRoom(admin, r.id, 'split');
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door 1' });
    const { tablet } = await door.pair(code.toLowerCase());
    const mk = (title: string, from: string, to: string, extra: Record<string, unknown> = {}) =>
      prisma.meeting.create({ data: { title, organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: new Date(`2027-01-12T${from}:00Z`), endAt: new Date(`2027-01-12T${to}:00Z`), roomId: r.id, ...extra } });
    const now = await mk('Site review', '04:45', '05:30');
    const secret = await mk('Secret merger', '07:00', '08:00', { roomPrivate: true });
    await rooms.reconcile([now.id, secret.id]);
    const onTablet = await door.status(tablet);
    const viewed = await door.preview(admin, r.id);
    // Several doors per room (Dec 2026): only the paired screen says which screen it is.
    expect(onTablet.screen).toEqual({ name: 'Door 1', count: 1 });
    expect(viewed).toEqual({ ...onTablet, screen: null });
    expect(viewed).toMatchObject({ template: 'split', state: 'BUSY', current: { title: 'Site review' } });
    expect(JSON.stringify(viewed)).not.toContain('Secret merger');
    expect(viewed.today.find((b) => b.private)).toMatchObject({ title: 'Booked', organizerName: null });

    // Another company's room, no tablet paired: still shows what a tablet would.
    const n = Date.now().toString(36).slice(-4).toUpperCase();
    const fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `DTPF${n}` } });
    const b2 = await rooms.saveBuilding(admin, { companyId: fabrikam.id, name: 'Annex', timeZone: 'Asia/Muscat' });
    const other = await rooms.saveRoom(admin, { buildingId: b2.id, name: 'Annex room' });
    expect(await door.preview(admin, other.id)).toMatchObject({ room: { id: other.id, name: 'Annex room' }, state: 'FREE', today: [] });

    await expect(door.preview(omar, r.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(door.preview(admin, 'no-such-room')).rejects.toBeInstanceOf(NotFoundError);
  });
});

// Door clarity (owner, 16 Dec 2026): "Show who booked" — on for every room (names showed before); off: the door's
// data (status, preview, Next 7 days) carries no organizer name. Kept on a save without it; the Edit dialog reads it.
describe('the room’s “Show who booked” switch (database)', () => {
  it('on by default; off leaves the organizer’s name out of every door answer; a save without it keeps it', async () => {
    const r = await room('Room 1');
    expect(r.doorShowOrganizer).toBe(true);
    await rooms.book(admin, { roomId: r.id, startAt: new Date('2027-01-12T04:45:00Z'), endAt: new Date('2027-01-12T06:00:00Z'), title: 'Site review' });
    await rooms.book(admin, { roomId: r.id, startAt: new Date('2027-01-13T04:45:00Z'), endAt: new Date('2027-01-13T06:00:00Z'), title: 'Tomorrow’s walk' });
    const on = await door.preview(admin, r.id);
    expect(on.current).toMatchObject({ title: 'Site review', organizerName: expect.any(String) });
    const name = on.current!.organizerName!;

    const off = await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1', doorShowOrganizer: false });
    expect(off.doorShowOrganizer).toBe(false);
    const hidden = await door.preview(admin, r.id);
    expect(hidden.current).toMatchObject({ title: 'Site review', organizerName: null });
    const week = await door.previewWeek(admin, r.id);
    expect(week.days.flatMap((d) => d.bookings).map((b) => b.title)).toEqual(['Site review', 'Tomorrow’s walk']);
    expect(week.days.flatMap((d) => d.bookings).every((b) => b.organizerName === null)).toBe(true);
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door 1' });
    const { tablet } = await door.pair(code.toLowerCase());
    const onTablet = await door.status(tablet);
    // The names a PIN is taken for (each booking's people, for the buttons) stay; nothing else names the organizer.
    const noPeople = (b: { people: unknown[] } | null) => (b ? { ...b, people: [] } : b);
    expect(JSON.stringify({ ...onTablet, current: noPeople(onTablet.current), next: noPeople(onTablet.next), today: onTablet.today.map(noPeople) })).not.toContain(name);
    expect(onTablet.current).toMatchObject({ title: 'Site review', organizerName: null });

    const kept = await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1 renamed' });
    expect(kept.doorShowOrganizer).toBe(false);
    const back = await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Room 1', doorShowOrganizer: true });
    expect(back.doorShowOrganizer).toBe(true);
    expect((await door.preview(admin, r.id)).current!.organizerName).toBe(name);
  });
});

// Owner, 5 Dec 2026: "If project is selected that show on Room Screen also".
describe('a booking made for a company and project (database)', () => {
  it('the door shows the booking’s project and company; private hides both', async () => {
    const r = await room('Room 1');
    const { p: made } = await w.project(admin.id);
    const p = await prisma.project.update({ where: { id: made.id }, data: { status: 'ACTIVE', mainCompanyId: contoso.id, companies: { create: [{ companyId: contoso.id }] } } });
    await rooms.book(admin, { roomId: r.id, startAt: new Date('2027-01-12T04:45:00Z'), endAt: new Date('2027-01-12T06:00:00Z'), title: 'Site review', companyId: contoso.id, projectId: p.id });
    await rooms.book(admin, { roomId: r.id, startAt: new Date('2027-01-12T07:00:00Z'), endAt: new Date('2027-01-12T08:00:00Z'), title: 'Quiet one', companyId: contoso.id, projectId: p.id, private: true });
    const s = await door.preview(admin, r.id);
    expect(s.current).toMatchObject({ title: 'Site review', project: p.name, company: { id: contoso.id, name: contoso.name } });
    expect(s.today.find((b) => b.private)).toMatchObject({ title: 'Booked', project: null, company: null });
  });
});

// Owner, 5 Dec 2026: View tablet screen's buttons work — as the signed-in administrator, no PIN, kept in the record.
describe('door buttons from the desk preview (database)', () => {
  it('an administrator books now, extends and ends a booking from the preview; each is kept with who did it', async () => {
    const r = await room('Room 1', { doorBookNow: true, doorEndEarly: true, doorExtend: true, doorCheckIn: true, doorIdentify: 'PIN' });
    const booked = await door.previewAct(admin, r.id, { action: 'BOOK_NOW', minutes: 30 });
    expect(booked.message).toMatch(/^Booked until /);
    expect(booked.status).toMatchObject({ state: 'BUSY', current: { organizerName: expect.any(String) } });
    const row = await prisma.roomBooking.findFirstOrThrow({ where: { roomId: r.id } });
    expect(row).toMatchObject({ organizerId: admin.id, atDoor: false, status: 'CHECKED_IN' });
    const ext = await door.previewAct(admin, r.id, { action: 'EXTEND', minutes: 15 });
    expect(ext.message).toMatch(/^Extended until /);
    const ended = await door.previewAct(admin, r.id, { action: 'END_EARLY' });
    expect(ended.status.state).toBe('FREE');
    const log = await prisma.auditLog.findMany({ where: { entityId: row.id }, orderBy: { createdAt: 'asc' } });
    expect(log.map((l) => l.action)).toEqual(['room.booked_now', 'room.extended', 'room.ended_early']);
    expect(log.every((l) => l.userId === admin.id && (l.newValue as { fromDesk?: boolean }).fromDesk === true)).toBe(true);
  });

  it('checks in someone else’s booking from the preview; only administrators', async () => {
    const r = await room('Room 2', { doorCheckIn: true, doorIdentify: 'PIN' });
    companiesOf.set(omar.id, [contoso.id]);
    const b = await rooms.book(omar, { roomId: r.id, startAt: new Date('2027-01-12T05:00:00Z'), endAt: new Date('2027-01-12T06:00:00Z'), title: 'Stand-up' });
    await expect(door.previewAct(omar, r.id, { action: 'CHECK_IN' })).rejects.toBeInstanceOf(ForbiddenError);
    const done = await door.previewAct(admin, r.id, { action: 'CHECK_IN' });
    expect(done.message).toBe('Checked in. Have a good meeting.');
    expect(await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: 'CHECKED_IN' });
  });

  it('a QR room’s buttons work from the preview too; a button the room has off is still refused', async () => {
    const r = await room('Room 3', { doorBookNow: false, doorIdentify: 'QR' });
    await expect(door.previewAct(admin, r.id, { action: 'BOOK_NOW', minutes: 30 })).rejects.toThrow('Book now isn’t turned on for this room.');
  });
});

// Owner, 5 Dec 2026: "from the room screen use can check the next 7 days booking also" — a look-only list of today
// and the next six days, each booking with its time, title, who, company and project; private shows only "Booked".
describe('the door’s Next 7 days list (database)', () => {
  it('today (from now) and the next six days, by the building’s day; private hidden; cancelled and past left out', async () => {
    const r = await room('Room 1');
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door 1' });
    const { tablet } = await door.pair(code.toLowerCase());
    const { p: made } = await w.project(admin.id);
    const p = await prisma.project.update({ where: { id: made.id }, data: { status: 'ACTIVE', mainCompanyId: contoso.id, companies: { create: [{ companyId: contoso.id }] } } });
    const mk = (title: string, from: string, to: string, extra: Record<string, unknown> = {}) =>
      prisma.roomBooking.create({ data: { roomId: r.id, title, organizerId: omar.id, createdById: omar.id, startAt: new Date(from), endAt: new Date(to), ...extra } });
    // The clock: Tue 12 Jan 2027, 09:00 in Muscat (05:00 UTC).
    await mk('Earlier today', '2027-01-12T03:00:00Z', '2027-01-12T04:00:00Z');
    await mk('Site review', '2027-01-12T06:00:00Z', '2027-01-12T07:00:00Z', { companyId: contoso.id, projectId: p.id });
    await mk('Cancelled one', '2027-01-13T06:00:00Z', '2027-01-13T07:00:00Z', { status: 'CANCELLED' });
    await mk('Quiet one', '2027-01-13T08:00:00Z', '2027-01-13T09:00:00Z', { private: true, companyId: contoso.id, projectId: p.id });
    // 11 PM Muscat on Monday 18 Jan = the 7th day; Tuesday 19 Jan is past the list.
    await mk('Late Monday', '2027-01-18T19:00:00Z', '2027-01-18T19:30:00Z');
    await mk('Next Tuesday', '2027-01-19T05:00:00Z', '2027-01-19T06:00:00Z');

    const week = await door.week(tablet);
    expect(week.timeZone).toBe('Asia/Muscat');
    expect(week.days.map((d) => d.day)).toEqual(['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18']);
    const titles = week.days.map((d) => d.bookings.map((b) => b.title));
    expect(titles).toEqual([['Site review'], ['Booked'], [], [], [], [], ['Late Monday']]);
    expect(week.days[0]!.bookings[0]).toMatchObject({ organizerName: expect.stringMatching(/\S/), project: p.name, company: { id: contoso.id } });
    expect(week.days[1]!.bookings[0]).toMatchObject({ private: true, organizerName: null, project: null, company: null, people: [] });
    expect(JSON.stringify(week)).not.toContain('Quiet one');

    // View tablet screen: the same list for an administrator; nobody else.
    expect(await door.previewWeek(admin, r.id)).toEqual(week);
    await expect(door.previewWeek(omar, r.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

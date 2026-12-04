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
    expect(viewed).toEqual(onTablet);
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

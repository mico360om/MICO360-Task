import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import sharp from 'sharp';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createRoomPictures, MAX_ROOM_PHOTOS } from '../../src/modules/rooms/room-pictures';
import { createPrismaFileRowsStore } from '../../src/modules/files/file-access';
import { buildUploadKey, uploadUrlOf, type UploadPlace } from '../../src/modules/files/upload-paths';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.29 room details (owner, 4 Dec 2026): "While adding room can define the room layout also with pictures" —
// a seating style, a floor plan picture and up to 6 photos (the first is the cover), shown to staff.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RPH');

/** A store in memory, saving under the real folder shape. */
const files = new Map<string, { content: Buffer; type: string }>();
const removed: string[] = [];
const storage = {
  async save(file: { filename: string; mimeType: string; content: Buffer }, place: UploadPlace) {
    const key = buildUploadKey({ ...place, ext: '.png' });
    files.set(key, { content: file.content, type: place.type });
    return { storageKey: key, url: uploadUrlOf(key), sizeBytes: file.content.length };
  },
  async remove(key: string) {
    removed.push(key);
    files.delete(key);
  },
};
const shrunk: number[] = [];
const pictures = createRoomPictures({
  prisma,
  storage,
  shrink: async (content) => {
    shrunk.push(content.length);
    return content;
  },
});
const companiesOf = new Map<string, string[] | null>();
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async (userId) => companiesOf.get(userId) ?? [] });
const fileRows = createPrismaFileRowsStore(prisma);

let contoso: Company;
let fabrikam: Company;
let admin: RoomViewer;
let omar: RoomViewer; // Contoso
let lina: RoomViewer; // Fabrikam
let png: Buffer;

const keyOf = (url: string) => decodeURIComponent(url.slice('/uploads/'.length));
const photoFile = (name = 'room.png') => ({ filename: name, mimeType: 'image/png', content: png });

async function clean() {
  await prisma.meeting.deleteMany({ where: { room: { company: { code: { startsWith: 'RPH' } } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RPH' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RPH' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RPH' } } });
}

beforeAll(async () => {
  png = await sharp({ create: { width: 24, height: 16, channels: 3, background: '#2f6fde' } }).png().toBuffer();
  await clean();
  await w.clean();
});
afterAll(async () => {
  await clean();
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clean();
  await w.clean();
  files.clear();
  removed.length = 0;
  shrunk.length = 0;
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RPHC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RPHF${n}` } });
  const [a, o, l] = [await w.user(true), await w.user(), await w.user()];
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  lina = { id: l.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(o.id, [contoso.id]).set(l.id, [fabrikam.id]);
});

async function boardroom() {
  const hq = await rooms.saveBuilding(admin, { companies: [contoso.id], name: 'HQ' });
  return rooms.saveRoom(admin, { buildingId: hq.id, name: 'Boardroom', capacity: 12, seatingStyle: 'BOARDROOM', openFrom: 480, openUntil: 1080, minLength: 15, maxLength: 120, bookAheadDays: 30, openDays: [0, 1, 2, 3, 4] });
}

describe('seating style', () => {
  it('is saved, changed, cleared and kept when left out', async () => {
    const r = await boardroom();
    expect(r.seatingStyle).toBe('BOARDROOM');
    expect((await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom', seatingStyle: 'U_SHAPE' })).seatingStyle).toBe('U_SHAPE');
    expect((await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom' })).seatingStyle).toBe('U_SHAPE');
    // Owner, 4 Dec 2026: the new styles are kept and read back.
    for (const s of ['L_SHAPE_LEFT', 'L_SHAPE_RIGHT', 'TABLE_SOFA'] as const)
      expect((await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom', seatingStyle: s })).seatingStyle).toBe(s);
    expect((await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom', seatingStyle: null })).seatingStyle).toBeNull();
    await expect(rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom', seatingStyle: 'BANQUET' as never })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('photos', () => {
  it('administrators add up to 6 (made smaller, kept in the room pictures folder); the first is the cover', async () => {
    const r = await boardroom();
    const one = await pictures.addPhoto(admin, r.id, photoFile(), 'The long table');
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ alt: 'The long table' });
    expect(keyOf(one[0]!.url)).toMatch(new RegExp(`^${contoso.id}/\\d{4}/\\d{2}/${admin.id}/room-pictures/`));
    expect(shrunk).toHaveLength(1);
    for (let i = 1; i < MAX_ROOM_PHOTOS; i++) await pictures.addPhoto(admin, r.id, photoFile());
    await expect(pictures.addPhoto(admin, r.id, photoFile())).rejects.toThrow('A room can have up to 6 photos. Remove one first.');
    expect(files.size).toBe(MAX_ROOM_PHOTOS);
    const list = (await rooms.listRooms(admin, {})).find((x) => x.id === r.id)!;
    expect(list.photos).toHaveLength(6);
    expect(list.photos[0]!.id).toBe(one[0]!.id);
  });

  it('staff and other kinds of file are refused', async () => {
    const r = await boardroom();
    await expect(pictures.addPhoto(omar, r.id, photoFile())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(pictures.addPhoto(admin, r.id, { filename: 'a.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4') })).rejects.toThrow('Use a PNG, JPG or WebP picture.');
    await expect(pictures.addPhoto(admin, r.id, { filename: 'fake.png', mimeType: 'image/png', content: Buffer.from('not a picture at all') })).rejects.toBeInstanceOf(ValidationError);
    await expect(pictures.addPhoto(admin, 'no-such-room', photoFile())).rejects.toBeInstanceOf(NotFoundError);
    expect(files.size).toBe(0);
  });

  it('reorder and alt text; the list must be exactly the room’s photos', async () => {
    const r = await boardroom();
    await pictures.addPhoto(admin, r.id, photoFile());
    await pictures.addPhoto(admin, r.id, photoFile());
    const three = await pictures.addPhoto(admin, r.id, photoFile());
    const [a, b, c] = three.map((p) => p.id);
    const after = await pictures.arrangePhotos(admin, r.id, [
      { id: c!, alt: 'Screen end' },
      { id: a!, alt: '' },
      { id: b!, alt: null },
    ]);
    expect(after.map((p) => p.id)).toEqual([c, a, b]);
    expect(after.map((p) => p.alt)).toEqual(['Screen end', null, null]);
    await expect(pictures.arrangePhotos(admin, r.id, [{ id: a!, alt: null }])).rejects.toThrow('The photos changed — open the room again.');
    // The cover is the first photo on the staff lists.
    const staff = (await rooms.bookableRooms(omar)).find((x) => x.id === r.id)!;
    expect(staff.coverUrl).toBe(after[0]!.url);
  });

  it('1.28.1 review: a photo removed while the new order is being saved — a plain 409, never a 500', async () => {
    const r = await boardroom();
    await pictures.addPhoto(admin, r.id, photoFile());
    const two = await pictures.addPhoto(admin, r.id, photoFile());
    // Another administrator removes a photo just as this save starts writing.
    let before: (() => Promise<unknown>) | null = () => pictures.removePhoto(admin, r.id, two[1]!.id);
    const racing = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop === '$transaction') {
          return async (...args: unknown[]) => {
            if (before) {
              const f = before;
              before = null;
              await f();
            }
            return (target.$transaction as (...a: unknown[]) => unknown)(...args);
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const racer = createRoomPictures({ prisma: racing, storage });
    const err = await racer.arrangePhotos(admin, r.id, [{ id: two[1]!.id }, { id: two[0]!.id }]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toBe('The photos changed — open the room again.');
    expect((await prisma.roomPhoto.findMany({ where: { roomId: r.id } })).map((p) => p.id)).toEqual([two[0]!.id]);
  });

  it('removing a photo deletes its file; archiving the room keeps them', async () => {
    const r = await boardroom();
    await pictures.addPhoto(admin, r.id, photoFile());
    const two = await pictures.addPhoto(admin, r.id, photoFile());
    const left = await pictures.removePhoto(admin, r.id, two[0]!.id);
    expect(left.map((p) => p.id)).toEqual([two[1]!.id]);
    expect(removed).toEqual([keyOf(two[0]!.url)]);
    await expect(pictures.removePhoto(admin, r.id, two[0]!.id)).rejects.toBeInstanceOf(NotFoundError);
    await rooms.archiveRoom(admin, r.id, true);
    expect(removed).toHaveLength(1);
    expect(await prisma.roomPhoto.count({ where: { roomId: r.id } })).toBe(1);
  });

  it('photos and the floor plan are public pictures, like a project’s picture', async () => {
    const r = await boardroom();
    const [photo] = await pictures.addPhoto(admin, r.id, photoFile());
    const plan = await pictures.setPlan(admin, r.id, photoFile('plan.png'));
    expect(await fileRows.isPublicPicture(photo!.url)).toBe(true);
    expect(await fileRows.isPublicPicture(plan.floorPlanUrl!)).toBe(true);
    await pictures.removePhoto(admin, r.id, photo!.id);
    expect(await fileRows.isPublicPicture(photo!.url)).toBe(false);
  });
});

describe('floor plan', () => {
  it('one picture: a new one replaces (and deletes) the old; Remove clears it', async () => {
    const r = await boardroom();
    const first = await pictures.setPlan(admin, r.id, photoFile('plan.png'));
    expect(first.floorPlanUrl).toMatch(/^\/uploads\/.+\/room-pictures\//);
    const second = await pictures.setPlan(admin, r.id, photoFile('plan2.png'));
    expect(removed).toEqual([keyOf(first.floorPlanUrl!)]);
    expect((await pictures.clearPlan(admin, r.id)).floorPlanUrl).toBeNull();
    expect(removed).toEqual([keyOf(first.floorPlanUrl!), keyOf(second.floorPlanUrl!)]);
    await expect(pictures.setPlan(omar, r.id, photoFile())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('1.28.1 review: two floor plans saved at once — one is kept and the other’s file is deleted (no orphan)', async () => {
    const r = await boardroom();
    const [a, b] = await Promise.all([pictures.setPlan(admin, r.id, photoFile('a.png')), pictures.setPlan(admin, r.id, photoFile('b.png'))]);
    const kept = (await prisma.room.findUnique({ where: { id: r.id } }))!.floorPlanUrl!;
    expect([a.floorPlanUrl, b.floorPlanUrl]).toContain(kept);
    expect([...files.keys()].filter((k) => k.includes('room-pictures'))).toEqual([keyOf(kept)]);
  });
});

describe('what staff see', () => {
  it('room lists carry the cover, the style and the booking rules', async () => {
    const r = await boardroom();
    const [rows] = [await rooms.bookableRooms(omar)];
    expect(rows.find((x) => x.id === r.id)).toMatchObject({
      coverUrl: null,
      seatingStyle: 'BOARDROOM',
      openFrom: 480,
      openUntil: 1080,
      openDays: [0, 1, 2, 3, 4],
      minLength: 15,
      maxLength: 120,
      bookAheadDays: 30,
    });
    const [photo] = await pictures.addPhoto(admin, r.id, photoFile());
    const at = { startAt: new Date('2027-02-09T06:00:00Z'), endAt: new Date('2027-02-09T07:00:00Z') };
    expect((await rooms.availability(omar, at)).find((x) => x.id === r.id)?.coverUrl).toBe(photo!.url);
    expect((await rooms.day(omar, { date: '2027-02-09' })).rooms.find((x) => x.id === r.id)?.coverUrl).toBe(photo!.url);
  });

  it('a room’s details: every photo, the plan, the style, who can book; only for its companies’ staff', async () => {
    const r = await boardroom();
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: 'Boardroom', equipment: ['Screen'], needsApproval: true });
    await pictures.addPhoto(admin, r.id, photoFile(), 'Front');
    await pictures.addPhoto(admin, r.id, photoFile());
    const plan = await pictures.setPlan(admin, r.id, photoFile('plan.png'));
    const d = await rooms.details(omar, r.id);
    expect(d).toMatchObject({
      id: r.id,
      name: 'Boardroom',
      buildingName: 'HQ',
      capacity: 12,
      equipment: ['Screen'],
      seatingStyle: 'BOARDROOM',
      floorPlanUrl: plan.floorPlanUrl,
      needsApproval: true,
      archived: false,
      whoCanBook: `Everyone in ${contoso.name}`,
    });
    expect(d.photos.map((p) => p.alt)).toEqual(['Front', null]);
    expect(d.coverUrl).toBe(d.photos[0]!.url);
    // Lina works in Fabrikam only: not her company's room.
    await expect(rooms.details(lina, r.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.details(omar, 'no-such-room')).rejects.toBeInstanceOf(NotFoundError);
    expect((await rooms.details(admin, r.id)).id).toBe(r.id);
  });

  it('1.28.1 review: someone outside the room’s companies sees its details while invited to (or organizing) a meeting there', async () => {
    const r = await boardroom();
    const cant = 'You can’t see this room’s details.';
    await expect(rooms.details(lina, r.id)).rejects.toThrow(cant);
    expect(await rooms.mayViewRoom(lina, r.id)).toBe(false);
    const times = { startAt: new Date('2027-02-09T06:00:00Z'), endAt: new Date('2027-02-09T07:00:00Z') };
    const m = await prisma.meeting.create({ data: { title: 'Joint review', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', roomId: r.id, ...times } });
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: lina.id } });
    expect((await rooms.details(lina, r.id)).id).toBe(r.id);
    expect(await rooms.mayViewRoom(lina, r.id)).toBe(true);
    // A cancelled or deleted meeting doesn't count.
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    await expect(rooms.details(lina, r.id)).rejects.toThrow(cant);
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'SCHEDULED', deletedAt: new Date() } });
    expect(await rooms.mayViewRoom(lina, r.id)).toBe(false);
    // Organizing one there counts too.
    await prisma.meeting.create({ data: { title: 'Fabrikam visit', organizerId: lina.id, createdById: lina.id, status: 'SCHEDULED', roomId: r.id, ...times } });
    expect((await rooms.details(lina, r.id)).id).toBe(r.id);
    // Staff of its companies and administrators always may.
    expect(await rooms.mayViewRoom(omar, r.id)).toBe(true);
    expect(await rooms.mayViewRoom(admin, r.id)).toBe(true);
  });

  it('who can book, in plain words', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id], name: 'HQ' });
    const r = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1', whoMayBook: 'roles', bookerRoles: ['EMPLOYEE'] });
    expect((await rooms.details(lina, r.id)).whoCanBook).toBe(`Employees in ${contoso.name} and ${fabrikam.name}`);
    await rooms.saveRoom(admin, { id: r.id, buildingId: hq.id, name: 'Room 1', whoMayBook: 'people', bookerIds: [omar.id], limitTo: [fabrikam.id] });
    expect((await rooms.details(lina, r.id)).whoCanBook).toBe(`1 chosen person in ${fabrikam.name}`);
  });

  it('a meeting’s room carries its cover', async () => {
    const r = await boardroom();
    const [photo] = await pictures.addPhoto(admin, r.id, photoFile());
    const m = await prisma.meeting.create({ data: { title: 'Weekly sync', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: new Date('2027-02-09T06:00:00Z'), roomId: r.id } });
    expect((await rooms.meetingRooms([m.id])).get(m.id)?.room?.coverUrl).toBe(photo!.url);
  });
});

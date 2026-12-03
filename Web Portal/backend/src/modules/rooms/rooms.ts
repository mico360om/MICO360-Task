import { Prisma, type PrismaClient, type RoomBookingStatus } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { isValidTimeZone } from '../meetings/meeting-validation';
import { HOLDING, bookingEnd, canBookRoom, overlaps, roomLabel, validateSlot, type Slot } from './room-rules';

/**
 * 1.28 Meeting rooms (stage 1a; design docs/superpowers/specs/2026-12-03-meeting-rooms-design.md): buildings and
 * rooms set up by administrators, which rooms a person may book and whether each is free, room-only bookings,
 * and the one write every booking goes through — inside a transaction that locks the room's row, so two people
 * saving at the same moment can never both hold it.
 */

export interface RoomViewer {
  id: string;
  roles: string[];
}

export interface RoomNotice {
  userId: string;
  title: string;
  body: string;
  meetingId: string | null;
}

export interface RoomDeps {
  prisma: PrismaClient;
  /** The companies a person works in (null: every company). */
  companyIdsOf(userId: string, roles: string[]): Promise<string[] | null>;
  /** The site's time zone (COMPANY_TIMEZONE): a building's when it has none of its own. */
  timeZone: string;
  notify?(n: RoomNotice): Promise<void>;
  /** Of these meetings, the ones the person may open (their titles are shown on the day view). */
  visibleMeetingIds?(userId: string, roles: string[], meetingIds: string[]): Promise<Set<string>>;
  now?(): Date;
}

export interface BuildingInput {
  id?: string;
  companyId: string;
  name: string;
  timeZone?: string | null;
}

export interface RoomInput {
  id?: string;
  companyId: string;
  buildingId: string;
  name: string;
  floor?: string | null;
  capacity?: number | null;
  equipment?: string[];
  colour?: string | null;
  bookable?: boolean;
  defaultLength?: number;
  bufferMinutes?: number;
  sharedWith?: null | 'all' | string[];
}

export interface BuildingRow {
  id: string;
  companyId: string;
  name: string;
  timeZone: string | null;
  roomCount: number;
}

export interface AdminRoom {
  id: string;
  companyId: string;
  buildingId: string;
  name: string;
  floor: string | null;
  capacity: number | null;
  equipment: string[];
  colour: string | null;
  bookable: boolean;
  defaultLength: number;
  bufferMinutes: number;
  sharedWith: null | 'all' | string[];
  archived: boolean;
}

export interface RoomOption {
  id: string;
  name: string;
  label: string;
  buildingId: string;
  buildingName: string;
  floor: string | null;
  capacity: number | null;
  equipment: string[];
  colour: string | null;
  defaultLength: number;
  timeZone: string;
}

export interface RoomAvailability extends RoomOption {
  free: boolean;
  /** "Booked 10:00 AM–11:00 AM" (the clashing booking's time, never its title), or null when free. */
  busyWith: string | null;
}

export interface DayBooking {
  id: string;
  roomId: string;
  meetingId: string | null;
  /** null: not the viewer's to see — shown as "Booked". */
  title: string | null;
  organizerName: string;
  startAt: string;
  endAt: string;
  status: RoomBookingStatus;
  mine: boolean;
}

type Tx = Prisma.TransactionClient;

const ROOM_INCLUDE = { building: { select: { id: true, name: true, timeZone: true } } } as const;
type RoomWithBuilding = Prisma.RoomGetPayload<{ include: typeof ROOM_INCLUDE }>;

const isAdmin = (v: RoomViewer) => v.roles.includes('ADMIN');
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const sharedOf = (v: unknown): null | 'all' | string[] => (v === 'all' ? 'all' : Array.isArray(v) ? textList(v) : null);

/** The place of a meeting whose room was taken by someone else (until its organizer picks another room). */
export const NO_ROOM_PLACE = 'No room booked';

/** A clash: the save that lost (or a time someone else already holds). */
export class RoomTakenError extends ConflictError {
  /** `race`: lost to a save at the same moment; otherwise the time is simply taken already. */
  constructor(label: string, race = true) {
    super(race ? `${label} was just booked by someone else — pick another time or room.` : `${label} is booked at that time — pick another time or room.`, 'ROOM_TAKEN');
  }
}

export interface RoomClash {
  meetingId: string;
  startAt: Date;
  roomLabel: string;
}

export function createRooms(deps: RoomDeps) {
  const { prisma } = deps;
  const now = () => deps.now?.() ?? new Date();

  const tzOf = (room: RoomWithBuilding) => room.building.timeZone || deps.timeZone;
  const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);

  function option(room: RoomWithBuilding): RoomOption {
    return {
      id: room.id,
      name: room.name,
      label: roomLabel(room, room.building),
      buildingId: room.building.id,
      buildingName: room.building.name,
      floor: room.floor,
      capacity: room.capacity,
      equipment: textList(room.equipment),
      colour: room.colour,
      defaultLength: room.defaultLength,
      timeZone: tzOf(room),
    };
  }

  function adminRow(room: Prisma.RoomGetPayload<object>): AdminRoom {
    return {
      id: room.id,
      companyId: room.companyId,
      buildingId: room.buildingId,
      name: room.name,
      floor: room.floor,
      capacity: room.capacity,
      equipment: textList(room.equipment),
      colour: room.colour,
      bookable: room.bookable,
      defaultLength: room.defaultLength,
      bufferMinutes: room.bufferMinutes,
      sharedWith: sharedOf(room.sharedWith),
      archived: !!room.archivedAt,
    };
  }

  function mustBeAdmin(v: RoomViewer) {
    if (!isAdmin(v)) throw new ForbiddenError('Only administrators manage rooms.');
  }

  async function loadRoom(roomId: string, db: Tx | PrismaClient = prisma): Promise<RoomWithBuilding> {
    const room = await db.room.findUnique({ where: { id: roomId }, include: ROOM_INCLUDE });
    if (!room) throw new NotFoundError('That room no longer exists.');
    return room;
  }

  async function mayBook(v: RoomViewer, room: RoomWithBuilding): Promise<boolean> {
    return canBookRoom(room, { roles: v.roles, companyIds: isAdmin(v) ? null : await deps.companyIdsOf(v.id, v.roles) });
  }

  // ── Administrators: buildings and rooms ────────────────────────────────────
  async function listBuildings(v: RoomViewer): Promise<BuildingRow[]> {
    mustBeAdmin(v);
    const rows = await prisma.building.findMany({ orderBy: [{ name: 'asc' }], include: { _count: { select: { rooms: true } } } });
    return rows.map((b) => ({ id: b.id, companyId: b.companyId, name: b.name, timeZone: b.timeZone, roomCount: b._count.rooms }));
  }

  async function saveBuilding(v: RoomViewer, input: BuildingInput): Promise<BuildingRow> {
    mustBeAdmin(v);
    const name = input.name.trim();
    if (!name) throw new ValidationError('Give the building a name.');
    const zone = input.timeZone?.trim() || null;
    if (zone && !isValidTimeZone(zone)) throw new ValidationError('Pick a time zone from the list (for example Asia/Muscat).');
    const data = { companyId: input.companyId, name, timeZone: zone };
    try {
      const b = input.id ? await prisma.building.update({ where: { id: input.id }, data }) : await prisma.building.create({ data });
      return { id: b.id, companyId: b.companyId, name: b.name, timeZone: b.timeZone, roomCount: await prisma.room.count({ where: { buildingId: b.id } }) };
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError('This company already has a building with that name.');
      throw err;
    }
  }

  async function deleteBuilding(v: RoomViewer, id: string): Promise<void> {
    mustBeAdmin(v);
    if (await prisma.room.count({ where: { buildingId: id } })) throw new ConflictError('Move or remove this building’s rooms first.');
    await prisma.building.deleteMany({ where: { id } });
  }

  async function listRooms(v: RoomViewer, q: { includeArchived?: boolean }): Promise<AdminRoom[]> {
    mustBeAdmin(v);
    const rows = await prisma.room.findMany({ where: q.includeArchived ? {} : { archivedAt: null }, orderBy: [{ name: 'asc' }] });
    return rows.map(adminRow);
  }

  async function saveRoom(v: RoomViewer, input: RoomInput): Promise<AdminRoom> {
    mustBeAdmin(v);
    const name = input.name.trim();
    if (!name) throw new ValidationError('Give the room a name.');
    const building = await prisma.building.findUnique({ where: { id: input.buildingId } });
    if (!building) throw new ValidationError('Pick the room’s building.');
    if (building.companyId !== input.companyId) throw new ValidationError('The building belongs to another company.');
    const length = input.defaultLength ?? 60;
    if (!Number.isInteger(length) || length < 5 || length > 24 * 60) throw new ValidationError('The default length must be between 5 minutes and 24 hours.');
    const buffer = input.bufferMinutes ?? 0;
    if (!Number.isInteger(buffer) || buffer < 0 || buffer > 120) throw new ValidationError('The buffer must be between 0 and 120 minutes.');
    if (input.capacity != null && (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 10000)) throw new ValidationError('The capacity must be a whole number of seats.');
    const data = {
      companyId: input.companyId,
      buildingId: input.buildingId,
      name,
      floor: input.floor?.trim() || null,
      capacity: input.capacity ?? null,
      equipment: [...new Set((input.equipment ?? []).map((e) => e.trim()).filter(Boolean))].slice(0, 30),
      colour: input.colour || null,
      bookable: input.bookable ?? true,
      defaultLength: length,
      bufferMinutes: buffer,
      sharedWith: input.sharedWith == null ? Prisma.DbNull : (input.sharedWith as Prisma.InputJsonValue),
    };
    try {
      const room = input.id ? await prisma.room.update({ where: { id: input.id }, data }) : await prisma.room.create({ data });
      return adminRow(room);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError('This building already has a room with that name.');
      throw err;
    }
  }

  async function archiveRoom(v: RoomViewer, id: string, archived: boolean): Promise<AdminRoom> {
    mustBeAdmin(v);
    const room = await prisma.room.update({ where: { id }, data: { archivedAt: archived ? now() : null } }).catch(() => {
      throw new NotFoundError('That room no longer exists.');
    });
    return adminRow(room);
  }

  // ── Staff: rooms, free/busy, the day, my bookings ──────────────────────────
  async function bookableRoomRows(v: RoomViewer): Promise<RoomWithBuilding[]> {
    const rows = await prisma.room.findMany({ where: { archivedAt: null, bookable: true }, include: ROOM_INCLUDE, orderBy: [{ name: 'asc' }] });
    const companyIds = isAdmin(v) ? null : await deps.companyIdsOf(v.id, v.roles);
    return rows.filter((r) => canBookRoom(r, { roles: v.roles, companyIds }));
  }

  async function bookableRooms(v: RoomViewer): Promise<RoomOption[]> {
    return (await bookableRoomRows(v)).map(option);
  }

  /** Holding bookings of these rooms near a time (the widest buffer is 120 minutes). */
  async function holdingNear(db: Tx | PrismaClient, roomIds: string[], slot: Slot, ignore: { meetingId?: string | null; bookingId?: string | null } = {}) {
    const pad = 120 * 60_000;
    return db.roomBooking.findMany({
      where: {
        roomId: { in: roomIds },
        status: { in: [...HOLDING] },
        startAt: { lt: new Date(slot.endAt.getTime() + pad) },
        endAt: { gt: new Date(slot.startAt.getTime() - pad) },
        // NULL-safe: a room-only booking (no meeting) must never drop out ("NOT meetingId = ?" would drop it).
        ...(ignore.meetingId ? { OR: [{ meetingId: null }, { meetingId: { not: ignore.meetingId } }] } : {}),
        ...(ignore.bookingId ? { id: { not: ignore.bookingId } } : {}),
      },
      orderBy: { startAt: 'asc' },
    });
  }

  async function availability(
    v: RoomViewer,
    q: { startAt: Date; endAt: Date; excludeMeetingId?: string | null; excludeBookingId?: string | null },
  ): Promise<RoomAvailability[]> {
    const problem = validateSlot(q.startAt, q.endAt);
    if (problem) throw new ValidationError(problem);
    const rooms = await bookableRoomRows(v);
    const near = await holdingNear(prisma, rooms.map((r) => r.id), q, { meetingId: q.excludeMeetingId, bookingId: q.excludeBookingId });
    return rooms.map((room) => {
      const clash = near.find((b) => b.roomId === room.id && overlaps(b, q, room.bufferMinutes));
      const tz = tzOf(room);
      return { ...option(room), free: !clash, busyWith: clash ? `Booked ${clock(clash.startAt, tz)}–${clock(clash.endAt, tz)}` : null };
    });
  }

  async function dayRows(v: RoomViewer, where: Prisma.RoomBookingWhereInput): Promise<DayBooking[]> {
    const rows = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING] }, ...where },
      include: { meeting: { select: { title: true } }, organizer: { select: { firstName: true, lastName: true } } },
      orderBy: { startAt: 'asc' },
    });
    const meetingIds = rows.map((r) => r.meetingId).filter((id): id is string => !!id);
    const visible = isAdmin(v)
      ? new Set(meetingIds)
      : deps.visibleMeetingIds && meetingIds.length
        ? await deps.visibleMeetingIds(v.id, v.roles, meetingIds)
        : new Set<string>();
    return rows.map((r) => {
      const mine = r.organizerId === v.id || r.createdById === v.id;
      const title = r.meetingId ? r.meeting?.title ?? null : r.title;
      const seen = isAdmin(v) || mine || (!!r.meetingId && visible.has(r.meetingId));
      return {
        id: r.id,
        roomId: r.roomId,
        meetingId: r.meetingId,
        title: seen ? title : null,
        organizerName: `${r.organizer.firstName} ${r.organizer.lastName}`.trim(),
        startAt: r.startAt.toISOString(),
        endAt: r.endAt.toISOString(),
        status: r.status,
        mine,
      };
    });
  }

  /** One day ("YYYY-MM-DD" in each room's own time zone; the site's zone frames the query) for every room. */
  async function day(v: RoomViewer, q: { date: string; buildingId?: string | null }): Promise<{ rooms: RoomOption[]; bookings: DayBooking[] }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new ValidationError('Pick a day.');
    const rooms = (await bookableRoomRows(v)).filter((r) => !q.buildingId || r.buildingId === q.buildingId);
    if (!rooms.length) return { rooms: [], bookings: [] };
    // Wide enough for any time zone (−14 h … +14 h); each booking is then kept only when it falls on that day
    // in its own room's zone.
    const base = Date.parse(`${q.date}T00:00:00Z`);
    const rows = await dayRows(v, { roomId: { in: rooms.map((r) => r.id) }, startAt: { lt: new Date(base + 38 * 3600_000) }, endAt: { gt: new Date(base - 14 * 3600_000) } });
    const tz = new Map(rooms.map((r) => [r.id, tzOf(r)]));
    const dayIn = (iso: string, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const bookings = rows.filter((b) => {
      const zone = tz.get(b.roomId)!;
      return dayIn(b.startAt, zone) <= q.date && dayIn(new Date(Date.parse(b.endAt) - 1).toISOString(), zone) >= q.date;
    });
    return { rooms: rooms.map(option), bookings };
  }

  async function mine(v: RoomViewer): Promise<DayBooking[]> {
    return dayRows(v, { OR: [{ organizerId: v.id }, { createdById: v.id }], endAt: { gt: now() } });
  }

  // ── The one write: hold a room for a time, under the room's lock ───────────
  /**
   * Inside a transaction: lock the room's row, then refuse (RoomTakenError) when another booking holding the
   * room gets in the way of this time (with the room's buffer). The caller writes its booking in the same
   * transaction, so the lock covers the check and the write.
   */
  async function holdSlot(tx: Tx, roomId: string, slot: Slot, ignore: { meetingId?: string | null; bookingId?: string | null } = {}): Promise<RoomWithBuilding> {
    await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
    const room = await loadRoom(roomId, tx);
    const near = await holdingNear(tx, [roomId], slot, ignore);
    if (near.some((b) => overlaps(b, slot, room.bufferMinutes))) throw new RoomTakenError(roomLabel(room, room.building));
    return room;
  }

  async function book(v: RoomViewer, input: { roomId: string; startAt: Date; endAt: Date; title: string }): Promise<DayBooking> {
    const title = input.title.trim();
    if (!title) throw new ValidationError('Give the booking a title.');
    const problem = validateSlot(input.startAt, input.endAt);
    if (problem) throw new ValidationError(problem);
    if (input.endAt.getTime() <= now().getTime()) throw new ValidationError('That time has already passed.');
    const room = await loadRoom(input.roomId);
    if (!(await mayBook(v, room))) throw new ForbiddenError('You can’t book this room.');
    const id = await prisma.$transaction(async (tx) => {
      await holdSlot(tx, input.roomId, input);
      const b = await tx.roomBooking.create({
        data: { roomId: input.roomId, title, organizerId: v.id, createdById: v.id, startAt: input.startAt, endAt: input.endAt, status: 'CONFIRMED' },
      });
      return b.id;
    });
    const [row] = await dayRows(v, { id });
    return row!;
  }

  async function cancelBooking(v: RoomViewer, id: string): Promise<void> {
    const b = await prisma.roomBooking.findUnique({ where: { id } });
    if (!b) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can cancel it.');
    if (b.meetingId) throw new ValidationError('This room is booked for a meeting — change the room in the meeting.');
    await prisma.roomBooking.update({ where: { id }, data: { status: 'CANCELLED' } });
  }

  // ── Meetings: their booking follows them ────────────────────────────────────
  const MEETING_SELECT = {
    id: true,
    title: true,
    roomId: true,
    startAt: true,
    endAt: true,
    status: true,
    deletedAt: true,
    organizerId: true,
    createdById: true,
    roomBooking: true,
  } as const;

  /** Free the meeting's booking (a no-room, cancelled or deleted meeting). */
  async function release(bookingId: string) {
    await prisma.roomBooking.update({ where: { id: bookingId }, data: { status: 'CANCELLED', clashNote: null } });
  }

  /**
   * Bring each meeting's booking in line with the meeting (after every save, and from the daily job): its room
   * and time, held under the room's lock — or CLASH (kept, not holding) when someone else has the room then.
   * Meetings already over are left alone. Organizers are told once (one bell each) about newly clashing dates.
   */
  async function reconcile(meetingIds: string[]): Promise<{ clashes: RoomClash[] }> {
    const clashes: RoomClash[] = [];
    const told = new Map<string, RoomClash[]>();
    const ids = [...new Set(meetingIds)];
    for (let i = 0; i < ids.length; i += 200) {
      const rows = await prisma.meeting.findMany({ where: { id: { in: ids.slice(i, i + 200) } }, select: MEETING_SELECT, orderBy: { startAt: 'asc' } });
      for (const m of rows) {
        const booking = m.roomBooking;
        const gone = !m.roomId || m.status === 'CANCELLED' || !!m.deletedAt;
        if (gone) {
          // A "No room" meeting keeps its notice until a room is picked; cancelled or deleted, it goes.
          const keepNotice = booking?.status === 'CLASH' && !m.deletedAt && m.status !== 'CANCELLED';
          if (booking && booking.status !== 'CANCELLED' && booking.endAt > now() && !keepNotice) await release(booking.id);
          continue;
        }
        const room = await loadRoom(m.roomId!).catch(() => null);
        if (!room) continue;
        const slot = { startAt: m.startAt, endAt: bookingEnd(m.startAt, m.endAt, room.defaultLength) };
        if (slot.endAt <= now()) continue;
        const same = booking && booking.roomId === m.roomId && booking.startAt.getTime() === slot.startAt.getTime() && booking.endAt.getTime() === slot.endAt.getTime();
        if (same && HOLDING.has(booking.status) && booking.organizerId === m.organizerId) continue;
        const keep = booking && same && booking.status === 'CHECKED_IN' ? 'CHECKED_IN' : 'CONFIRMED';
        const base = { roomId: m.roomId!, startAt: slot.startAt, endAt: slot.endAt, organizerId: m.organizerId };
        try {
          await prisma.$transaction(async (tx) => {
            await holdSlot(tx, m.roomId!, slot, { meetingId: m.id });
            await tx.roomBooking.upsert({
              where: { meetingId: m.id },
              create: { ...base, meetingId: m.id, createdById: m.createdById, status: keep, clashNote: null },
              update: { ...base, status: keep, clashNote: null },
            });
          });
        } catch (err) {
          if (!(err instanceof RoomTakenError)) throw err;
          const label = roomLabel(room, room.building);
          const note = `${label} was booked by someone else for this time.`;
          await prisma.roomBooking.upsert({
            where: { meetingId: m.id },
            create: { ...base, meetingId: m.id, createdById: m.createdById, status: 'CLASH', clashNote: note },
            update: { ...base, status: 'CLASH', clashNote: note },
          });
          // Owner, 3 Dec 2026: the meeting no longer names the room as its place (invitations and reminders would
          // send people there) and doesn't wait for it — its organizer picks another room.
          await prisma.meeting.update({ where: { id: m.id }, data: { roomId: null, location: NO_ROOM_PLACE } });
          const clash = { meetingId: m.id, startAt: m.startAt, roomLabel: label };
          clashes.push(clash);
          // Already told about this date (same room and time, still clashing)? Not again.
          if (!(same && booking?.status === 'CLASH')) told.set(m.organizerId, [...(told.get(m.organizerId) ?? []), clash]);
        }
      }
    }
    if (deps.notify) {
      for (const [userId, list] of told) {
        const dates = list.map((c) => `${c.roomLabel}, ${when(c.startAt)}`).join('; ');
        await deps
          .notify({ userId, title: 'Some meetings have no room', body: `The room is taken: ${dates}. Open each meeting to pick another room.`, meetingId: list[0]!.meetingId })
          .catch(() => undefined);
      }
    }
    return { clashes };
  }

  const when = (d: Date) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: deps.timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);

  /**
   * Free every upcoming booking still holding a room for a meeting that no longer wants it — deleted (a series
   * cut short takes its later meetings out of the family without a save of their own), cancelled, or moved to
   * another room / no room. Returns how many were freed.
   */
  async function releaseOrphans(): Promise<number> {
    const rows = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING] }, endAt: { gt: now() }, meetingId: { not: null } },
      select: { id: true, roomId: true, meeting: { select: { deletedAt: true, status: true, roomId: true } } },
    });
    const gone = rows.filter((b) => !b.meeting || !!b.meeting.deletedAt || b.meeting.status === 'CANCELLED' || b.meeting.roomId !== b.roomId);
    for (const b of gone) await release(b.id);
    return gone.length;
  }

  /**
   * Before a meeting is saved with a room at a time: hold the room under its lock (a booking of its own, not yet
   * any meeting's) so a save at the same moment is refused (RoomTakenError) before anything is written. The
   * caller hands it to the meeting once saved (attachHold) — or lets it go if the save failed (dropHold).
   */
  async function holdForMeeting(
    v: RoomViewer,
    roomId: string,
    startAt: Date,
    endAt: Date | null,
    ignore: { meetingId?: string | null; bookingId?: string | null },
  ): Promise<{ bookingId: string; endAt: Date }> {
    // Taken already? Say so plainly; the lock below catches a save at the very same moment.
    await checkMeetingSlot({ id: ignore.meetingId ?? '', roomId }, startAt, endAt, ignore.bookingId);
    const room = await loadRoom(roomId);
    const slot = { startAt, endAt: bookingEnd(startAt, endAt, room.defaultLength) };
    const bookingId = await prisma.$transaction(async (tx) => {
      await holdSlot(tx, roomId, slot, ignore);
      const b = await tx.roomBooking.create({ data: { roomId, organizerId: v.id, createdById: v.id, startAt: slot.startAt, endAt: slot.endAt, status: 'CONFIRMED' } });
      return b.id;
    });
    return { bookingId, endAt: slot.endAt };
  }

  /** The meeting takes the hold over; the booking it had before (another time or room) gives way. */
  async function attachHold(bookingId: string, meetingId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const before = await tx.roomBooking.findUnique({ where: { meetingId } });
      if (before && before.id !== bookingId) await tx.roomBooking.update({ where: { id: before.id }, data: { meetingId: null, status: 'CANCELLED', clashNote: null } });
      await tx.roomBooking.update({ where: { id: bookingId }, data: { meetingId, title: null } });
    });
  }

  /** A hold whose meeting save failed: the room is free again. */
  async function dropHold(bookingId: string): Promise<void> {
    await prisma.roomBooking.updateMany({ where: { id: bookingId, meetingId: null }, data: { status: 'CANCELLED' } });
  }

  /** "Make it a meeting": the booking must be the person's own (or an administrator's to hand on) and still holding. */
  async function checkOwnBooking(v: RoomViewer, bookingId: string): Promise<{ id: string; roomId: string }> {
    const b = await prisma.roomBooking.findUnique({ where: { id: bookingId } });
    if (!b || b.meetingId || !HOLDING.has(b.status)) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can make it a meeting.');
    return { id: b.id, roomId: b.roomId };
  }

  /** Every upcoming meeting in a room (the daily job, after the series are topped up). */
  async function reconcileUpcomingWithRooms(): Promise<void> {
    await releaseOrphans();
    const rows = await prisma.meeting.findMany({
      where: { roomId: { not: null }, deletedAt: null, startAt: { gte: new Date(now().getTime() - 24 * 3600_000) } },
      select: { id: true },
    });
    await reconcile(rows.map((r) => r.id));
  }

  /** A repeating meeting's whole family (its first meeting and every repeat) — after a series change. */
  async function reconcileSeriesOf(meetingId: string): Promise<{ clashes: RoomClash[] }> {
    const m = await prisma.meeting.findUnique({ where: { id: meetingId }, select: { id: true, recurrenceParentId: true } });
    if (!m) return { clashes: [] };
    const root = m.recurrenceParentId ?? m.id;
    const rows = await prisma.meeting.findMany({ where: { OR: [{ id: root }, { recurrenceParentId: root }] }, select: { id: true } });
    return reconcile(rows.map((r) => r.id));
  }

  /** For the meeting pages: each meeting's room (its label) and its booking's state. */
  async function meetingRooms(meetingIds: string[]): Promise<Map<string, { room: { id: string; label: string } | null; roomBooking: { status: RoomBookingStatus; clashNote: string | null } | null }>> {
    const out = new Map<string, { room: { id: string; label: string } | null; roomBooking: { status: RoomBookingStatus; clashNote: string | null } | null }>();
    if (!meetingIds.length) return out;
    const rows = await prisma.meeting.findMany({
      where: { id: { in: meetingIds } },
      select: { id: true, room: { include: ROOM_INCLUDE }, roomBooking: { select: { status: true, clashNote: true, roomId: true } } },
    });
    for (const r of rows) {
      const own = r.room && r.roomBooking && r.roomBooking.roomId === r.room.id;
      const noRoom = !r.room && r.roomBooking?.status === 'CLASH';
      const booking = (own || noRoom) && r.roomBooking ? { status: r.roomBooking.status, clashNote: r.roomBooking.clashNote } : null;
      out.set(r.id, { room: r.room ? { id: r.room.id, label: roomLabel(r.room, r.room.building) } : null, roomBooking: booking });
    }
    return out;
  }

  /** Before a single meeting is saved at a new time: refuse (RoomTakenError) when its room is taken then. */
  async function checkMeetingSlot(meeting: { id: string; roomId: string | null | undefined }, startAt: Date, endAt: Date | null, ignoreBookingId?: string | null): Promise<void> {
    if (!meeting.roomId) return;
    const room = await loadRoom(meeting.roomId);
    const slot = { startAt, endAt: bookingEnd(startAt, endAt, room.defaultLength) };
    const near = await holdingNear(prisma, [room.id], slot, { meetingId: meeting.id, bookingId: ignoreBookingId });
    if (near.some((b) => overlaps(b, slot, room.bufferMinutes))) throw new RoomTakenError(roomLabel(room, room.building), false);
  }

  /**
   * "Make it a meeting": the room booked on its own becomes the new meeting's booking (so the room is held all
   * along; reconcile then lines it up with the meeting). Only the person who booked it (or an administrator).
   */
  async function adoptBooking(v: RoomViewer, bookingId: string, meetingId: string): Promise<void> {
    const b = await prisma.roomBooking.findUnique({ where: { id: bookingId } });
    if (!b || !HOLDING.has(b.status)) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can make it a meeting.');
    if (b.meetingId) throw new ValidationError('This booking is already a meeting’s.');
    await prisma.roomBooking.update({ where: { id: bookingId }, data: { meetingId, title: null } });
  }

  /**
   * A room picked in the meeting form: may this person book it (a room the meeting already has is kept
   * without asking)? Fills the place (the room's label) and an end time (the room's default length).
   */
  async function applyRoomToMeeting(
    v: RoomViewer,
    roomId: string | null,
    startAt: Date,
    endAt: Date | null,
    currentRoomId?: string | null,
  ): Promise<{ roomId: string | null; location?: string; endAt: Date | null }> {
    if (!roomId) return { roomId: null, endAt };
    const room = await loadRoom(roomId);
    if (roomId !== currentRoomId && !(await mayBook(v, room))) throw new ForbiddenError('You can’t book this room.');
    return { roomId, location: roomLabel(room, room.building), endAt: bookingEnd(startAt, endAt, room.defaultLength) };
  }

  return {
    reconcile,
    reconcileSeriesOf,
    meetingRooms,
    reconcileUpcomingWithRooms,
    checkMeetingSlot,
    applyRoomToMeeting,
    adoptBooking,
    releaseOrphans,
    holdForMeeting,
    attachHold,
    dropHold,
    checkOwnBooking,
    listBuildings,
    saveBuilding,
    deleteBuilding,
    listRooms,
    saveRoom,
    archiveRoom,
    bookableRooms,
    availability,
    day,
    mine,
    book,
    cancelBooking,
    // shared with the meeting side (rooms-meetings.ts)
    holdSlot,
    loadRoom,
    mayBook,
    option,
  };
}

export type Rooms = ReturnType<typeof createRooms>;

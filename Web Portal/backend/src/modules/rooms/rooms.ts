import { Prisma, type PrismaClient, type RoomBookingStatus } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { isValidTimeZone } from '../meetings/meeting-validation';
import { PHOTO_ORDER, SEATING_STYLES, type RoomPhoto, type SeatingStyle } from './room-pictures';
import { HOLDING, NO_ROOM_PLACE, beyondBookAhead, bookingEnd, buildingCompanySet, canBookRoom, inUseState, limitProblem, overlaps, roomCompanySet, roomLabel, ruleProblem, validateSlot, type CompanySet, type RoomRules, type Slot } from './room-rules';
import { DOOR_TEMPLATE_WORDS, isDoorTemplate, type DoorTemplate } from './door-templates';
import { isCompanyManagerRoles } from '../auth/company-manager';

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
  /** 1.28 stage 1b: where the notice opens when it isn't a meeting ('room-approvals', 'rooms', 'room-tablets'). */
  entityType?: string | null;
}

export interface RoomDeps {
  prisma: PrismaClient;
  /** The companies a person works in (null: every company). */
  companyIdsOf(userId: string, roles: string[]): Promise<string[] | null>;
  /** The site's time zone (COMPANY_TIMEZONE): a building's when it has none of its own. */
  timeZone: string;
  notify?(n: RoomNotice): Promise<void>;
  /** 1.28 stage 1b: the same notice by email too (approval decisions — like the meeting notices). */
  email?(n: RoomNotice): Promise<void>;
  /** 1.28 stage 1b: these rooms' bookings changed (their door screens are told at once). */
  onRoomChanged?(roomIds: string[]): void;
  /** 1.28 stage 1b: keep a room event in the meeting's History (approved, declined, door actions). */
  history?(entry: { meetingId: string; actorId: string | null; action: string; newValue: unknown }): Promise<void>;
  /** 1.29: keep an administrator's change in the audit log (a building's companies, in plain words). */
  audit?(entry: { userId: string; action: string; entityId: string; oldValue?: unknown; newValue?: unknown }): Promise<void>;
  /** Of these meetings, the ones the person may open (their titles are shown on the day view). */
  visibleMeetingIds?(userId: string, roles: string[], meetingIds: string[]): Promise<Set<string>>;
  /** Owner, 5 Dec 2026: may this person open the project (a booking is made for it)? Left out: only administrators. */
  canViewProject?(userId: string, roles: string[], projectId: string): Promise<boolean>;
  now?(): Date;
}

export interface BuildingInput {
  id?: string;
  /** Its home company (labels, the name's uniqueness): the first of `companies` when left out. */
  companyId?: string;
  /** 1.29: "all" (every company, also ones added later) or the companies' ids; left out = just companyId. */
  companies?: CompanySet;
  name: string;
  timeZone?: string | null;
}

export interface RoomInput extends Partial<RoomSettings> {
  id?: string;
  /** Ignored since 1.29: a room's company is its building's home company. */
  companyId?: string;
  buildingId: string;
  name: string;
  floor?: string | null;
  capacity?: number | null;
  equipment?: string[];
  colour?: string | null;
  bookable?: boolean;
  defaultLength?: number;
  bufferMinutes?: number;
  /** 1.29: only these of the building's companies may book it; null = all of the building's companies. */
  limitTo?: string[] | null;
  /** 1.29 room details: how the seats are set out (null: not set; left out: kept). */
  seatingStyle?: SeatingStyle | null;
  /** Door screen templates (Dec 2026): the room's own template (null: the site default; left out: kept). */
  doorTemplate?: string | null;
}

/** 1.28 stage 1b: a room's booking rules and door settings (Admin › Manage rooms). */
export interface RoomSettings {
  openFrom: number | null;
  openUntil: number | null;
  openDays: number[] | null;
  minLength: number | null;
  maxLength: number | null;
  bookAheadDays: number | null;
  whoMayBook: 'everyone' | 'people' | 'roles';
  bookerIds: string[];
  bookerRoles: string[];
  needsApproval: boolean;
  doorBookNow: boolean;
  doorCheckIn: boolean;
  doorEndEarly: boolean;
  doorExtend: boolean;
  doorIdentify: 'PIN' | 'ANYONE' | 'QR';
  checkInGrace: number;
  privateAllowed: boolean;
  /** Arabic version (Dec 2026): the language its door screens show (a door screen has no signed-in person). */
  doorLanguage: 'en' | 'ar';
  /** Door clarity (owner, 16 Dec 2026): "Show who booked" — the organizer's name on its door screens (default on). */
  doorShowOrganizer: boolean;
}

export interface BuildingRow {
  id: string;
  companyId: string;
  /** 1.29: "all" or the companies' ids (the home company first). */
  companies: CompanySet;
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
  /** 1.29: only these of the building's companies (null: all of them) — and the companies that may book it. */
  limitTo: string[] | null;
  companies: CompanySet;
  archived: boolean;
  /** 1.29 room details: the seating style, the floor plan picture and the photos (the first is the cover). */
  seatingStyle: SeatingStyle | null;
  floorPlanUrl: string | null;
  photos: RoomPhoto[];
  /** Door screen templates (Dec 2026): its own template (null: follows the site default). */
  doorTemplate: DoorTemplate | null;
  /** Owner, 4 Dec 2026: it has bookings (any, ever) or a meeting planned in it — it can be archived, not deleted (Admin › Rooms list only). */
  hasHistory?: boolean;
  /** Owner, 4 Dec 2026: door screens paired to it — unpaired first, then it can be deleted (Admin › Rooms list only). */
  pairedScreens?: number;
}
export type AdminRoomFull = AdminRoom & RoomSettings;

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
  /** 1.28 stage 1b: bookings wait for an administrator; the "Private" tick is offered. */
  needsApproval: boolean;
  privateAllowed: boolean;
  /** 1.29 room details: the first photo (null: none) and the seating style. */
  coverUrl: string | null;
  seatingStyle: SeatingStyle | null;
  /** 1.29: the room's booking rules, for the booking window's hints (the server is the final check). */
  openFrom: number | null;
  openUntil: number | null;
  openDays: number[] | null;
  minLength: number | null;
  maxLength: number | null;
  bookAheadDays: number | null;
  /**
   * Owner, 5 Dec 2026: the companies this person may book the room for — their active companies (administrators:
   * every active company) that the room serves, A–Z. Empty where the list isn't about booking (room details).
   */
  companies: Array<{ id: string; name: string }>;
}

/** Owner, 5 Dec 2026: who a booking is for — a company and, optionally, one of its projects. */
export interface BookingFor {
  /** Left out: a new booking has none; a change keeps the booking's own. null: none. */
  companyId?: string | null;
  projectId?: string | null;
}

/** 1.29 room details (Rooms page, the meeting form and the meeting's page): everything about one room. */
export interface RoomDetails extends RoomOption {
  photos: RoomPhoto[];
  floorPlanUrl: string | null;
  bookable: boolean;
  archived: boolean;
  /** "Everyone in Contoso and Fabrikam", "Employees in Contoso", "2 chosen people in Fabrikam". */
  whoCanBook: string;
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
  /** 1.28 stage 1b: the door shows only "Booked". */
  private: boolean;
  /** Owner, 5 Dec 2026: who it is for (null: not chosen). The project's name only where the title shows. */
  companyId: string | null;
  companyName: string | null;
  projectId: string | null;
  projectName: string | null;
  /** Room AI (16 Dec 2026): how many people it is for (null: not said, or not the viewer's booking). */
  people?: number | null;
}

/** QA 1.28: My bookings — the room's name and time zone come along (it may no longer be one I can book). */
export interface MyBooking extends DayBooking {
  roomLabel: string;
  timeZone: string;
}

/** 1.28 stage 1b: a booking waiting for an administrator (Room approvals). */
export interface PendingBooking {
  id: string;
  roomId: string;
  roomLabel: string;
  meetingId: string | null;
  title: string;
  organizerName: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  /** Part of a repeating meeting. */
  repeating: boolean;
  /** 1.31: the room itself (cover, building, floor, seats, seating, equipment), when it was asked for, the
   * organizer's job title, people invited (null: a plain booking, not a meeting) and the "Private" tick. */
  room: RoomOption;
  requestedAt: string;
  organizerJobTitle: string | null;
  invited: number | null;
  private: boolean;
}

type Tx = Prisma.TransactionClient;

const BUILDING_COMPANIES = { allCompanies: true, companies: { select: { companyId: true } } } as const;
const ROOM_INCLUDE = {
  building: { select: { id: true, name: true, timeZone: true, ...BUILDING_COMPANIES } },
  // 1.29: the cover (the first photo).
  photos: { ...PHOTO_ORDER, take: 1 },
} as const;
const styleOf = (v: string | null): SeatingStyle | null => ((SEATING_STYLES as readonly string[]).includes(v ?? '') ? (v as SeatingStyle) : null);
/** "A", "A and B", "A, B and C". */
const andList = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
type RoomWithBuilding = Prisma.RoomGetPayload<{ include: typeof ROOM_INCLUDE }>;

const isAdmin = (v: RoomViewer) => v.roles.includes('ADMIN');
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const limitOf = (v: unknown): string[] | null => (Array.isArray(v) ? [...new Set(textList(v))] : null);
/** 1.29: the companies whose staff may book a room — its building's, narrowed by its own limit. */
export const companiesOfRoom = (room: { companyLimit: unknown; building: { allCompanies: boolean; companies: Array<{ companyId: string }> } }): CompanySet =>
  roomCompanySet(buildingCompanySet(room.building), room.companyLimit);
/** Home company first, then the rest in a steady order. */
const homeFirst = (home: string, set: CompanySet): CompanySet => (set === 'all' ? 'all' : [...set].sort((a, b) => (a === home ? -1 : b === home ? 1 : a.localeCompare(b))));

/** The place of a meeting whose room was taken by someone else (until its organizer picks another room). */
export { NO_ROOM_PLACE };
/** 1.34.1 (review 7 Dec 2026, row 42): a meeting's hold older than this was left behind (see dropStaleHolds). */
export const STALE_HOLD_MS = 10 * 60_000;
/** Owner, 4 Dec 2026: why a room with a record can't be deleted. */
export const KEEP_THE_RECORD = 'This room has booking history. Archive it instead to keep the record.';
/** Owner, 4 Dec 2026: a room with door screens paired to it isn't deleted (even with no history). */
export const UNPAIR_FIRST = 'This room has door screens paired to it. Unpair them first (Door screens on the room’s card).';
/** Door screens that count as paired to a room: paired and not unpaired since. */
const PAIRED_SCREEN = { revokedAt: null, pairedAt: { not: null } } as const;

/** A clash: the save that lost (or a time someone else already holds). */
export class RoomTakenError extends ConflictError {
  /**
   * `race`: lost to a save at the same moment; otherwise the time is simply taken already. `own` (QA 1.28): the
   * booking in the way is the person's own.
   */
  constructor(label: string, race = true, own = false) {
    super(
      own
        ? 'You already have this room booked at this time.'
        : race
          ? `${label} was just booked by someone else — pick another time or room.`
          : `${label} is booked at that time — pick another time or room.`,
      'ROOM_TAKEN',
    );
  }
}

export interface RoomClash {
  meetingId: string;
  startAt: Date;
  roomLabel: string;
}

/** 1.28 stage 1b: a time the room's own rules don't allow (hours, days, length). */
class RuleBrokenError extends ValidationError {}
/** 1.34.1 (final review, 10 Dec 2026): reconcile only — the room was released and the new time has started. */
class RoomReleasedError extends Error {}

const numbers = (v: unknown): number[] | null => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : null);
const SETTING_DEFAULTS: RoomSettings = {
  openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null,
  whoMayBook: 'everyone', bookerIds: [], bookerRoles: [], needsApproval: false,
  doorBookNow: false, doorCheckIn: false, doorEndEarly: false, doorExtend: false, doorIdentify: 'PIN', checkInGrace: 10, privateAllowed: true, doorLanguage: 'en', doorShowOrganizer: true,
};

export interface MeetingRoomBooking {
  status: RoomBookingStatus;
  clashNote: string | null;
  declineReason: string | null;
  private: boolean;
}

export function createRooms(deps: RoomDeps) {
  const { prisma } = deps;
  const now = () => deps.now?.() ?? new Date();

  const tzOf = (room: { building: { timeZone: string | null } }) => room.building.timeZone || deps.timeZone;
  const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);

  function option(room: RoomWithBuilding, companies: RoomOption['companies'] = []): RoomOption {
    return {
      companies,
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
      needsApproval: room.needsApproval,
      privateAllowed: room.privateAllowed,
      coverUrl: room.photos[0]?.url ?? null,
      seatingStyle: styleOf(room.seatingStyle),
      openFrom: room.openFrom,
      openUntil: room.openUntil,
      openDays: numbers(room.openDays),
      minLength: room.minLength,
      maxLength: room.maxLength,
      bookAheadDays: room.bookAheadDays,
    };
  }

  /** 1.28 stage 1b: the room's rules as room-rules.ts reads them. */
  function rulesOf(room: Prisma.RoomGetPayload<object>): RoomRules {
    return { name: room.name, openFrom: room.openFrom, openUntil: room.openUntil, openDays: room.openDays, minLength: room.minLength, maxLength: room.maxLength, bookAheadDays: room.bookAheadDays };
  }
  /** Refuse (in plain words) a time the room's rules don't allow. */
  function assertRules(room: RoomWithBuilding, slot: Slot, opts: { ignoreMin?: boolean; ignoreAhead?: boolean; ignoreMax?: boolean } = {}): void {
    const problem = ruleProblem(rulesOf(room), slot, { now: now(), timeZone: tzOf(room), ...opts });
    if (problem) throw new RuleBrokenError(problem);
  }
  /** Does a booking by someone with these roles wait for an administrator? (Administrators' never do.) */
  const waitsForApproval = (room: { needsApproval: boolean }, roles: string[]) => room.needsApproval && !roles.includes('ADMIN');
  const changed = (ids: Iterable<string>) => {
    const list = [...new Set(ids)];
    if (list.length) deps.onRoomChanged?.(list);
  };
  const rolesCache = new Map<string, { at: number; roles: string[] }>();
  async function rolesOf(userId: string): Promise<string[]> {
    const hit = rolesCache.get(userId);
    if (hit && Date.now() - hit.at < 60_000) return hit.roles;
    const rows = await prisma.userRole.findMany({ where: { userId }, select: { role: { select: { name: true } } } });
    const roles = rows.map((r) => r.role.name);
    rolesCache.set(userId, { at: Date.now(), roles });
    return roles;
  }
  async function adminIds(): Promise<string[]> {
    const rows = await prisma.user.findMany({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } });
    return rows.map((r) => r.id);
  }
  /** One bell to each administrator: bookings are waiting for them. */
  async function tellAdminsPending(list: Array<{ label: string; startAt: Date; tz: string }>): Promise<void> {
    if (!list.length || !deps.notify) return;
    const dates = list.slice(0, 10).map((p) => `${p.label}, ${whenIn(p.startAt, p.tz)}`).join('; ');
    const more = list.length > 10 ? ` and ${list.length - 10} more` : '';
    const body = `${list.length === 1 ? 'A room booking is' : `${list.length} room bookings are`} waiting for your approval: ${dates}${more}.`;
    for (const userId of await adminIds()) {
      await deps.notify({ userId, title: 'Room bookings waiting for approval', body, meetingId: null, entityType: 'room-approvals' }).catch(() => undefined);
    }
  }

  function adminRow(room: Prisma.RoomGetPayload<object> & { photos?: RoomPhoto[] }, building: { allCompanies: boolean; companies: Array<{ companyId: string }> }): AdminRoomFull {
    return {
      seatingStyle: styleOf(room.seatingStyle),
      floorPlanUrl: room.floorPlanUrl,
      photos: room.photos ?? [],
      doorTemplate: isDoorTemplate(room.doorTemplate) ? room.doorTemplate : null,
      openFrom: room.openFrom,
      openUntil: room.openUntil,
      openDays: numbers(room.openDays),
      minLength: room.minLength,
      maxLength: room.maxLength,
      bookAheadDays: room.bookAheadDays,
      whoMayBook: room.whoMayBook === 'people' || room.whoMayBook === 'roles' ? room.whoMayBook : 'everyone',
      bookerIds: textList(room.bookerIds),
      bookerRoles: textList(room.bookerRoles),
      needsApproval: room.needsApproval,
      doorBookNow: room.doorBookNow,
      doorCheckIn: room.doorCheckIn,
      doorEndEarly: room.doorEndEarly,
      doorExtend: room.doorExtend,
      doorIdentify: room.doorIdentify === 'ANYONE' || room.doorIdentify === 'QR' ? room.doorIdentify : 'PIN',
      checkInGrace: room.checkInGrace,
      privateAllowed: room.privateAllowed,
      doorLanguage: room.doorLanguage === 'ar' ? 'ar' : 'en',
      doorShowOrganizer: room.doorShowOrganizer,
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
      limitTo: limitOf(room.companyLimit),
      companies: companiesOfRoom({ companyLimit: room.companyLimit, building }),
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
    return canBookRoom({ ...room, companies: companiesOfRoom(room) }, { id: v.id, roles: v.roles, companyIds: isAdmin(v) ? null : await deps.companyIdsOf(v.id, v.roles) });
  }

  // ── Administrators: buildings and rooms ────────────────────────────────────
  type BuildingWithCompanies = Prisma.BuildingGetPayload<{ include: { companies: { select: { companyId: true } } } }>;
  const buildingRow = (b: BuildingWithCompanies, roomCount: number): BuildingRow => ({
    id: b.id,
    companyId: b.companyId,
    companies: homeFirst(b.companyId, buildingCompanySet(b)),
    name: b.name,
    timeZone: b.timeZone,
    roomCount,
  });

  async function listBuildings(v: RoomViewer): Promise<BuildingRow[]> {
    mustBeAdmin(v);
    const rows = await prisma.building.findMany({ orderBy: [{ name: 'asc' }], include: { companies: { select: { companyId: true } }, _count: { select: { rooms: true } } } });
    return rows.map((b) => buildingRow(b, b._count.rooms));
  }

  /** "All companies" or the companies' names, for the audit log. */
  async function companyWords(set: CompanySet): Promise<string> {
    if (set === 'all') return 'All companies';
    const rows = await prisma.company.findMany({ where: { id: { in: set } }, select: { id: true, name: true } });
    const names = new Map(rows.map((c) => [c.id, c.name]));
    return set.map((id) => names.get(id) ?? 'A removed company').join(', ');
  }

  /**
   * Add or change a building (1.29: in several companies, or all). Its rooms follow it: a room limited to some of
   * its companies keeps only those still in the building — and follows the building again when none are left.
   */
  async function saveBuilding(v: RoomViewer, input: BuildingInput): Promise<BuildingRow> {
    mustBeAdmin(v);
    const name = input.name.trim();
    if (!name) throw new ValidationError('Give the building a name.');
    const zone = input.timeZone?.trim() || null;
    if (zone && !isValidTimeZone(zone)) throw new ValidationError('Pick a time zone from the list (for example Asia/Muscat).');
    const before = input.id ? await prisma.building.findUnique({ where: { id: input.id }, include: { companies: { select: { companyId: true } } } }) : null;
    if (input.id && !before) throw new NotFoundError('That building no longer exists.');
    // 1.28.1 review: a change without `companies` (an older page sends only companyId, name and time zone) keeps the
    // building's companies — companyId then only picks a new home among them.
    let wanted: CompanySet | undefined =
      input.companies === 'all' ? 'all' : Array.isArray(input.companies) ? [...new Set(input.companies)] : before ? undefined : input.companyId ? [input.companyId] : [];
    if (before && wanted === undefined && input.companyId && input.companyId !== before.companyId) {
      if (before.allCompanies) wanted = 'all';
      else if (!before.companies.some((l) => l.companyId === input.companyId)) throw new ValidationError('That company isn’t one of this building’s companies. Add it to the building first.');
    }
    if (Array.isArray(wanted)) {
      if (!wanted.length) throw new ValidationError('Pick at least one company for the building.');
      if ((await prisma.company.count({ where: { id: { in: wanted } } })) !== wanted.length) throw new ValidationError('One of the companies picked no longer exists.');
    }
    if (input.companyId && !(await prisma.company.count({ where: { id: input.companyId } }))) throw new ValidationError('One of the companies picked no longer exists.');
    // The home company: kept while it is still one of the building's companies, else the first picked.
    const keep = (id: string | undefined) => !!id && (wanted === undefined || wanted === 'all' || wanted.includes(id));
    const home = keep(input.companyId) ? input.companyId! : keep(before?.companyId) ? before!.companyId : Array.isArray(wanted) ? wanted[0]! : (await prisma.company.findFirst({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }))?.id;
    if (!home) throw new ValidationError('Add a company first.');
    const oldSet = before ? buildingCompanySet(before) : null;
    try {
      const saved = await prisma.$transaction(async (tx) => {
        const data = { companyId: home, name, timeZone: zone, ...(wanted !== undefined ? { allCompanies: wanted === 'all' } : {}) };
        const b = before ? await tx.building.update({ where: { id: before.id }, data }) : await tx.building.create({ data });
        if (wanted !== undefined) {
          // "All companies" keeps the home company linked too, so switching back starts from it.
          const links = wanted === 'all' ? [home] : wanted;
          await tx.buildingCompany.deleteMany({ where: { buildingId: b.id, companyId: { notIn: links } } });
          const have = new Set((await tx.buildingCompany.findMany({ where: { buildingId: b.id }, select: { companyId: true } })).map((l) => l.companyId));
          const add = links.filter((id) => !have.has(id));
          if (add.length) await tx.buildingCompany.createMany({ data: add.map((companyId) => ({ buildingId: b.id, companyId })) });
          if (wanted !== 'all') {
            // Rooms follow the building: a limit keeps only the building's companies. 1.28.1 review (owner safety): a
            // room whose limit would lose every company is never opened to the rest silently — the save is refused.
            const limited = await tx.room.findMany({ where: { buildingId: b.id, NOT: { companyLimit: { equals: Prisma.DbNull } } }, select: { id: true, name: true, companyLimit: true }, orderBy: { name: 'asc' } });
            const emptied = limited.filter((r) => {
              const was = limitOf(r.companyLimit) ?? [];
              return was.length > 0 && !was.some((id) => wanted.includes(id));
            });
            if (emptied.length) {
              const ids = [...new Set(emptied.flatMap((r) => limitOf(r.companyLimit) ?? []))];
              const named = new Map((await tx.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
              const cos = andList(ids.map((id) => named.get(id) ?? 'a removed company'));
              const one = emptied.length === 1;
              throw new ConflictError(
                `${andList(emptied.map((r) => r.name))} ${one ? 'is' : 'are'} limited to ${cos} only. Change ${one ? 'that room' : 'those rooms'} first, or keep ${cos} in this building.`,
              );
            }
            for (const r of limited) {
              const was = limitOf(r.companyLimit) ?? [];
              const now = was.filter((id) => wanted.includes(id));
              if (now.length !== was.length) await tx.room.update({ where: { id: r.id }, data: { companyLimit: now.length ? now : Prisma.DbNull } });
            }
          }
        }
        // A room's company is its building's home company.
        await tx.room.updateMany({ where: { buildingId: b.id, companyId: { not: home } }, data: { companyId: home } });
        return tx.building.findUniqueOrThrow({ where: { id: b.id }, include: { companies: { select: { companyId: true } } } });
      });
      const row = buildingRow(saved, await prisma.room.count({ where: { buildingId: saved.id } }));
      const newSet = buildingCompanySet(saved);
      const sameSet = oldSet && (oldSet === 'all' ? newSet === 'all' : newSet !== 'all' && oldSet.length === newSet.length && oldSet.every((id) => newSet.includes(id)));
      if (deps.audit && !sameSet) {
        await deps
          .audit({
            userId: v.id,
            action: before ? 'building.companies' : 'building.create',
            entityId: saved.id,
            ...(oldSet ? { oldValue: { building: before!.name, companies: await companyWords(oldSet) } } : {}),
            newValue: { building: saved.name, companies: await companyWords(homeFirst(home, newSet)) },
          })
          .catch(() => undefined);
      }
      changed((await prisma.room.findMany({ where: { buildingId: saved.id }, select: { id: true } })).map((r) => r.id));
      return row;
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError('There is already a building with that name.');
      throw err;
    }
  }

  async function deleteBuilding(v: RoomViewer, id: string): Promise<void> {
    mustBeAdmin(v);
    if (await prisma.room.count({ where: { buildingId: id } })) throw new ConflictError('Move or remove this building’s rooms first.');
    await prisma.building.deleteMany({ where: { id } });
  }

  async function listRooms(v: RoomViewer, q: { includeArchived?: boolean }): Promise<AdminRoomFull[]> {
    mustBeAdmin(v);
    const rows = await prisma.room.findMany({
      where: q.includeArchived ? {} : { archivedAt: null },
      orderBy: [{ name: 'asc' }],
      include: { building: { select: BUILDING_COMPANIES }, photos: PHOTO_ORDER, _count: { select: { bookings: true, meetings: { where: { deletedAt: null } }, tablets: { where: PAIRED_SCREEN } } } },
    });
    return rows.map((r) => ({ ...adminRow(r, r.building), hasHistory: r._count.bookings + r._count.meetings > 0, pairedScreens: r._count.tablets }));
  }

  async function saveRoom(v: RoomViewer, input: RoomInput): Promise<AdminRoomFull> {
    mustBeAdmin(v);
    const name = input.name.trim();
    if (!name) throw new ValidationError('Give the room a name.');
    const building = await prisma.building.findUnique({ where: { id: input.buildingId }, include: { companies: { select: { companyId: true } } } });
    if (!building) throw new ValidationError('Pick the room’s building.');
    // A field left out keeps its value on a change (a partial save); a new room takes the defaults.
    const creating = !input.id;
    const length = input.defaultLength ?? (creating ? 60 : undefined);
    if (length !== undefined && (!Number.isInteger(length) || length < 5 || length > 24 * 60)) throw new ValidationError('The default length must be between 5 minutes and 24 hours.');
    const buffer = input.bufferMinutes ?? (creating ? 0 : undefined);
    if (buffer !== undefined && (!Number.isInteger(buffer) || buffer < 0 || buffer > 120)) throw new ValidationError('The buffer must be between 0 and 120 minutes.');
    if (input.capacity != null && (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 10000)) throw new ValidationError('The capacity must be a whole number of seats.');
    // 1.29: a room may be limited to some of its building's companies — never to others.
    const limit = Array.isArray(input.limitTo) ? [...new Set(input.limitTo)] : input.limitTo;
    if (Array.isArray(limit)) {
      const problem = limitProblem(buildingCompanySet(building), limit);
      if (problem) throw new ValidationError(problem);
      if ((await prisma.company.count({ where: { id: { in: limit } } })) !== limit.length) throw new ValidationError('One of the companies picked no longer exists.');
    }
    const settings = await settingsData(input);
    if (input.seatingStyle != null && !(SEATING_STYLES as readonly string[]).includes(input.seatingStyle)) throw new ValidationError('Pick a seating style from the list.');
    if (input.doorTemplate != null && !isDoorTemplate(input.doorTemplate)) throw new ValidationError('Pick a door screen template from the list.');
    const before = input.id && input.doorTemplate !== undefined ? await prisma.room.findUnique({ where: { id: input.id }, select: { doorTemplate: true } }) : null;
    const data = {
      doorTemplate: input.doorTemplate === undefined ? undefined : input.doorTemplate,
      seatingStyle: input.seatingStyle === undefined ? (creating ? null : undefined) : input.seatingStyle,
      ...settings,
      companyId: building.companyId,
      buildingId: input.buildingId,
      name,
      floor: input.floor === undefined && !creating ? undefined : input.floor?.trim() || null,
      capacity: input.capacity === undefined && !creating ? undefined : (input.capacity ?? null),
      equipment: input.equipment === undefined && !creating ? undefined : [...new Set((input.equipment ?? []).map((e) => e.trim()).filter(Boolean))].slice(0, 30),
      colour: input.colour === undefined && !creating ? undefined : input.colour || null,
      bookable: input.bookable ?? (creating ? true : undefined),
      defaultLength: length,
      bufferMinutes: buffer,
      companyLimit: limit === undefined ? (creating ? Prisma.DbNull : undefined) : limit === null ? Prisma.DbNull : (limit as Prisma.InputJsonValue),
    };
    try {
      const withPhotos = { photos: PHOTO_ORDER } as const;
      const room = input.id
        ? await prisma.room.update({ where: { id: input.id }, data, include: withPhotos })
        : await prisma.room.create({ data: data as Prisma.RoomUncheckedCreateInput, include: withPhotos }); // creating: every field set above
      if (input.id) changed([room.id]);
      // Door screen templates (Dec 2026): a room's template chosen in its Edit dialog is kept in the audit log too.
      const was = before && isDoorTemplate(before.doorTemplate) ? before.doorTemplate : null;
      const chosen = isDoorTemplate(room.doorTemplate) ? room.doorTemplate : null;
      if (before && was !== chosen && deps.audit) {
        const words = (t: DoorTemplate | null) => (t ? DOOR_TEMPLATE_WORDS[t] : 'Default');
        await deps.audit({ userId: v.id, action: 'door.template.room', entityId: room.id, oldValue: { room: room.name, template: words(was) }, newValue: { room: room.name, template: words(chosen) } }).catch(() => undefined);
      }
      return adminRow(room, building);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError('This building already has a room with that name.');
      throw err;
    }
  }

  /** 1.28 stage 1b: the rules and door settings given (left out = kept as they are; a new room takes the defaults). */
  async function settingsData(input: RoomInput) {
    const minutesOk = (m: number | null | undefined, lo: number, hi: number) => m == null || (Number.isInteger(m) && m >= lo && m <= hi);
    if (!minutesOk(input.openFrom, 0, 1439) || !minutesOk(input.openUntil, 1, 1440)) throw new ValidationError('Pick the hours the room can be booked.');
    if (input.openFrom != null && input.openUntil != null && input.openFrom >= input.openUntil) throw new ValidationError('The room’s hours must end after they start.');
    if (input.openDays != null && (!input.openDays.length || input.openDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) throw new ValidationError('Pick at least one day the room can be booked.');
    if (!minutesOk(input.minLength, 5, 1440) || !minutesOk(input.maxLength, 5, 1440)) throw new ValidationError('Booking lengths must be between 5 minutes and 24 hours.');
    if (input.minLength != null && input.maxLength != null && input.minLength > input.maxLength) throw new ValidationError('The shortest booking can’t be longer than the longest.');
    if (!minutesOk(input.bookAheadDays, 1, 730)) throw new ValidationError('How far ahead must be between 1 and 730 days.');
    if (!minutesOk(input.checkInGrace, 0, 60)) throw new ValidationError('The check-in time must be between 0 and 60 minutes.');
    if (input.whoMayBook === 'people' && !input.bookerIds?.length) throw new ValidationError('Pick the people who may book the room.');
    if (input.whoMayBook === 'roles' && !input.bookerRoles?.length) throw new ValidationError('Pick the roles that may book the room.');
    const people = input.bookerIds ? [...new Set(input.bookerIds)].slice(0, 500) : undefined;
    if (people?.length && (await prisma.user.count({ where: { id: { in: people }, deletedAt: null } })) !== people.length) throw new ValidationError('One of the people picked no longer has an account.');
    const json = (v: unknown[] | null | undefined) => (v === undefined ? undefined : v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
    return {
      openFrom: input.openFrom,
      openUntil: input.openUntil,
      openDays: json(input.openDays === undefined ? undefined : input.openDays ? [...new Set(input.openDays)].sort() : null),
      minLength: input.minLength,
      maxLength: input.maxLength,
      bookAheadDays: input.bookAheadDays,
      whoMayBook: input.whoMayBook,
      bookerIds: json(people),
      bookerRoles: json(input.bookerRoles ? [...new Set(input.bookerRoles)] : undefined),
      needsApproval: input.needsApproval,
      doorBookNow: input.doorBookNow,
      doorCheckIn: input.doorCheckIn,
      doorEndEarly: input.doorEndEarly,
      doorExtend: input.doorExtend,
      doorIdentify: input.doorIdentify,
      checkInGrace: input.checkInGrace,
      privateAllowed: input.privateAllowed,
      doorLanguage: input.doorLanguage,
      doorShowOrganizer: input.doorShowOrganizer,
    };
  }

  async function archiveRoom(v: RoomViewer, id: string, archived: boolean): Promise<AdminRoomFull> {
    mustBeAdmin(v);
    const room = await prisma.room.update({ where: { id }, data: { archivedAt: archived ? now() : null }, include: { building: { select: BUILDING_COMPANIES }, photos: PHOTO_ORDER } }).catch(() => {
      throw new NotFoundError('That room no longer exists.');
    });
    return adminRow(room, room.building);
  }

  /**
   * Owner, 4 Dec 2026 ("a complete room booking record"): a room is deleted only while it has no booking history and
   * no meeting planned in it — otherwise it is archived, so its record stays — and no door screen paired to it (unpair
   * them first). The database refuses too (a booking's room is ON DELETE RESTRICT), so a booking made at the same
   * moment is the same plain answer. Screens never paired or unpaired go with it; its pictures' files are the
   * caller's to delete (returned).
   */
  async function deleteRoom(v: RoomViewer, id: string): Promise<{ pictureUrls: string[] }> {
    mustBeAdmin(v);
    const room = await prisma.room.findUnique({ where: { id }, select: { floorPlanUrl: true, photos: { select: { url: true } } } });
    if (!room) throw new NotFoundError('That room no longer exists.');
    const inUse = (await prisma.roomBooking.count({ where: { roomId: id } })) || (await prisma.meeting.count({ where: { roomId: id, deletedAt: null } }));
    if (inUse) throw new ConflictError(KEEP_THE_RECORD);
    if (await prisma.roomTablet.count({ where: { roomId: id, ...PAIRED_SCREEN } })) throw new ConflictError(UNPAIR_FIRST);
    try {
      await prisma.room.delete({ where: { id } });
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'P2003') throw new ConflictError(KEEP_THE_RECORD);
      if (code === 'P2025') throw new NotFoundError('That room no longer exists.');
      throw err;
    }
    return { pictureUrls: [...room.photos.map((p) => p.url), ...(room.floorPlanUrl ? [room.floorPlanUrl] : [])] };
  }

  // ── Staff: rooms, free/busy, the day, my bookings ──────────────────────────
  async function bookableRoomRows(v: RoomViewer): Promise<RoomWithBuilding[]> {
    const rows = await prisma.room.findMany({ where: { archivedAt: null, bookable: true }, include: ROOM_INCLUDE, orderBy: [{ name: 'asc' }] });
    const companyIds = isAdmin(v) ? null : await deps.companyIdsOf(v.id, v.roles);
    return rows.filter((r) => canBookRoom({ ...r, companies: companiesOfRoom(r) }, { id: v.id, roles: v.roles, companyIds }));
  }

  async function bookableRooms(v: RoomViewer): Promise<RoomOption[]> {
    const rows = await bookableRoomRows(v);
    const choices = await companyChoices(v, rows);
    return rows.map((r) => option(r, choices.get(r.id)));
  }

  /**
   * Owner, 5 Dec 2026: per room, the companies this person may book it for — their active companies
   * (administrators: every active company) that the room serves, A–Z.
   */
  async function companyChoices(v: RoomViewer, rows: RoomWithBuilding[]): Promise<Map<string, RoomOption['companies']>> {
    if (!rows.length) return new Map();
    const mine = isAdmin(v) ? null : await deps.companyIdsOf(v.id, v.roles);
    const active = await prisma.company.findMany({
      where: { status: 'ACTIVE', ...(mine ? { id: { in: mine } } : {}) },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }],
    });
    return new Map(
      rows.map((r) => {
        const set = companiesOfRoom(r);
        return [r.id, active.filter((c) => set === 'all' || set.includes(c.id))];
      }),
    );
  }

  /**
   * Owner, 5 Dec 2026: check who a booking is for. A project must be one the person may open, not archived, and in
   * the company picked (no company picked: the project's main company). The company must be one this person may
   * book the room for (companyChoices). Neither: both empty (the door then shows the organizer's company).
   */
  async function forWhom(v: RoomViewer, room: RoomWithBuilding, input: BookingFor, before?: { roomId: string; companyId: string | null; projectId: string | null }) {
    let companyId = input.companyId === undefined ? (before?.companyId ?? null) : input.companyId || null;
    const projectId = input.projectId === undefined ? (before?.projectId ?? null) : input.projectId || null;
    // A change that keeps the room, company and project asks nothing again.
    if (before && before.roomId === room.id && before.companyId === companyId && before.projectId === projectId) return { companyId, projectId };
    if (projectId) {
      const p = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, status: true, mainCompanyId: true, companies: { where: { company: { status: 'ACTIVE' } }, select: { companyId: true } } },
      });
      const seen = !!p && (isAdmin(v) || ((await deps.canViewProject?.(v.id, v.roles, p.id)) ?? false));
      if (!p || !seen || p.status === 'ARCHIVED' || !p.companies.length) throw new ValidationError('That project isn’t one you can book for.');
      const inProject = (id: string | null) => !!id && p.companies.some((c) => c.companyId === id);
      if (!companyId) companyId = inProject(p.mainCompanyId) ? p.mainCompanyId : p.companies[0]!.companyId;
      else if (!inProject(companyId)) throw new ValidationError('That project isn’t in the company picked.');
    }
    if (companyId) {
      const choices = (await companyChoices(v, [room])).get(room.id) ?? [];
      if (!choices.some((c) => c.id === companyId)) throw new ValidationError('You can’t book this room for that company.');
    }
    return { companyId, projectId };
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
    const choices = await companyChoices(v, rooms);
    return rooms.map((room) => {
      const clash = near.find((b) => b.roomId === room.id && overlaps(b, q, room.bufferMinutes));
      const tz = tzOf(room);
      return { ...option(room, choices.get(room.id)), free: !clash, busyWith: clash ? `Booked ${clock(clash.startAt, tz)}–${clock(clash.endAt, tz)}` : null };
    });
  }

  /** Owner 4 Dec: the day view also keeps bookings that finished early (ended at the door, or freed for no check-in). */
  const FINISHED: RoomBookingStatus[] = ['ENDED_EARLY', 'RELEASED'];
  async function dayRows(v: RoomViewer, where: Prisma.RoomBookingWhereInput, opts: { finished?: boolean } = {}): Promise<DayBooking[]> {
    const rows = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING, ...(opts.finished ? FINISHED : [])] }, ...where },
      include: {
        meeting: { select: { title: true } },
        organizer: { select: { firstName: true, lastName: true } },
        company: { select: { name: true } },
        project: { select: { name: true } },
      },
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
      // Security review (Dec 2026): a private booking's title only for its own people and administrators.
      const seen = isAdmin(v) || mine || (!r.private && !!r.meetingId && visible.has(r.meetingId));
      return {
        id: r.id,
        roomId: r.roomId,
        meetingId: r.meetingId,
        title: seen ? title : null,
        organizerName: `${r.organizer.firstName} ${r.organizer.lastName}`.trim(),
        startAt: r.startAt.toISOString(),
        // A finished booking holds the room only until it was freed; after that the time is free again.
        endAt: (FINISHED.includes(r.status) && r.freedAt && r.freedAt > r.startAt && r.freedAt < r.endAt ? r.freedAt : r.endAt).toISOString(),
        status: r.status,
        mine,
        private: r.private,
        companyId: r.companyId,
        companyName: r.company?.name ?? null,
        projectId: r.projectId,
        projectName: seen ? (r.project?.name ?? null) : null,
        // Room AI (16 Dec 2026): the booking's optional People (its own people only).
        people: mine || isAdmin(v) ? r.peopleCount : null,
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
    const rows = await dayRows(v, { roomId: { in: rooms.map((r) => r.id) }, startAt: { lt: new Date(base + 38 * 3600_000) }, endAt: { gt: new Date(base - 14 * 3600_000) } }, { finished: true });
    const tz = new Map(rooms.map((r) => [r.id, tzOf(r)]));
    const dayIn = (iso: string, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const bookings = rows.filter((b) => {
      const zone = tz.get(b.roomId)!;
      return dayIn(b.startAt, zone) <= q.date && dayIn(new Date(Date.parse(b.endAt) - 1).toISOString(), zone) >= q.date;
    });
    const choices = await companyChoices(v, rooms);
    return { rooms: rooms.map((r) => option(r, choices.get(r.id))), bookings };
  }

  async function mine(v: RoomViewer): Promise<MyBooking[]> {
    const rows = await dayRows(v, { OR: [{ organizerId: v.id }, { createdById: v.id }], endAt: { gt: now() } });
    // QA 1.28: name the room here — the page's list holds only the rooms this person may book now.
    const roomRows = rows.length ? await prisma.room.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.roomId))] } }, include: ROOM_INCLUDE }) : [];
    const byId = new Map(roomRows.map((r) => [r.id, r]));
    return rows.map((b) => {
      const room = byId.get(b.roomId);
      return { ...b, roomLabel: room ? roomLabel(room, room.building) : 'Room', timeZone: room ? tzOf(room) : deps.timeZone };
    });
  }

  /** "Contoso and Fabrikam", or "every company". */
  async function companyNames(set: CompanySet): Promise<string> {
    if (set === 'all') return 'every company';
    const rows = await prisma.company.findMany({ where: { id: { in: set } }, select: { id: true, name: true } });
    const names = new Map(rows.map((c) => [c.id, c.name]));
    return andList(set.map((id) => names.get(id)).filter((n): n is string => !!n));
  }

  /**
   * 1.29 room details: one room with all its photos, the floor plan and who can book it — for administrators,
   * and for staff of the room's companies (a meeting's room may be one they can't book themselves).
   */
  /**
   * Who may see a room's details: administrators, staff of the room's companies, and (1.28.1 review) anyone invited
   * to or organizing a meeting there that isn't cancelled or deleted — e.g. a guest from another company.
   */
  async function viewable(v: RoomViewer, roomId: string, set: CompanySet): Promise<boolean> {
    if (isAdmin(v)) return true;
    const mine = await deps.companyIdsOf(v.id, v.roles);
    if (mine === null || set === 'all' || set.some((id) => mine.includes(id))) return true;
    const meetings = await prisma.meeting.count({
      where: { roomId, deletedAt: null, status: { not: 'CANCELLED' }, OR: [{ organizerId: v.id }, { createdById: v.id }, { attendees: { some: { userId: v.id } } }] },
    });
    return meetings > 0;
  }

  /** For the meeting page's "Room details" link: may this person open the room's details? */
  async function mayViewRoom(v: RoomViewer, roomId: string): Promise<boolean> {
    const room = await prisma.room.findUnique({ where: { id: roomId }, include: ROOM_INCLUDE });
    return !!room && viewable(v, room.id, companiesOfRoom(room));
  }

  async function details(v: RoomViewer, roomId: string): Promise<RoomDetails> {
    const room = await prisma.room.findUnique({ where: { id: roomId }, include: { ...ROOM_INCLUDE, photos: PHOTO_ORDER } });
    if (!room) throw new NotFoundError('That room no longer exists.');
    const set = companiesOfRoom(room);
    if (!(await viewable(v, room.id, set))) throw new ForbiddenError('You can’t see this room’s details.');
    const where = await companyNames(homeFirst(room.companyId, set));
    const roles = textList(room.bookerRoles).map((r) => (r === 'ADMIN' ? 'Administrators' : r === 'EMPLOYEE' ? 'Employees' : r));
    const people = textList(room.bookerIds).length;
    const whoCanBook =
      room.whoMayBook === 'roles' && roles.length
        ? `${andList(roles)} in ${where}`
        : room.whoMayBook === 'people'
          ? `${people} chosen ${people === 1 ? 'person' : 'people'} in ${where}`
          : `Everyone in ${where}`;
    return { ...option(room), photos: room.photos, floorPlanUrl: room.floorPlanUrl, bookable: room.bookable, archived: !!room.archivedAt, whoCanBook };
  }

  // ── The one write: hold a room for a time, under the room's lock ───────────
  /**
   * Inside a transaction: lock the room's row, then refuse (RoomTakenError) when another booking holding the
   * room gets in the way of this time (with the room's buffer). The caller writes its booking in the same
   * transaction, so the lock covers the check and the write.
   */
  async function holdSlot(
    tx: Tx,
    roomId: string,
    slot: Slot,
    ignore: { meetingId?: string | null; bookingId?: string | null } = {},
    byUserId?: string,
  ): Promise<RoomWithBuilding> {
    await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
    const room = await loadRoom(roomId, tx);
    const near = await holdingNear(tx, [roomId], slot, ignore);
    const clashes = near.filter((b) => overlaps(b, slot, room.bufferMinutes));
    if (clashes.length) {
      // QA 1.28: the person's own booking at this very time — say so, not "someone else".
      const own = !!byUserId && clashes.every((b) => b.organizerId === byUserId || b.createdById === byUserId) && clashes.some((b) => overlaps(b, slot, 0));
      throw new RoomTakenError(roomLabel(room, room.building), true, own);
    }
    return room;
  }

  /**
   * 1.34.0 (owner, 6 Dec 2026: the booking report's history): a room-only booking's own steps — booked, changed,
   * approved or declined — kept in the audit log (module 'rooms', entityId = the booking). Best-effort: a booking is
   * never refused because its record couldn't be written. A meeting's booking is in the meeting's History instead.
   */
  async function keepStep(bookingId: string, actorId: string | null, action: string, oldValue: Record<string, unknown> | null, newValue: Record<string, unknown>) {
    await prisma.auditLog
      .create({ data: { userId: actorId, action, module: 'rooms', entityId: bookingId, createdAt: now(), ...(oldValue ? { oldValue: oldValue as Prisma.InputJsonValue } : {}), newValue: newValue as Prisma.InputJsonValue } })
      .catch(() => undefined);
  }
  /** A booking's details in the words the history shows: the room's label, the times, the company and project names. */
  async function stepValues(b: { roomId: string; startAt: Date; endAt: Date; title: string | null; private: boolean; companyId: string | null; projectId: string | null }) {
    const [room, company, project] = await Promise.all([
      loadRoom(b.roomId),
      b.companyId ? prisma.company.findUnique({ where: { id: b.companyId }, select: { name: true } }) : null,
      b.projectId ? prisma.project.findUnique({ where: { id: b.projectId }, select: { name: true } }) : null,
    ]);
    return {
      room: roomLabel(room, room.building),
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      title: b.title,
      private: b.private,
      company: company?.name ?? null,
      project: project?.name ?? null,
    };
  }

  async function book(v: RoomViewer, input: { roomId: string; startAt: Date; endAt: Date; title: string; private?: boolean; people?: number | null } & BookingFor): Promise<DayBooking> {
    const title = input.title.trim();
    if (!title) throw new ValidationError('Give the booking a title.');
    const problem = validateSlot(input.startAt, input.endAt);
    if (problem) throw new ValidationError(problem);
    if (input.endAt.getTime() <= now().getTime()) throw new ValidationError('That time has already passed.');
    const room = await loadRoom(input.roomId);
    if (!(await mayBook(v, room))) throw new ForbiddenError('You can’t book this room.');
    assertRules(room, input);
    const whom = await forWhom(v, room, input);
    const pending = waitsForApproval(room, v.roles);
    const made = await prisma.$transaction(async (tx) => {
      await holdSlot(tx, input.roomId, input, {}, v.id);
      const b = await tx.roomBooking.create({
        data: {
          roomId: input.roomId, title, organizerId: v.id, createdById: v.id, startAt: input.startAt, endAt: input.endAt,
          status: pending ? 'PENDING' : 'CONFIRMED', private: !!input.private && room.privateAllowed, ...whom,
          peopleCount: input.people ?? null, // Room AI (16 Dec 2026): the optional People
          createdAt: now(), // 1.34.1 (row 4): the check-in time counts from it when booked after the start
        },
      });
      return b;
    });
    // Review 1.34.0: the record is best-effort — reading its names must not fail a booking that is already saved.
    await stepValues(made)
      .then((values) => keepStep(made.id, v.id, 'room.booked', null, { ...values, status: made.status }))
      .catch(() => undefined);
    changed([input.roomId]);
    if (pending) await tellAdminsPending([{ label: roomLabel(room, room.building), startAt: input.startAt, tz: tzOf(room) }]);
    const [row] = await dayRows(v, { id: made.id });
    return row!;
  }

  async function cancelBooking(v: RoomViewer, id: string): Promise<void> {
    const b = await prisma.roomBooking.findUnique({ where: { id } });
    if (!b) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can cancel it.');
    if (b.meetingId) throw new ValidationError('This room is booked for a meeting — change the room in the meeting.');
    // 1.34.1 (review 7 Dec 2026, row 33): only a booking still holding the room and not yet over can be cancelled —
    // a finished one (a no-show, one ended early) stays what it was in the record and the reports. Checked again in
    // the write, so a booking that ends or changes state at that moment isn't cancelled after all.
    if (!HOLDING.has(b.status)) throw new NotFoundError('That booking no longer exists.');
    if (b.endAt.getTime() <= now().getTime()) throw new ValidationError('This booking has already ended — it can’t be cancelled.');
    const done = await prisma.roomBooking.updateMany({ where: { id, status: { in: [...HOLDING] }, endAt: { gt: now() } }, data: cancelledBy(v.id) });
    if (!done.count) throw new NotFoundError('That booking no longer exists.');
    changed([b.roomId]);
  }

  /**
   * Owner, 5 Dec 2026: the person who booked (or an administrator) changes a booking's room, time, title or Private
   * — only while it holds the room and hasn't started, and only where the new room is free (checked under the room's
   * lock, like a new booking). A meeting's booking follows its meeting instead. On a room that needs approval, a new
   * room or time needs approval again (owner's answer); a new title or Private keeps the decision.
   */
  async function editBooking(v: RoomViewer, id: string, input: { roomId: string; startAt: Date; endAt: Date; title: string; private?: boolean; people?: number | null } & BookingFor): Promise<DayBooking> {
    const b = await prisma.roomBooking.findUnique({ where: { id } });
    if (!b || !HOLDING.has(b.status)) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can change it.');
    if (b.meetingId) throw new ValidationError('This room is booked for a meeting — change the room in the meeting.');
    if (b.startAt.getTime() <= now().getTime() || b.checkedInAt) throw new ValidationError('This booking has already started — use End now or Extend at the door.');
    const title = input.title.trim();
    if (!title) throw new ValidationError('Give the booking a title.');
    const problem = validateSlot(input.startAt, input.endAt);
    if (problem) throw new ValidationError(problem);
    if (input.startAt.getTime() <= now().getTime()) throw new ValidationError('That time has already passed.');
    const room = await loadRoom(input.roomId);
    const moved = input.roomId !== b.roomId || input.startAt.getTime() !== b.startAt.getTime() || input.endAt.getTime() !== b.endAt.getTime();
    // 1.34.1 (review 7 Dec 2026, row 34): a new time or room is a new booking — the right to book the room (switched
    // off, archived, the person no longer among who may book it) is checked again, not only for another room.
    if (moved && !(await mayBook(v, room))) throw new ForbiddenError('You can’t book this room.');
    if (moved) assertRules(room, input);
    const whom = await forWhom(v, room, input, b);
    // Who the booking is for decides approval (an administrator editing someone's booking doesn't need it).
    const pending = moved ? waitsForApproval(room, v.roles) : b.status === 'PENDING';
    const after = await prisma.$transaction(async (tx) => {
      if (moved) await holdSlot(tx, input.roomId, input, { bookingId: id }, v.id);
      // 1.34.1 (review 7 Dec 2026, row 40): written only while it still holds the room and hasn't started — a cancel
      // (or a check-in) at the same moment wins, and the change doesn't bring the booking back.
      const done = await tx.roomBooking.updateMany({
        where: { id, status: { in: [...HOLDING] }, checkedInAt: null, startAt: { gt: now() } },
        data: {
          roomId: input.roomId, startAt: input.startAt, endAt: input.endAt, title, private: !!input.private && room.privateAllowed, ...whom,
          ...(input.people !== undefined ? { peopleCount: input.people } : {}),
          ...(moved ? { status: pending ? 'PENDING' : 'CONFIRMED', decidedAt: null, decidedById: null, declineReason: null, remindedAt: null } : {}),
        },
      });
      if (!done.count) throw new NotFoundError('That booking no longer exists.');
      return tx.roomBooking.findUniqueOrThrow({ where: { id } });
    });
    // 1.34.0: what changed, old → new (only the parts that did), and whether it went back for approval.
    // Review 1.34.0: best-effort, like the booking's own record — the change is already saved.
    await Promise.all([stepValues(b), stepValues(after)])
      .then(async ([was, now_]) => {
        const diff = (Object.keys(was) as Array<keyof typeof was>).filter((k) => was[k] !== now_[k]);
        if (!diff.length) return;
        const pick = (o: typeof was) => Object.fromEntries(diff.map((k) => [k, o[k]]));
        await keepStep(id, v.id, 'room.changed', pick(was), { ...pick(now_), ...(moved ? { status: after.status } : {}) });
      })
      .catch(() => undefined);
    changed([...new Set([b.roomId, input.roomId])]);
    if (moved && pending) await tellAdminsPending([{ label: roomLabel(room, room.building), startAt: input.startAt, tz: tzOf(room) }]);
    const [row] = await dayRows(v, { id });
    return row!;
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
    roomPrivate: true,
  } as const;

  /**
   * Owner, 4 Dec 2026: a booking becomes CANCELLED with when and by whom (null: the system — a sweep, a hold let go
   * with no one behind it).
   */
  const cancelledBy = (actorId: string | null | undefined) => ({ status: 'CANCELLED' as const, cancelledAt: now(), cancelledById: actorId ?? null });

  /** Free the meeting's booking (a no-room, cancelled or deleted meeting). */
  async function release(bookingId: string, actorId: string | null = null) {
    const b = await prisma.roomBooking.update({ where: { id: bookingId }, data: { ...cancelledBy(actorId), clashNote: null } });
    changed([b.roomId]);
  }

  /**
   * Bring each meeting's booking in line with the meeting (after every save, and from the daily job): its room
   * and time, held under the room's lock — or CLASH (kept, not holding) when someone else has the room then.
   * Meetings already over are left alone. Organizers are told once (one bell each) about newly clashing dates.
   */
  async function reconcile(meetingIds: string[], opts: { actorId?: string | null } = {}): Promise<{ clashes: RoomClash[] }> {
    const clashes: RoomClash[] = [];
    const told = new Map<string, Array<RoomClash & { tz: string }>>();
    const pendingNew: Array<{ label: string; startAt: Date; tz: string }> = [];
    const touched = new Set<string>();
    const ids = [...new Set(meetingIds)];
    for (let i = 0; i < ids.length; i += 200) {
      const rows = await prisma.meeting.findMany({ where: { id: { in: ids.slice(i, i + 200) } }, select: MEETING_SELECT, orderBy: { startAt: 'asc' } });
      for (const m of rows) {
        const booking = m.roomBooking;
        const gone = !m.roomId || m.status === 'CANCELLED' || !!m.deletedAt;
        if (gone) {
          // A "No room" meeting (taken or declined) keeps its notice until a room is picked; cancelled or deleted, it goes.
          const keepNotice = (booking?.status === 'CLASH' || booking?.status === 'DECLINED') && !m.deletedAt && m.status !== 'CANCELLED';
          if (booking && (HOLDING.has(booking.status) || booking.status === 'CLASH') && booking.endAt > now() && !keepNotice) await release(booking.id, opts.actorId);
          continue;
        }
        const room = await loadRoom(m.roomId!).catch(() => null);
        if (!room) continue;
        const slot = { startAt: m.startAt, endAt: bookingEnd(m.startAt, m.endAt, room.defaultLength) };
        if (slot.endAt <= now()) continue;
        const same = booking && booking.roomId === m.roomId && booking.startAt.getTime() === slot.startAt.getTime() && booking.endAt.getTime() === slot.endAt.getTime();
        // Security review (Dec 2026): "private allowed" turned off refuses only NEW private bookings — a booking that
        // is already private in this room stays private (the meeting's own switch still turns it off).
        const isPrivate = m.roomPrivate && (room.privateAllowed || (!!booking?.private && booking.roomId === m.roomId));
        // Freed at the door (no check-in, or ended early): a later save doesn't take the room back.
        if (same && (booking.status === 'RELEASED' || booking.status === 'ENDED_EARLY')) continue;
        if (same && HOLDING.has(booking.status)) {
          if (booking.organizerId !== m.organizerId || booking.private !== isPrivate) {
            await prisma.roomBooking.update({ where: { id: booking.id }, data: { organizerId: m.organizerId, private: isPrivate } });
            touched.add(room.id);
          }
          continue;
        }
        // 1.28 stage 1b (rule 6): a date beyond the room's book-ahead limit is booked when it comes within it.
        if (beyondBookAhead(rulesOf(room), slot.startAt, now())) {
          if (booking && HOLDING.has(booking.status)) await release(booking.id, opts.actorId);
          continue;
        }
        const tz = tzOf(room);
        // 1.34.1 second review (8 Dec 2026, R2-8): a series change of a meeting whose room is in use keeps what its
        // booking had (as a single meeting's change does): checked in stays checked in, approved and started stays
        // approved. Otherwise it starts fresh — no check-in carried to another time.
        const kept = inUseState(booking ?? null, m.roomId!, slot, now());
        const status: RoomBookingStatus = kept?.status ?? (waitsForApproval(room, await rolesOf(m.organizerId)) ? 'PENDING' : 'CONFIRMED');
        const base = { roomId: m.roomId!, startAt: slot.startAt, endAt: slot.endAt, organizerId: m.organizerId, private: isPrivate };
        touched.add(room.id);
        try {
          // 1.34.1 (final review, 10 Dec 2026): as holdForMeeting's ROOM_RELEASED rule — a room released because
          // nobody checked in isn't taken back by a change to a time that has already started (that booking could
          // never be released again). The meeting loses the room for this date, as on a clash; the released
          // booking stays as it was (the reports).
          if (booking?.status === 'RELEASED' && booking.roomId === m.roomId && slot.startAt.getTime() <= now().getTime())
            throw new RoomReleasedError(`${roomLabel(room, room.building)} was released because nobody checked in.`);
          assertRules(room, slot, { ignoreAhead: true });
          await prisma.$transaction(async (tx) => {
            await holdSlot(tx, m.roomId!, slot, { meetingId: m.id });
            await tx.roomBooking.upsert({
              where: { meetingId: m.id },
              create: { ...base, meetingId: m.id, createdById: m.createdById, status, clashNote: null, createdAt: now() },
              update: {
                ...base, status, checkedInAt: kept?.checkedInAt ?? null, clashNote: null, declineReason: null, cancelledAt: null, cancelledById: null,
                // 1.34.1 (final review, 10 Dec 2026): starting fresh, its check-in time counts from now (row 4), as a
                // new booking's — not from when the old one was made.
                ...(kept ? {} : { decidedAt: null, decidedById: null, createdAt: now() }),
              },
            });
          });
          if (status === 'PENDING') pendingNew.push({ label: roomLabel(room, room.building), startAt: slot.startAt, tz });
        } catch (err) {
          if (!(err instanceof RoomTakenError) && !(err instanceof RuleBrokenError) && !(err instanceof RoomReleasedError)) throw err;
          const label = roomLabel(room, room.building);
          const note = err instanceof RuleBrokenError ? err.message : `${label} was booked by someone else for this time.`;
          if (!(err instanceof RoomReleasedError)) {
            await prisma.roomBooking.upsert({
              where: { meetingId: m.id },
              create: { ...base, meetingId: m.id, createdById: m.createdById, status: 'CLASH', clashNote: note },
              update: { ...base, status: 'CLASH', clashNote: note, cancelledAt: null, cancelledById: null },
            });
          }
          // Owner, 3 Dec 2026: the meeting no longer names the room as its place (invitations and reminders would
          // send people there) and doesn't wait for it — its organizer picks another room.
          await prisma.meeting.update({ where: { id: m.id }, data: { roomId: null, location: NO_ROOM_PLACE } });
          const clash = { meetingId: m.id, startAt: m.startAt, roomLabel: label };
          clashes.push(clash);
          // Already told about this date (same room and time, still clashing)? Not again. The organizer who made
          // the save sees the list in the form (stage 1b), so isn't told by bell as well.
          if (!(same && booking?.status === 'CLASH') && m.organizerId !== opts.actorId) told.set(m.organizerId, [...(told.get(m.organizerId) ?? []), { ...clash, tz }]);
        }
      }
    }
    if (deps.notify) {
      for (const [userId, list] of told) {
        const dates = list.map((c) => `${c.roomLabel}, ${whenIn(c.startAt, c.tz)}`).join('; ');
        await deps
          .notify({ userId, title: 'Some meetings have no room', body: `The room is taken: ${dates}. Open each meeting to pick another room.`, meetingId: list[0]!.meetingId })
          .catch(() => undefined);
      }
    }
    await tellAdminsPending(pendingNew);
    changed(touched);
    return { clashes };
  }

  /** "Tue 12 Jan, 10:00 am" in a time zone (the building's). */
  const whenIn = (d: Date, timeZone: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);

  /**
   * Free every upcoming booking still holding a room for a meeting that no longer wants it — deleted (a series
   * cut short takes its later meetings out of the family without a save of their own), cancelled, or moved to
   * another room / no room. Returns how many were freed.
   */
  async function releaseOrphans(opts: { actorId?: string | null } = {}): Promise<number> {
    const rows = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING] }, endAt: { gt: now() }, meetingId: { not: null } },
      select: { id: true, roomId: true, meeting: { select: { deletedAt: true, status: true, roomId: true } } },
    });
    const gone = rows.filter((b) => !b.meeting || !!b.meeting.deletedAt || b.meeting.status === 'CANCELLED' || b.meeting.roomId !== b.roomId);
    for (const b of gone) await release(b.id, opts.actorId ?? null);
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
    opts: { private?: boolean } = {},
  ): Promise<{ bookingId: string | null; endAt: Date; checkedIn?: boolean }> {
    // Taken already? Say so plainly; the lock below catches a save at the very same moment.
    await checkMeetingSlot({ id: ignore.meetingId ?? '', roomId }, startAt, endAt, ignore.bookingId);
    const room = await loadRoom(roomId);
    const slot = { startAt, endAt: bookingEnd(startAt, endAt, room.defaultLength) };
    // 1.34.1 (review 7 Dec 2026, row 36): a meeting already in this room, moved to a date beyond the room's
    // book-ahead limit (a repeat far ahead), is booked when that date comes within the limit — like its series'
    // dates (reconcile) — instead of being refused. No hold now (null); reconcile frees the booking it had.
    if (ignore.meetingId && beyondBookAhead(rulesOf(room), slot.startAt, now())) {
      const current = await prisma.meeting.findUnique({ where: { id: ignore.meetingId }, select: { roomId: true } });
      if (current?.roomId === roomId) {
        assertRules(room, slot, { ignoreAhead: true });
        return { bookingId: null, endAt: slot.endAt };
      }
    }
    // 1.28 stage 1b: the room's hours, days, length and book-ahead; an approval room's booking waits (PENDING, holding).
    assertRules(room, slot);
    const pending = waitsForApproval(room, v.roles);
    // Security review (Dec 2026): a meeting whose booking in this room is private already stays private when moved
    // (only a NEW private booking is refused once the room no longer allows them).
    const wasPrivate =
      !!opts.private && !room.privateAllowed && !!ignore.meetingId
        ? !!(await prisma.roomBooking.findFirst({ where: { meetingId: ignore.meetingId, roomId, private: true }, select: { id: true } }))
        : false;
    const held = await prisma.$transaction(async (tx) => {
      await holdSlot(tx, roomId, slot, ignore);
      // 1.34.1 (review 7 Dec 2026): a meeting changed while its room is in use keeps what its booking had — checked
      // in stays checked in (the sweep would release a fresh booking: "Nobody checked in"), and a booking that was
      // approved and has started doesn't wait for approval again (the sweep would decline it at once).
      // 1.34.1 (final review, 10 Dec 2026): "Make it a meeting" (no meeting yet, ignore.bookingId) reads the room-only
      // booking it comes from the same way — in use, the hold keeps its check-in (and isn't sent for approval again).
      const before = ignore.meetingId
        ? await tx.roomBooking.findUnique({ where: { meetingId: ignore.meetingId } })
        : ignore.bookingId
          ? await tx.roomBooking.findFirst({ where: { id: ignore.bookingId, meetingId: null } })
          : null;
      // Second review (8 Dec 2026): a room released because nobody checked in isn't taken back by changing the
      // meeting to a time that has already started (that booking could never be released again).
      if (before?.status === 'RELEASED' && before.roomId === roomId && slot.startAt.getTime() <= now().getTime())
        throw new ConflictError(`${roomLabel(room, room.building)} was released because nobody checked in. Pick a time that hasn’t started yet, or remove the room from the meeting.`, 'ROOM_RELEASED');
      const kept = inUseState(before, roomId, slot, now());
      const status = kept?.status ?? (pending ? 'PENDING' : 'CONFIRMED');
      const b = await tx.roomBooking.create({
        // createdAt: when it was held, on the service's clock (dropStaleHolds and the check-in time count from it).
        data: { roomId, organizerId: v.id, createdById: v.id, startAt: slot.startAt, endAt: slot.endAt, status, checkedInAt: kept?.checkedInAt ?? null, private: !!opts.private && (room.privateAllowed || wasPrivate), createdAt: now() },
      });
      return { id: b.id, status };
    });
    changed([roomId]);
    if (held.status === 'PENDING') await tellAdminsPending([{ label: roomLabel(room, room.building), startAt: slot.startAt, tz: tzOf(room) }]);
    // 1.34.1 (final review, 10 Dec 2026): checkedIn — the meeting's booking keeps its check-in at the new time (the
    // meeting then stays In progress: meeting-service).
    return { bookingId: held.id, endAt: slot.endAt, checkedIn: held.status === 'CHECKED_IN' };
  }

  /** The meeting takes the hold over; the booking it had before (another time or room) gives way. */
  async function attachHold(bookingId: string, meetingId: string, opts: { actorId?: string | null; fromBookingId?: string | null } = {}): Promise<{ converted: boolean }> {
    let converted = false;
    await prisma.$transaction(async (tx) => {
      const hold = await tx.roomBooking.findUnique({ where: { id: bookingId } });
      // Under the room's lock (as every write holding it): the booking below is read and changed in one step.
      if (hold) await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${hold.roomId} FOR UPDATE`;
      const before = await tx.roomBooking.findUnique({ where: { meetingId }, include: { meeting: { select: { title: true } } } });
      // 1.34.1 (final review, 10 Dec 2026): "Make it a meeting" from a room-only booking whose room is in use (checked
      // in, or approved and started): that booking becomes the meeting's own, in place — its check-in and approval
      // stay, and no "Cancelled" booking is left that was in fact used (as R2-7 for a meeting's change). Otherwise
      // the hold is the meeting's booking and the caller closes the original, as before.
      const from = !before && hold && opts.fromBookingId && opts.fromBookingId !== bookingId ? await tx.roomBooking.findFirst({ where: { id: opts.fromBookingId, meetingId: null } }) : null;
      const fromKept = hold && from && HOLDING.has(from.status) ? inUseState(from, hold.roomId, hold, now()) : null;
      if (hold && from && fromKept) {
        await tx.roomBooking.delete({ where: { id: hold.id } });
        await tx.roomBooking.update({
          where: { id: from.id },
          data: { meetingId, title: null, startAt: hold.startAt, endAt: hold.endAt, private: hold.private, status: fromKept.status, checkedInAt: fromKept.checkedInAt },
        });
        converted = true;
        return hold.roomId;
      }
      // 1.34.1 second review (8 Dec 2026). The meeting's booking is read again here, so a check-in at the door after
      // the hold was made isn't lost (R2-4). And when the room is in use (inUseState: checked in, or approved and
      // started) the meeting keeps its ONE booking (R2-7): that booking takes the new time in place — its check-in
      // and the administrator's approval (decidedAt/decidedById) stay, and the record shows no "Cancelled" booking
      // that was in fact used. The hold, only a placeholder, leaves no row (as dropHold).
      const kept = hold && before && before.id !== bookingId ? inUseState(before, hold.roomId, hold, now()) : null;
      if (hold && before && kept) {
        await tx.roomBooking.delete({ where: { id: hold.id } });
        await tx.roomBooking.update({
          where: { id: before.id },
          data: { startAt: hold.startAt, endAt: hold.endAt, private: hold.private, status: kept.status, checkedInAt: kept.checkedInAt },
        });
        return hold.roomId;
      }
      if (before && before.id !== bookingId) {
        // 1.28 stage 1b: a declined, released or ended-early booking stays what it was (the reports), under the
        // meeting's title; anything else gives way.
        const kept = before.status === 'DECLINED' || before.status === 'RELEASED' || before.status === 'ENDED_EARLY';
        await tx.roomBooking.update({ where: { id: before.id }, data: kept ? { meetingId: null, title: before.meeting?.title?.slice(0, 200) ?? null } : { meetingId: null, ...cancelledBy(opts.actorId), clashNote: null } });
      }
      const held = await tx.roomBooking.update({ where: { id: bookingId }, data: { meetingId, title: null }, select: { roomId: true } });
      return held.roomId;
    }).then((roomId) => {
      // The door screens heard about the hold before it had a meeting (they showed "Booked"): now its title.
      changed([roomId]);
    });
    return { converted };
  }

  /**
   * A hold whose meeting save failed: the room is free again. Owner, 4 Dec 2026: it never became a real booking, so it
   * leaves no row (nor a place in the bookings record or its totals). Nothing points at a booking row (door requests
   * keep a plain id, never a hold's), and one the meeting already took over is the meeting's booking: left alone.
   */
  async function dropHold(bookingId: string): Promise<void> {
    const b = await prisma.roomBooking.findUnique({ where: { id: bookingId }, select: { roomId: true } });
    await prisma.roomBooking.deleteMany({ where: { id: bookingId, meetingId: null } });
    if (b) changed([b.roomId]);
  }

  /**
   * 1.34.1 (review 7 Dec 2026, row 42): holds left behind — the server stopped between holdForMeeting and
   * attachHold/dropHold — would keep the room from the very meeting they were made for (its booking then shows
   * "taken"). A hold is a booking with no meeting, no title and not made at the door (room-only and door bookings
   * always have a title; a meeting's booking has its meeting); a meeting save takes seconds, so one older than
   * STALE_HOLD_MS is let go, leaving no row (as dropHold). Returns how many.
   */
  async function dropStaleHolds(): Promise<number> {
    const rows = await prisma.roomBooking.findMany({
      where: { meetingId: null, title: null, atDoor: false, status: { in: [...HOLDING] }, createdAt: { lt: new Date(now().getTime() - STALE_HOLD_MS) } },
      select: { id: true, roomId: true },
    });
    if (!rows.length) return 0;
    const done = await prisma.roomBooking.deleteMany({ where: { id: { in: rows.map((r) => r.id) }, meetingId: null, title: null } });
    changed([...new Set(rows.map((r) => r.roomId))]);
    return done.count;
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
  async function reconcileSeriesOf(meetingId: string, opts: { actorId?: string | null } = {}): Promise<{ clashes: RoomClash[] }> {
    const m = await prisma.meeting.findUnique({ where: { id: meetingId }, select: { id: true, recurrenceParentId: true } });
    if (!m) return { clashes: [] };
    const root = m.recurrenceParentId ?? m.id;
    const rows = await prisma.meeting.findMany({ where: { OR: [{ id: root }, { recurrenceParentId: root }] }, select: { id: true } });
    return reconcile(rows.map((r) => r.id), opts);
  }

  /** For the meeting pages: each meeting's room (its label) and its booking's state. */
  async function meetingRooms(meetingIds: string[]): Promise<Map<string, { room: { id: string; label: string; privateAllowed: boolean; coverUrl: string | null } | null; roomBooking: MeetingRoomBooking | null }>> {
    const out = new Map<string, { room: { id: string; label: string; privateAllowed: boolean; coverUrl: string | null } | null; roomBooking: MeetingRoomBooking | null }>();
    if (!meetingIds.length) return out;
    const rows = await prisma.meeting.findMany({
      where: { id: { in: meetingIds } },
      select: { id: true, room: { include: ROOM_INCLUDE }, roomBooking: { select: { status: true, clashNote: true, roomId: true, declineReason: true, private: true } } },
    });
    for (const r of rows) {
      const own = r.room && r.roomBooking && r.roomBooking.roomId === r.room.id;
      const noRoom = !r.room && (r.roomBooking?.status === 'CLASH' || r.roomBooking?.status === 'DECLINED');
      const b = r.roomBooking;
      const booking = (own || noRoom) && b ? { status: b.status, clashNote: b.clashNote, declineReason: b.declineReason, private: b.private } : null;
      out.set(r.id, { room: r.room ? { id: r.room.id, label: roomLabel(r.room, r.room.building), privateAllowed: r.room.privateAllowed, coverUrl: r.room.photos[0]?.url ?? null } : null, roomBooking: booking });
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

  // ── 1.28 stage 1b: approvals (administrators) ─────────────────────────────
  /**
   * Manager role (owner, 10 Dec 2026): whose waiting bookings this person decides — administrators every room's, a
   * company Manager the rooms in their companies' buildings (a building for every company counts as theirs too);
   * anyone else is refused.
   */
  async function approvalScope(v: RoomViewer): Promise<Prisma.RoomBookingWhereInput> {
    if (isAdmin(v)) return {};
    if (!isCompanyManagerRoles(v.roles)) throw new ForbiddenError('Only administrators and managers decide room bookings.');
    const mine = (await deps.companyIdsOf(v.id, v.roles)) ?? [];
    return { room: { building: { OR: [{ allCompanies: true }, { companies: { some: { companyId: { in: mine } } } }] } } };
  }

  async function approvals(v: RoomViewer): Promise<PendingBooking[]> {
    const scope = await approvalScope(v);
    const rows = await prisma.roomBooking.findMany({
      where: { status: 'PENDING', endAt: { gt: now() }, ...scope },
      include: {
        room: { include: ROOM_INCLUDE },
        meeting: { select: { title: true, recurrenceRule: true, recurrenceParentId: true, _count: { select: { attendees: true } } } },
        organizer: { select: { firstName: true, lastName: true, jobTitle: true } },
      },
      orderBy: { startAt: 'asc' },
      take: 500,
    });
    return rows.map((b) => ({
      id: b.id,
      roomId: b.roomId,
      roomLabel: roomLabel(b.room, b.room.building),
      meetingId: b.meetingId,
      title: (b.meetingId ? b.meeting?.title : b.title) ?? 'Room booking',
      organizerName: `${b.organizer.firstName} ${b.organizer.lastName}`.trim(),
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      timeZone: tzOf(b.room),
      repeating: !!(b.meeting?.recurrenceRule || b.meeting?.recurrenceParentId),
      room: option(b.room),
      requestedAt: b.createdAt.toISOString(),
      organizerJobTitle: b.organizer.jobTitle?.trim() || null,
      invited: b.meetingId ? (b.meeting?._count.attendees ?? 0) : null,
      private: b.private,
    }));
  }

  /**
   * Approve or decline waiting bookings (declining needs a reason; `deciderId` null: declined by the sweep at the
   * start time). The organizer is told by bell and email — one per decision for all their bookings decided at once.
   * A declined meeting booking leaves the meeting with "No room booked", like a taken room.
   */
  async function settle(ids: string[], decision: 'approve' | 'decline', reason: string | null, deciderId: string | null): Promise<number> {
    const rows = await prisma.roomBooking.findMany({
      where: { id: { in: [...new Set(ids)] }, status: 'PENDING' },
      include: { room: { include: ROOM_INCLUDE }, meeting: { select: { title: true } } },
      orderBy: { startAt: 'asc' },
    });
    const byOrganizer = new Map<string, typeof rows>();
    for (const b of rows) {
      const at = now();
      const done = await prisma.roomBooking.updateMany({
        where: { id: b.id, status: 'PENDING' },
        data: decision === 'approve' ? { status: 'CONFIRMED', decidedAt: at, decidedById: deciderId } : { status: 'DECLINED', decidedAt: at, decidedById: deciderId, declineReason: reason },
      });
      if (!done.count) continue;
      if (decision === 'decline' && b.meetingId) await prisma.meeting.updateMany({ where: { id: b.meetingId, roomId: b.roomId }, data: { roomId: null, location: NO_ROOM_PLACE } });
      const decided = { room: roomLabel(b.room, b.room.building), ...(reason ? { reason } : {}) };
      if (b.meetingId && deps.history) {
        await deps.history({ meetingId: b.meetingId, actorId: deciderId, action: decision === 'approve' ? 'room.approved' : 'room.declined', newValue: decided }).catch(() => undefined);
      } else if (!b.meetingId) await keepStep(b.id, deciderId, decision === 'approve' ? 'room.approved' : 'room.declined', null, decided);
      byOrganizer.set(b.organizerId, [...(byOrganizer.get(b.organizerId) ?? []), b]);
    }
    for (const [userId, list] of byOrganizer) {
      const dates = list.map((b) => `${roomLabel(b.room, b.room.building)}, ${whenIn(b.startAt, tzOf(b.room))}${b.meetingId && b.meeting ? ` (${b.meeting.title})` : b.title ? ` (${b.title})` : ''}`).join('; ');
      const notice: RoomNotice =
        decision === 'approve'
          ? { userId, title: list.length === 1 ? 'Room booking approved' : 'Room bookings approved', body: `Approved: ${dates}.`, meetingId: list[0]!.meetingId, entityType: list[0]!.meetingId ? 'meeting' : 'rooms' }
          : { userId, title: list.length === 1 ? 'Room booking declined' : 'Room bookings declined', body: `Declined: ${dates}. Reason: ${reason}`, meetingId: list[0]!.meetingId, entityType: list[0]!.meetingId ? 'meeting' : 'rooms' };
      await deps.notify?.(notice).catch(() => undefined);
      await deps.email?.(notice).catch(() => undefined);
    }
    changed(rows.map((b) => b.roomId));
    return [...byOrganizer.values()].reduce((n, l) => n + l.length, 0);
  }

  async function decide(v: RoomViewer, input: { ids: string[]; decision: 'approve' | 'decline'; reason?: string | null }): Promise<{ decided: number }> {
    const scope = await approvalScope(v);
    const reason = input.reason?.trim() || null;
    if (input.decision === 'decline' && (!reason || reason.length < 3)) throw new ValidationError('Say why the booking is declined.');
    if (!input.ids.length) throw new ValidationError('Pick the bookings to decide.');
    // Manager role: a company Manager decides only their companies' rooms — any other booking named is refused (403).
    const ids = [...new Set(input.ids)];
    if (!isAdmin(v)) {
      const theirs = await prisma.roomBooking.count({ where: { id: { in: ids }, ...scope } });
      if (theirs !== (await prisma.roomBooking.count({ where: { id: { in: ids } } }))) throw new ForbiddenError('You can only decide bookings for rooms in your companies.');
    }
    return { decided: await settle(ids, input.decision, reason ? reason.slice(0, 300) : null, v.id) };
  }

  return {
    approvals,
    decide,
    settle,
    rulesOf,
    assertRules,
    waitsForApproval,
    changed,
    tzOf,
    whenIn,
    adminIds,
    rolesOf,
    mayViewRoom,
    release,
    reconcile,
    reconcileSeriesOf,
    meetingRooms,
    reconcileUpcomingWithRooms,
    checkMeetingSlot,
    applyRoomToMeeting,
    adoptBooking,
    releaseOrphans,
    dropStaleHolds,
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
    deleteRoom,
    bookableRooms,
    details,
    availability,
    day,
    mine,
    book,
    cancelBooking,
    editBooking,
    // shared with the meeting side (rooms-meetings.ts)
    holdSlot,
    loadRoom,
    mayBook,
    option,
  };
}

export type Rooms = ReturnType<typeof createRooms>;

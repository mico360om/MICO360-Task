import type { Prisma, PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { todayKey, shiftDayKey } from '../../lib/due-date';
import { isCompanyManagerRoles, COMPANY_MANAGER_ROLE } from '../auth/company-manager';
import { HOLDING, roomLabel, ruleProblem, wallTime, type RoomRules } from './room-rules';
import { cleanCriteria, matchRooms, parseRoomRequest, smallerRoom, wantsSmaller, type CriteriaInput, type FindRoom, type RoomCriteria, type RoomMatch } from './room-find';
import { noShowRates, repeatSeries, riskOf, seriesKeyOf, type PastBooking } from './room-no-shows';
import { checkSentences, factsText, monthNumbers, numbersHash, templateSentences, type InsightLang, type InsightNumbers, type InsightRoom, type InsightRow } from './room-insights';
import type { RoomNotice, RoomOption, RoomViewer, Rooms } from './rooms';

/**
 * Room AI (owner, 16 Dec 2026; docs/superpowers/specs/2026-12-16-room-ai-design.md): find a room by typing, the
 * right-size hint, no-show warnings and room usage insights. The AI only reads a request and writes sentences; which
 * rooms are free and allowed, and every number, is worked out here with the rooms' own rules.
 */

/** The slice of the AI feature service Room AI uses. */
export interface RoomAiModel {
  ready(): Promise<boolean>;
  readRoomRequest(input: { text: string; today?: string; buildings: string[] }, requester?: { userId: string; roles?: string[] }, opts?: { wait?: number }): Promise<Record<string, unknown>>;
  writeRoomInsights(facts: string, requester?: { userId: string; roles?: string[] }, opts?: { background?: boolean; wait?: number; lang?: InsightLang }): Promise<string[]>;
}

/** A rooms notice that may open one booking (entityId: the booking, with entityType 'room-check'). */
export interface RoomAiNotice extends RoomNotice {
  entityId?: string | null;
}

export interface RoomAiDeps {
  prisma: PrismaClient;
  rooms: Rooms;
  /** The site's time zone (today, the weekly list, the month). */
  timeZone: string;
  companyIdsOf(userId: string, roles: string[]): Promise<string[] | null>;
  ai?: RoomAiModel;
  notify?(n: RoomAiNotice): Promise<void>;
  email?(n: RoomAiNotice): Promise<void>;
  history?(entry: { meetingId: string; actorId: string | null; action: string; newValue: unknown }): Promise<void>;
  logger?: { error(message: string, meta?: Record<string, unknown>): void; warn?(message: string, meta?: Record<string, unknown>): void };
  now?(): Date;
}

/** System Settings key: the monthly insights email (off by default). */
export const INSIGHTS_EMAIL_KEY = 'rooms.insightsEmail';
/** How long the page waits for the AI to read a request (the simple reading is already shown). */
export const FIND_AI_WAIT_MS = 60_000;
/** A reminder goes this long before the start (and not later than 10 minutes before). */
export const REMIND_WITHIN_MS = 60 * 60_000;
export const REMIND_LAST_MS = 10 * 60_000;

export interface FoundRoom extends RoomMatch {
  room: RoomOption;
}
export interface FindResult {
  criteria: RoomCriteria;
  matches: FoundRoom[];
  source: 'simple' | 'ai' | 'edited';
  /** A plain note (the AI was slow, off…), in the reader's language; null: nothing to say. */
  note: string | null;
  aiAvailable: boolean;
}

const WORDS = {
  en: {
    aiSlow: 'The AI didn’t answer in time, so this is the simple reading. Check the details below.',
    aiFailed: 'The AI couldn’t read that, so this is the simple reading. Check the details below.',
    aiLimit: 'You’ve used your AI requests for now, so this is the simple reading.',
    insightsChecked: 'The AI’s summary used figures that aren’t in the data, so the standard summary is shown.',
    insightsFailed: 'The AI couldn’t write the summary just now, so the standard summary is shown. Try again later.',
  },
  ar: {
    aiSlow: 'لم يُجب الذكاء الاصطناعي في الوقت المناسب، لذا هذه هي القراءة البسيطة. راجع التفاصيل أدناه.',
    aiFailed: 'لم يتمكن الذكاء الاصطناعي من قراءة الطلب، لذا هذه هي القراءة البسيطة. راجع التفاصيل أدناه.',
    aiLimit: 'استخدمت طلبات الذكاء الاصطناعي المتاحة لك حاليًا، لذا هذه هي القراءة البسيطة.',
    insightsChecked: 'استخدم ملخص الذكاء الاصطناعي أرقامًا غير موجودة في البيانات، لذا يُعرض الملخص القياسي.',
    insightsFailed: 'تعذّر على الذكاء الاصطناعي كتابة الملخص الآن، لذا يُعرض الملخص القياسي. حاول لاحقًا.',
  },
} as const;

const isAdmin = (v: RoomViewer) => v.roles.includes('ADMIN');
const numbers = (v: unknown): number[] | null => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : null);
const isTimeout = (err: unknown) => /time|abort/i.test((err as { name?: string })?.name ?? '') || /timed out|took too long|timeout/i.test(String((err as Error)?.message ?? ''));
const isLimit = (err: unknown) => (err as { statusCode?: number; status?: number })?.statusCode === 429 || (err as { code?: string })?.code === 'AI_LIMIT' || /limit/i.test(String((err as Error)?.message ?? ''));

export function createRoomAi(deps: RoomAiDeps) {
  const { prisma, rooms } = deps;
  const now = () => deps.now?.() ?? new Date();

  async function langOf(userId: string): Promise<InsightLang> {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } }).catch(() => null);
    return u?.locale === 'ar' ? 'ar' : 'en';
  }
  async function aiReady(): Promise<boolean> {
    return deps.ai ? await deps.ai.ready().catch(() => false) : false;
  }

  // ── 8. Find a room by typing ──────────────────────────────────────────────
  async function findRooms(options: RoomOption[]): Promise<FindRoom[]> {
    const extra = options.length ? await prisma.room.findMany({ where: { id: { in: options.map((r) => r.id) } }, select: { id: true, bufferMinutes: true } }) : [];
    const buffer = new Map(extra.map((r) => [r.id, r.bufferMinutes]));
    return options.map((r) => ({
      id: r.id,
      name: r.name,
      buildingId: r.buildingId,
      capacity: r.capacity,
      equipment: r.equipment,
      seatingStyle: r.seatingStyle,
      timeZone: r.timeZone,
      bufferMinutes: buffer.get(r.id) ?? 0,
      needsApproval: r.needsApproval,
      rules: rulesOfOption(r),
    }));
  }
  const rulesOfOption = (r: RoomOption): RoomRules => ({ name: r.name, openFrom: r.openFrom, openUntil: r.openUntil, openDays: r.openDays, minLength: r.minLength, maxLength: r.maxLength, bookAheadDays: r.bookAheadDays });

  /** The building of most of the person's bookings in the last 90 days. */
  async function usualBuilding(userId: string): Promise<string | null> {
    const rows = await prisma.roomBooking.findMany({
      where: { organizerId: userId, startAt: { gte: new Date(now().getTime() - 90 * 86_400_000) } },
      select: { room: { select: { buildingId: true } } },
      take: 300,
      orderBy: { startAt: 'desc' },
    });
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.room.buildingId, (counts.get(r.room.buildingId) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  async function find(v: RoomViewer, input: { text?: string | null; criteria?: CriteriaInput | null; ai?: boolean }): Promise<FindResult> {
    const options = await rooms.bookableRooms(v);
    const buildings = [...new Map(options.map((r) => [r.buildingId, { id: r.buildingId, name: r.buildingName }])).values()];
    const ctx = { now: now(), timeZone: deps.timeZone, buildings };
    const available = await aiReady();
    let source: FindResult['source'] = 'simple';
    let note: string | null = null;
    let criteria: RoomCriteria;
    if (input.criteria) {
      criteria = cleanCriteria(input.criteria, ctx);
      source = 'edited';
    } else {
      const text = (input.text ?? '').trim();
      if (!text) throw new ValidationError('Type what you need, for example “Room for 8 people tomorrow afternoon with a screen”.');
      criteria = parseRoomRequest(text, ctx);
      if (input.ai && available && deps.ai) {
        try {
          const raw = await deps.ai.readRoomRequest({ text, today: todayKey(deps.timeZone, ctx.now), buildings: buildings.map((b) => b.name) }, { userId: v.id, roles: v.roles }, { wait: FIND_AI_WAIT_MS });
          const named = typeof raw.building === 'string' ? buildings.find((b) => b.name.trim().toLowerCase() === (raw.building as string).trim().toLowerCase())?.id : undefined;
          criteria = cleanCriteria({ ...raw, building: named ?? undefined }, ctx);
          source = 'ai';
        } catch (err) {
          const words = WORDS[await langOf(v.id)];
          note = isLimit(err) ? words.aiLimit : isTimeout(err) ? words.aiSlow : words.aiFailed;
          if (!isLimit(err)) deps.logger?.warn?.('Find a room: the AI couldn’t read a room request, so the simple reading was used', { err });
        }
      }
    }
    const list = await findRooms(options);
    const ids = list.map((r) => r.id);
    const base = Date.parse(`${criteria.date}T00:00:00Z`);
    const holding = ids.length
      ? await prisma.roomBooking.findMany({
          where: { roomId: { in: ids }, status: { in: [...HOLDING] }, startAt: { lt: new Date(base + 40 * 3600_000) }, endAt: { gt: new Date(base - 16 * 3600_000) } },
          select: { roomId: true, startAt: true, endAt: true },
        })
      : [];
    const matches = matchRooms(list, holding, criteria, { now: ctx.now, usualBuildingId: await usualBuilding(v.id) });
    const byId = new Map(options.map((r) => [r.id, r]));
    return { criteria, matches: matches.map((m) => ({ ...m, room: byId.get(m.roomId)! })), source, note, aiAvailable: available };
  }

  // ── 9. Right-size hint ────────────────────────────────────────────────────
  async function rightSize(v: RoomViewer, q: { roomId: string; startAt: Date; endAt: Date; people: number; bookingId?: string | null; meetingId?: string | null }): Promise<{ suggestion: RoomOption | null }> {
    if (!(q.endAt > q.startAt)) return { suggestion: null };
    const list = await rooms.availability(v, { startAt: q.startAt, endAt: q.endAt, excludeBookingId: q.bookingId, excludeMeetingId: q.meetingId });
    const current = list.find((r) => r.id === q.roomId) ?? (await prisma.room.findUnique({ where: { id: q.roomId }, select: { id: true, capacity: true, buildingId: true } }));
    if (!current || !wantsSmaller(current.capacity, q.people)) return { suggestion: null };
    const allowed = list.filter((r) => r.free && !ruleProblem(rulesOfOption(r), q, { now: now(), timeZone: r.timeZone }));
    const pick = smallerRoom(current, q.people, allowed);
    if (!pick) return { suggestion: null };
    const room: Partial<typeof pick> = { ...pick };
    delete room.free;
    delete room.busyWith;
    return { suggestion: room as RoomOption };
  }

  // ── 10. No-show warnings ──────────────────────────────────────────────────
  /** The last 60 days of bookings in rooms with check-in, of these organisers or series (or all). */
  async function pastBookings(where: Prisma.RoomBookingWhereInput = {}): Promise<PastBooking[]> {
    const t = now();
    const rows = await prisma.roomBooking.findMany({
      where: { startAt: { gte: new Date(t.getTime() - 60 * 86_400_000), lt: t }, room: { doorCheckIn: true }, ...where },
      select: { organizerId: true, status: true, startAt: true, endAt: true, checkedInAt: true, freedAt: true, meeting: { select: { id: true, recurrenceParentId: true, recurrenceRule: true } } },
      take: 20_000,
    });
    return rows.map((r) => ({ organizerId: r.organizerId, seriesKey: seriesKeyOf(r.meeting), status: r.status, startAt: r.startAt, endAt: r.endAt, checkedInAt: r.checkedInAt, freedAt: r.freedAt }));
  }

  /** Every few minutes: a risky booking starting in 10–60 minutes gets one "Still need the room?" bell. */
  async function sweepReminders(): Promise<number> {
    const t = now();
    const soon = await prisma.roomBooking.findMany({
      where: {
        status: 'CONFIRMED',
        noShowRemindedAt: null,
        stillNeededAt: null,
        startAt: { gt: new Date(t.getTime() + REMIND_LAST_MS), lte: new Date(t.getTime() + REMIND_WITHIN_MS) },
        room: { doorCheckIn: true, tablets: { some: { pairedAt: { not: null }, revokedAt: null } } },
      },
      include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } }, meeting: { select: { id: true, title: true, recurrenceParentId: true, recurrenceRule: true } } },
      take: 500,
    });
    if (!soon.length) return 0;
    const rates = noShowRates(await pastBookings({ organizerId: { in: [...new Set(soon.map((b) => b.organizerId))] } }), t);
    let sent = 0;
    for (const b of soon) {
      const risk = riskOf({ organizerId: b.organizerId, seriesKey: seriesKeyOf(b.meeting) }, rates);
      if (!risk) continue;
      const done = await prisma.roomBooking.updateMany({ where: { id: b.id, noShowRemindedAt: null }, data: { noShowRemindedAt: t } });
      if (!done.count) continue;
      sent++;
      const tz = rooms.tzOf(b.room);
      const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(b.startAt);
      const why = risk.basis === 'series' ? `This meeting’s room often stays empty (${risk.noShows} of the last ${risk.samples} times nobody checked in).` : `Nobody checked in to ${risk.noShows} of your last ${risk.samples} room bookings.`;
      await deps
        .notify?.({
          userId: b.organizerId,
          title: `Still need ${b.room.name} at ${time}?`,
          body: `${why} Keep it if you still need ${roomLabel(b.room, b.room.building)}${b.meeting ? ` for “${b.meeting.title}”` : ''}, or release it so others can book it.`,
          meetingId: null,
          entityType: 'room-check',
          entityId: b.id,
        })
        .catch(() => undefined);
    }
    return sent;
  }

  async function mustOwn(v: RoomViewer, id: string) {
    const b = await prisma.roomBooking.findUnique({ where: { id }, include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } }, meeting: { select: { title: true } } } });
    if (!b) throw new NotFoundError('That booking no longer exists.');
    if (!isAdmin(v) && b.organizerId !== v.id && b.createdById !== v.id) throw new ForbiddenError('Only the person who booked the room can answer this.');
    return b;
  }

  /** My upcoming bookings I was asked about ("Still need the room?") and haven't answered. */
  async function checks(v: RoomViewer): Promise<Array<{ bookingId: string; title: string; roomLabel: string; startAt: string; endAt: string; timeZone: string; meetingId: string | null }>> {
    const rows = await prisma.roomBooking.findMany({
      where: { OR: [{ organizerId: v.id }, { createdById: v.id }], noShowRemindedAt: { not: null }, stillNeededAt: null, status: { in: [...HOLDING] }, endAt: { gt: now() } },
      include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } }, meeting: { select: { title: true } } },
      orderBy: { startAt: 'asc' },
      take: 20,
    });
    return rows.map((b) => ({
      bookingId: b.id,
      title: (b.meetingId ? b.meeting?.title : b.title) ?? 'Room booking',
      roomLabel: roomLabel(b.room, b.room.building),
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      timeZone: rooms.tzOf(b.room),
      meetingId: b.meetingId,
    }));
  }

  /** "Keep it" (not asked again) or "Release it" (a booking on its own is cancelled; a meeting's is released). */
  async function answer(v: RoomViewer, id: string, choice: 'keep' | 'release'): Promise<{ status: string }> {
    const b = await mustOwn(v, id);
    if (!HOLDING.has(b.status) || b.endAt.getTime() <= now().getTime()) throw new ValidationError('This booking no longer holds the room.');
    if (choice === 'keep') {
      await prisma.roomBooking.update({ where: { id }, data: { stillNeededAt: now() } });
      return { status: b.status };
    }
    if (!b.meetingId) {
      await rooms.cancelBooking(v, id);
      return { status: 'CANCELLED' };
    }
    await releaseMeetingBookings([b.id], v.id);
    return { status: 'RELEASED' };
  }

  /** Free meeting bookings that haven't started, as when nobody checks in: the meeting stays, its room isn't held. */
  async function releaseMeetingBookings(ids: string[], actorId: string | null): Promise<number> {
    const t = now();
    const rows = await prisma.roomBooking.findMany({ where: { id: { in: ids }, status: { in: [...HOLDING] }, checkedInAt: null, endAt: { gt: t } }, include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } } } });
    let n = 0;
    for (const b of rows) {
      const done = await prisma.roomBooking.updateMany({ where: { id: b.id, status: { in: [...HOLDING] }, checkedInAt: null }, data: { status: 'RELEASED', freedAt: t, stillNeededAt: null } });
      if (!done.count) continue;
      n++;
      if (b.meetingId && deps.history) await deps.history({ meetingId: b.meetingId, actorId, action: 'room.released', newValue: { room: roomLabel(b.room, b.room.building), at: t.toISOString(), early: true } }).catch(() => undefined);
    }
    rooms.changed(rows.map((b) => b.roomId));
    return n;
  }

  /** Who may see a scope's rooms: administrators every room; a company Manager the rooms in their companies' buildings. */
  async function scopeOf(v: RoomViewer): Promise<{ key: string; where: Prisma.RoomWhereInput }> {
    if (isAdmin(v)) return { key: 'all', where: {} };
    if (!isCompanyManagerRoles(v.roles)) throw new ForbiddenError('Only administrators and managers see room insights.');
    const mine = [...((await deps.companyIdsOf(v.id, v.roles)) ?? [])].sort();
    return { key: `co:${mine.join(',')}`, where: { building: { OR: [{ allCompanies: true }, { companies: { some: { companyId: { in: mine } } } }] } } };
  }

  /** Repeating meetings that often leave their room empty (Rooms › Insights), in the person's scope. */
  async function noShowSeries(v: RoomViewer) {
    const scope = await scopeOf(v);
    const rates = noShowRates(await pastBookings({ room: { doorCheckIn: true, ...scope.where } }), now());
    const list = repeatSeries(rates).slice(0, 50);
    if (!list.length) return [];
    const meetings = await prisma.meeting.findMany({
      where: { id: { in: list.map((s) => s.seriesKey) } },
      select: { id: true, title: true, organizerId: true, roomId: true },
    });
    const byId = new Map(meetings.map((m) => [m.id, m]));
    const people = new Map((await prisma.user.findMany({ where: { id: { in: meetings.map((m) => m.organizerId) } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
    const roomNames = new Map((await prisma.room.findMany({ where: { id: { in: meetings.map((m) => m.roomId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((r) => [r.id, r.name]));
    const upcoming = await upcomingOfSeries(list.map((s) => s.seriesKey), scope.where);
    return list.map((s) => {
      const m = byId.get(s.seriesKey);
      return {
        seriesKey: s.seriesKey,
        title: m?.title ?? 'A repeating meeting',
        organizerName: m ? (people.get(m.organizerId) ?? '') : '',
        roomName: m?.roomId ? (roomNames.get(m.roomId) ?? null) : null,
        samples: s.samples,
        noShows: s.noShows,
        percent: Math.round(s.rate * 100),
        upcoming: upcoming.filter((b) => b.seriesKey === s.seriesKey).length,
      };
    });
  }

  /** Future bookings (not started) still holding a room for these repeating meetings. */
  async function upcomingOfSeries(keys: string[], roomWhere: Prisma.RoomWhereInput) {
    const rows = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING] }, startAt: { gt: now() }, room: roomWhere, meeting: { deletedAt: null, OR: [{ id: { in: keys } }, { recurrenceParentId: { in: keys } }] } },
      select: { id: true, organizerId: true, meeting: { select: { id: true, title: true, recurrenceParentId: true, recurrenceRule: true } } },
    });
    return rows.map((b) => ({ id: b.id, organizerId: b.organizerId, title: b.meeting?.title ?? '', seriesKey: seriesKeyOf(b.meeting) }));
  }

  /** Release a repeating meeting's future dates (asked first on the page; never automatic). Its organiser is told. */
  async function releaseSeries(v: RoomViewer, seriesKey: string): Promise<{ released: number }> {
    const scope = await scopeOf(v);
    const list = (await upcomingOfSeries([seriesKey], scope.where)).filter((b) => b.seriesKey === seriesKey);
    if (!list.length) throw new NotFoundError('This meeting has no future dates holding a room.');
    const released = await releaseMeetingBookings(list.map((b) => b.id), v.id);
    const organizerId = list[0]!.organizerId;
    if (released && organizerId !== v.id) {
      await deps
        .notify?.({
          userId: organizerId,
          title: 'Room released for future dates',
          body: `Because the room was often left empty, the room for the next ${released} ${released === 1 ? 'date' : 'dates'} of “${list[0]!.title}” was released. The meetings themselves are not cancelled — pick a room again if you need one.`,
          meetingId: list[0]!.seriesKey,
        })
        .catch(() => undefined);
    }
    return { released };
  }

  /** Mark something done once (false: already done, by this server or another). */
  async function markOnce(key: string): Promise<boolean> {
    try {
      await prisma.roomAiMark.create({ data: { key, at: now() } });
      return true;
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return false;
      throw err;
    }
  }

  async function managers(): Promise<Array<{ id: string; roles: string[] }>> {
    const rows = await prisma.user.findMany({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: COMPANY_MANAGER_ROLE } } } }, select: { id: true, roles: { select: { role: { select: { name: true } } } } } });
    return rows.map((u) => ({ id: u.id, roles: u.roles.map((r) => r.role.name) })).filter((u) => !u.roles.includes('ADMIN'));
  }

  /** Sunday from 8 AM (site time): one bell to administrators and Managers listing repeat no-show meetings. */
  async function weeklyList(): Promise<number> {
    const t = now();
    const wall = wallTime(t, deps.timeZone);
    if (wall.weekday !== 0 || wall.minutes < 8 * 60) return 0;
    if (!(await markOnce(`no-show-week:${wall.day}`))) return 0;
    let told = 0;
    const tell = async (v: RoomViewer) => {
      const list = await noShowSeries(v).catch(() => []);
      if (!list.length) return;
      const items = list.slice(0, 5).map((s) => `“${s.title}”${s.roomName ? ` (${s.roomName})` : ''}: ${s.noShows} of ${s.samples} times nobody checked in`);
      const more = list.length > 5 ? ` and ${list.length - 5} more` : '';
      await deps
        .notify?.({
          userId: v.id,
          title: 'Repeating meetings that leave rooms empty',
          body: `${items.join('; ')}${more}. Open Rooms › Insights to release their future dates.`,
          meetingId: null,
          entityType: 'room-insights',
        })
        .catch(() => undefined);
      told++;
    };
    for (const id of await rooms.adminIds()) await tell({ id, roles: ['ADMIN'] });
    for (const m of await managers()) await tell(m);
    return told;
  }

  // ── 11. Room usage insights ───────────────────────────────────────────────
  const writing = new Map<string, Promise<void>>();
  const failures = new Map<string, keyof (typeof WORDS)['en']>();

  const lastMonth = () => shiftDayKey(`${todayKey(deps.timeZone, now()).slice(0, 7)}-01`, -1).slice(0, 7);
  const monthOk = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

  async function numbersFor(where: Prisma.RoomWhereInput, month: string): Promise<InsightNumbers> {
    const list = await prisma.room.findMany({ where: { archivedAt: null, bookable: true, ...where }, include: { building: { select: { timeZone: true } } }, orderBy: { name: 'asc' } });
    const roomsIn: InsightRoom[] = list.map((r) => ({
      id: r.id,
      name: r.name,
      capacity: r.capacity,
      openFrom: r.openFrom,
      openUntil: r.openUntil,
      openDays: numbers(r.openDays),
      checkIn: r.doorCheckIn,
      timeZone: r.building.timeZone || deps.timeZone,
    }));
    const from = Date.parse(`${month}-01T00:00:00Z`) - 16 * 3600_000;
    const to = Date.parse(`${shiftDayKey(`${month}-28`, 5).slice(0, 7)}-01T00:00:00Z`) + 16 * 3600_000;
    const rows = list.length
      ? await prisma.roomBooking.findMany({
          where: { roomId: { in: list.map((r) => r.id) }, startAt: { gte: new Date(from), lt: new Date(to) } },
          select: { roomId: true, status: true, startAt: true, endAt: true, freedAt: true, checkedInAt: true, peopleCount: true, meeting: { select: { _count: { select: { attendees: true } } } } },
          take: 50_000,
        })
      : [];
    const insightRows: InsightRow[] = rows.map((r) => ({
      roomId: r.roomId,
      status: r.status,
      startAt: r.startAt,
      endAt: r.endAt,
      freedAt: r.freedAt,
      checkedInAt: r.checkedInAt,
      people: r.peopleCount ?? (r.meeting ? Math.max(1, r.meeting._count.attendees) : null),
    }));
    return monthNumbers(roomsIn, insightRows, month, now());
  }

  async function emailOn(): Promise<boolean> {
    const s = await prisma.systemSetting.findUnique({ where: { key: INSIGHTS_EMAIL_KEY } }).catch(() => null);
    return s?.value === true;
  }

  async function insights(v: RoomViewer, q: { month?: string | null }) {
    const month = q.month && monthOk(q.month) ? q.month : lastMonth();
    const scope = await scopeOf(v);
    const lang = await langOf(v.id);
    const n = await numbersFor(scope.where, month);
    const key = `${scope.key}|${lang}`;
    const hash = numbersHash(n);
    const saved = await prisma.roomInsightSummary.findUnique({ where: { scopeKey_month: { scopeKey: key, month } } });
    const fresh = saved && saved.numbersHash === hash && saved.source === 'ai' && Array.isArray(saved.sentences);
    const failed = failures.get(`${key}|${month}`);
    return {
      month,
      numbers: n,
      sentences: fresh ? (saved.sentences as string[]) : templateSentences(n, lang),
      source: fresh ? ('ai' as const) : ('template' as const),
      writing: writing.has(`${key}|${month}`),
      // A refused or failed attempt says so (an earlier checked AI summary for the same numbers stays shown).
      note: failed ? WORDS[lang][failed] : null,
      aiAvailable: await aiReady(),
      emailOn: isAdmin(v) ? await emailOn() : null,
      lang,
    };
  }

  /** The AI's sentences for these numbers (checked), or null with why. */
  async function aiSentences(n: InsightNumbers, lang: InsightLang, requester: { userId: string; roles: string[] } | undefined): Promise<{ sentences: string[] } | { why: 'insightsChecked' | 'insightsFailed' }> {
    if (!deps.ai) return { why: 'insightsFailed' };
    try {
      const sentences = await deps.ai.writeRoomInsights(factsText(n), requester, { background: true, lang });
      if (checkSentences(sentences, n)) return { sentences };
      deps.logger?.warn?.('Room insights: the AI’s summary used figures that aren’t in the data, so the standard summary was kept', { month: n.month });
      return { why: 'insightsChecked' };
    } catch (err) {
      if (!isLimit(err)) deps.logger?.error('Room insights: the AI couldn’t write the monthly summary, so the standard summary was kept', { err, month: n.month });
      return { why: 'insightsFailed' };
    }
  }

  /** "Write with AI": runs in the background (the page asks again); the result is kept for the scope and month. */
  async function write(v: RoomViewer, q: { month?: string | null }) {
    const month = q.month && monthOk(q.month) ? q.month : lastMonth();
    const scope = await scopeOf(v);
    if (!(await aiReady())) throw new ValidationError('AI isn’t set up yet — an administrator can add it in AI Management.');
    const lang = await langOf(v.id);
    const key = `${scope.key}|${lang}`;
    const job = `${key}|${month}`;
    if (!writing.has(job)) {
      failures.delete(job);
      const run = (async () => {
        const n = await numbersFor(scope.where, month);
        const out = await aiSentences(n, lang, { userId: v.id, roles: v.roles });
        if ('why' in out) {
          failures.set(job, out.why);
          return;
        }
        const data = { sentences: out.sentences, source: 'ai', numbersHash: numbersHash(n) };
        await prisma.roomInsightSummary.upsert({ where: { scopeKey_month: { scopeKey: key, month } }, create: { scopeKey: key, month, ...data }, update: data });
      })()
        .catch((err) => {
          failures.set(job, 'insightsFailed');
          deps.logger?.error('Room insights: the summary couldn’t be saved', { err });
        })
        .finally(() => writing.delete(job));
      writing.set(job, run);
    }
    return insights(v, { month });
  }

  /** Administrators: the monthly email on or off. */
  async function setEmail(v: RoomViewer, on: boolean): Promise<{ emailOn: boolean }> {
    if (!isAdmin(v)) throw new ForbiddenError('Only administrators change the monthly email.');
    await prisma.systemSetting.upsert({ where: { key: INSIGHTS_EMAIL_KEY }, create: { key: INSIGHTS_EMAIL_KEY, value: on }, update: { value: on } });
    return { emailOn: on };
  }

  /** In the first week of a month (from 8 AM, site time): last month's summary to each administrator and Manager, once. */
  async function monthlyEmail(): Promise<number> {
    if (!deps.email || !(await emailOn())) return 0;
    const wall = wallTime(now(), deps.timeZone);
    if (Number(wall.day.slice(8, 10)) > 7 || wall.minutes < 8 * 60) return 0;
    const month = lastMonth();
    const people: RoomViewer[] = [...(await rooms.adminIds()).map((id) => ({ id, roles: ['ADMIN'] })), ...(await managers())];
    const made = new Map<string, string[]>();
    let sent = 0;
    for (const v of people) {
      if (!(await markOnce(`insights-email:${month}:${v.id}`))) continue;
      const scope = await scopeOf(v).catch(() => null);
      if (!scope) continue;
      const lang = await langOf(v.id);
      const key = `${scope.key}|${lang}`;
      let sentences = made.get(key);
      if (!sentences) {
        const n = await numbersFor(scope.where, month);
        const saved = await prisma.roomInsightSummary.findUnique({ where: { scopeKey_month: { scopeKey: key, month } } });
        if (saved && saved.source === 'ai' && saved.numbersHash === numbersHash(n)) sentences = saved.sentences as string[];
        else if (await aiReady()) {
          const out = await aiSentences(n, lang, undefined);
          if ('sentences' in out) {
            sentences = out.sentences;
            const data = { sentences, source: 'ai', numbersHash: numbersHash(n) };
            await prisma.roomInsightSummary.upsert({ where: { scopeKey_month: { scopeKey: key, month } }, create: { scopeKey: key, month, ...data }, update: data }).catch(() => undefined);
          }
        }
        sentences ??= templateSentences(n, lang);
        made.set(key, sentences);
      }
      const label = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-OM-u-nu-latn' : 'en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00Z`));
      await deps
        .email({ userId: v.id, title: lang === 'ar' ? `استخدام قاعات الاجتماعات — ${label}` : `Meeting rooms in ${label}`, body: sentences.join(' '), meetingId: null, entityType: 'room-insights' })
        .then(() => sent++)
        .catch((err) => deps.logger?.error('Room insights: the monthly email couldn’t be sent', { err, userId: v.id }));
    }
    return sent;
  }

  /** The background job (every 5 minutes, one server): reminders, the weekly list, the monthly email. */
  async function sweep(): Promise<{ reminded: number; weekly: number; emailed: number }> {
    const reminded = await sweepReminders();
    const weekly = await weeklyList();
    const emailed = await monthlyEmail();
    return { reminded, weekly, emailed };
  }

  return { langOf, find, rightSize, checks, answer, noShowSeries, releaseSeries, insights, write, setEmail, sweep, sweepReminders, weeklyList, monthlyEmail, waitForWriting: () => Promise.all([...writing.values()]) };
}

export type RoomAi = ReturnType<typeof createRoomAi>;

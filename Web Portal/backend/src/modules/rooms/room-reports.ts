import type { MeetingStatus, Prisma, PrismaClient, RoomBookingStatus } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { buildXlsx, type XlsxColumn, type XlsxSheet, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDay, printedLine } from '../../lib/export-format';
import { BRAND as PDF_BRAND, INK, MUTED, SOFT, note, pagePdf, type PdfMeta } from '../page-pdfs/page-pdf-kit';
import { PdfDocument } from '../../lib/pdf-document';
import { isolate } from '../../lib/pdf-text';
import { words, type Lang } from '../../lib/export-i18n';
import { resolveBrand } from '../email/brand';
import { ONLINE_WITHIN_MS } from './room-door';
import { roomLabel, wallTime } from './room-rules';
import { HELD, NOT_RECORDED_NOTE, bookingInsights, bookingTimeline, minutesBetween, usedMinutes, type AuditFact, type BookingStep, type InsightBooking, type RoomBookingInsights, type TotalsRow } from './room-report-insights';

export { usedMinutes };

/**
 * 1.28 Meeting rooms stage 1b: Admin › Reports › Rooms — room usage, no-shows and releases, the bookings list
 * and door screen health. Each is one table: on screen (JSON), as a PDF and as Excel, like the other reports.
 * Times are in each room's building time zone, on a 12-hour clock.
 */
export type RoomReportKind = 'usage' | 'no-shows' | 'bookings' | 'tablets';
export const ROOM_REPORTS: Record<RoomReportKind, { title: string; file: string }> = {
  usage: { title: 'Room usage', file: 'room-usage' },
  'no-shows': { title: 'No-shows and releases', file: 'room-no-shows' },
  bookings: { title: 'Room bookings', file: 'room-bookings' },
  tablets: { title: 'Door screen health', file: 'door-screens' },
};

export interface RoomReportColumn {
  key: string;
  header: string;
  kind?: 'text' | 'integer' | 'number' | 'percent';
}
export interface RoomReport {
  kind: RoomReportKind;
  title: string;
  from: string | null;
  to: string | null;
  columns: RoomReportColumn[];
  rows: Array<Record<string, string | number | null>>;
  /** Owner, 4 Dec 2026: totals shown above the table (the bookings record). */
  summary?: Array<{ label: string; value: string }>;
  /** 1.34.0 (owner, 6 Dec 2026): the bookings list's summaries and charts (the same filters). */
  insights?: RoomBookingInsights;
  /** 1.34.0: every booking's history — for Excel only (on screen, one booking at a time). */
  history?: BookingHistoryRow[];
  /** Review 1.34.0: the filters used besides the dates, in words ("Company: Contoso") — for the downloaded files. */
  filters?: string[];
}

/** One booking's history, as the History sheet lists it. */
export interface BookingHistoryRow {
  day: string;
  time: string;
  room: string;
  title: string;
  steps: BookingStep[];
  note: string | null;
}

/** 1.34.0: the History panel of one booking (Reports › Meeting rooms › Bookings list). */
export interface RoomBookingHistory extends BookingHistoryRow {
  id: string;
  status: string;
  organizer: string;
  company: string | null;
  project: string | null;
}

export const ROOM_BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'RELEASED', 'ENDED_EARLY', 'CANCELLED', 'DECLINED', 'CLASH'] as const satisfies readonly RoomBookingStatus[];

export interface RoomReportFilter {
  from: string;
  to: string;
  buildingId?: string | null;
  /** Owner, 4 Dec 2026: one room; one person (the organizer or who booked it — the bookings record); one status. */
  roomId?: string | null;
  personId?: string | null;
  status?: RoomBookingStatus | null;
  /** 1.34.0: who the booking is for — a company, a project (blank: all). */
  companyId?: string | null;
  projectId?: string | null;
}

const STATUS_WORD: Record<RoomBookingStatus, string> = {
  PENDING: 'Waiting for approval',
  CONFIRMED: 'Booked',
  CHECKED_IN: 'Checked in',
  RELEASED: 'Released (no check-in)',
  ENDED_EARLY: 'Ended early',
  CANCELLED: 'Cancelled',
  DECLINED: 'Declined',
  CLASH: 'No room (taken)',
};

/** The totals' order: what happened to a held room first, then what never held it. */
const SUMMARY_ORDER: RoomBookingStatus[] = ['CONFIRMED', 'CHECKED_IN', 'RELEASED', 'ENDED_EARLY', 'CANCELLED', 'DECLINED', 'PENDING', 'CLASH'];

/** How a booking was made: at a door screen, for a meeting, or on the website (a room booked on its own). */
export function bookingSource(b: { atDoor: boolean; meetingId: string | null }): 'Door screen' | 'Meeting' | 'Website' {
  return b.atDoor ? 'Door screen' : b.meetingId ? 'Meeting' : 'Website';
}

type UseFacts = { status: RoomBookingStatus | string; startAt: Date; endAt: Date; freedAt: Date | null };

/** Owner, 4 Dec 2026: a meeting's booking shows the meeting's own status ("Deleted" in the Recycle Bin). */
const MEETING_STATUS_WORD: Record<MeetingStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};
export function meetingStatusWord(m: { status: MeetingStatus; deletedAt: Date | null } | null | undefined): string | null {
  if (!m) return null;
  return m.deletedAt ? 'Deleted' : MEETING_STATUS_WORD[m.status];
}

/**
 * Owner, 4 Dec 2026: who cancelled a booking. A person when saved; with no person, a cancel from before the record
 * began (the migration gave older cancels their last-changed time and nobody) is "Not recorded", a later one was
 * the system's (a sweep, a booking let go with no one behind it).
 */
export function cancelledByWord(b: { cancelledAt: Date | null; cancelledBy: { firstName: string; lastName: string } | null }, recordSince: Date): string | null {
  if (b.cancelledBy) return `${b.cancelledBy.firstName} ${b.cancelledBy.lastName}`.trim();
  if (!b.cancelledAt) return null;
  return b.cancelledAt.getTime() <= recordSince.getTime() ? 'Not recorded' : 'The system';
}

/** The migration that began saving who cancelled a booking and when. */
const RECORD_MIGRATION = '20261209010000_room_booking_record';
/** If its run can't be read (no migrations table): the migration's own date. */
const RECORD_FALLBACK = new Date('2026-12-09T00:00:00Z');
/** The History note for a booking made before changes were recorded (room-report-insights.ts's NOT_RECORDED_NOTE). */
const NOT_RECORDED = NOT_RECORDED_NOTE;

const hoursWord = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);

/** The record's totals: how many, by status, hours booked (held bookings) and used, no-shows. */
export function bookingSummary(list: UseFacts[], now: Date): Array<{ label: string; value: string }> {
  const count = new Map<string, number>();
  for (const b of list) count.set(b.status, (count.get(b.status) ?? 0) + 1);
  const byStatus = SUMMARY_ORDER.filter((st) => count.get(st)).map((st) => `${STATUS_WORD[st]} ${count.get(st)}`);
  const booked = list.filter((b) => HELD.has(b.status)).reduce((n, b) => n + minutesBetween(b.startAt, b.endAt), 0);
  const used = list.reduce((n, b) => n + (usedMinutes(b, now) ?? 0), 0);
  return [
    { label: 'Bookings', value: String(list.length) },
    { label: 'By status', value: byStatus.length ? byStatus.join(' · ') : '—' },
    { label: 'Hours booked', value: hoursWord(booked) },
    { label: 'Hours used', value: hoursWord(used) },
    { label: 'No-shows', value: String(count.get('RELEASED') ?? 0) },
  ];
}

const DAY_MS = 86_400_000;
/** Hours counted as open when a room has no hours of its own (8:00 AM–6:00 PM). */
const DEFAULT_OPEN_MINUTES = 10 * 60;

export function createRoomReports(deps: { prisma: PrismaClient; timeZone: string; now?: () => Date }) {
  const { prisma } = deps;
  const now = () => deps.now?.() ?? new Date();
  const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
  const dayOf = (d: Date, tz: string) => wallTime(d, tz).day;
  /**
   * When the record began: the moment the migration finished on this database (Prisma's own list of migrations).
   * Every cancel before it took its last-changed time; every cancel after it was saved by the app with its actor.
   */
  let recordSince: Promise<Date> | null = null;
  const recordStart = () =>
    (recordSince ??= prisma
      .$queryRaw<Array<{ at: Date | null }>>`SELECT finished_at AS at FROM _prisma_migrations WHERE migration_name = ${RECORD_MIGRATION} AND finished_at IS NOT NULL`
      .then((r) => (r[0]?.at ? new Date(r[0].at) : RECORD_FALLBACK))
      .catch(() => {
        recordSince = null; // try again next time
        return RECORD_FALLBACK;
      }));

  function window(f: RoomReportFilter): { from: Date; to: Date } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !/^\d{4}-\d{2}-\d{2}$/.test(f.to) || f.from > f.to) throw new ValidationError('Pick a period (from — to).');
    const from = Date.parse(`${f.from}T00:00:00Z`);
    const to = Date.parse(`${f.to}T00:00:00Z`);
    if ((to - from) / DAY_MS > 366) throw new ValidationError('Pick a period of up to a year.');
    // Wide enough for any time zone; each booking is then kept by its own room's day.
    return { from: new Date(from - 14 * 3600_000), to: new Date(to + 38 * 3600_000) };
  }

  async function bookingsIn(f: RoomReportFilter, extra: Prisma.RoomBookingWhereInput = {}) {
    const w = window(f);
    const rows = await prisma.roomBooking.findMany({
      where: {
        startAt: { lt: w.to, gte: w.from },
        ...(f.buildingId ? { room: { buildingId: f.buildingId } } : {}),
        ...(f.roomId ? { roomId: f.roomId } : {}),
        ...extra,
      },
      include: {
        room: { include: { building: { select: { id: true, name: true, timeZone: true } } } },
        meeting: { select: { title: true, status: true, deletedAt: true, projectId: true, companyId: true, company: { select: { name: true } }, _count: { select: { attendees: true } } } },
        organizer: { select: { firstName: true, lastName: true } },
        createdBy: { select: { firstName: true, lastName: true } },
        cancelledBy: { select: { firstName: true, lastName: true } },
        company: { select: { name: true } },
        project: { select: { name: true } },
        doorTablet: { select: { name: true } },
      },
      orderBy: [{ startAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows
      .map((b) => ({ ...b, tz: b.room.building.timeZone || deps.timeZone }))
      .filter((b) => {
        const d = dayOf(b.startAt, b.tz);
        return d >= f.from && d <= f.to;
      });
  }
  const titleOf = (b: { meetingId: string | null; meeting: { title: string } | null; title: string | null }) => (b.meetingId ? b.meeting?.title : b.title) ?? 'Room booking';
  const nameOf = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();

  /**
   * Review 1.34.0: who a booking is for. Its own company and project; a meeting's booking has none of its own, so
   * its meeting's project (and that project's main company), else the meeting's company — as the door shows it.
   */
  type ForWhom = { companyId: string | null; company: { name: string } | null; projectId: string | null; project: { name: string } | null };
  async function forWhom<T extends ForWhom & { meeting: { projectId: string | null; companyId: string | null; company: { name: string } | null } | null }>(list: T[]): Promise<T[]> {
    const ids = [...new Set(list.filter((b) => !b.projectId && b.meeting?.projectId).map((b) => b.meeting!.projectId!))];
    const projects = new Map(
      ids.length
        ? (await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, mainCompanyId: true, mainCompany: { select: { name: true } } } })).map((p) => [p.id, p] as const)
        : [],
    );
    return list.map((b) => {
      if (!b.meeting || b.companyId || b.projectId) return b;
      const p = b.meeting.projectId ? projects.get(b.meeting.projectId) : undefined;
      const companyId = p?.mainCompanyId ?? b.meeting.companyId ?? null;
      const company = p ? (p.mainCompany ? { name: p.mainCompany.name } : null) : (b.meeting.company ?? null);
      return { ...b, companyId, company, projectId: p?.id ?? null, project: p ? { name: p.name } : null };
    });
  }

  async function usage(f: RoomReportFilter): Promise<RoomReport> {
    const list = await bookingsIn(f);
    const rooms = await prisma.room.findMany({ where: { ...(f.roomId ? { id: f.roomId } : { archivedAt: null }), ...(f.buildingId ? { buildingId: f.buildingId } : {}) }, include: { building: { select: { name: true } } }, orderBy: [{ name: 'asc' }] });
    const days: number[] = [];
    for (let t = Date.parse(`${f.from}T12:00:00Z`); t <= Date.parse(`${f.to}T12:00:00Z`); t += DAY_MS) days.push(new Date(t).getUTCDay());
    const rows = rooms.map((r) => {
      const mine = list.filter((b) => b.roomId === r.id);
      const used = mine.filter((b) => b.status === 'CONFIRMED' || b.status === 'CHECKED_IN' || b.status === 'ENDED_EARLY');
      const minutes = used.reduce((n, b) => n + ((b.status === 'ENDED_EARLY' && b.freedAt ? b.freedAt : b.endAt).getTime() - b.startAt.getTime()) / 60_000, 0);
      // 1.34.1 (review 7 Dec 2026, row 38): "Hours booked" and "Hours used" by the same rule as the Bookings list
      // (bookingSummary): booked = every booking that held the room, its full time; used = until it ended or was
      // freed (none for a no-show). Occupancy stays the time the room was taken (no-shows out, ended early cut).
      const booked = mine.filter((b) => HELD.has(b.status)).reduce((n, b) => n + minutesBetween(b.startAt, b.endAt), 0);
      const usedNow = mine.reduce((n, b) => n + (usedMinutes(b, now()) ?? 0), 0);
      const openDays = Array.isArray(r.openDays) ? (r.openDays as unknown[]) : null;
      const perDay = r.openFrom != null || r.openUntil != null ? (r.openUntil ?? 1440) - (r.openFrom ?? 0) : DEFAULT_OPEN_MINUTES;
      const open = days.filter((d) => !openDays || openDays.includes(d)).length * perDay;
      return {
        room: r.name,
        building: r.building.name,
        bookings: used.length,
        hours: Math.round((booked / 60) * 10) / 10,
        hoursUsed: Math.round((usedNow / 60) * 10) / 10,
        occupancy: open ? Math.min(100, Math.round((minutes / open) * 100)) : 0,
        noShows: mine.filter((b) => b.status === 'RELEASED').length,
        endedEarly: mine.filter((b) => b.status === 'ENDED_EARLY').length,
        declined: mine.filter((b) => b.status === 'DECLINED').length,
      };
    });
    return {
      kind: 'usage',
      title: ROOM_REPORTS.usage.title,
      from: f.from,
      to: f.to,
      columns: [
        { key: 'room', header: 'Room' },
        { key: 'building', header: 'Building' },
        { key: 'bookings', header: 'Bookings', kind: 'integer' },
        { key: 'hours', header: 'Hours booked', kind: 'number' },
        { key: 'hoursUsed', header: 'Hours used', kind: 'number' },
        { key: 'occupancy', header: 'Occupancy %', kind: 'percent' },
        { key: 'noShows', header: 'No-shows', kind: 'integer' },
        { key: 'endedEarly', header: 'Ended early', kind: 'integer' },
        { key: 'declined', header: 'Declined', kind: 'integer' },
      ],
      rows,
    };
  }

  async function noShows(f: RoomReportFilter): Promise<RoomReport> {
    const list = (await bookingsIn(f)).filter((b) => b.status === 'RELEASED' || b.status === 'ENDED_EARLY');
    return {
      kind: 'no-shows',
      title: ROOM_REPORTS['no-shows'].title,
      from: f.from,
      to: f.to,
      columns: [
        { key: 'day', header: 'Date' },
        { key: 'time', header: 'Booked' },
        { key: 'room', header: 'Room' },
        { key: 'title', header: 'Meeting or booking' },
        { key: 'organizer', header: 'Organizer' },
        { key: 'what', header: 'What happened' },
      ],
      rows: list.map((b) => ({
        day: formatDay(dayOf(b.startAt, b.tz)),
        time: `${clock(b.startAt, b.tz)}–${clock(b.endAt, b.tz)}`,
        room: roomLabel(b.room, b.room.building),
        title: titleOf(b),
        organizer: nameOf(b.organizer),
        what: b.status === 'RELEASED' ? `Nobody checked in — released${b.freedAt ? ` at ${clock(b.freedAt, b.tz)}` : ''}` : `Ended early${b.freedAt ? ` at ${clock(b.freedAt, b.tz)}` : ''}`,
      })),
    };
  }

  /** When booking on the website began to be recorded: the first `room.booked` entry (kept once found). */
  let recordedFrom: Date | null = null;
  async function changesRecordedFrom(): Promise<Date> {
    if (recordedFrom) return recordedFrom;
    const first = await prisma.auditLog.findFirst({ where: { module: 'rooms', action: 'room.booked' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (first) recordedFrom = first.createdAt;
    return first?.createdAt ?? now();
  }

  /** A meeting's History entries that belong to its booking (the room's steps, and the meeting's own changes). */
  const MEETING_ACTIONS = ['room.approved', 'room.declined', 'room.checked_in', 'room.ended_early', 'room.extended', 'room.released', 'meeting.updated'];
  const CHUNK = 500;
  const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

  /** Each booking's audit entries: its own (module 'rooms'), and its meeting's from when the booking was made. */
  async function factsFor(list: Array<{ id: string; meetingId: string | null; createdAt: Date; cancelledAt: Date | null }>): Promise<Map<string, AuditFact[]>> {
    const out = new Map<string, AuditFact[]>(list.map((b) => [b.id, []]));
    const select = { action: true, createdAt: true, userId: true, oldValue: true, newValue: true, module: true, entityId: true } as const;
    const fact = (r: { action: string; createdAt: Date; userId: string | null; oldValue: unknown; newValue: unknown; module: string }): AuditFact => ({ action: r.action, at: r.createdAt, userId: r.userId, oldValue: r.oldValue, newValue: r.newValue, module: r.module });
    for (const ids of chunks(list.map((b) => b.id))) {
      const rows = await prisma.auditLog.findMany({ where: { module: 'rooms', entityId: { in: ids } }, select, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      for (const r of rows) out.get(r.entityId!)?.push(fact(r));
    }
    const byMeeting = new Map(list.filter((b) => b.meetingId).map((b) => [b.meetingId!, b] as const));
    for (const ids of chunks([...byMeeting.keys()])) {
      const rows = await prisma.auditLog.findMany({ where: { module: 'meetings', entityId: { in: ids }, action: { in: MEETING_ACTIONS } }, select, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      for (const r of rows) {
        const b = byMeeting.get(r.entityId!);
        // Review 1.34.0: from when the booking was made until it was cancelled (later meeting changes aren't its own).
        if (b && r.createdAt.getTime() >= b.createdAt.getTime() - 2_000 && (!b.cancelledAt || r.createdAt.getTime() <= b.cancelledAt.getTime())) out.get(b.id)!.push(fact(r));
      }
    }
    return out;
  }

  async function namesOf(ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = [...new Set([...ids].filter((x): x is string => !!x))];
    const out = new Map<string, string>();
    for (const part of chunks(wanted)) for (const u of await prisma.user.findMany({ where: { id: { in: part } }, select: { id: true, firstName: true, lastName: true } })) out.set(u.id, nameOf(u));
    return out;
  }

  type Listed = Awaited<ReturnType<typeof bookingsIn>>[number];
  /** The booking's history and how it was made. */
  async function timelines(list: Listed[]) {
    const facts = await factsFor(list);
    const names = await namesOf([...list.flatMap((b) => [b.createdById, b.organizerId, b.decidedById, b.cancelledById]), ...[...facts.values()].flat().map((f) => f.userId)]);
    const opts = { cancelRecordSince: await recordStart(), changesRecordedFrom: await changesRecordedFrom() };
    return new Map(
      list.map((b) => [
        b.id,
        bookingTimeline(
          { ...b, room: roomLabel(b.room, b.room.building), title: titleOf(b), company: b.company?.name ?? null, project: b.project?.name ?? null, doorScreen: b.doorTablet?.name ?? null },
          facts.get(b.id) ?? [],
          names,
          opts,
        ),
      ]),
    );
  }

  const slotWords = (b: { startAt: Date; endAt: Date; tz: string }) => ({ day: formatDay(dayOf(b.startAt, b.tz)), time: `${clock(b.startAt, b.tz)}–${clock(b.endAt, b.tz)}` });

  /**
   * Owner, 4 Dec 2026 ("a complete room booking record with complete report"): every booking of the period — kept
   * for good, whatever happened to it — with when, where, who, how it was made, what became of it and who decided
   * or cancelled it; the totals above. Administrators only, so private titles are shown, marked "(Private)".
   * 1.34.0 (owner, 6 Dec 2026): also who it is for (company, project; filters too), the summaries and charts, and —
   * for Excel — every booking's history.
   */
  async function bookings(f: RoomReportFilter, opts: { history?: boolean } = {}): Promise<RoomReport> {
    const list = await bookingsIn(f, {
      ...(f.personId ? { OR: [{ organizerId: f.personId }, { createdById: f.personId }] } : {}),
      ...(f.status ? { status: f.status } : {}),
    }).then(forWhom)
      // Filtered after forWhom: a meeting's booking is for its meeting's project and company.
      .then((all) => all.filter((b) => (!f.companyId || b.companyId === f.companyId) && (!f.projectId || b.projectId === f.projectId)));
    const deciders = [...new Set(list.map((b) => b.decidedById).filter((x): x is string => !!x))];
    const decidedBy = new Map(
      deciders.length ? (await prisma.user.findMany({ where: { id: { in: deciders } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, nameOf(u)] as const) : [],
    );
    const t = now();
    const since = await recordStart();
    const lines = await timelines(list);
    const stamp = (d: Date | null, tz: string) => (d ? `${formatDay(dayOf(d, tz))}, ${clock(d, tz)}` : null);
    const facts: InsightBooking[] = list.map((b) => ({
      id: b.id,
      status: b.status,
      startAt: b.startAt,
      endAt: b.endAt,
      freedAt: b.freedAt,
      tz: b.tz,
      room: roomLabel(b.room, b.room.building),
      company: b.company?.name ?? null,
      project: b.project?.name ?? null,
      organizer: nameOf(b.organizer),
      way: lines.get(b.id)!.way,
      changed: lines.get(b.id)!.changed,
    }));
    return {
      kind: 'bookings',
      title: ROOM_REPORTS.bookings.title,
      from: f.from,
      to: f.to,
      columns: [
        { key: 'day', header: 'Date' },
        { key: 'start', header: 'Start' },
        { key: 'end', header: 'End' },
        { key: 'planned', header: 'Planned length (min)', kind: 'integer' },
        { key: 'actualEnd', header: 'Actual end' },
        { key: 'used', header: 'Used minutes', kind: 'integer' },
        { key: 'building', header: 'Building' },
        { key: 'room', header: 'Room' },
        { key: 'title', header: 'Meeting or booking' },
        { key: 'company', header: 'Company' },
        { key: 'project', header: 'Project' },
        { key: 'organizer', header: 'Organizer' },
        { key: 'bookedBy', header: 'Booked by' },
        { key: 'bookedOn', header: 'Booked on' },
        { key: 'source', header: 'Source' },
        { key: 'invited', header: 'People invited', kind: 'integer' },
        { key: 'status', header: 'Status' },
        { key: 'meetingStatus', header: 'Meeting status' },
        { key: 'checkedIn', header: 'Checked in at' },
        { key: 'decidedBy', header: 'Decided by' },
        { key: 'decidedOn', header: 'Decided on' },
        { key: 'declineReason', header: 'Decline reason' },
        { key: 'cancelledBy', header: 'Cancelled by' },
        { key: 'cancelledOn', header: 'Cancelled on' },
        { key: 'notes', header: 'Notes' },
      ],
      rows: list.map((b) => {
        const freed = (b.status === 'ENDED_EARLY' || b.status === 'RELEASED') && b.freedAt ? b.freedAt : null;
        const ended = (b.status === 'CONFIRMED' || b.status === 'CHECKED_IN') && b.endAt <= t ? b.endAt : null;
        const actualEnd = freed ?? ended ?? (b.status === 'ENDED_EARLY' ? b.endAt : null);
        return {
          // The History panel opens the booking by its id (not a column).
          id: b.id,
          day: formatDay(dayOf(b.startAt, b.tz)),
          start: clock(b.startAt, b.tz),
          end: clock(b.endAt, b.tz),
          planned: minutesBetween(b.startAt, b.endAt),
          actualEnd: actualEnd ? clock(actualEnd, b.tz) : null,
          used: usedMinutes(b, t),
          building: b.room.building.name,
          room: b.room.name,
          title: `${titleOf(b)}${b.private ? ' (Private)' : ''}`,
          company: b.company?.name ?? null,
          project: b.project?.name ?? null,
          organizer: nameOf(b.organizer),
          bookedBy: nameOf(b.createdBy),
          bookedOn: stamp(b.createdAt, b.tz),
          source: lines.get(b.id)!.way,
          invited: b.meeting ? b.meeting._count.attendees : null,
          status: STATUS_WORD[b.status],
          meetingStatus: b.meetingId ? meetingStatusWord(b.meeting) : null,
          checkedIn: b.checkedInAt ? clock(b.checkedInAt, b.tz) : null,
          decidedBy: b.decidedById ? (decidedBy.get(b.decidedById) ?? 'A removed account') : b.decidedAt ? 'Automatic' : null,
          decidedOn: stamp(b.decidedAt, b.tz),
          declineReason: b.declineReason,
          cancelledBy: cancelledByWord(b, since),
          cancelledOn: stamp(b.cancelledAt, b.tz),
          notes: (b.status === 'CLASH' && b.clashNote) || null,
        };
      }),
      summary: bookingSummary(list, t),
      insights: bookingInsights(facts, f, t),
      ...(opts.history
        ? {
            history: list.map((b) => ({
              ...slotWords(b),
              room: roomLabel(b.room, b.room.building),
              title: `${titleOf(b)}${b.private ? ' (Private)' : ''}`,
              steps: lines.get(b.id)!.steps,
              note: lines.get(b.id)!.note,
            })),
          }
        : {}),
    };
  }

  /** 1.34.0: one booking's history (any booking — administrators only, so a private title is shown). */
  async function history(bookingId: string): Promise<RoomBookingHistory> {
    const b = await prisma.roomBooking.findUnique({
      where: { id: bookingId },
      include: {
        room: { include: { building: { select: { id: true, name: true, timeZone: true } } } },
        meeting: { select: { title: true, status: true, deletedAt: true, projectId: true, companyId: true, company: { select: { name: true } }, _count: { select: { attendees: true } } } },
        organizer: { select: { firstName: true, lastName: true } },
        createdBy: { select: { firstName: true, lastName: true } },
        cancelledBy: { select: { firstName: true, lastName: true } },
        company: { select: { name: true } },
        project: { select: { name: true } },
        doorTablet: { select: { name: true } },
      },
    });
    if (!b) throw new NotFoundError('That booking no longer exists.');
    const [row] = await forWhom([{ ...b, tz: b.room.building.timeZone || deps.timeZone }]);
    const line = (await timelines([row!])).get(b.id)!;
    return {
      id: b.id,
      ...slotWords(row!),
      room: roomLabel(b.room, b.room.building),
      title: `${titleOf(b)}${b.private ? ' (Private)' : ''}`,
      status: STATUS_WORD[b.status],
      organizer: nameOf(b.organizer),
      company: row!.company?.name ?? null,
      project: row!.project?.name ?? null,
      steps: line.steps,
      note: line.note,
    };
  }

  async function tablets(f: { buildingId?: string | null }): Promise<RoomReport> {
    const list = await prisma.roomTablet.findMany({
      where: { revokedAt: null, ...(f.buildingId ? { room: { buildingId: f.buildingId } } : {}) },
      include: { room: { include: { building: { select: { name: true, timeZone: true } } } } },
      orderBy: [{ name: 'asc' }],
    });
    // Several doors per room (Dec 2026): a room's screens together — by room, then by screen name.
    const byText = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
    list.sort((a, b) => byText(roomLabel(a.room, a.room.building), roomLabel(b.room, b.room.building)) || byText(a.name, b.name));
    const t = now().getTime();
    return {
      kind: 'tablets',
      title: ROOM_REPORTS.tablets.title,
      from: null,
      to: null,
      columns: [
        { key: 'name', header: 'Door screen' },
        { key: 'room', header: 'Room' },
        { key: 'state', header: 'State' },
        { key: 'lastSeen', header: 'Last seen' },
        { key: 'battery', header: 'Battery %', kind: 'percent' },
        { key: 'version', header: 'Version' },
      ],
      rows: list.map((x) => {
        const tz = x.room.building.timeZone || deps.timeZone;
        return {
          name: x.name,
          room: roomLabel(x.room, x.room.building),
          state: !x.pairedAt ? 'Waiting to be paired' : x.lastSeenAt && t - x.lastSeenAt.getTime() <= ONLINE_WITHIN_MS ? 'Online' : 'Offline',
          lastSeen: x.lastSeenAt ? `${formatDay(dayOf(x.lastSeenAt, tz))} ${clock(x.lastSeenAt, tz)}` : '—',
          battery: x.battery,
          version: x.appVersion ?? '—',
        };
      }),
    };
  }

  /** `history`: the bookings list carries every booking's history too (for Excel). */
  async function report(kind: RoomReportKind, f: RoomReportFilter, opts: { history?: boolean } = {}): Promise<RoomReport> {
    const r = kind === 'usage' ? await usage(f) : kind === 'no-shows' ? await noShows(f) : kind === 'bookings' ? await bookings(f, opts) : await tablets(f);
    return { ...r, filters: await filterWords(kind, f) };
  }

  /** Review 1.34.0: the filters a report used, named — so a downloaded file says what it holds. */
  async function filterWords(kind: RoomReportKind, f: RoomReportFilter): Promise<string[]> {
    const out: string[] = [];
    if (f.buildingId && !f.roomId) {
      const b = await prisma.building.findUnique({ where: { id: f.buildingId }, select: { name: true } });
      if (b) out.push(`Building: ${b.name}`);
    }
    if (kind === 'tablets') return out;
    if (f.roomId) {
      const r = await prisma.room.findUnique({ where: { id: f.roomId }, include: { building: { select: { name: true } } } });
      if (r) out.push(`Room: ${roomLabel(r, r.building)}`);
    }
    if (kind !== 'bookings') return out;
    if (f.personId) {
      const u = await prisma.user.findUnique({ where: { id: f.personId }, select: { firstName: true, lastName: true } });
      if (u) out.push(`Person: ${nameOf(u)}`);
    }
    if (f.status) out.push(`Status: ${STATUS_WORD[f.status]}`);
    if (f.companyId) {
      const c = await prisma.company.findUnique({ where: { id: f.companyId }, select: { name: true } });
      if (c) out.push(`Company: ${c.name}`);
    }
    if (f.projectId) {
      const p = await prisma.project.findUnique({ where: { id: f.projectId }, select: { name: true } });
      if (p) out.push(`Project: ${p.name}`);
    }
    return out;
  }

  return { report, usage, noShows, bookings, tablets, history };
}

export type RoomReports = ReturnType<typeof createRoomReports>;

// ── Arabic version (Dec 2026) ─────────────────────────────────────────────────────────────────
// A download is in the language of the person who downloads it. The report service builds the report in English (the
// screen's JSON stays English); roomReportIn turns a downloaded report's fixed words, dates and times into Arabic, by
// its columns (names, titles, rooms and notes people typed stay as written). The builders then set their own words
// through W (set at the start of each: they are synchronous).
let W = words('en');
const L = (text: string, vars?: Record<string, string | number>) => W.t(text, vars);
const ar = () => W.lang === 'ar';

/**
 * Excel needs no direction marks (it orders each cell itself): the PDF's isolates (FSI/PDI) are taken out of every
 * text of an Arabic workbook, so a cell holds exactly the words (filters and copies work).
 */
const MARKS = /[\u2066-\u2069]/g;
function withoutMarks(sheets: XlsxSheet[]): XlsxSheet[] {
  const plain = <T>(v: T): T => (typeof v === 'string' ? (v.replace(MARKS, '') as T) : v);
  return sheets.map((s) => ({
    ...s,
    name: plain(s.name),
    ...(s.title !== undefined ? { title: plain(s.title) } : {}),
    ...(s.notes ? { notes: s.notes.map(plain) } : {}),
    columns: s.columns.map((c) => ({ ...c, header: plain(c.header) })),
    rows: s.rows.map((r) => r.map(plain)),
  }));
}

/**
 * A word with a meaning of its own in the rooms reports ("Booked" a status, a column, a step; "Declined" a booking,
 * not a person): the catalog's `context|word` when there is one, else the word's usual translation.
 */
const inContext = (t: (text: string, vars?: undefined, context?: string) => string, text: string, context: string) => {
  const own = t(text, undefined, context);
  return own !== text ? own : t(text);
};
/** A column name (context 'room-column'). */
const LC = (text: string) => inContext(W.t, text, 'room-column');

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** "Tue 12 Jan 2027, 9:00 AM–10:00 AM" → "الثلاثاء 12 يناير 2027، 9:00 ص–10:00 ص" (the report's own dates and times). */
export function arabicDates(s: string): string {
  return s
    .replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (?=\d)/g, (_, d: string) => `${WEEKDAYS_AR[WEEKDAYS_EN.indexOf(d)]} `)
    .replace(/(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (_, d: string, m: string) => `${d} ${MONTHS_AR[MONTHS_EN.indexOf(m)]}`)
    .replace(/(\d)[\s\u202f]?(AM|PM)\b/g, (_, d: string, x: string) => `${d} ${x === 'AM' ? 'ص' : 'م'}`)
    .replace(/([\d\u0600-\u06FF]), (?=\d)/g, '$1، ');
}

/** Words that are the report's own (exact), translated; anything else (a person's name, a title) stays as written. */
const OWN_WORDS = new Set([
  ...Object.values(STATUS_WORD),
  ...Object.values(MEETING_STATUS_WORD),
  'Deleted',
  'Door screen',
  'Meeting',
  'Website',
  'From the desk',
  'By itself',
  'Online',
  'Offline',
  'Waiting to be paired',
  'Automatic',
  'A removed account',
  'Not recorded',
  'The system',
  'Someone at the door',
  'Room booking',
  'All bookings',
  'No company',
  'No project',
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'None',
  'Yes',
  'No',
  'Private',
  'Checked in at once',
  'Note',
  // History steps
  'Booked',
  'Booked now',
  'Sent for approval',
  'Sent for approval again',
  'Changed',
  'Meeting changed',
  'Approved',
  'Checked in',
  'Extended',
  'Ended early',
  'Released — nobody checked in',
  NOT_RECORDED,
]);
/** A step of a booking's history (context 'room-step'): "Booked" = it was booked. */
const STEP_WORDS = new Set(['Booked', 'Booked now', 'Sent for approval', 'Sent for approval again', 'Changed', 'Meeting changed', 'Approved', 'Declined', 'Checked in', 'Extended', 'Ended early', 'Released — nobody checked in', 'Cancelled']);

/**
 * A downloaded report in a language: English as it is; in Arabic its title, columns, fixed words, dates and times.
 * (The service's report is English: the on-screen JSON is unchanged.)
 */
export function roomReportIn(r: RoomReport, lang: Lang): RoomReport {
  if (lang !== 'ar') return r;
  const tr = words(lang);
  const t = tr.t;
  const ownWord = (v: string) => (OWN_WORDS.has(v) ? inContext(t, v, 'room') : v);
  const stepWord = (v: string) => (STEP_WORDS.has(v) ? inContext(t, v, 'room-step') : ownWord(v));
  const title = (v: string) => {
    const m = /^(.*) \(Private\)$/s.exec(v);
    return m ? t('{title} (Private)', { title: isolate(ownWord(m[1]!)) }) : ownWord(v);
  };
  const what = (v: string) => {
    let m = /^Nobody checked in — released(?: at (.+))?$/.exec(v);
    if (m) return m[1] ? t('Nobody checked in — released at {time}', { time: arabicDates(m[1]) }) : t('Nobody checked in — released');
    m = /^Ended early(?: at (.+))?$/.exec(v);
    if (m) return m[1] ? t('Ended early at {time}', { time: arabicDates(m[1]) }) : t('Ended early');
    return v;
  };
  const DATED = new Set(['day', 'time', 'start', 'end', 'actualEnd', 'checkedIn', 'bookedOn', 'decidedOn', 'cancelledOn', 'lastSeen']);
  const WORDY = new Set(['status', 'meetingStatus', 'source', 'state', 'decidedBy', 'cancelledBy']);
  const cellIn = (key: string, v: string | number | null): string | number | null => {
    if (typeof v !== 'string') return v;
    if (DATED.has(key)) return arabicDates(v);
    if (WORDY.has(key)) return ownWord(v);
    if (key === 'title') return title(v);
    if (key === 'what') return what(v);
    return v;
  };
  /** A history detail line: "Room: Room 2 · HQ → Room 1 · HQ", "For Omar Said", "At Door 1", a word. */
  const detail = (line: string) => {
    const m = /^(Time|Room|Title|Private|Company|Project|Starts|Ends|Place|Reason): (.*)$/s.exec(line);
    if (m) return t('{label}: {value}', { label: t(m[1]!), value: m[2]!.split(' → ').map((x) => isolate(OWN_WORDS.has(x) ? t(x) : arabicDates(x))).join(' ← ') });
    const f = /^For (.+)$/s.exec(line);
    if (f) return t('For {name}', { name: isolate(f[1]!) });
    const a = /^At (.+)$/s.exec(line);
    if (a) return t('At {screen}', { screen: isolate(a[1]!) });
    return ownWord(line);
  };
  const filter = (line: string) => {
    const m = /^(Building|Room|Person|Status|Company|Project): (.*)$/s.exec(line);
    if (!m) return line;
    return t(`${m[1]}: {name}`, { name: m[1] === 'Status' ? ownWord(m[2]!) : isolate(m[2]!) });
  };
  const totals = (x: TotalsRow): TotalsRow => ({ ...x, name: ownWord(x.name) });
  const insights = r.insights;
  return {
    ...r,
    title: t(r.title),
    columns: r.columns.map((c) => ({ ...c, header: inContext(t, c.header, 'room-column') })),
    rows: r.rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cellIn(k, v)]))),
    ...(r.summary
      ? {
          summary: r.summary.map((s) => ({
            label: inContext(t, s.label, 'room-column'),
            value:
              s.label === 'By status'
                ? s.value
                    .split(' · ')
                    .map((part) => {
                      const m = /^(.*) (\d+)$/.exec(part);
                      return m ? `${ownWord(m[1]!)} ${m[2]}` : part;
                    })
                    .join(' · ')
                : s.value,
          })),
        }
      : {}),
    ...(insights
      ? {
          insights: {
            ...insights,
            totals: totals(insights.totals),
            byRoom: insights.byRoom.map(totals),
            byCompany: insights.byCompany.map(totals),
            byProject: insights.byProject.map(totals),
            byOrganizer: insights.byOrganizer.map(totals),
            weekdays: insights.weekdays.map((d) => ({ ...d, day: ownWord(d.day) })),
            heat: { ...insights.heat, rows: insights.heat.rows.map((row) => ({ ...row, day: ownWord(row.day) })) },
            overTime: {
              ...insights.overTime,
              points: insights.overTime.points.map((p) => {
                const m = /^Week of (.+)$/.exec(p.label);
                return { ...p, label: m ? t('Week of {day}', { day: arabicDates(m[1]!) }) : arabicDates(p.label) };
              }),
            },
            ways: insights.ways.map((w) => ({ ...w, way: ownWord(w.way) as typeof w.way })),
          },
        }
      : {}),
    ...(r.history
      ? {
          history: r.history.map((h) => ({
            ...h,
            day: arabicDates(h.day),
            time: arabicDates(h.time),
            title: title(h.title),
            steps: h.steps.map((st) => ({ ...st, when: arabicDates(st.when), what: stepWord(st.what), details: st.details.map(detail), who: st.who == null ? null : ownWord(st.who), where: st.where == null ? null : (ownWord(st.where) as typeof st.where) })),
            note: h.note == null ? null : ownWord(h.note),
          })),
        }
      : {}),
    ...(r.filters ? { filters: r.filters.map(filter) } : {}),
  };
}

const periodWords = (r: RoomReport) =>
  ar()
    ? [r.from && r.to ? `${formatDay(r.from, {}, W.lang)} – ${formatDay(r.to, {}, W.lang)}` : L('Now'), ...(r.filters ?? [])].join(' · ')
    : [r.from && r.to ? `${formatDay(r.from)} – ${formatDay(r.to)}` : 'Now', ...(r.filters ?? [])].join(' · ');

const summaryLine = (r: RoomReport) => (r.summary?.length ? r.summary.map((x) => (ar() ? L('{label}: {value}', { label: x.label, value: x.value }) : `${x.label}: ${x.value}`)).join(' · ') : null);

const DAY_WORDS = /^(\d{1,2}) ([A-Za-z]{3}|[\u0621-\u064A]+) (\d{4})(?:[,،] (\d{1,2}):(\d{2})[\s\u202f](AM|PM|ص|م))?$/;
/** '12 Jan 2027' or '12 Jan 2027, 7:00 AM' (or in Arabic) as a real Excel day or time; null when it is neither. */
function dateOf(v: XlsxValue): { date: string } | null {
  const m = typeof v === 'string' ? DAY_WORDS.exec(v.replace(MARKS, '').trim()) : null;
  if (!m) return null;
  const month = Math.max(MONTHS_EN.indexOf(m[2]!), MONTHS_AR.indexOf(m[2]!));
  if (month < 0) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${m[3]}-${two(month + 1)}-${two(Number(m[1]))}`;
  return { date: m[4] ? `${day} ${two((Number(m[4]) % 12) + (m[6] === 'PM' || m[6] === 'م' ? 12 : 0))}:${m[5]}` : day };
}

/** The columns that hold only days (or only times) become real Excel dates, so they sort and filter as dates. */
function realDates(columns: XlsxColumn[], rows: XlsxValue[][]): { columns: XlsxColumn[]; rows: XlsxValue[][] } {
  const kinds = columns.map((c, ci) => {
    if ((c.kind ?? 'text') !== 'text') return null;
    const filled = rows.map((r) => r[ci]).filter((v) => v !== null && v !== undefined && v !== '');
    const dates = filled.map(dateOf);
    if (!filled.length || dates.some((d) => !d)) return null;
    return dates.some((d) => d!.date.length > 10) ? ('datetime' as const) : ('date' as const);
  });
  return {
    columns: columns.map((c, ci) => (kinds[ci] ? { ...c, kind: kinds[ci]! } : c)),
    rows: rows.map((r) => r.map((v, ci) => (kinds[ci] ? dateOf(v) : v))),
  };
}

/** `lang`: the report is already in it (roomReportIn); this sets the workbook's own words and right-to-left sheets. */
export function roomReportXlsx(r: RoomReport, generatedAt: Date, lang: Lang = 'en'): Buffer {
  W = words(lang);
  const wide = new Set(['title', 'notes', 'what', 'declineReason']);
  const { columns, rows } = realDates(
    r.columns.map((c): XlsxColumn => ({ header: c.header, kind: c.kind ?? 'text', wrap: wide.has(c.key) })),
    r.rows.map((row) => r.columns.map((c): XlsxValue => row[c.key] ?? null)),
  );
  const totals = summaryLine(r);
  const sheets: XlsxSheet[] = [{ name: r.title.slice(0, 31), title: r.title, notes: [periodWords(r), ...(totals ? [totals] : [])], columns, rows }];
  if (r.insights) sheets.push(summarySheet(r, r.insights));
  if (r.history) {
    const h = historySheet(r, r.history);
    sheets.push({ ...h, ...realDates(h.columns, h.rows) });
  }
  return ar() ? buildXlsx(withoutMarks(sheets), { title: r.title.replace(MARKS, ''), brand: BRAND, lang: W.lang }, generatedAt) : buildXlsx(sheets, { title: r.title, brand: BRAND }, generatedAt);
}

/** The totals tables, as the PDF and the screen show them: by what, and each group's rows. */
export function totalsTables(x: RoomBookingInsights): Array<{ by: string; title: string; rows: TotalsRow[] }> {
  return [
    { by: LC('Room'), title: L('Totals by room'), rows: x.byRoom },
    { by: LC('Company'), title: L('Totals by company'), rows: x.byCompany },
    { by: LC('Project'), title: L('Totals by project'), rows: x.byProject },
    { by: LC('Organizer'), title: L('Totals by organizer'), rows: x.byOrganizer },
  ];
}

/** 1.34.0 Excel "Summary": the totals tables in one table (the first column says which). */
function summarySheet(r: RoomReport, x: RoomBookingInsights): XlsxSheet {
  const line = (by: string, t: TotalsRow): XlsxValue[] => [by, t.name, t.bookings, t.hoursBooked, t.hoursUsed, t.noShows];
  return {
    name: L('Summary'),
    title: ar() ? L('{title}: summary', { title: r.title }) : `${r.title}: summary`,
    notes: [periodWords(r), L('Hours booked: bookings that held the room. Hours used: until they ended or were freed. No-shows: released because nobody checked in.')],
    columns: [
      { header: LC('Totals by') },
      { header: LC('Name'), wrap: true },
      { header: LC('Bookings'), kind: 'integer' },
      { header: LC('Hours booked'), kind: 'number' },
      { header: LC('Hours used'), kind: 'number' },
      { header: LC('No-shows'), kind: 'integer' },
    ],
    rows: [line(L('All'), x.totals), ...totalsTables(x).flatMap((t) => t.rows.map((row) => line(t.by, row)))],
  };
}

/** 1.34.0 Excel "History": one row per step of every booking (and a note where its changes weren't recorded). */
function historySheet(r: RoomReport, list: BookingHistoryRow[]): XlsxSheet {
  return {
    name: L('History'),
    title: ar() ? L('{title}: history', { title: r.title }) : `${r.title}: history`,
    notes: [periodWords(r), L('Times are in each building’s time zone.')],
    columns: [
      { header: LC('Date') },
      { header: LC('Time') },
      { header: LC('Room') },
      { header: LC('Meeting or booking'), wrap: true },
      { header: LC('What happened') },
      { header: LC('Details'), wrap: true },
      { header: LC('Who') },
      { header: LC('Where') },
      { header: LC('When') },
    ],
    rows: list.flatMap((h) => [
      ...h.steps.map((st): XlsxValue[] => [h.day, h.time, h.room, h.title, st.what, st.details.join(ar() ? '؛ ' : '; ') || null, st.who, st.where, st.when]),
      ...(h.note ? [[h.day, h.time, h.room, h.title, L('Note'), h.note, null, null, null] as XlsxValue[]] : []),
    ]),
  };
}

type Row = RoomReport['rows'][number];
const cell = (v: string | number | null | undefined) => (v == null || v === '' ? null : String(v));
const joined = (parts: Array<string | null | false | undefined>) => parts.filter(Boolean).join(' · ') || '—';
/** A name or a title inside an Arabic phrase keeps its own direction (English: as written). */
const iso = (s: string) => (ar() ? isolate(s) : s);

/**
 * The bookings record on landscape A4: 23 facts don't fit side by side, so related ones share a column (the time,
 * the room and building, who and when it was booked, the lengths, and what happened after, with the meeting's status) — Excel has each alone.
 */
function bookingsPdfTable(rows: Row[]): { columns: Array<{ header: string; align?: 'right'; nowrap?: boolean }>; cells: string[][] } {
  return {
    columns: [
      { header: LC('Date'), nowrap: true },
      { header: LC('Time'), nowrap: true },
      { header: LC('Room') },
      { header: LC('Meeting or booking') },
      { header: LC('For') },
      { header: LC('Organizer') },
      { header: LC('Booked') },
      { header: LC('Source') },
      { header: LC('Invited'), align: 'right', nowrap: true },
      { header: LC('Status') },
      { header: LC('Minutes (planned · used)') },
      { header: LC('What happened') },
    ],
    cells: rows.map((x) => [
      cell(x.day) ?? '—',
      `${x.start}–${x.end}`,
      joined([cell(x.room), cell(x.building)]),
      cell(x.title) ?? '—',
      joined([cell(x.company), cell(x.project)]),
      cell(x.organizer) ?? '—',
      joined([x.bookedBy !== x.organizer && cell(x.bookedBy) ? (ar() ? L('by {name}', { name: iso(String(x.bookedBy)) }) : `by ${x.bookedBy}`) : null, cell(x.bookedOn)]),
      cell(x.source) ?? '—',
      cell(x.invited) ?? '—',
      cell(x.status) ?? '—',
      `${x.planned ?? '—'} · ${x.used ?? '—'}`,
      joined([
        x.meetingStatus ? (ar() ? L('Meeting: {status}', { status: String(x.meetingStatus) }) : `Meeting: ${x.meetingStatus}`) : null,
        x.checkedIn ? (ar() ? L('Checked in {time}', { time: String(x.checkedIn) }) : `Checked in ${x.checkedIn}`) : null,
        x.actualEnd ? (ar() ? L('Ended {time}', { time: String(x.actualEnd) }) : `Ended ${x.actualEnd}`) : null,
        x.decidedBy
          ? ar()
            ? L(x.decidedOn ? 'Decided by {name}, {when}' : 'Decided by {name}', { name: iso(String(x.decidedBy)), when: String(x.decidedOn ?? '') })
            : `Decided by ${x.decidedBy}${x.decidedOn ? `, ${x.decidedOn}` : ''}`
          : null,
        x.declineReason ? (ar() ? L('Reason: {reason}', { reason: iso(String(x.declineReason)) }) : `Reason: ${x.declineReason}`) : null,
        x.cancelledBy
          ? ar()
            ? L(x.cancelledOn ? 'Cancelled by {name}, {when}' : 'Cancelled by {name}', { name: iso(String(x.cancelledBy)), when: String(x.cancelledOn ?? '') })
            : `Cancelled by ${x.cancelledBy}${x.cancelledOn ? `, ${x.cancelledOn}` : ''}`
          : null,
        cell(x.notes),
      ]),
    ]),
  };
}

/** Bars on the landscape page stop here, so each value stays near its label (points). */
const BAR_LIST_WIDTH = 460;

/**
 * 1.34.0: the PDF's first part — the summaries and charts. Every chart has its numbers written beside it (bars with
 * their values, the heat map's cells with their counts), so nothing is told by colour alone.
 */
function insightsPdf(doc: PdfDocument, x: RoomBookingInsights): void {
  doc.statTiles([
    { label: LC('Bookings'), value: String(x.totals.bookings) },
    { label: LC('Hours booked'), value: String(x.totals.hoursBooked) },
    { label: LC('Hours used'), value: String(x.totals.hoursUsed) },
    { label: LC('No-shows'), value: String(x.totals.noShows), tone: x.totals.noShows ? 'warning' : 'muted' },
  ]);
  const num = (n: number) => String(n);
  for (const t of totalsTables(x)) {
    if (!t.rows.length) continue;
    doc.heading(t.title, { keepWith: 40 });
    doc.table(
      [{ header: t.by }, { header: LC('Bookings'), align: 'right', nowrap: true }, { header: LC('Hours booked'), align: 'right', nowrap: true }, { header: LC('Hours used'), align: 'right', nowrap: true }, { header: LC('No-shows'), align: 'right', nowrap: true }],
      t.rows.map((row) => [row.name, num(row.bookings), num(row.hoursBooked), num(row.hoursUsed), num(row.noShows)]),
      { wide: 0 },
    );
  }
  doc.heading(L('Busiest days'), { keepWith: 110 });
  doc.barList(x.weekdays.map((d) => ({ label: d.day, value: d.bookings })), { maxWidth: BAR_LIST_WIDTH });
  doc.heading(L('How bookings were made'), { keepWith: 80 });
  doc.barList(x.ways.map((w) => ({ label: w.way, value: w.bookings })), { maxWidth: BAR_LIST_WIDTH });
  doc.text(
    ar()
      ? L('Changed {changed} · Cancelled {cancelled} · Declined {declined} · Released for no check-in {released}', { ...x.outcomes })
      : `Changed ${x.outcomes.changed} · Cancelled ${x.outcomes.cancelled} · Declined ${x.outcomes.declined} · Released for no check-in ${x.outcomes.released}`,
    { gap: 6 },
  );
  doc.heading(L('Busiest hours (bookings in the room during each hour)'), { keepWith: 140 });
  heatMapPdf(doc, x.heat);
  doc.heading(x.overTime.unit === 'week' ? L('Bookings over time (per week)') : L('Bookings over time (per day)'), { keepWith: 150 });
  if (x.overTime.points.length > 1)
    doc.lineChart({
      labels: x.overTime.points.map((p) => p.label),
      series: [
        { name: L('Bookings'), values: x.overTime.points.map((p) => p.bookings), color: PDF_BRAND },
        { name: L('Hours booked'), values: x.overTime.points.map((p) => p.hours), color: MUTED },
      ],
      height: 100,
    });
  else doc.barList(x.overTime.points.flatMap((p) => [{ label: ar() ? L('{day}: bookings', { day: p.label }) : `${p.label}: bookings`, value: p.bookings }, { label: ar() ? L('{day}: hours booked', { day: p.label }) : `${p.label}: hours booked`, value: p.hours }]));
  // The chart's numbers in words too: the busiest day (or week) by bookings and by hours.
  const top = (k: 'bookings' | 'hours') => x.overTime.points.reduce((m, p) => (p[k] > m[k] ? p : m), x.overTime.points[0]!);
  if (x.overTime.points.length > 1 && top('bookings').bookings > 0)
    note(
      doc,
      ar()
        ? L('Most bookings: {day} ({bookings}). Most hours booked: {hoursDay} ({hours}).', { day: top('bookings').label, bookings: top('bookings').bookings, hoursDay: top('hours').label, hours: top('hours').hours })
        : `Most bookings: ${top('bookings').label} (${top('bookings').bookings}). Most hours booked: ${top('hours').label} (${top('hours').hours}).`,
    );
}

/** The weekday × hour grid: each cell has its number; a darker cell is busier (the number says how busy). */
function heatMapPdf(doc: PdfDocument, heat: RoomBookingInsights['heat']): void {
  const rowH = 15;
  const labelW = 62;
  const height = rowH * (heat.rows.length + 1) + 4;
  doc.canvas(height, (p) => {
    const cellW = Math.min(46, (p.width - labelW) / Math.max(1, heat.hours.length));
    heat.hours.forEach((h, i) => p.text(labelW + i * cellW, 2, hourWord(h), { size: 6.5, color: MUTED, align: 'center', maxWidth: cellW }));
    heat.rows.forEach((row, r) => {
      const y = rowH * (r + 1);
      p.text(0, y + 3, row.day, { size: 7.5, maxWidth: labelW - 4 });
      row.counts.forEach((n, i) => {
        const x = labelW + i * cellW;
        const k = heat.max ? n / heat.max : 0;
        p.rect(x + 0.5, y + 0.5, cellW - 1, rowH - 1, n ? mixHex(SOFT, PDF_BRAND, 0.15 + 0.75 * k) : SOFT);
        if (n) p.text(x, y + 3.5, String(n), { size: 7, bold: true, color: k > 0.5 ? '#FFFFFF' : INK, align: 'center', maxWidth: cellW });
      });
    });
  });
}

const hourWord = (h: number) => (ar() ? (h === 0 ? '12ص' : h < 12 ? `${h}ص` : h === 12 ? '12م' : `${h - 12}م`) : h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
function mixHex(a: string, b: string, k: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** Arabic: pagePdf's document (landscape, the standard header) set right to left, with its words in Arabic. */
function arabicPagePdf(title: string, meta: PdfMeta, header: { subtitle: string; filters: string[] }): PdfDocument {
  const doc = new PdfDocument({
    orientation: 'landscape',
    title,
    runningTitle: title,
    footer: { company: meta.company?.companyName ?? resolveBrand().companyName, printed: printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy, isolate, W.lang) },
    palette: { brand: BRAND },
    ...(meta.company?.logo ? { logo: meta.company.logo } : {}),
    lang: W.lang,
  });
  const details = header.filters.map((x) => x.trim()).filter(Boolean);
  doc.reportHeader({ title, subtitle: header.subtitle, ...(details.length ? { details: [details.join(' · ')] } : {}) });
  return doc;
}

/** `lang`: the report is already in it (roomReportIn); this sets the document's own words and direction. */
export function roomReportPdf(r: RoomReport, meta: PdfMeta, lang: Lang = 'en'): Buffer {
  W = words(lang);
  const doc = ar() ? arabicPagePdf(r.title, meta, { subtitle: L('Meeting rooms'), filters: [periodWords(r)] }) : pagePdf(r.title, meta, { subtitle: 'Meeting rooms', filters: [periodWords(r)] });
  const totals = summaryLine(r);
  if (totals) doc.text(totals, { gap: 6 });
  if (r.insights && r.rows.length) {
    insightsPdf(doc, r.insights);
    doc.heading(L('Bookings'), { keepWith: 80 });
  }
  if (!r.rows.length) doc.text(L('Nothing for this period.'), {});
  else if (r.kind === 'bookings') {
    const t = bookingsPdfTable(r.rows);
    doc.table(t.columns, t.cells, { wide: 10 });
  } else
    doc.table(
      r.columns.map((c) => ({ header: c.header, ...(c.kind && c.kind !== 'text' ? { align: 'right' as const, nowrap: true } : {}) })),
      r.rows.map((row) => r.columns.map((c) => (row[c.key] == null ? '—' : c.kind === 'percent' ? `${row[c.key]}%` : String(row[c.key])))),
    );
  return doc.build();
}

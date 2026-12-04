import type { MeetingStatus, Prisma, PrismaClient, RoomBookingStatus } from '@prisma/client';
import { ValidationError } from '../../lib/http-errors';
import { buildXlsx, type XlsxColumn, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDay } from '../../lib/export-format';
import { pagePdf, type PdfMeta } from '../page-pdfs/page-pdf-kit';
import { ONLINE_WITHIN_MS } from './room-door';
import { roomLabel, wallTime } from './room-rules';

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
/** Bookings that held the room at their time (counted as booked hours). */
const HELD: ReadonlySet<RoomBookingStatus> = new Set(['CONFIRMED', 'CHECKED_IN', 'ENDED_EARLY', 'RELEASED']);

/** How a booking was made: at a door screen, for a meeting, or on the website (a room booked on its own). */
export function bookingSource(b: { atDoor: boolean; meetingId: string | null }): 'Door screen' | 'Meeting' | 'Website' {
  return b.atDoor ? 'Door screen' : b.meetingId ? 'Meeting' : 'Website';
}

type UseFacts = { status: RoomBookingStatus | string; startAt: Date; endAt: Date; freedAt: Date | null };
const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

/**
 * Minutes the room was in use: a held booking up to its end (or now, while it runs); ended early, until it was
 * freed; released for no check-in, none. Null when it never held the room (cancelled, declined, waiting, taken) or
 * hasn't started yet.
 */
export function usedMinutes(b: UseFacts, now: Date): number | null {
  if (b.status === 'RELEASED') return 0;
  if (b.status === 'ENDED_EARLY') return minutesBetween(b.startAt, b.freedAt ?? b.endAt);
  if (b.status !== 'CONFIRMED' && b.status !== 'CHECKED_IN') return null;
  if (b.startAt > now) return null;
  return minutesBetween(b.startAt, b.endAt < now ? b.endAt : now);
}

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

const hoursWord = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);

/** The record's totals: how many, by status, hours booked (held bookings) and used, no-shows. */
export function bookingSummary(list: UseFacts[], now: Date): Array<{ label: string; value: string }> {
  const count = new Map<string, number>();
  for (const b of list) count.set(b.status, (count.get(b.status) ?? 0) + 1);
  const byStatus = SUMMARY_ORDER.filter((st) => count.get(st)).map((st) => `${STATUS_WORD[st]} ${count.get(st)}`);
  const booked = list.filter((b) => HELD.has(b.status as RoomBookingStatus)).reduce((n, b) => n + minutesBetween(b.startAt, b.endAt), 0);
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
        meeting: { select: { title: true, status: true, deletedAt: true, _count: { select: { attendees: true } } } },
        organizer: { select: { firstName: true, lastName: true } },
        createdBy: { select: { firstName: true, lastName: true } },
        cancelledBy: { select: { firstName: true, lastName: true } },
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

  async function usage(f: RoomReportFilter): Promise<RoomReport> {
    const list = await bookingsIn(f);
    const rooms = await prisma.room.findMany({ where: { ...(f.roomId ? { id: f.roomId } : { archivedAt: null }), ...(f.buildingId ? { buildingId: f.buildingId } : {}) }, include: { building: { select: { name: true } } }, orderBy: [{ name: 'asc' }] });
    const days: number[] = [];
    for (let t = Date.parse(`${f.from}T12:00:00Z`); t <= Date.parse(`${f.to}T12:00:00Z`); t += DAY_MS) days.push(new Date(t).getUTCDay());
    const rows = rooms.map((r) => {
      const mine = list.filter((b) => b.roomId === r.id);
      const used = mine.filter((b) => b.status === 'CONFIRMED' || b.status === 'CHECKED_IN' || b.status === 'ENDED_EARLY');
      const minutes = used.reduce((n, b) => n + ((b.status === 'ENDED_EARLY' && b.freedAt ? b.freedAt : b.endAt).getTime() - b.startAt.getTime()) / 60_000, 0);
      const openDays = Array.isArray(r.openDays) ? (r.openDays as unknown[]) : null;
      const perDay = r.openFrom != null || r.openUntil != null ? (r.openUntil ?? 1440) - (r.openFrom ?? 0) : DEFAULT_OPEN_MINUTES;
      const open = days.filter((d) => !openDays || openDays.includes(d)).length * perDay;
      return {
        room: r.name,
        building: r.building.name,
        bookings: used.length,
        hours: Math.round((minutes / 60) * 10) / 10,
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

  /**
   * Owner, 4 Dec 2026 ("a complete room booking record with complete report"): every booking of the period — kept
   * for good, whatever happened to it — with when, where, who, how it was made, what became of it and who decided
   * or cancelled it; the totals above. Administrators only, so private titles are shown, marked "(Private)".
   */
  async function bookings(f: RoomReportFilter): Promise<RoomReport> {
    const list = await bookingsIn(f, {
      ...(f.personId ? { OR: [{ organizerId: f.personId }, { createdById: f.personId }] } : {}),
      ...(f.status ? { status: f.status } : {}),
    });
    const deciders = [...new Set(list.map((b) => b.decidedById).filter((x): x is string => !!x))];
    const decidedBy = new Map(
      deciders.length ? (await prisma.user.findMany({ where: { id: { in: deciders } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, nameOf(u)] as const) : [],
    );
    const t = now();
    const since = await recordStart();
    const stamp = (d: Date | null, tz: string) => (d ? `${formatDay(dayOf(d, tz))}, ${clock(d, tz)}` : null);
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
          day: formatDay(dayOf(b.startAt, b.tz)),
          start: clock(b.startAt, b.tz),
          end: clock(b.endAt, b.tz),
          planned: minutesBetween(b.startAt, b.endAt),
          actualEnd: actualEnd ? clock(actualEnd, b.tz) : null,
          used: usedMinutes(b, t),
          building: b.room.building.name,
          room: b.room.name,
          title: `${titleOf(b)}${b.private ? ' (Private)' : ''}`,
          organizer: nameOf(b.organizer),
          bookedBy: nameOf(b.createdBy),
          bookedOn: stamp(b.createdAt, b.tz),
          source: bookingSource(b),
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
    };
  }

  async function tablets(f: { buildingId?: string | null }): Promise<RoomReport> {
    const list = await prisma.roomTablet.findMany({
      where: { revokedAt: null, ...(f.buildingId ? { room: { buildingId: f.buildingId } } : {}) },
      include: { room: { include: { building: { select: { name: true, timeZone: true } } } } },
      orderBy: [{ name: 'asc' }],
    });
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

  async function report(kind: RoomReportKind, f: RoomReportFilter): Promise<RoomReport> {
    if (kind === 'usage') return usage(f);
    if (kind === 'no-shows') return noShows(f);
    if (kind === 'bookings') return bookings(f);
    return tablets(f);
  }

  return { report, usage, noShows, bookings, tablets };
}

export type RoomReports = ReturnType<typeof createRoomReports>;

const periodWords = (r: RoomReport) => (r.from && r.to ? `${formatDay(r.from)} – ${formatDay(r.to)}` : 'Now');

const summaryLine = (r: RoomReport) => (r.summary?.length ? r.summary.map((x) => `${x.label}: ${x.value}`).join(' · ') : null);

export function roomReportXlsx(r: RoomReport, generatedAt: Date): Buffer {
  const wide = new Set(['title', 'notes', 'what', 'declineReason']);
  const columns: XlsxColumn[] = r.columns.map((c) => ({ header: c.header, kind: c.kind ?? 'text', wrap: wide.has(c.key) }));
  const rows: XlsxValue[][] = r.rows.map((row) => r.columns.map((c) => row[c.key] ?? null));
  const totals = summaryLine(r);
  return buildXlsx([{ name: r.title.slice(0, 31), title: r.title, notes: [periodWords(r), ...(totals ? [totals] : [])], columns, rows }], { title: r.title, brand: BRAND }, generatedAt);
}

type Row = RoomReport['rows'][number];
const cell = (v: string | number | null | undefined) => (v == null || v === '' ? null : String(v));
const joined = (parts: Array<string | null | false | undefined>) => parts.filter(Boolean).join(' · ') || '—';

/**
 * The bookings record on landscape A4: 23 facts don't fit side by side, so related ones share a column (the time,
 * the room and building, who and when it was booked, the lengths, and what happened after, with the meeting's status) — Excel has each alone.
 */
function bookingsPdfTable(rows: Row[]): { columns: Array<{ header: string; align?: 'right'; nowrap?: boolean }>; cells: string[][] } {
  return {
    columns: [
      { header: 'Date', nowrap: true },
      { header: 'Time', nowrap: true },
      { header: 'Room' },
      { header: 'Meeting or booking' },
      { header: 'Organizer' },
      { header: 'Booked' },
      { header: 'Source' },
      { header: 'Invited', align: 'right', nowrap: true },
      { header: 'Status' },
      { header: 'Minutes (planned · used)' },
      { header: 'What happened' },
    ],
    cells: rows.map((x) => [
      cell(x.day) ?? '—',
      `${x.start}–${x.end}`,
      joined([cell(x.room), cell(x.building)]),
      cell(x.title) ?? '—',
      cell(x.organizer) ?? '—',
      joined([x.bookedBy !== x.organizer && cell(x.bookedBy) ? `by ${x.bookedBy}` : null, cell(x.bookedOn)]),
      cell(x.source) ?? '—',
      cell(x.invited) ?? '—',
      cell(x.status) ?? '—',
      `${x.planned ?? '—'} · ${x.used ?? '—'}`,
      joined([
        x.meetingStatus ? `Meeting: ${x.meetingStatus}` : null,
        x.checkedIn ? `Checked in ${x.checkedIn}` : null,
        x.actualEnd ? `Ended ${x.actualEnd}` : null,
        x.decidedBy ? `Decided by ${x.decidedBy}${x.decidedOn ? `, ${x.decidedOn}` : ''}` : null,
        x.declineReason ? `Reason: ${x.declineReason}` : null,
        x.cancelledBy ? `Cancelled by ${x.cancelledBy}${x.cancelledOn ? `, ${x.cancelledOn}` : ''}` : null,
        cell(x.notes),
      ]),
    ]),
  };
}

export function roomReportPdf(r: RoomReport, meta: PdfMeta): Buffer {
  const doc = pagePdf(r.title, meta, { subtitle: 'Meeting rooms', filters: [periodWords(r)] });
  const totals = summaryLine(r);
  if (totals) doc.text(totals, { gap: 6 });
  if (!r.rows.length) doc.text('Nothing for this period.', {});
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

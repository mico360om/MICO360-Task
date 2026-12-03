import type { PrismaClient, RoomBookingStatus } from '@prisma/client';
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
}

export interface RoomReportFilter {
  from: string;
  to: string;
  buildingId?: string | null;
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

const DAY_MS = 86_400_000;
/** Hours counted as open when a room has no hours of its own (8:00 AM–6:00 PM). */
const DEFAULT_OPEN_MINUTES = 10 * 60;

export function createRoomReports(deps: { prisma: PrismaClient; timeZone: string; now?: () => Date }) {
  const { prisma } = deps;
  const now = () => deps.now?.() ?? new Date();
  const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
  const dayOf = (d: Date, tz: string) => wallTime(d, tz).day;

  function window(f: RoomReportFilter): { from: Date; to: Date } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !/^\d{4}-\d{2}-\d{2}$/.test(f.to) || f.from > f.to) throw new ValidationError('Pick a period (from — to).');
    const from = Date.parse(`${f.from}T00:00:00Z`);
    const to = Date.parse(`${f.to}T00:00:00Z`);
    if ((to - from) / DAY_MS > 366) throw new ValidationError('Pick a period of up to a year.');
    // Wide enough for any time zone; each booking is then kept by its own room's day.
    return { from: new Date(from - 14 * 3600_000), to: new Date(to + 38 * 3600_000) };
  }

  async function bookingsIn(f: RoomReportFilter) {
    const w = window(f);
    const rows = await prisma.roomBooking.findMany({
      where: { startAt: { lt: w.to, gte: w.from }, ...(f.buildingId ? { room: { buildingId: f.buildingId } } : {}) },
      include: {
        room: { include: { building: { select: { id: true, name: true, timeZone: true } } } },
        meeting: { select: { title: true } },
        organizer: { select: { firstName: true, lastName: true } },
      },
      orderBy: { startAt: 'asc' },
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
    const rooms = await prisma.room.findMany({ where: { archivedAt: null, ...(f.buildingId ? { buildingId: f.buildingId } : {}) }, include: { building: { select: { name: true } } }, orderBy: [{ name: 'asc' }] });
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

  async function bookings(f: RoomReportFilter): Promise<RoomReport> {
    const list = await bookingsIn(f);
    return {
      kind: 'bookings',
      title: ROOM_REPORTS.bookings.title,
      from: f.from,
      to: f.to,
      columns: [
        { key: 'day', header: 'Date' },
        { key: 'time', header: 'Time' },
        { key: 'room', header: 'Room' },
        { key: 'title', header: 'Meeting or booking' },
        { key: 'organizer', header: 'Organizer' },
        { key: 'status', header: 'Status' },
        { key: 'notes', header: 'Notes' },
      ],
      rows: list.map((b) => ({
        day: formatDay(dayOf(b.startAt, b.tz)),
        time: `${clock(b.startAt, b.tz)}–${clock(b.endAt, b.tz)}`,
        room: roomLabel(b.room, b.room.building),
        title: titleOf(b),
        organizer: nameOf(b.organizer),
        status: STATUS_WORD[b.status],
        notes: [b.atDoor ? 'Booked at the door' : null, b.private ? 'Private' : null, b.declineReason ? `Reason: ${b.declineReason}` : null].filter(Boolean).join(' · '),
      })),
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

export function roomReportXlsx(r: RoomReport, generatedAt: Date): Buffer {
  const columns: XlsxColumn[] = r.columns.map((c) => ({ header: c.header, kind: c.kind ?? 'text', wrap: c.key === 'title' || c.key === 'notes' || c.key === 'what' }));
  const rows: XlsxValue[][] = r.rows.map((row) => r.columns.map((c) => row[c.key] ?? null));
  return buildXlsx([{ name: r.title.slice(0, 31), title: r.title, notes: [periodWords(r)], columns, rows }], { title: r.title, brand: BRAND }, generatedAt);
}

export function roomReportPdf(r: RoomReport, meta: PdfMeta): Buffer {
  const doc = pagePdf(r.title, meta, { subtitle: 'Meeting rooms', filters: [periodWords(r)] });
  if (!r.rows.length) doc.text('Nothing for this period.', {});
  else
    doc.table(
      r.columns.map((c) => ({ header: c.header, ...(c.kind && c.kind !== 'text' ? { align: 'right' as const, nowrap: true } : {}) })),
      r.rows.map((row) => r.columns.map((c) => (row[c.key] == null ? '—' : c.kind === 'percent' ? `${row[c.key]}%` : String(row[c.key])))),
    );
  return doc.build();
}

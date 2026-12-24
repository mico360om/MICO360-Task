import { describe, it, expect } from 'vitest';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import { excelSerial } from '../../lib/xlsx-writer';
import { inspectPdf } from '../../lib/pdf-inspect';
import { bookingInsights } from './room-report-insights';
import { bookingSource, bookingSummary, cancelledByWord, meetingStatusWord, roomReportPdf, roomReportXlsx, usedMinutes, type RoomReport } from './room-reports';

// Owner, 4 Dec 2026: "a complete room booking record with complete report" — the parts that need no database
// (the full record itself has DB tests: tests/integration/room-records.test.ts).
const at = (hhmm: string) => new Date(`2027-01-12T${hhmm}:00Z`);
const now = at('13:00');

describe('the room booking record', () => {
  it('source: the door screen, a meeting, or the website', () => {
    expect(bookingSource({ atDoor: true, meetingId: null })).toBe('Door screen');
    expect(bookingSource({ atDoor: false, meetingId: 'm1' })).toBe('Meeting');
    expect(bookingSource({ atDoor: false, meetingId: null })).toBe('Website');
  });

  it('used minutes: held bookings up to now, ended early or released at the time they were freed; none for the rest', () => {
    const b = (status: string, extra: Record<string, unknown> = {}) => ({ status, startAt: at('09:00'), endAt: at('10:00'), freedAt: null, ...extra }) as Parameters<typeof usedMinutes>[0];
    expect(usedMinutes(b('CHECKED_IN'), now)).toBe(60);
    expect(usedMinutes(b('CONFIRMED'), at('09:15'))).toBe(15);
    expect(usedMinutes(b('CONFIRMED'), at('08:00'))).toBeNull();
    expect(usedMinutes(b('ENDED_EARLY', { freedAt: at('09:25') }), now)).toBe(25);
    expect(usedMinutes(b('RELEASED', { freedAt: at('09:10') }), now)).toBe(0);
    for (const s of ['CANCELLED', 'DECLINED', 'CLASH', 'PENDING']) expect(usedMinutes(b(s), now), s).toBeNull();
  });

  it('totals: count by status in a fixed order, hours booked (held only) and used, no-shows', () => {
    const list = [
      { status: 'CHECKED_IN', startAt: at('09:00'), endAt: at('10:00'), freedAt: null },
      { status: 'RELEASED', startAt: at('10:00'), endAt: at('10:30'), freedAt: at('10:10') },
      { status: 'CANCELLED', startAt: at('11:00'), endAt: at('12:00'), freedAt: null },
      { status: 'CHECKED_IN', startAt: at('11:00'), endAt: at('11:45'), freedAt: null },
    ] as Array<Parameters<typeof usedMinutes>[0]>;
    expect(bookingSummary(list, now)).toEqual([
      { label: 'Bookings', value: '4' },
      { label: 'By status', value: 'Checked in 2 · Released (no check-in) 1 · Cancelled 1' },
      { label: 'Hours booked', value: '2.3' },
      { label: 'Hours used', value: '1.8' },
      { label: 'No-shows', value: '1' },
    ]);
    expect(bookingSummary([], now)).toEqual([
      { label: 'Bookings', value: '0' },
      { label: 'By status', value: '—' },
      { label: 'Hours booked', value: '0' },
      { label: 'Hours used', value: '0' },
      { label: 'No-shows', value: '0' },
    ]);
  });

  it('owner, 4 Dec 2026: who cancelled — the person; else "Not recorded" for a cancel from before the record began, else "The system"', () => {
    const since = new Date('2026-12-05T10:00:00Z');
    expect(cancelledByWord({ cancelledAt: at('09:00'), cancelledBy: { firstName: 'Sara', lastName: 'Ali' } }, since)).toBe('Sara Ali');
    expect(cancelledByWord({ cancelledAt: new Date('2026-12-05T09:59:00Z'), cancelledBy: null }, since)).toBe('Not recorded');
    expect(cancelledByWord({ cancelledAt: since, cancelledBy: null }, since)).toBe('Not recorded');
    expect(cancelledByWord({ cancelledAt: new Date('2026-12-05T10:00:01Z'), cancelledBy: null }, since)).toBe('The system');
    expect(cancelledByWord({ cancelledAt: null, cancelledBy: null }, since)).toBeNull();
  });

  it('owner, 4 Dec 2026: the meeting status in plain words; "Deleted" when it is in the Recycle Bin; nothing with no meeting', () => {
    expect(meetingStatusWord(null)).toBeNull();
    expect(meetingStatusWord({ status: 'SCHEDULED', deletedAt: null })).toBe('Scheduled');
    expect(meetingStatusWord({ status: 'DRAFT', deletedAt: null })).toBe('Draft');
    expect(meetingStatusWord({ status: 'IN_PROGRESS', deletedAt: null })).toBe('In progress');
    expect(meetingStatusWord({ status: 'COMPLETED', deletedAt: null })).toBe('Completed');
    expect(meetingStatusWord({ status: 'CANCELLED', deletedAt: null })).toBe('Cancelled');
    expect(meetingStatusWord({ status: 'COMPLETED', deletedAt: at('09:00') })).toBe('Deleted');
  });

  it('owner, 4 Dec 2026: the PDF folds the meeting status into "What happened"; Excel has it as its own column', () => {
    const r: RoomReport = {
      kind: 'bookings',
      title: 'Room bookings',
      from: '2027-01-12',
      to: '2027-01-12',
      columns: [
        { key: 'day', header: 'Date' },
        { key: 'status', header: 'Status' },
        { key: 'meetingStatus', header: 'Meeting status' },
      ],
      rows: [{ day: '12 Jan 2027', start: '9:00 AM', end: '10:00 AM', title: 'Northwind review', status: 'Cancelled', meetingStatus: 'Deleted' }],
    };
    const pdf = inspectPdf(roomReportPdf(r, { generatedAt: now, timeZone: 'Asia/Muscat', generatedBy: 'Acme Admin' })).pages.flat().join(' ');
    expect(pdf).toContain('Meeting: Deleted');
    expect(pdf).not.toContain('Meeting status');
    const text = inspectXlsx(roomReportXlsx(r, now)).text.flat().join(' | ');
    expect(text).toContain('Status | Meeting status');
    expect(text).toContain('Cancelled | Deleted');
  });

  const wide: RoomReport = {
    kind: 'bookings',
    title: 'Room bookings',
    from: '2027-01-12',
    to: '2027-01-12',
    columns: [
      { key: 'day', header: 'Date' },
      { key: 'title', header: 'Meeting or booking' },
      { key: 'planned', header: 'Planned length (min)', kind: 'integer' },
      { key: 'notes', header: 'Notes' },
    ],
    rows: [{ day: '12 Jan 2027', title: 'Fabrikam site visit (Private)', planned: 60, notes: null }],
    summary: [{ label: 'Bookings', value: '1' }, { label: 'No-shows', value: '0' }],
  };

  it('the PDF carries the totals above the table', () => {
    const pdf = roomReportPdf(wide, { generatedAt: now, timeZone: 'Asia/Muscat', generatedBy: 'Acme Admin' });
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(inspectPdf(pdf).pages.flat().join(' ')).toContain('Bookings: 1');
  });

  it('Excel: every column, the totals as lines above the table', () => {
    const xlsx = roomReportXlsx(wide, now);
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    const text = inspectXlsx(xlsx).text.flat().join(' | ');
    expect(text).toContain('Bookings: 1 · No-shows: 0');
    expect(text).toContain('Planned length (min)');
    expect(text).toContain('Fabrikam site visit (Private)');
  });

  // 1.34.0 (owner, 6 Dec 2026): the summaries and charts, and every booking's history in Excel.
  const insights = bookingInsights(
    [
      { id: 'a', status: 'CHECKED_IN', startAt: at('05:00'), endAt: at('06:00'), freedAt: null, tz: 'Asia/Muscat', room: 'Room 1 · HQ', company: 'Contoso', project: 'Northwind tower', organizer: 'Omar Said', way: 'Website', changed: true },
      { id: 'b', status: 'RELEASED', startAt: at('07:00'), endAt: at('07:30'), freedAt: at('07:10'), tz: 'Asia/Muscat', room: 'Room 2 · HQ', company: null, project: null, organizer: 'Sara Ali', way: 'Door screen', changed: false },
    ],
    { from: '2027-01-12', to: '2027-01-12' },
    now,
  );
  const full: RoomReport = {
    ...wide,
    insights,
    history: [
      {
        day: '12 Jan 2027', time: '9:00 AM–10:00 AM', room: 'Room 1 · HQ', title: 'Fabrikam site visit (Private)',
        steps: [{ at: at('03:00').toISOString(), when: '12 Jan 2027, 7:00 AM', what: 'Changed', details: ['Room: Room 2 · HQ → Room 1 · HQ'], who: 'Omar Said', where: 'Website' }],
        note: 'Changes before 6 Dec 2026 weren’t recorded.',
      },
    ],
  };

  it('1.34.0 Excel: the bookings sheet, then a Summary sheet (the totals tables) and a History sheet (one row per step)', () => {
    const x = inspectXlsx(roomReportXlsx(full, now));
    expect(x.sheets).toEqual(['Room bookings', 'Summary', 'History']);
    const text = x.text.flat().join(' | ');
    expect(text).toContain('Totals by | Name | Bookings | Hours booked | Hours used | No-shows');
    // (numbers are number cells: the text shows the words)
    expect(text).toContain('All | All bookings | Room | Room 1 · HQ | Room | Room 2 · HQ | Company | Contoso | Company | No company');
    expect(text).toContain('Project | Northwind tower | Project | No project | Organizer | Omar Said | Organizer | Sara Ali');
    expect(text).toContain('What happened | Details | Who | Where | When');
    expect(text).toContain('Changed | Room: Room 2 · HQ → Room 1 · HQ | Omar Said | Website');
    expect([...x.parts.values()].join('')).toContain(`<v>${excelSerial('2027-01-12 07:00')}</v>`); // a real time, so it sorts
    expect(text).toContain('Changes before 6 Dec 2026 weren’t recorded.');
  });

  it('1.34.0 PDF: summaries and charts first (with words and numbers, not colour alone), then the bookings list', () => {
    const pages = inspectPdf(roomReportPdf(full, { generatedAt: now, timeZone: 'Asia/Muscat', generatedBy: 'Acme Admin' })).pages.map((p) => p.join(' '));
    const all = pages.join(' ');
    for (const words of ['Totals by room', 'Totals by company', 'Totals by project', 'Totals by organizer', 'Busiest days', 'Busiest hours', 'Bookings over time', 'How bookings were made', 'Changed 1', 'Released for no check-in 1', 'Tuesday'])
      expect(all, words).toContain(words);
    const list = pages.findIndex((p) => p.includes('Fabrikam site visit (Private)'));
    const charts = pages.findIndex((p) => p.includes('How bookings were made'));
    expect(list).toBeGreaterThan(charts);
    expect(all).not.toContain('Room: Room 2 · HQ → Room 1 · HQ'); // no per-booking history in the PDF
  });
});

// Several doors per room (Dec 2026): Door screen health lists a room's screens together (room, then screen name).
describe('door screen health', () => {
  it('sorted by room, then by screen name', async () => {
    const { createRoomReports } = await import('./room-reports');
    const room = (name: string) => ({ name, building: { name: 'HQ', timeZone: 'UTC' } });
    const screen = (name: string, roomName: string) => ({ name, room: room(roomName), pairedAt: at('08:00'), lastSeenAt: at('12:59'), battery: 80, appVersion: '1.2.0' });
    const rows = [screen('North door', 'Board Room'), screen('Lobby', 'Atrium'), screen('East door', 'Board Room'), screen('South door', 'Atrium')];
    const prisma = { roomTablet: { async findMany() { return rows; } } };
    const reports = createRoomReports({ prisma: prisma as never, timeZone: 'UTC', now: () => now });
    const r = await reports.tablets({});
    expect(r.rows.map((x) => [x.room, x.name])).toEqual([
      ['Atrium · HQ', 'Lobby'],
      ['Atrium · HQ', 'South door'],
      ['Board Room · HQ', 'East door'],
      ['Board Room · HQ', 'North door'],
    ]);
  });
});

// Arabic version (Dec 2026): a downloaded rooms report in Arabic (the service's English report, translated by column).
describe('rooms reports in Arabic', () => {
  it('roomReportIn: title, columns, fixed words, dates and times; names and titles as written; English untouched', async () => {
    const { roomReportIn, arabicDates } = await import('./room-reports');
    const r: RoomReport = {
      kind: 'bookings',
      title: 'Room bookings',
      from: '2027-01-12',
      to: '2027-01-12',
      columns: [{ key: 'day', header: 'Date' }, { key: 'start', header: 'Start' }, { key: 'title', header: 'Meeting or booking' }, { key: 'status', header: 'Status' }, { key: 'organizer', header: 'Organizer' }],
      rows: [{ day: '12 Jan 2027', start: '9:00 AM', title: 'Fabrikam site visit (Private)', status: 'Declined', organizer: 'Omar Said' }],
      filters: ['Building: HQ'],
    };
    expect(roomReportIn(r, 'en')).toBe(r);
    const a = roomReportIn(r, 'ar');
    expect(a.title).toBe('حجوزات القاعات');
    expect(a.columns.map((c) => c.header)).toEqual(['التاريخ', 'البدء', 'الاجتماع أو الحجز', 'الحالة', 'المنظِّم']);
    expect(a.rows[0]).toMatchObject({ day: '12 يناير 2027', start: '9:00 ص', status: 'مرفوضة', organizer: 'Omar Said' });
    expect(String(a.rows[0]!.title)).toContain('Fabrikam site visit');
    expect(String(a.rows[0]!.title)).toContain('(خاص)');
    expect(arabicDates('Tue 12 Jan, 9:00\u202fAM–10:00 PM')).toBe('الثلاثاء 12 يناير، 9:00 ص–10:00 م');
    const x = inspectXlsx(roomReportXlsx(a, now, 'ar'));
    expect(x.sheets).toEqual(['حجوزات القاعات']);
    expect(x.parts.get('xl/worksheets/sheet1.xml')!).toContain('rightToLeft="1"');
    expect(x.text.flat().join(' ')).not.toMatch(/[\u2066-\u2069]/);
    expect(roomReportPdf(a, { generatedAt: now, timeZone: 'Asia/Muscat', generatedBy: 'Acme Admin' }, 'ar').subarray(0, 4).toString()).toBe('%PDF');
  });
});

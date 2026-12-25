import { createHash } from 'node:crypto';
import { wallTime } from './room-rules';
import { outcomeOf } from './room-no-shows';

/**
 * Room AI (16 Dec 2026), room usage insights: a month's numbers per room, weekday and part of the day — worked out
 * here (pure), never by the AI — and the standard sentences made from them (English or Arabic, Western digits). The
 * AI may write the sentences instead, from `factsText` only; `checkSentences` keeps its text only when every number in
 * it is one of the facts' numbers.
 */

export type InsightLang = 'en' | 'ar';

export interface InsightRoom {
  id: string;
  name: string;
  capacity: number | null;
  /** Minutes after midnight (null: the reports' default 8 AM–6 PM). */
  openFrom: number | null;
  openUntil: number | null;
  /** 0 = Sunday (null: every day). */
  openDays: number[] | null;
  /** Door check-in is on (no-shows are counted only there). */
  checkIn: boolean;
  timeZone: string;
}

export interface InsightRow {
  roomId: string;
  status: string;
  startAt: Date;
  endAt: Date;
  freedAt: Date | null;
  checkedInAt: Date | null;
  /** People it was for (the Book dialog's People, or a meeting's invited people and organiser), null: not known. */
  people: number | null;
}

/** Morning 8 AM–12 PM, afternoon 12–5 PM (minutes after midnight). */
export const INSIGHT_BANDS = [
  { band: 'morning', from: 8 * 60, to: 12 * 60 },
  { band: 'afternoon', from: 12 * 60, to: 17 * 60 },
] as const;
export type InsightBand = (typeof INSIGHT_BANDS)[number]['band'];
export const BUSY_PERCENT = 70;
export const UNDER_USED_PERCENT = 20;
const DEFAULT_OPEN = { from: 8 * 60, until: 18 * 60 };
/** Bookings that were held for their time (cancelled, declined, waiting or taken ones are not counted). */
const COUNTED = new Set(['CONFIRMED', 'CHECKED_IN', 'ENDED_EARLY', 'RELEASED']);

export interface InsightNumbers {
  month: string;
  monthLabel: string;
  roomCount: number;
  bookings: number;
  bookedPercent: number;
  rooms: Array<{ name: string; capacity: number | null; bookings: number; bookedPercent: number; noShows: number }>;
  /** A room's run of weekdays (0 = Sunday, from–to) booked BUSY_PERCENT or more in that part of the day. */
  busy: Array<{ room: string; percent: number; from: number; to: number; band: InsightBand }>;
  underUsed: Array<{ room: string; percent: number }>;
  /** Hour (0–23) with the most bookings under way; weekday (0 = Sunday) with the most bookings. */
  peakHour: number | null;
  busiestDay: number | null;
  noShows: { count: number; of: number; percent: number } | null;
  /** Average people and seats over the bookings whose people are known (3 or more). */
  groups: { people: number; seats: number } | null;
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const tenth = (n: number) => Math.round(n * 10) / 10;
/** Minutes the room was held: to its end, or until it was freed. */
function heldMinutes(r: InsightRow): number {
  const end = (r.status === 'ENDED_EARLY' || r.status === 'RELEASED') ? (r.freedAt && r.freedAt > r.startAt ? r.freedAt : r.startAt) : r.endAt;
  return Math.max(0, Math.round((Math.min(end.getTime(), r.endAt.getTime()) - r.startAt.getTime()) / 60_000));
}

/** The days of a month ("YYYY-MM") with their weekday. */
function daysOf(month: string): Array<{ key: string; weekday: number }> {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const out: Array<{ key: string; weekday: number }> = [];
  for (let d = 1; d <= 31; d++) {
    const t = Date.UTC(y, m - 1, d, 12);
    if (new Date(t).getUTCMonth() !== m - 1) break;
    out.push({ key: new Date(t).toISOString().slice(0, 10), weekday: new Date(t).getUTCDay() });
  }
  return out;
}

export function monthNumbers(rooms: readonly InsightRoom[], all: readonly InsightRow[], month: string, now: Date): InsightNumbers {
  const days = daysOf(month);
  const byRoom = new Map(rooms.map((r) => [r.id, r]));
  // Each booking on its room's own day, in its building's time.
  const rows = all
    .filter((r) => byRoom.has(r.roomId) && COUNTED.has(r.status))
    .map((r) => ({ r, room: byRoom.get(r.roomId)!, wall: wallTime(r.startAt, byRoom.get(r.roomId)!.timeZone) }))
    .filter((x) => x.wall.day.slice(0, 7) === month);
  let openAll = 0;
  let heldAll = 0;
  const busy: InsightNumbers['busy'] = [];
  const perRoom = rooms.map((room) => {
    const from = room.openFrom ?? DEFAULT_OPEN.from;
    const until = room.openUntil ?? DEFAULT_OPEN.until;
    const openDays = days.filter((d) => !room.openDays || room.openDays.includes(d.weekday));
    const open = openDays.length * Math.max(0, until - from);
    const mine = rows.filter((x) => x.room.id === room.id);
    const held = mine.reduce((n, x) => n + heldMinutes(x.r), 0);
    openAll += open;
    heldAll += held;
    // Busy spots: per part of the day and weekday, the share held.
    for (const b of INSIGHT_BANDS) {
      const bandOpen = Math.max(0, Math.min(b.to, until) - Math.max(b.from, from));
      const cells = [0, 1, 2, 3, 4, 5, 6].map((wd) => {
        const count = openDays.filter((d) => d.weekday === wd).length;
        const inBand = mine
          .filter((x) => x.wall.weekday === wd)
          .reduce((n, x) => {
            const s = x.wall.minutes;
            const e = Math.min(24 * 60, s + heldMinutes(x.r));
            return n + Math.max(0, Math.min(e, b.to) - Math.max(s, b.from));
          }, 0);
        return count && bandOpen ? pct(inBand, count * bandOpen) : null;
      });
      let wd = 0;
      while (wd < 7) {
        if ((cells[wd] ?? -1) < BUSY_PERCENT) {
          wd++;
          continue;
        }
        let end = wd;
        while (end + 1 < 7 && (cells[end + 1] ?? -1) >= BUSY_PERCENT) end++;
        const run = cells.slice(wd, end + 1) as number[];
        busy.push({ room: room.name, percent: Math.round(run.reduce((a, c) => a + c, 0) / run.length), from: wd, to: end, band: b.band });
        wd = end + 1;
      }
    }
    const noShows = room.checkIn ? mine.filter((x) => outcomeOf({ ...x.r, organizerId: '', seriesKey: null }, now) === 'no-show').length : 0;
    return { name: room.name, capacity: room.capacity, bookings: mine.length, bookedPercent: pct(held, open), noShows, open };
  });

  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  for (const x of rows) {
    weekdays[x.wall.weekday]!++;
    const s = x.wall.minutes;
    const e = Math.min(24 * 60, s + Math.max(1, Math.round((x.r.endAt.getTime() - x.r.startAt.getTime()) / 60_000)));
    for (let h = Math.floor(s / 60); h * 60 < e && h < 24; h++) hours[h]!++;
  }
  const maxAt = (list: number[]) => (Math.max(...list) > 0 ? list.indexOf(Math.max(...list)) : null);

  let samples = 0;
  let noShowCount = 0;
  for (const x of rows) {
    if (!x.room.checkIn) continue;
    const o = outcomeOf({ ...x.r, organizerId: '', seriesKey: null }, now);
    if (!o) continue;
    samples++;
    if (o === 'no-show') noShowCount++;
  }
  const sized = rows.filter((x) => x.r.people != null && x.room.capacity != null);
  return {
    month,
    monthLabel: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00Z`)),
    roomCount: rooms.length,
    bookings: rows.length,
    bookedPercent: pct(heldAll, openAll),
    rooms: perRoom.map(({ open: _open, ...r }) => r),
    busy: busy.sort((a, b) => b.percent - a.percent || b.to - b.from - (a.to - a.from) || a.room.localeCompare(b.room)).slice(0, 3),
    underUsed: perRoom
      .filter((r) => r.open > 0 && r.bookedPercent < UNDER_USED_PERCENT)
      .sort((a, b) => a.bookedPercent - b.bookedPercent || a.name.localeCompare(b.name))
      .slice(0, 3)
      .map((r) => ({ room: r.name, percent: r.bookedPercent })),
    peakHour: maxAt(hours),
    busiestDay: maxAt(weekdays),
    noShows: samples ? { count: noShowCount, of: samples, percent: pct(noShowCount, samples) } : null,
    groups: sized.length >= 3 ? { people: tenth(sized.reduce((n, x) => n + x.r.people!, 0) / sized.length), seats: tenth(sized.reduce((n, x) => n + x.room.capacity!, 0) / sized.length) } : null,
  };
}

// ── Words ────────────────────────────────────────────────────────────────────
const DAYS = { en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] };
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const BAND_WORDS = { en: { morning: 'mornings', afternoon: 'afternoons' }, ar: { morning: 'صباحًا', afternoon: 'بعد الظهر' } };
const hourWords = (h: number, lang: InsightLang) => (lang === 'ar' ? `${h % 12 || 12} ${h < 12 ? 'صباحًا' : 'مساءً'}` : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`);
const and = (list: string[], lang: InsightLang) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(lang === 'ar' ? '، ' : ', ')}${lang === 'ar' ? ' و' : ' and '}${list[list.length - 1]}`);
const dayRun = (b: { from: number; to: number }, lang: InsightLang) => (b.from === b.to ? DAYS[lang][b.from]! : `${DAYS[lang][b.from]}–${DAYS[lang][b.to]}`);
const monthWords = (n: InsightNumbers, lang: InsightLang) => (lang === 'ar' ? `${MONTHS_AR[Number(n.month.slice(5)) - 1]} ${n.month.slice(0, 4)}` : n.monthLabel);

/** The standard summary (4–6 sentences; fewer for a quiet month). Western digits in both languages. */
export function templateSentences(n: InsightNumbers, lang: InsightLang = 'en'): string[] {
  const ar = lang === 'ar';
  const month = monthWords(n, lang);
  if (!n.bookings && n.roomCount === 1) return [ar ? `في ${month}، لم تُحجز قاعة الاجتماعات.` : `In ${month}, the meeting room was not booked.`];
  if (!n.bookings) return [ar ? `في ${month}، لم تُحجز أي من قاعات الاجتماعات الـ ${n.roomCount}.` : `In ${month}, none of the ${n.roomCount} meeting rooms was booked.`];
  const bookings = `${n.bookings} ${n.bookings === 1 ? 'booking' : 'bookings'}`;
  const out = [
    n.roomCount === 1
      ? ar
        ? `في ${month}، سُجّل ${n.bookings} حجزًا في قاعة الاجتماعات، وكانت محجوزة ${n.bookedPercent}% من ساعات عملها.`
        : `In ${month}, the meeting room had ${bookings} and was booked ${n.bookedPercent}% of its open hours.`
      : ar
      ? `في ${month}، سُجّل ${n.bookings} حجزًا في قاعات الاجتماعات الـ ${n.roomCount}، وكانت محجوزة ${n.bookedPercent}% من ساعات عملها.`
      : `In ${month}, the ${n.roomCount} meeting rooms had ${bookings} and were booked ${n.bookedPercent}% of their open hours.`,
  ];
  for (const b of n.busy.slice(0, 2)) {
    out.push(ar ? `${b.room} محجوزة بنسبة ${b.percent}% أيام ${dayRun(b, lang)} ${BAND_WORDS.ar[b.band]}.` : `${b.room} is ${b.percent}% booked ${dayRun(b, lang)} ${BAND_WORDS.en[b.band]}.`);
  }
  if (n.underUsed.length) {
    const names = and(n.underUsed.map((u) => u.room), lang);
    const shares = and(n.underUsed.map((u) => `${u.percent}%`), lang);
    out.push(
      ar
        ? `${names} قليلة الاستخدام (محجوزة ${shares}).`
        : `${names} ${n.underUsed.length === 1 ? 'is' : 'are'} under-used (${shares} booked).`,
    );
  }
  if (n.peakHour !== null && n.busiestDay !== null) {
    out.push(ar ? `أكثر الأوقات ازدحامًا الساعة ${hourWords(n.peakHour, lang)}، وأكثر الأيام ازدحامًا ${DAYS.ar[n.busiestDay]}.` : `The busiest time is ${hourWords(n.peakHour, lang)}, and ${DAYS.en[n.busiestDay]} is the busiest day.`);
  }
  if (n.noShows && out.length < 6) {
    out.push(
      n.noShows.count
        ? ar
          ? `لم يُسجَّل الحضور في ${n.noShows.count} من ${n.noShows.of} حجزًا في القاعات التي تتطلب تسجيل الحضور (${n.noShows.percent}%)، فبقيت القاعة فارغة.`
          : `${n.noShows.count} of ${n.noShows.of} bookings in rooms with check-in (${n.noShows.percent}%) were not checked in, leaving the room empty.`
        : ar
          ? 'سُجّل الحضور في كل الحجوزات في القاعات التي تتطلب تسجيل الحضور.'
          : 'Every booking in rooms with check-in was checked in.',
    );
  }
  if (n.groups && out.length < 6) {
    const small = n.groups.people <= n.groups.seats * 0.5;
    out.push(
      ar
        ? `متوسط الحضور ${n.groups.people} أشخاص في قاعات متوسط مقاعدها ${n.groups.seats}${small ? '، وكثيرًا ما تكفي قاعة أصغر' : ''}.`
        : `Bookings average ${n.groups.people} people in rooms with ${n.groups.seats} seats${small ? ' — smaller rooms would often do' : ''}.`,
    );
  }
  return out.slice(0, 6);
}

/** What the AI is given: the numbers only, one fact a line (English; the AI writes in the reader's language). */
export function factsText(n: InsightNumbers): string {
  const lines = [`Month: ${n.monthLabel}`, `Meeting rooms: ${n.roomCount}`, `Bookings: ${n.bookings}`, `Booked share of open hours (all rooms): ${n.bookedPercent}%`];
  for (const r of n.rooms) lines.push(`Room ${r.name}${r.capacity ? ` (${r.capacity} seats)` : ''}: ${r.bookings} bookings, ${r.bookedPercent}% of open hours booked${r.noShows ? `, ${r.noShows} no-shows` : ''}`);
  for (const b of n.busy) lines.push(`Busy: ${b.room} is ${b.percent}% booked ${dayRun(b, 'en')} ${BAND_WORDS.en[b.band]} (morning = 8 AM–12 PM, afternoon = 12–5 PM)`);
  if (n.underUsed.length) lines.push(`Under-used (under ${UNDER_USED_PERCENT}% booked): ${n.underUsed.map((u) => `${u.room} ${u.percent}%`).join(', ')}`);
  if (n.peakHour !== null) lines.push(`Busiest hour: ${hourWords(n.peakHour, 'en')}`);
  if (n.busiestDay !== null) lines.push(`Busiest day: ${DAYS.en[n.busiestDay]}`);
  if (n.noShows) lines.push(`No-shows (rooms with check-in): ${n.noShows.count} of ${n.noShows.of} bookings (${n.noShows.percent}%)`);
  if (n.groups) lines.push(`Group size: ${n.groups.people} people on average, in rooms with ${n.groups.seats} seats on average`);
  return lines.join('\n');
}

const NUMBER = /\d+(?:\.\d+)?/g;
/** AI sentences are kept only when there are 3 to 8 of them and every number in them is one of the facts' numbers. */
export function checkSentences(sentences: readonly string[], n: InsightNumbers): boolean {
  if (sentences.length < 3 || sentences.length > 8) return false;
  const allowed = new Set([...factsText(n).matchAll(NUMBER)].map((m) => m[0]));
  for (const s of sentences) {
    for (const m of s.matchAll(NUMBER)) if (!allowed.has(m[0])) return false;
  }
  return true;
}

export function numbersHash(n: InsightNumbers): string {
  return createHash('sha256').update(JSON.stringify(n)).digest('hex');
}

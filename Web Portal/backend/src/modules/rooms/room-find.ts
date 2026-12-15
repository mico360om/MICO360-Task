import { zoneOffsetMs, todayKey, shiftDayKey } from '../../lib/due-date';
import { SEATING_STYLES, type SeatingStyle } from './room-pictures';
import { overlaps, ruleProblem, wallTime, type RoomRules } from './room-rules';

/**
 * Room AI (owner, 16 Dec 2026; docs/superpowers/specs/2026-12-16-room-ai-design.md): "Find a room" by typing, and the
 * right-size hint. Pure — no database here. The simple reading (rule-based, English and basic Arabic) works without
 * the AI; whatever reads the sentence (this or the AI), its result is cleaned by `cleanCriteria`, and the SERVER
 * matches rooms with the same rules every booking goes through — the AI never decides which room is free or allowed.
 */

export const EQUIPMENT_KEYS = ['screen', 'projector', 'video', 'phone', 'mic', 'whiteboard', 'flipchart', 'access'] as const;
export type EquipmentKey = (typeof EQUIPMENT_KEYS)[number];
export const EQUIPMENT_WORDS: Readonly<Record<EquipmentKey, string>> = {
  screen: 'Screen',
  projector: 'Projector',
  video: 'Video call',
  phone: 'Conference phone',
  mic: 'Microphones',
  whiteboard: 'Whiteboard',
  flipchart: 'Flip chart',
  access: 'Wheelchair access',
};
/** Words (lower case) that name each item, in a request or in a room's own list. English as whole words. */
const EQUIPMENT_TERMS: Readonly<Record<EquipmentKey, { en: string[]; ar: string[] }>> = {
  screen: { en: ['screen', 'screens', 'tv', 'lcd', 'led', 'display', 'monitor'], ar: ['شاشة', 'شاشه', 'تلفزيون'] },
  projector: { en: ['projector', 'beamer'], ar: ['بروجكتر', 'بروجيكتور', 'جهاز عرض'] },
  video: { en: ['video', 'videoconference', 'zoom', 'teams', 'webex', 'vc'], ar: ['مرئي', 'فيديو'] },
  phone: { en: ['conference phone', 'speakerphone', 'phone', 'polycom'], ar: ['هاتف'] },
  mic: { en: ['mic', 'mics', 'microphone', 'microphones'], ar: ['ميكروفون', 'مايك'] },
  whiteboard: { en: ['whiteboard', 'white board', 'whiteboards'], ar: ['سبورة', 'سبوره'] },
  flipchart: { en: ['flip chart', 'flipchart', 'flip-chart'], ar: ['لوح ورقي'] },
  access: { en: ['wheelchair', 'accessible', 'disabled access'], ar: ['كرسي متحرك'] },
};
const SEATING_TERMS: ReadonlyArray<[RegExp, SeatingStyle]> = [
  [/\bboard\s?room\b|اجتماعات رسمية/, 'BOARDROOM'],
  [/\bu[\s-]?shape/, 'U_SHAPE'],
  [/\bclass\s?room\b/, 'CLASSROOM'],
  [/\btheat(?:re|er)\b|مسرح/, 'THEATRE'],
  [/\bhollow square\b/, 'HOLLOW_SQUARE'],
  [/\bopen space\b|\bround tables?\b/, 'OPEN_SPACE'],
  [/\bsofa\b|كنب/, 'TABLE_SOFA'],
];

export interface RoomCriteria {
  /** "YYYY-MM-DD" in the room's time. */
  date: string;
  /** "HH:MM": the start, or the earliest start of a window. */
  start: string;
  /** "HH:MM": a window — the booking must end by then (search in 15-minute steps); null: that start exactly. */
  latestEnd: string | null;
  minutes: number;
  people: number | null;
  equipment: EquipmentKey[];
  /** A building's id (one of the person's), or null. */
  building: string | null;
  seatingStyle: SeatingStyle | null;
}

export interface FindContext {
  now: Date;
  /** The site's time zone: "today" and "now". */
  timeZone: string;
  buildings: Array<{ id: string; name: string }>;
}

export const DEFAULT_MINUTES = 60;
export const BANDS = {
  morning: { start: '08:00', end: '12:00', words: 'Morning' },
  afternoon: { start: '12:00', end: '17:00', words: 'Afternoon' },
  evening: { start: '17:00', end: '20:00', words: 'Evening' },
} as const;
export type Band = keyof typeof BANDS;
const DAY_START = '08:00';
const DAY_END = '18:00';
const STEP_MIN = 15;
export const MAX_MATCHES = 5;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
export const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The instant a wall-clock time ("YYYY-MM-DD", "HH:MM") falls at in a time zone. */
export function wallInstant(day: string, time: string, timeZone: string): Date {
  const guess = Date.parse(`${day}T${time}:00Z`);
  let at = guess - zoneOffsetMs(new Date(guess), timeZone);
  at = guess - zoneOffsetMs(new Date(at), timeZone);
  return new Date(at);
}

/** The room form's facilities (and older words) as the items a request can ask for. */
export function equipmentOf(words: readonly string[]): EquipmentKey[] {
  const text = words.map((w) => w.toLowerCase()).join(' | ');
  return EQUIPMENT_KEYS.filter((k) => hasTerm(text, EQUIPMENT_TERMS[k]));
}
function hasTerm(text: string, terms: { en: string[]; ar: string[] }): boolean {
  return terms.en.some((t) => new RegExp(`(?:^|[^a-z])${escape(t)}(?:$|[^a-z])`).test(text)) || terms.ar.some((t) => text.includes(t));
}

const ARABIC_DIGITS = /[٠-٩]/g;
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };
const WEEKDAYS_EN = [/\bsun(?:day)?\b/, /\bmon(?:day)?\b/, /\btue(?:s|sday)?\b/, /\bwed(?:nesday)?\b/, /\bthu(?:r|rs|rsday)?\b/, /\bfri(?:day)?\b/, /\bsat(?:urday)?\b/];
const WEEKDAYS_AR = ['الأحد|الاحد', 'الاثنين|الإثنين', 'الثلاثاء', 'الأربعاء|الاربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function normalise(text: string): string {
  let t = ` ${text.toLowerCase().replace(ARABIC_DIGITS, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[،,;]/g, ' ')} `;
  for (const [w, n] of Object.entries(NUMBER_WORDS)) t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), String(n));
  return t.replace(/\s+/g, ' ');
}

/** Hours without am/pm: 1–7 are afternoon (working hours), 8–11 morning, 12 noon. */
function hourOf(h: number, suffix: string | undefined): number | null {
  if (h > 23) return null;
  if (suffix === 'pm' || suffix === 'م') return h < 12 ? h + 12 : h;
  if (suffix === 'am' || suffix === 'ص') return h === 12 ? 0 : h;
  if (h >= 13) return h;
  return h >= 1 && h <= 7 ? h + 12 : h;
}

/** What a sentence says, before defaults (each field null when not said). */
interface Said {
  date: string | null;
  start: string | null;
  end: string | null;
  minutes: number | null;
  window: Band | null;
  people: number | null;
  equipment: EquipmentKey[];
  building: string | null;
  seatingStyle: SeatingStyle | null;
}

function readSentence(raw: string, ctx: FindContext): Said {
  let t = normalise(raw);
  const today = todayKey(ctx.timeZone, ctx.now);
  const said: Said = { date: null, start: null, end: null, minutes: null, window: null, people: null, equipment: [], building: null, seatingStyle: null };
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = t.match(re);
    if (m) t = t.replace(m[0], ' ');
    return m;
  };

  // ── A written date first ("2026-12-28" is never a time), then lengths ("2 hours" is never a time or people) ──
  let m: RegExpMatchArray | null;
  const iso = take(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (take(/\b(?:an?|1) hour and a half\b|\b1\.5 hours?\b|ساعة ونصف/)) said.minutes = 90;
  else if (take(/\bhalf an hour\b|نصف ساعة|نص ساعة/)) said.minutes = 30;
  else if ((m = take(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/))) said.minutes = Math.round(Number(m[1]) * 60);
  else if ((m = take(/\b(\d+)\s*(?:minutes?|mins?)\b|(\d+)\s*(?:دقيقة|دقائق)/))) said.minutes = Number(m[1] ?? m[2]);
  else if (take(/ساعتين|ساعتان/)) said.minutes = 120;
  else if ((m = take(/(\d+)\s*ساعات/))) said.minutes = Number(m[1]) * 60;
  else if (take(/\b(?:for )?an hour\b/)) said.minutes = 60;

  // ── Times ──
  const range = take(/(?:\bfrom\s+|من\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|\bto\b|\buntil\b|\btill\b|إلى|الى|حتى)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
  if (range) {
    const sfx = range[3] ?? range[6];
    const a = hourOf(Number(range[1]), range[3] ?? (range[6] && Number(range[1]) <= Number(range[4]) ? range[6] : undefined));
    const b = hourOf(Number(range[4]), range[6] ?? sfx);
    if (a !== null && b !== null) {
      const startMin = a * 60 + Number(range[2] ?? 0);
      let endMin = b * 60 + Number(range[5] ?? 0);
      if (endMin <= startMin && b < 12) endMin += 12 * 60;
      if (endMin > startMin && endMin <= 24 * 60) {
        said.start = hhmm(startMin);
        said.end = hhmm(endMin % (24 * 60));
        said.minutes = endMin - startMin;
      }
    }
  }
  if (take(/\bmorning\b|صباح|الصبح/)) said.window = 'morning';
  else if (take(/\bafternoon\b|بعد الظهر|العصر|بعد الظهيرة/)) said.window = 'afternoon';
  else if (take(/\bevening\b|مساء|المساء/)) said.window = 'evening';
  if (!said.start) {
    if (take(/\bnoon\b|\bmidday\b|الظهر/)) said.start = '12:00';
  }
  if (!said.start) {
    const single =
      take(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/) ??
      take(/الساعة\s*(\d{1,2})(?::(\d{2}))?(?:\s*(ص|م)(?![\u0600-\u06FF]))?/) ??
      take(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) ??
      take(/\b(\d{1,2}):(\d{2})\b()/);
    if (single) {
      const h = hourOf(Number(single[1]), single[3] || undefined);
      if (h !== null && Number(single[2] ?? 0) < 60) said.start = hhmm(h * 60 + Number(single[2] ?? 0));
    }
  }

  // ── Days ──
  if (iso) said.date = `${iso[1]}-${iso[2]}-${iso[3]}`;
  else if (take(/\bday after tomorrow\b|بعد غد/)) said.date = shiftDayKey(today, 2);
  else if (take(/\btomorrow\b|\btmrw\b|غدا|غدًا|غداً|بكرة|بكره/)) said.date = shiftDayKey(today, 1);
  else if (take(/\btoday\b|\btonight\b|اليوم/)) said.date = today;
  else {
    const day = dayOfMonth(t, today);
    if (day) {
      said.date = day.date;
      t = t.replace(day.text, ' ');
    } else {
      const next = /\bnext\b|القادم/.test(t);
      const weekday = WEEKDAYS_EN.findIndex((re) => re.test(t));
      const ar = weekday < 0 ? WEEKDAYS_AR.findIndex((w) => new RegExp(w).test(t)) : -1;
      const wd = weekday >= 0 ? weekday : ar;
      if (wd >= 0) {
        const now = new Date(`${today}T12:00:00Z`).getUTCDay();
        let ahead = (wd - now + 7) % 7;
        if (next && ahead === 0) ahead = 7;
        said.date = shiftDayKey(today, ahead);
      }
    }
  }

  // ── People ──
  m =
    t.match(/\b(\d{1,4})\s*(?:people|persons?|pax|ppl|attendees|participants|guests|seats|of us|colleagues)\b/) ??
    t.match(/\b(?:team|group|meeting) of (\d{1,4})\b/) ??
    t.match(/(\d{1,4})\s*(?:أشخاص|اشخاص|شخص|أفراد|افراد|موظفين|موظف|حضور|مقاعد)/) ??
    t.match(/\bfor (\d{1,4})\b(?!\s*(?::|am|pm|h\b|hours?|min))/) ??
    t.match(/(?:لـ|ل)\s*(\d{1,4})\b/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 10000) said.people = n;
  }

  // ── What the room has, how it is laid out, where ──
  said.equipment = EQUIPMENT_KEYS.filter((k) => hasTerm(t, EQUIPMENT_TERMS[k]));
  said.seatingStyle = SEATING_TERMS.find(([re]) => re.test(t))?.[1] ?? null;
  said.building = [...ctx.buildings].sort((a, b) => b.name.length - a.name.length).find((b) => b.name.trim() && t.includes(b.name.trim().toLowerCase()))?.id ?? null;
  return said;
}

/** "20 Dec", "Dec 20", "20/12" — the next such day from today. */
function dayOfMonth(t: string, today: string): { date: string; text: string } | null {
  const year = Number(today.slice(0, 4));
  const at = (d: number, mo: number, text: string) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let key = `${year}-${pad(mo)}-${pad(d)}`;
    if (key < today) key = `${year + 1}-${pad(mo)}-${pad(d)}`;
    return Number.isNaN(Date.parse(`${key}T00:00:00Z`)) ? null : { date: key, text };
  };
  const month = `(${MONTHS.join('|')})[a-z]*`;
  let m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${month}\\b`));
  if (m) return at(Number(m[1]), MONTHS.indexOf(m[2]!) + 1, m[0]);
  m = t.match(new RegExp(`\\b${month}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`));
  if (m) return at(Number(m[2]), MONTHS.indexOf(m[1]!) + 1, m[0]);
  m = t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (m) return at(Number(m[1]), Number(m[2]), m[0]);
  return null;
}

/** The next quarter hour after now in the site's time ("09:30" at 09:20). */
function nextQuarter(now: Date, timeZone: string): number {
  const m = wallTime(now, timeZone).minutes;
  return Math.ceil((m + 1) / STEP_MIN) * STEP_MIN;
}

export type CriteriaInput = Partial<Record<keyof RoomCriteria | 'end' | 'window', unknown>>;

/**
 * Whatever read the sentence — the simple reading, the AI or the person's edited chips — this keeps only valid
 * values and fills the rest: today; no time → a window (the working day, or the morning / afternoon / evening said),
 * from the next quarter hour when it is today; an hour long.
 */
export function cleanCriteria(input: CriteriaInput, ctx: FindContext): RoomCriteria {
  const today = todayKey(ctx.timeZone, ctx.now);
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const date = DAY.test(str(input.date)) && !Number.isNaN(Date.parse(`${str(input.date)}T00:00:00Z`)) && str(input.date) >= today ? str(input.date) : today;
  const int = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  let minutes = int(input.minutes, 5, 1440);
  let start = HHMM.test(str(input.start)) ? str(input.start) : null;
  let latestEnd = HHMM.test(str(input.latestEnd)) ? str(input.latestEnd) : null;
  const end = HHMM.test(str(input.end)) ? str(input.end) : null;
  if (start && end && minutes === null && minutesOf(end) > minutesOf(start)) minutes = minutesOf(end) - minutesOf(start);
  minutes ??= DEFAULT_MINUTES;
  const band = typeof input.window === 'string' && input.window in BANDS ? BANDS[input.window as Band] : null;
  if (!start) {
    start = band?.start ?? DAY_START;
    latestEnd = band?.end ?? DAY_END;
  }
  if (date === today) {
    const soon = nextQuarter(ctx.now, ctx.timeZone);
    if (latestEnd && minutesOf(start) < soon) start = hhmm(Math.min(soon, 23 * 60 + 45));
  }
  if (latestEnd && minutesOf(latestEnd) <= minutesOf(start)) latestEnd = null;
  const people = int(input.people, 1, 10000);
  const equipment = Array.isArray(input.equipment) ? EQUIPMENT_KEYS.filter((k) => (input.equipment as unknown[]).includes(k)) : [];
  const building = ctx.buildings.some((b) => b.id === input.building) ? (input.building as string) : null;
  const seatingStyle = (SEATING_STYLES as readonly string[]).includes(str(input.seatingStyle)) ? (str(input.seatingStyle) as SeatingStyle) : null;
  return { date, start, latestEnd, minutes, people, equipment, building, seatingStyle };
}

/** The simple reading: what the sentence says, cleaned (works with the AI off). */
export function parseRoomRequest(text: string, ctx: FindContext): RoomCriteria {
  const said = readSentence(text.slice(0, 500), ctx);
  return cleanCriteria(
    {
      date: said.date ?? undefined,
      start: said.start ?? undefined,
      end: said.end ?? undefined,
      minutes: said.minutes ?? undefined,
      window: said.window ?? undefined,
      people: said.people ?? undefined,
      equipment: said.equipment,
      building: said.building ?? undefined,
      seatingStyle: said.seatingStyle ?? undefined,
    },
    ctx,
  );
}

// ── Matching ─────────────────────────────────────────────────────────────────
export interface FindRoom {
  id: string;
  name: string;
  buildingId: string;
  capacity: number | null;
  equipment: string[];
  seatingStyle: SeatingStyle | null;
  timeZone: string;
  bufferMinutes: number;
  needsApproval: boolean;
  rules: RoomRules;
}

export interface RoomMatch {
  roomId: string;
  startAt: string;
  endAt: string;
  score: number;
  /** What fits ("10 seats for 8", "Screen", "Your usual building"). */
  fits: string[];
  /** Asked for but not there ("Screen"). */
  missing: string[];
}

/**
 * The free rooms for the criteria, best first (at most five): each room's first free start in the window (or the
 * exact start), allowed by the room's own rules, clear of holding bookings with the room's buffer. Rooms too small for
 * the people, or not in the building named, are left out.
 */
export function matchRooms(
  rooms: readonly FindRoom[],
  holding: ReadonlyArray<{ roomId: string; startAt: Date; endAt: Date }>,
  c: RoomCriteria,
  opts: { now: Date; usualBuildingId: string | null; limit?: number },
): RoomMatch[] {
  const out: RoomMatch[] = [];
  for (const room of rooms) {
    if (c.building && room.buildingId !== c.building) continue;
    if (c.people && room.capacity != null && room.capacity < c.people) continue;
    const first = wallInstant(c.date, c.start, room.timeZone).getTime();
    const last = c.latestEnd ? wallInstant(c.date, c.latestEnd, room.timeZone).getTime() - c.minutes * 60_000 : first;
    const mine = holding.filter((b) => b.roomId === room.id);
    let slot: { startAt: Date; endAt: Date } | null = null;
    for (let s = first; s <= last; s += STEP_MIN * 60_000) {
      if (s < opts.now.getTime()) continue;
      const cand = { startAt: new Date(s), endAt: new Date(s + c.minutes * 60_000) };
      if (ruleProblem(room.rules, cand, { now: opts.now, timeZone: room.timeZone })) continue;
      if (mine.some((b) => overlaps(b, cand, room.bufferMinutes))) continue;
      slot = cand;
      break;
    }
    if (!slot) continue;
    const fits: string[] = [];
    const missing: string[] = [];
    let score = 0;
    if (c.people) {
      if (room.capacity == null) score += 5;
      else {
        score += 40 - Math.min(35, ((room.capacity - c.people) / c.people) * 15);
        fits.push(`${room.capacity} seats for ${c.people}`);
      }
    } else score += 20;
    const has = equipmentOf(room.equipment);
    for (const k of c.equipment) {
      if (has.includes(k)) {
        score += 12;
        fits.push(EQUIPMENT_WORDS[k]);
      } else {
        score -= 30;
        missing.push(EQUIPMENT_WORDS[k]);
      }
    }
    if (c.seatingStyle && room.seatingStyle === c.seatingStyle) score += 8;
    if (!c.building && opts.usualBuildingId && room.buildingId === opts.usualBuildingId) {
      score += 6;
      fits.push('Your usual building');
    }
    if (room.needsApproval) score -= 3;
    score -= (slot.startAt.getTime() - first) / (STEP_MIN * 60_000);
    out.push({ roomId: room.id, startAt: slot.startAt.toISOString(), endAt: slot.endAt.toISOString(), score: Math.round(score * 10) / 10, fits, missing });
  }
  const byId = new Map(rooms.map((r) => [r.id, r]));
  return out
    .sort((a, b) => b.score - a.score || (byId.get(a.roomId)!.capacity ?? 1e9) - (byId.get(b.roomId)!.capacity ?? 1e9) || byId.get(a.roomId)!.name.localeCompare(byId.get(b.roomId)!.name))
    .slice(0, opts.limit ?? MAX_MATCHES);
}

// ── Right-size hint ──────────────────────────────────────────────────────────
/** Owner's rule: the people fill 40% or less of the seats, and at least 4 seats would stay empty. */
export function wantsSmaller(capacity: number | null, people: number | null): boolean {
  return capacity != null && people != null && people > 0 && people <= capacity * 0.4 && capacity - people >= 4;
}

/** The smallest of these (free, bookable, allowed) rooms in the same building that seats them — or null. */
export function smallerRoom<R extends { id: string; capacity: number | null; buildingId: string; name: string }>(
  current: { id: string; capacity: number | null; buildingId: string },
  people: number,
  candidates: readonly R[],
): R | null {
  if (!wantsSmaller(current.capacity, people)) return null;
  const fit = candidates
    .filter((r) => r.id !== current.id && r.buildingId === current.buildingId && r.capacity != null && r.capacity >= people && r.capacity < current.capacity!)
    .sort((a, b) => a.capacity! - b.capacity! || a.name.localeCompare(b.name));
  return fit[0] ?? null;
}

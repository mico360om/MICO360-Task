/**
 * Door design (4 Dec 2026): what the door screen shows, as plain TypeScript — the state's word and colours, the
 * booking in the big panel, "Next up", the rest of today, the time used and left, and the mini timeline.
 *
 * Website only (Dec 2026): the Room Display App now shows the website's /door page in a WebView, so its own copy
 * and the copy test are gone. Used by every door screen template (components/rooms/door/).
 */

export type DoorStateName = 'FREE' | 'BUSY' | 'SOON';

export interface LayoutCompany {
  id: string;
  name: string;
  logoUrl: string | null;
}

export interface LayoutBooking {
  id: string;
  title: string;
  organizerName: string | null;
  startAt: string;
  endAt: string;
  private: boolean;
  company: LayoutCompany | null;
  /** Owner, 5 Dec 2026: the project it is for (missing from an older server). */
  project?: string | null;
}

export interface LayoutStatus<B extends LayoutBooking = LayoutBooking> {
  room: { name: string; label: string; timeZone: string; capacity: number | null; seatingStyle?: string | null };
  state: DoorStateName;
  current: B | null;
  next: B | null;
  today: B[];
}

// ── The state: its word and colours ────────────────────────────────────────
export interface StateLook {
  word: string;
  /** The panel's gradient (top-left → bottom-right) and its plain colour (where a gradient can't be drawn). */
  from: string;
  to: string;
  solid: string;
  /** A light tint of it (the timeline's block for the booking now). */
  soft: string;
}

/**
 * Traffic-light meaning in MICO360's colours: Free green, Starting soon amber, In use the MICO360 red. Never the
 * room's own colour (owner, 4 Dec: "Busy" was shown on a green room). White words read at 4.5:1 or better on each.
 */
export const STATE_LOOK: Record<DoorStateName, StateLook> = {
  FREE: { word: 'Free', from: '#2E8256', to: '#1D5E40', solid: '#256F4B', soft: '#E3F1E9' },
  SOON: { word: 'Starting soon', from: '#9E620E', to: '#7C4C09', solid: '#94600E', soft: '#FBEFD9' },
  BUSY: { word: 'In use', from: '#A83326', to: '#6E1717', solid: '#8B1E1E', soft: '#F8E3E0' },
};

export const stateLook = (state: DoorStateName): StateLook => STATE_LOOK[state] ?? STATE_LOOK.FREE;

// ── Times in the building's time zone ───────────────────────────────────────
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    const options: Intl.DateTimeFormatOptions = { weekday: 'long', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' };
    try {
      f = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
    }
    formatters.set(timeZone, f);
  }
  return f;
}

/** The day (yyyy-mm-dd), weekday, month (1–12), day of the month and minutes after midnight in a time zone. */
export function wallTimeOf(d: Date, timeZone: string): { day: string; weekday: number; month: number; date: number; minutes: number } {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(d)) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24;
  const month = Number(parts.month);
  const date = Number(parts.day);
  return {
    day: `${parts.year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`,
    weekday: Math.max(0, WEEKDAYS.indexOf(parts.weekday ?? 'Sunday')),
    month,
    date,
    minutes: hour * 60 + Number(parts.minute),
  };
}

/** "9:05 AM" from minutes after midnight. */
export function timeOfMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "9:05 AM" in the building's time. */
export const doorClock = (at: string | Date, timeZone: string): string => timeOfMinutes(wallTimeOf(typeof at === 'string' ? new Date(at) : at, timeZone).minutes);

/** "Thursday, 4 December". */
export function doorDate(at: Date, timeZone: string): string {
  const w = wallTimeOf(at, timeZone);
  return `${WEEKDAYS[w.weekday]}, ${w.date} ${MONTHS[w.month - 1]}`;
}

/** "45 min", "1 h", "1 h 20 min". */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

// ── What goes where ─────────────────────────────────────────────────────────
export interface DoorPlan<B extends LayoutBooking = LayoutBooking> {
  look: StateLook;
  /** The booking in the big panel: the one now, or (Starting soon) the next one. */
  featured: B | null;
  /** The line under the state word when no booking is featured ("Until 2:00 PM", "For the rest of today"). */
  freeLine: string | null;
  /** The "Next up" card: the first booking after the featured one. */
  nextUp: B | null;
  /** The rest of today after Next up. */
  later: B[];
}

export function doorPlan<B extends LayoutBooking>(s: LayoutStatus<B>, now: Date): DoorPlan<B> {
  const look = stateLook(s.state);
  const featured = s.current ?? (s.state === 'SOON' ? s.next : null);
  const upcoming = s.today.filter((b) => b.id !== s.current?.id && b.id !== featured?.id && Date.parse(b.endAt) > now.getTime());
  const nextUp = upcoming[0] ?? null;
  let freeLine: string | null = null;
  if (!featured) freeLine = s.next ? `Until ${doorClock(s.next.startAt, s.room.timeZone)}` : 'For the rest of today';
  return { look, featured, freeLine, nextUp, later: upcoming.slice(1) };
}

/** The booking's time used: 0–1, and the words for what is left ("35 min left") or when it starts ("Starts in 8 min"). */
export function progressOf(b: { startAt: string; endAt: string }, now: Date): { fraction: number; words: string } {
  const start = Date.parse(b.startAt);
  const end = Date.parse(b.endAt);
  const t = now.getTime();
  if (t < start) return { fraction: 0, words: `Starts in ${duration(Math.ceil((start - t) / 60_000))}` };
  const fraction = end > start ? Math.min(1, Math.max(0, (t - start) / (end - start))) : 1;
  return { fraction, words: `${duration(Math.ceil((end - t) / 60_000))} left` };
}

/** "10:00 AM – 11:30 AM". */
export const timeRange = (b: { startAt: string; endAt: string }, timeZone: string): string => `${doorClock(b.startAt, timeZone)} – ${doorClock(b.endAt, timeZone)}`;

/** The room's seating styles in words (the same as the room form's — a website test checks it). */
export const SEATING_WORDS: Record<string, string> = {
  BOARDROOM: 'Boardroom',
  U_SHAPE: 'U-shape',
  CLASSROOM: 'Classroom',
  THEATRE: 'Theatre',
  HOLLOW_SQUARE: 'Hollow square',
  OPEN_SPACE: 'Open space',
  L_SHAPE_LEFT: 'L-shape, left',
  L_SHAPE_RIGHT: 'L-shape, right',
  TABLE_SOFA: 'Table and sofa',
};

/** "HQ · 12 seats · Boardroom" — the room's label without its own name (the building), its seats and seating style. */
export function roomSubtitle(room: { name: string; label: string; capacity: number | null; seatingStyle?: string | null }): string {
  const building = room.label.startsWith(`${room.name} · `) ? room.label.slice(room.name.length + 3) : room.label === room.name ? '' : room.label;
  const seats = room.capacity ? `${room.capacity} seat${room.capacity === 1 ? '' : 's'}` : '';
  const style = room.seatingStyle ? (SEATING_WORDS[room.seatingStyle] ?? '') : '';
  return [building, seats, style].filter(Boolean).join(' · ');
}

// ── Door redesign (Dec 2026): the countdown, Book now and the Today list ────
/**
 * The big line under the state word: "Next meeting in 18 min" (free, a booking later today), "Ends in 25 min"
 * (in use), "Starts in 8 min" (starting soon). null: free for the rest of today.
 */
export function countdownOf(s: LayoutStatus, now: Date): string | null {
  const t = now.getTime();
  const minsTo = (iso: string) => Math.ceil((Date.parse(iso) - t) / 60_000);
  if (s.current) return `Ends in ${duration(minsTo(s.current.endAt))}`;
  if (!s.next) return null;
  const m = minsTo(s.next.startAt);
  if (s.state === 'SOON') return m > 0 ? `Starts in ${duration(m)}` : 'Starting now';
  return m > 0 ? `Next meeting in ${duration(m)}` : null;
}

/** Owner, 5 Dec 2026: a Book now length in words — "15 min", "1 hour", "1.5 hours", "2 hours". */
export function bookNowLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h} ${h === 1 ? 'hour' : 'hours'}`;
}

/**
 * Book now: the server's lengths, less any that would run into the next booking by now (the screen's clock moves
 * on between two reads of the room). A next booking that already started is left to the server.
 */
export function bookNowOffers(lengths: number[], next: { startAt: string } | null, now: Date): number[] {
  const start = next ? Date.parse(next.startAt) : NaN;
  if (!next || !(start > now.getTime())) return lengths;
  return lengths.filter((m) => now.getTime() + m * 60_000 <= start);
}

/** One line of the Today list: a private booking shows only "Booked" (no organizer, no company). */
export interface AgendaRow {
  id: string;
  when: string;
  title: string;
  organizerName: string | null;
  company: LayoutCompany | null;
  /** Owner, 5 Dec 2026: the project it is for (null: none, or private). */
  project: string | null;
  private: boolean;
  /** The booking now (highlighted). */
  isNow: boolean;
  /** The first booking after now (marked "Next"). */
  isNext: boolean;
}

/** What is left of today, in order: bookings already over are left out. */
export function agendaOf(s: LayoutStatus, now: Date): AgendaRow[] {
  const tz = s.room.timeZone;
  const left = s.today.filter((b) => Date.parse(b.endAt) > now.getTime());
  const nextId = left.find((b) => b.id !== s.current?.id && Date.parse(b.startAt) >= (s.current ? Date.parse(s.current.startAt) : -Infinity))?.id ?? null;
  return left.map((b) => ({
    id: b.id,
    when: timeRange(b, tz),
    title: b.private ? 'Booked' : b.title,
    organizerName: b.private ? null : b.organizerName,
    company: b.private ? null : b.company,
    project: b.private ? null : (b.project ?? null),
    private: b.private,
    isNow: b.id === s.current?.id,
    isNext: b.id === nextId,
  }));
}

// ── The mini timeline of today ──────────────────────────────────────────────
export interface TimelineBlock {
  id: string;
  /** Percent of the timeline's width. */
  left: number;
  width: number;
  title: string;
  when: string;
  isNow: boolean;
  private: boolean;
  company: LayoutCompany | null;
}

export interface Timeline {
  /** Minutes after midnight in the building's time. */
  from: number;
  to: number;
  /** Hour marks (every 1, 2 or 3 hours, to fit). */
  marks: { left: number; label: string }[];
  /** Where now is (percent), or null when outside the timeline. */
  now: number | null;
  blocks: TimelineBlock[];
}

const DAY_START = 7 * 60;
const DAY_END = 20 * 60;

/**
 * Today from 7 AM (or the first booking's hour) to 8 PM (or the last booking's end, to the next hour). Bookings
 * that run past midnight stop at its edge.
 */
export function timelineOf(s: LayoutStatus, now: Date): Timeline {
  const tz = s.room.timeZone;
  const today = wallTimeOf(now, tz).day;
  const span = (b: LayoutBooking) => {
    const a = wallTimeOf(new Date(b.startAt), tz);
    const z = wallTimeOf(new Date(b.endAt), tz);
    const start = a.day < today ? 0 : a.minutes;
    const end = z.day > today ? 24 * 60 : z.minutes;
    return { start, end: Math.max(end, start) };
  };
  const spans = s.today.map((b) => ({ b, ...span(b) }));
  let from = DAY_START;
  let to = DAY_END;
  for (const x of spans) {
    from = Math.min(from, Math.floor(x.start / 60) * 60);
    to = Math.max(to, Math.min(24 * 60, Math.ceil(x.end / 60) * 60));
  }
  const width = Math.max(60, to - from);
  const pct = (m: number) => Math.round(((m - from) / width) * 10000) / 100;
  const hours = width / 60;
  const step = hours <= 8 ? 1 : hours <= 15 ? 2 : 3;
  const marks: Timeline['marks'] = [];
  for (let m = Math.ceil(from / 60) * 60; m <= to; m += step * 60) {
    const h = (m / 60) % 24;
    marks.push({ left: pct(m), label: `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}` });
  }
  const nowMin = wallTimeOf(now, tz).minutes;
  return {
    from,
    to,
    marks,
    now: nowMin >= from && nowMin <= to ? pct(nowMin) : null,
    blocks: spans.map(({ b, start, end }) => ({
      id: b.id,
      left: pct(start),
      width: Math.max(0.6, pct(end) - pct(start)),
      title: b.title,
      when: timeRange(b, tz),
      isNow: b.id === s.current?.id,
      private: b.private,
      company: b.private ? null : b.company,
    })),
  };
}

// ── A company without a logo: its initials in a coloured circle ─────────────
/** "Contoso Ltd" → "CL", "Fabrikam" → "FA", "" → "?". */
export function initialsOf(name: string): string {
  // No \p{…} here: the tablet app's engine (Hermes) doesn't take it.
  const words = name.replace(/[.,&'"()/_+-]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Deep colours that sit with the MICO360 red; white letters read on each. */
export const INITIALS_COLOURS = ['#8B1E1E', '#1F5F7A', '#5B3C8C', '#2F6B4F', '#7A4B12', '#3C4A5C', '#8A2E5C', '#1F6B66'];

/** The same company always gets the same colour. */
export function initialsColour(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return INITIALS_COLOURS[h % INITIALS_COLOURS.length]!;
}

/** A logo address the door can load: a web address as it is, our own /uploads/… after the server's address. */
export function logoSource(logoUrl: string | null | undefined, origin: string): string | null {
  if (!logoUrl) return null;
  if (/^https?:\/\//i.test(logoUrl)) return logoUrl;
  if (logoUrl.startsWith('/uploads/')) return `${origin.replace(/\/$/, '')}${logoUrl}`;
  return null;
}

// ── "Who are you?" for a booking made at the door ───────────────────────────
/** The staff list narrowed by what was typed (each word matches the start of a name's word), by name. */
export function filterPeople<P extends { name: string; jobTitle?: string | null }>(people: P[], typed: string): P[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const list = words.length ? people.filter((p) => {
    // Owner decision (Dec 2026): the job title's words count too (it is shown under the name); never a username.
    const parts = [...p.name.toLowerCase().split(/\s+/), ...(p.jobTitle ? p.jobTitle.toLowerCase().split(/\s+/) : [])];
    return words.every((w) => parts.some((x) => x.startsWith(w)));
  }) : people;
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

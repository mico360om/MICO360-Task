import { shiftDayKey, zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { foldText } from '../search/text-normalize';
import type { WorkingHours } from '../settings/settings-service';
import { ruleProblem, type RoomRules } from '../rooms/room-rules';
import { suggestTimes, type BusyBlock } from './free-times';
import { matchPerson, nextWeekStart, nextWeekday, type NamedPerson } from './meeting-ai-words';

/**
 * AI for meetings — smart scheduling of people and rooms together (owner item 12, 16 Dec 2026): "Find a time next
 * week for these 6 people with a room that has a screen" → the best 3 times, each with a room. The AI only reads the
 * request into SCHEDULE_REQUEST_SCHEMA (20 seconds at most; the rules read it otherwise); everything else is done
 * here, without AI: people matched among those the asker knows, the free-times rules (meeting hours, everyone free,
 * 30-minute marks — free-times.ts), and the rooms module's own availability (who may book, company limit, taken)
 * and booking rules (open hours and days, length, book-ahead — room-rules.ts). Nothing is booked here: a picked
 * option fills the meeting form, and saving books the room with the meeting as before.
 */

export interface ScheduleRequest {
  /** People named (user ids, matched on the server). */
  people: string[];
  /** The meeting's length, when said. */
  minutes: number | null;
  /** The days to look in (YYYY-MM-DD, company calendar). */
  fromDay: string;
  toDay: string;
  /** HH:MM limits, when said ("morning" = before 12:00). */
  earliest: string | null;
  latest: string | null;
  /** Only these weekdays (0 = Sunday), when said. */
  weekdays: number[] | null;
  /** A room is wanted (also when equipment or seats are asked for). */
  room: boolean;
  /** What the room must have (canonical words: screen, projector, whiteboard, camera, phone, or as said). */
  equipment: string[];
  seats: number | null;
}

export interface ReadContext {
  /** Today in the company calendar. */
  today: string;
  weekStart: number;
  /** The people the asker may invite. */
  people: NamedPerson[];
}

/** A room as the rooms module's availability gives it (the fields used here). */
export interface SchedulerRoom extends Omit<RoomRules, 'openDays'> {
  id: string;
  label: string;
  capacity: number | null;
  equipment: string[];
  needsApproval: boolean;
  free: boolean;
  timeZone: string;
  openDays: number[] | null;
}

export interface SchedulerDeps {
  timeZone: string;
  now?: () => Date;
  /** Meetings (and work blocks) these people are in between two times. */
  busy(userIds: string[], from: Date, to: Date, excludeMeetingId?: string): Promise<Array<{ meetingId: string; userIds: string[]; start: Date; end: Date }>>;
  /** The meeting hours for the meeting's project / company (the free-times rule). */
  workingHours(target: { projectId: string | null; companyId: string | null; meetingId: string | null; viewer: { id: string; roles: string[] } }): Promise<WorkingHours>;
  /** The people the asker may invite (known colleagues), with display names; the asker too when listed. */
  knownPeople(viewer: { id: string; roles: string[] }): Promise<NamedPerson[]>;
  /** The company week start (for "next week"). */
  weekStart?(viewer: { id: string; roles: string[] }): Promise<number>;
  /** The rooms module: on/off and the rooms the asker may book at a time, free or not. Absent: times only. */
  rooms?: {
    enabled(): Promise<boolean>;
    availability(viewer: { id: string; roles: string[] }, slot: { startAt: Date; endAt: Date; excludeMeetingId?: string }): Promise<SchedulerRoom[]>;
  };
  /** The AI's reading of the request (its raw answer). Absent, throwing or slow: the rules read it. */
  readWithAi?(text: string, ctx: { today: string; weekStart: number; weekday: string; viewer: { id: string; roles: string[] } }, signal: AbortSignal): Promise<unknown>;
  /** How long the AI may take to read the request. Default 20 seconds. */
  aiWaitMs?: number;
}

export interface ScheduleInput {
  text: string;
  /** The people already on the form. */
  peopleIds: string[];
  /** The form's length. */
  minutes?: number;
  projectId?: string | null;
  companyId?: string | null;
  /** Editing a meeting: its own time doesn't count as busy. */
  excludeMeetingId?: string;
}

export interface ScheduleOption {
  startAt: Date;
  endAt: Date;
  room: { id: string; label: string; capacity: number | null; equipment: string[]; needsApproval: boolean } | null;
}

export interface ScheduleResult {
  parsedBy: 'ai' | 'rules';
  request: ScheduleRequest;
  minutes: number;
  people: Array<{ id: string; name: string }>;
  /** Names the AI read that match nobody the asker knows. */
  unmatched: string[];
  roomsOn: boolean;
  roomWanted: boolean;
  options: ScheduleOption[];
  /** Why there are no (or fewer) options, in plain words. */
  note: string | null;
}

export const MAX_WINDOW_DAYS = 31;
const DEFAULT_WINDOW_DAYS = 14;
const AI_WAIT_MS = 20_000;
/** At most this many times are checked against the rooms (one availability read each). */
const MAX_ROOM_CHECKS = 40;
const OPTIONS = 3;
const MIN = 60_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const fold = (s: string) => foldText(s).replace(/\s+/g, ' ').trim();
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
const isClock = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const clock = (h: number, m = 0) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const NOT_LETTER = '(?![\\p{L}])';

/** Equipment: the canonical word and the words a room's equipment may use for it. */
const EQUIPMENT: Record<string, { asked: string[]; room: string[] }> = {
  screen: { asked: ['screen', 'display', 'tv', 'monitor', 'شاشه'], room: ['screen', 'display', 'tv', 'monitor', 'projector', 'شاشه', 'بروجكتر'] },
  projector: { asked: ['projector', 'بروجكتر', 'بروجيكتور', 'جهاز عرض'], room: ['projector', 'بروجكتر', 'بروجيكتور'] },
  whiteboard: { asked: ['whiteboard', 'white board', 'سبوره'], room: ['whiteboard', 'white board', 'board', 'سبوره'] },
  camera: { asked: ['camera', 'video call', 'video conference', 'webcam', 'كاميرا'], room: ['camera', 'video', 'webcam', 'conference', 'كاميرا'] },
  phone: { asked: ['conference phone', 'speakerphone', 'speaker phone'], room: ['phone', 'speaker'] },
};

/** "Screen" → "screen"; a word of no known kind stays as said (folded). */
export function canonicalEquipment(word: string): string {
  const w = fold(word);
  for (const [name, e] of Object.entries(EQUIPMENT)) if (name === w || e.asked.includes(w)) return name;
  return w;
}

/** Does a room with this equipment have everything wanted? */
export function equipmentMatches(roomEquipment: readonly string[], wanted: readonly string[]): boolean {
  const have = roomEquipment.map(fold);
  return wanted.every((w) => {
    const words = EQUIPMENT[w]?.room ?? [fold(w)];
    return have.some((h) => words.some((x) => h.includes(x)));
  });
}

/** The people named in a text, among `people` (Latin names written with a capital, any Arabic word, "@name"). */
function namedPeople(text: string, people: readonly NamedPerson[]): string[] {
  const tokens = text.split(/[\s,،;:.!?()"]+/).filter(Boolean);
  const candidate = (t: string) => /^@/.test(t) || /^\p{Lu}/u.test(t) || /\p{Script=Arabic}/u.test(t);
  const found: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i]!;
    const b = tokens[i + 1];
    if (!candidate(a)) continue;
    const two = b && candidate(b) ? matchPerson(`${a} ${b}`, people) : null;
    if (two && fold(two.name) === fold(`${a} ${b}`.replace(/^@/, ''))) {
      found.push(two.id);
      i++;
      continue;
    }
    const one = matchPerson(a, people) ?? (/^[وبل]\p{Script=Arabic}{2,}/u.test(a) ? matchPerson(a.slice(1), people) : null);
    if (one) found.push(one.id);
  }
  return [...new Set(found)];
}

/** The rules' reading of a request (no AI): people, length, days, part of the day, room, equipment, seats. */
export function ruleReadRequest(text: string, ctx: ReadContext): ScheduleRequest {
  const t = fold(text);
  const today = ctx.today;
  // Length.
  let minutes: number | null = null;
  const hours = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:h|hr|hrs|hour|hours|ساعه|ساعات)${NOT_LETTER}`, 'u').exec(t);
  const mins = new RegExp(`(\\d+)\\s*(?:m|min|mins|minute|minutes|دقيقه|دقائق)${NOT_LETTER}`, 'u').exec(t);
  if (hours) minutes = Math.round(Number(hours[1]!.replace(',', '.')) * 60);
  else if (mins) minutes = Number(mins[1]);
  else if (/half an hour|نصف ساعه/.test(t)) minutes = 30;
  else if (new RegExp(`(?:an|one) hour${NOT_LETTER}|(?:^|\\s)ساعه${NOT_LETTER}`, 'u').test(t)) minutes = 60;
  if (minutes !== null && (minutes < 5 || minutes > 720)) minutes = null;
  // Days.
  let fromDay = today;
  let toDay = shiftDayKey(today, DEFAULT_WINDOW_DAYS - 1);
  const within = /(?:next|within|in the next|خلال)\s+(\d{1,2})\s+(?:days|ايام|يوم)/.exec(t);
  const weekday = /(?:^|\s)(?:on\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|السبت)(?![\p{L}])/u.exec(t);
  const WD: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, الاحد: 0, الاثنين: 1, الثلاثاء: 2, الاربعاء: 3, الخميس: 4, السبت: 6 };
  if (/next week|الاسبوع القادم|الاسبوع المقبل|الاسبوع الجاي/.test(t)) {
    fromDay = nextWeekStart(today, ctx.weekStart);
    toDay = shiftDayKey(fromDay, 6);
  } else if (/this week|هذا الاسبوع/.test(t)) {
    toDay = shiftDayKey(nextWeekStart(today, ctx.weekStart), -1);
  } else if (/tomorrow|غدا|بكره/.test(t)) {
    fromDay = toDay = shiftDayKey(today, 1);
  } else if (/today|اليوم/.test(t)) {
    fromDay = toDay = today;
  } else if (weekday) {
    fromDay = toDay = nextWeekday(today, WD[weekday[1]!]!);
  } else if (within) {
    toDay = shiftDayKey(today, Math.min(MAX_WINDOW_DAYS - 1, Math.max(0, Number(within[1]))));
  }
  // A weekday said with "next week" narrows it to that day.
  if (weekday && /next week|الاسبوع القادم|الاسبوع المقبل/.test(t)) {
    const wd = WD[weekday[1]!]!;
    for (let d = 0; d < 7; d++) if (new Date(`${shiftDayKey(fromDay, d)}T12:00:00Z`).getUTCDay() === wd) fromDay = toDay = shiftDayKey(fromDay, d);
  }
  // Part of the day.
  let earliest: string | null = null;
  let latest: string | null = null;
  if (/morning|صباح/.test(t)) latest = '12:00';
  if (/afternoon|بعد الظهر|مساء/.test(t)) earliest = '12:00';
  const at = (h: string, m: string | undefined, ap: string | undefined) => {
    let hour = Number(h);
    if (ap === 'pm' && hour < 12) hour += 12;
    if (ap === 'am' && hour === 12) hour = 0;
    if (!ap && hour < 7) hour += 12;
    return hour <= 23 ? clock(hour, Number(m ?? 0)) : null;
  };
  const after = /after\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(t);
  const before = /before\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(t);
  if (after) earliest = at(after[1]!, after[2], after[3]) ?? earliest;
  if (before) latest = at(before[1]!, before[2], before[3]) ?? latest;
  // Room, equipment, seats.
  const equipment = Object.entries(EQUIPMENT)
    .filter(([, e]) => e.asked.some((w) => new RegExp(`(?:^|[^\\p{L}])${w}${NOT_LETTER}`, 'u').test(t)))
    .map(([name]) => name);
  const seatsM = /(\d{1,3})\s*(?:seats|people|persons|attendees|participants|اشخاص|شخص|مقاعد|مقعد)/.exec(t);
  const seats = seatsM ? Math.min(500, Math.max(1, Number(seatsM[1]))) : null;
  const room = equipment.length > 0 || new RegExp(`(?:^|[^\\p{L}])(?:room|rooms|boardroom|غرفه|قاعه)${NOT_LETTER}`, 'u').test(t);
  return { people: namedPeople(text, ctx.people), minutes, fromDay, toDay, earliest, latest, weekdays: null, room, equipment, seats };
}

/**
 * The AI's reading (SCHEDULE_REQUEST_SCHEMA), checked: names matched here among the people the asker knows, days in
 * [today, today + 30], clock times and weekdays that exist, a length of 5 minutes to 12 hours. Null: not usable.
 */
export function checkAiRequest(answer: unknown, ctx: ReadContext): { request: ScheduleRequest; unmatched: string[] } | null {
  if (!answer || typeof answer !== 'object') return null;
  const v = answer as Record<string, unknown>;
  if (!Array.isArray(v.people)) return null;
  const said = v.people.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 50);
  const ids: string[] = [];
  const unmatched: string[] = [];
  for (const s of said) {
    const p = matchPerson(s, ctx.people);
    if (p) ids.push(p.id);
    else unmatched.push(s.trim().slice(0, 80));
  }
  const last = shiftDayKey(ctx.today, MAX_WINDOW_DAYS - 1);
  const clamp = (d: string) => (d < ctx.today ? ctx.today : d > last ? last : d);
  const fromDay = isDay(v.fromDay) ? clamp(v.fromDay) : ctx.today;
  let toDay = isDay(v.toDay) ? clamp(v.toDay) : shiftDayKey(fromDay, DEFAULT_WINDOW_DAYS - 1);
  if (toDay < fromDay) toDay = fromDay;
  if (toDay > last) toDay = last;
  const minutes = typeof v.minutes === 'number' && Number.isInteger(v.minutes) && v.minutes >= 5 && v.minutes <= 720 ? v.minutes : null;
  const weekdays = Array.isArray(v.weekdays) ? [...new Set(v.weekdays.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))] : [];
  const equipment = Array.isArray(v.equipment) ? [...new Set(v.equipment.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).slice(0, 10).map(canonicalEquipment))] : [];
  const seats = typeof v.seats === 'number' && Number.isInteger(v.seats) && v.seats >= 1 && v.seats <= 500 ? v.seats : null;
  return {
    request: {
      people: [...new Set(ids)],
      minutes,
      fromDay,
      toDay,
      earliest: isClock(v.earliest) ? v.earliest : null,
      latest: isClock(v.latest) ? v.latest : null,
      weekdays: weekdays.length ? weekdays : null,
      room: v.room === true || equipment.length > 0 || seats !== null,
      equipment,
      seats,
    },
    unmatched,
  };
}

/** The best room of those free at a time: no approval first (unless allowed), then the smallest that seats everyone. */
function bestRoom(rooms: SchedulerRoom[], slot: { startAt: Date; endAt: Date }, need: { seats: number; equipment: string[]; approval: boolean }, now: Date): SchedulerRoom | null {
  const fits = rooms.filter(
    (r) =>
      r.free &&
      (need.approval || !r.needsApproval) &&
      (r.capacity === null || r.capacity >= need.seats) &&
      equipmentMatches(r.equipment, need.equipment) &&
      !ruleProblem({ ...r, openDays: r.openDays }, slot, { now, timeZone: r.timeZone }),
  );
  fits.sort((a, b) => Number(a.needsApproval) - Number(b.needsApproval) || (a.capacity ?? 9999) - (b.capacity ?? 9999) || a.label.localeCompare(b.label));
  return fits[0] ?? null;
}

export function createMeetingScheduler(deps: SchedulerDeps) {
  const now = deps.now ?? (() => new Date());
  const tz = deps.timeZone;

  async function read(text: string, ctx: ReadContext, viewer: { id: string; roles: string[] }): Promise<{ request: ScheduleRequest; unmatched: string[]; parsedBy: 'ai' | 'rules' }> {
    if (deps.readWithAi && text.trim()) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const answer = await Promise.race([
          deps.readWithAi(text, { today: ctx.today, weekStart: ctx.weekStart, weekday: WEEKDAYS[new Date(`${ctx.today}T12:00:00Z`).getUTCDay()]!, viewer }, controller.signal),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('slow'));
            }, deps.aiWaitMs ?? AI_WAIT_MS);
          }),
        ]);
        const checked = checkAiRequest(answer, ctx);
        if (checked) return { ...checked, parsedBy: 'ai' };
      } catch {
        // Not configured, busy, slow or a broken answer: the rules read it.
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return { request: ruleReadRequest(text, ctx), unmatched: [], parsedBy: 'rules' };
  }

  async function suggest(viewer: { id: string; roles: string[] }, input: ScheduleInput): Promise<ScheduleResult> {
    const at = now();
    const today = zonedDayKey(at, tz);
    const [known, weekStart, roomsOn] = await Promise.all([
      deps.knownPeople(viewer),
      deps.weekStart ? deps.weekStart(viewer).catch(() => 0) : Promise.resolve(0),
      deps.rooms ? deps.rooms.enabled().catch(() => false) : Promise.resolve(false),
    ]);
    const knownById = new Map(known.map((p) => [p.id, p]));
    const { request, unmatched, parsedBy } = await read(input.text, { today, weekStart, people: known }, viewer);

    // People: the asker, the form's people and the names read — only people the asker knows.
    const ids = [...new Set([viewer.id, ...input.peopleIds.filter((id) => knownById.has(id)), ...request.people])];
    const people = ids.map((id) => ({ id, name: knownById.get(id)?.name ?? (id === viewer.id ? 'You' : 'Someone') }));
    const minutes = Math.min(720, Math.max(5, request.minutes ?? input.minutes ?? 60));
    const roomWanted = request.room;
    const useRooms = roomWanted && roomsOn && !!deps.rooms;

    // Times: the free-times rule over the days asked, inside the meeting hours narrowed by the request.
    const base = await deps.workingHours({ projectId: input.projectId ?? null, companyId: input.companyId ?? null, meetingId: input.excludeMeetingId ?? null, viewer });
    const hours: WorkingHours = {
      days: base.days.filter((d) => !request.weekdays || request.weekdays.includes(d)),
      start: request.earliest && request.earliest > base.start ? request.earliest : base.start,
      end: request.latest && request.latest < base.end ? request.latest : base.end,
    };
    const searchStart = zonedStartOfDay(request.fromDay, tz);
    const searchEnd = zonedStartOfDay(shiftDayKey(request.toDay, 1), tz);
    const from = new Date(Math.max(searchStart.getTime(), at.getTime()));
    const rows = hours.days.length && hours.end > hours.start ? await deps.busy(ids, searchStart, searchEnd, input.excludeMeetingId) : [];
    const busy: BusyBlock[] = rows.flatMap((m) => m.userIds.filter((u) => ids.includes(u)).map((userId) => ({ userId, start: m.start, end: m.end, meetingId: m.meetingId, title: null })));
    const times =
      hours.days.length && hours.end > hours.start
        ? suggestTimes({ from, minutes, busy, hours, timeZone: tz, count: 400, searchDays: daysBetween(zonedDayKey(from, tz), request.toDay) + 1 }).filter((t) => t.getTime() < searchEnd.getTime())
        : [];

    const base0 = { parsedBy, request, minutes, people, unmatched, roomsOn, roomWanted };
    if (!times.length) return { ...base0, options: [], note: 'No time fits everyone in those days and hours. Try more days, a shorter meeting or fewer people.' };

    const slotOf = (t: Date) => ({ startAt: t, endAt: new Date(t.getTime() + minutes * MIN) });
    const picked: ScheduleOption[] = [];
    const usedTimes = new Set<number>();
    const usedDays = new Set<string>();
    if (!useRooms) {
      for (const pass of [true, false]) {
        for (const t of times) {
          if (picked.length >= OPTIONS) break;
          const day = zonedDayKey(t, tz);
          if (usedTimes.has(t.getTime()) || (pass && usedDays.has(day))) continue;
          picked.push({ ...slotOf(t), room: null });
          usedTimes.add(t.getTime());
          usedDays.add(day);
        }
      }
    } else {
      const seats = Math.max(request.seats ?? 0, people.length);
      const cache = new Map<number, SchedulerRoom[]>();
      let checks = 0;
      const roomsAt = async (t: Date): Promise<SchedulerRoom[] | null> => {
        const hit = cache.get(t.getTime());
        if (hit) return hit;
        if (checks >= MAX_ROOM_CHECKS) return null;
        checks++;
        const list = await deps.rooms!.availability(viewer, { ...slotOf(t), ...(input.excludeMeetingId ? { excludeMeetingId: input.excludeMeetingId } : {}) });
        cache.set(t.getTime(), list);
        return list;
      };
      // Different days first, rooms without approval first; then the same days; then rooms that need approval.
      for (const pass of [
        { days: true, approval: false },
        { days: false, approval: false },
        { days: true, approval: true },
        { days: false, approval: true },
      ]) {
        for (const t of times) {
          if (picked.length >= OPTIONS) break;
          const day = zonedDayKey(t, tz);
          if (usedTimes.has(t.getTime()) || (pass.days && usedDays.has(day))) continue;
          const list = await roomsAt(t);
          if (!list) break;
          const room = bestRoom(list, slotOf(t), { seats, equipment: request.equipment, approval: pass.approval }, at);
          if (!room) continue;
          picked.push({ ...slotOf(t), room: { id: room.id, label: room.label, capacity: room.capacity, equipment: room.equipment, needsApproval: room.needsApproval } });
          usedTimes.add(t.getTime());
          usedDays.add(day);
        }
      }
    }
    picked.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    let note: string | null = null;
    if (!picked.length) note = 'Everyone is free at some times, but no room you can book fits (free, seats, equipment, its hours). Try other days, or without a room.';
    else if (roomWanted && !roomsOn) note = 'Meeting rooms are switched off, so these are times only.';
    else if (picked.some((o) => o.room?.needsApproval)) note = 'A room marked “needs approval” is booked once a manager or administrator approves it.';
    return { ...base0, options: picked, note };
  }

  return { suggest };
}

export type MeetingScheduler = ReturnType<typeof createMeetingScheduler>;

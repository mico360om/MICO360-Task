/**
 * Door screen templates (Dec 2026): web-only helpers the templates share. door-layout.ts stays byte-for-byte the
 * same as the tablet app's copy, so anything new lives here.
 */
import type { DoorStatus } from '../../../api/rooms';
import { wallTimeOf } from '../door-layout';

export type DoorOrientation = 'landscape' | 'portrait';

/** The state in words for the new templates (Classic keeps its own Free / In use). */
export const STATE_WORD: Record<DoorStatus['state'], string> = { FREE: 'Available', BUSY: 'Occupied', SOON: 'Starting soon' };
export const stateWord = (s: DoorStatus['state']): string => STATE_WORD[s] ?? STATE_WORD.FREE;

/** A length that scales with the screen: n hundredths of its short side (the door root sets --u). */
export const u = (n: number): string => `calc(var(--u, 8px) * ${n})`;

/** The building's name from the room's label ("Room 3 · HQ" → "HQ"). */
export function buildingOf(room: { name: string; label: string }): string {
  if (room.label.startsWith(`${room.name} · `)) return room.label.slice(room.name.length + 3);
  return room.label === room.name ? '' : room.label;
}

/** "12 seats" (null: not set). */
export const seatsOf = (capacity: number | null | undefined): string | null => (capacity ? `${capacity} seat${capacity === 1 ? '' : 's'}` : null);

/** "Muscat HQ • 12 seats" — the building and seats (the reference picture's line). */
export function roomFacts(room: { name: string; label: string; capacity: number | null }): string {
  return [buildingOf(room), seatsOf(room.capacity)].filter(Boolean).join(' • ');
}

export type EquipmentKind = 'display' | 'video' | 'wifi' | 'whiteboard' | 'audio' | 'projector' | 'climate' | 'power' | 'other';

/** Which icon a room's equipment item gets (the words are the admin's own, so matched loosely). */
export function equipmentKind(name: string): EquipmentKind {
  const n = name.toLowerCase();
  if (/video|camera|teams|zoom|webex|conference call/.test(n)) return 'video';
  if (/wi-?fi|wireless|internet|network/.test(n)) return 'wifi';
  if (/projector/.test(n)) return 'projector';
  if (/display|screen|tv|monitor|television/.test(n)) return 'display';
  if (/white ?board|flip ?chart|board/.test(n)) return 'whiteboard';
  if (/phone|speaker|audio|mic|sound/.test(n)) return 'audio';
  if (/air|a\/c|\bac\b|climate|heat/.test(n)) return 'climate';
  if (/power|socket|charg|plug/.test(n)) return 'power';
  return 'other';
}

/**
 * The Clock template's ring: in use — the part of the meeting still to run; free with a booking later — how much
 * of the next hour is still free before it (full: an hour or more); free all day — full.
 */
export function ringOf(s: Pick<DoorStatus, 'current' | 'next' | 'state'>, now: Date): number {
  const t = now.getTime();
  if (s.current) {
    const a = Date.parse(s.current.startAt);
    const z = Date.parse(s.current.endAt);
    return z > a ? Math.min(1, Math.max(0, (z - t) / (z - a))) : 0;
  }
  if (!s.next) return 1;
  const until = (Date.parse(s.next.startAt) - t) / 3_600_000;
  return Math.min(1, Math.max(0, until));
}

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "4 DEC" — the schedule's date badge (the building's day). */
export function dayBadge(now: Date, timeZone: string): string {
  const w = wallTimeOf(now, timeZone);
  return `${w.date} ${MON[w.month - 1]}`;
}

/** The Clock template's big clock in parts: "3:59" and "PM". */
export function clockParts(clock: string): { time: string; half: string } {
  const [time = clock, half = ''] = clock.split(' ');
  return { time, half };
}

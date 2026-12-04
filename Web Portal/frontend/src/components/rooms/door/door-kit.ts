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

/**
 * The status ring of Clock and Split + Clock, drawn on a clock face (owner, 4 Dec 2026: the arc means something in
 * every state). It sweeps clockwise from the minute hand (now) to the moment that matters, at most one hour round:
 * in use — the meeting's end; starting soon — its start; free — the next booking's start. Free with nothing later
 * today: a calm full ring. start and sweep are parts of a turn from 12 o'clock.
 */
export type RingKind = 'meeting' | 'soon' | 'free' | 'day';
export function ringArc(s: Pick<DoorStatus, 'current' | 'next' | 'state'>, now: Date, timeZone: string): { kind: RingKind; start: number; sweep: number } {
  const target = s.current?.endAt ?? s.next?.startAt ?? null;
  if (!target) return { kind: 'day', start: 0, sweep: 1 };
  const minute = wallTimeOf(now, timeZone).minutes % 60;
  const seconds = now.getUTCSeconds() / 60;
  const left = (Date.parse(target) - now.getTime()) / 60_000;
  return { kind: s.current ? 'meeting' : s.state === 'SOON' ? 'soon' : 'free', start: (minute + seconds) / 60, sweep: Math.min(1, Math.max(0, left / 60)) };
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

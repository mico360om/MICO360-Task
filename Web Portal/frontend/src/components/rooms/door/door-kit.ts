/**
 * Door screen templates (Dec 2026): web-only helpers the templates share. door-layout.ts stays byte-for-byte the
 * same as the tablet app's copy, so anything new lives here.
 */
import type { DoorStatus } from '../../../api/rooms';
import { currentLang, msg, plural, t } from '../../../lib/i18n';
import { formatDate } from '../../../lib/i18n/core';
import { seatsWords, typedText, wallTimeOf } from '../door-layout';
import { syncedWords } from './door-saved';

export type DoorOrientation = 'landscape' | 'portrait';

/** The state in words for the new templates (Classic keeps its own Free / In use). */
export const STATE_WORD: Record<DoorStatus['state'], string> = { FREE: msg('Available'), BUSY: msg('Occupied'), SOON: msg('Starting soon') };
export const stateWord = (s: DoorStatus['state']): string => t(STATE_WORD[s] ?? STATE_WORD.FREE);

/** "+3 more later today" — the last line of a list that didn't fit. */
export const moreLaterToday = (n: number): string => plural(n, { one: '+{count} more later today', other: '+{count} more later today' });
/** "And 3 more later today". */
export const andMoreLaterToday = (n: number): string => plural(n, { one: 'And {count} more later today', other: 'And {count} more later today' });
/**
 * Door clarity (owner, 16 Dec 2026): "1 booking left" could mean one reservation or one free slot — the count of the
 * bookings still to come today, said as such ("1 upcoming booking"), or "No more bookings today".
 */
export const upcomingWords = (n: number): string => (n > 0 ? plural(n, { one: '{count} upcoming booking', other: '{count} upcoming bookings' }) : t('No more bookings today'));

/**
 * Door clarity: offline, the big status word is the LAST KNOWN status (the last schedule the screen had, moved on by
 * the clock) — "Last known · 10:42 AM" (when it was fetched), or "Last known" when that isn't known.
 */
export function lastKnownWords(lastSynced: number | null | undefined, now: Date, timeZone: string): string {
  return lastSynced ? t('Last known · {time}', { time: syncedWords(lastSynced, now, timeZone) }) : t('Last known');
}

/** A length that scales with the screen: n hundredths of its short side (the door root sets --u). */
export const u = (n: number): string => `calc(var(--u, 8px) * ${n})`;

/** The building's name from the room's label ("Room 3 · HQ" → "HQ"). */
export function buildingOf(room: { name: string; label: string }): string {
  if (room.label.startsWith(`${room.name} · `)) return room.label.slice(room.name.length + 3);
  return room.label === room.name ? '' : room.label;
}

/** "12 seats" (null: not set). */
export const seatsOf = (capacity: number | null | undefined): string | null => (capacity ? seatsWords(capacity) : null);

/** "Muscat HQ • 12 seats" — the building and seats (the reference picture's line). */
export function roomFacts(room: { name: string; label: string; capacity: number | null }): string {
  return [typedText(buildingOf(room)), seatsOf(room.capacity)].filter(Boolean).join(' • ');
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
  if (currentLang() !== 'en') return formatDate(`${w.day}T12:00:00Z`, currentLang(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${w.date} ${MON[w.month - 1]}`;
}

/** The Clock template's big clock in parts: "3:59" and "PM" (Arabic: "3:59" and "م"). */
export function clockParts(clock: string): { time: string; half: string } {
  const [time = clock, half = ''] = clock.split(' ');
  return { time, half };
}

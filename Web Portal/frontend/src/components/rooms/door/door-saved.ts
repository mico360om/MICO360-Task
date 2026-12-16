import type { DoorBooking, DoorStatus } from '../../../api/rooms';
import { currentLang, t } from '../../../lib/i18n';
import { formatDate } from '../../../lib/i18n/core';
import { doorClock, wallTimeOf } from '../door-layout';

/**
 * Door screen offline start (owner, 5 Dec 2026, option A): a door screen that starts (or restarts) with no network
 * shows the room's own template with the last schedule it had, "Offline · last synced 10:42 AM" and its buttons off,
 * and goes live again by itself when the network is back. This works in a plain tablet browser too: the site's
 * service worker (public/sw.js) keeps the page and its files; this file keeps the last schedule.
 *
 * What is kept: only the door status the server already sent this screen (private bookings are already masked
 * there), the time it was fetched, and a short fingerprint of the screen's token — never the token itself. One copy
 * per browser; another token's copy is never shown and is removed. Removed when the screen is unpaired or turned
 * off, and when meeting rooms are switched off.
 */
export const DOOR_SAVED_KEY = 'mico360-door-last';

export interface SavedDoor {
  status: DoorStatus;
  /** When the server sent it (ms). */
  savedAt: number;
}

/** A short fingerprint of the token (FNV-1a, 32-bit, hex): tells this screen's copy apart without keeping the token twice. */
export function tokenTag(token: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function saveDoorStatus(token: string, status: DoorStatus, at: number = Date.now()): void {
  try {
    storage()?.setItem(DOOR_SAVED_KEY, JSON.stringify({ v: 1, tag: tokenTag(token), savedAt: at, status }));
  } catch {
    /* full or private window: the screen simply has no offline copy */
  }
}

export function clearSavedDoorStatus(): void {
  try {
    storage()?.removeItem(DOOR_SAVED_KEY);
  } catch {
    /* nothing kept */
  }
}

const looksLikeStatus = (s: unknown): s is DoorStatus => {
  const o = s as Partial<DoorStatus> | null;
  return !!o && typeof o === 'object' && !!o.room && typeof o.room.timeZone === 'string' && Array.isArray(o.today) && !!o.door && Array.isArray(o.bookNow) && Array.isArray(o.extend);
};

/** This token's last schedule, or null (none, unreadable, or another screen's — which is removed). */
export function readSavedDoorStatus(token: string | null): SavedDoor | null {
  if (!token) return null;
  const store = storage();
  let raw: string | null = null;
  try {
    raw = store?.getItem(DOOR_SAVED_KEY) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { v?: number; tag?: string; savedAt?: number; status?: unknown };
    if (o.v === 1 && o.tag === tokenTag(token) && typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) && looksLikeStatus(o.status)) {
      return { status: o.status, savedAt: o.savedAt };
    }
  } catch {
    /* unreadable: removed below */
  }
  clearSavedDoorStatus();
  return null;
}

/** The booking states that hold the room (the server's HOLDING, room-rules.ts). */
const HOLDING = new Set(['PENDING', 'CONFIRMED', 'CHECKED_IN']);
/** The next booking starting within this time makes the door say "Starting soon" (the server's SOON_MS). */
const SOON_MS = 15 * 60_000;

/**
 * The last known day, moved on to `now` while the screen can't reach the server: bookings already over drop off,
 * and what is on now, what is next and the state word (Free / Starting soon / In use) follow the clock — so an
 * offline door never says "In use" for a meeting that has ended. The buttons stay only while they still fit what is
 * on now (they are shown off: nothing can be done at the door meanwhile).
 */
export function ageDoorStatus(s: DoorStatus, now: Date): DoorStatus {
  const t = now.getTime();
  const today = s.today.filter((b) => Date.parse(b.endAt) > t);
  const holding = today.filter((b) => HOLDING.has(b.status)).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const current: DoorBooking | null = holding.find((b) => Date.parse(b.startAt) <= t) ?? null;
  const next: DoorBooking | null = holding.find((b) => Date.parse(b.startAt) > t) ?? null;
  const state: DoorStatus['state'] = current ? 'BUSY' : next && Date.parse(next.startAt) - t <= SOON_MS ? 'SOON' : 'FREE';
  // The buttons that still fit what is on now stay (shown, off); the rest go.
  const same = (s.current?.id ?? null) === (current?.id ?? null);
  return {
    ...s,
    now: now.toISOString(),
    today,
    current,
    next,
    state,
    bookNow: !current && same ? s.bookNow : [],
    bookNowUntil: !current && same ? (s.bookNowUntil ?? null) : null,
    extend: current && same ? s.extend : [],
    checkInId: s.checkInId && (s.checkInId === current?.id || s.checkInId === next?.id) ? s.checkInId : null,
  };
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "10:42 AM" (today, in the building's time), else "Thu 4 Dec, 10:42 AM" (short: it sits in a small badge). */
export function syncedWords(at: number, now: Date, timeZone: string): string {
  const when = new Date(at);
  const time = doorClock(when, timeZone);
  const w = wallTimeOf(when, timeZone);
  if (w.day === wallTimeOf(now, timeZone).day) return time;
  const day = currentLang() !== 'en' ? formatDate(`${w.day}T12:00:00Z`, currentLang(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : `${DAYS[w.weekday]} ${w.date} ${MONTHS[w.month - 1]}`;
  return t('{day}, {time}', { day, time });
}

/** The offline badge's words: "Offline · last synced 10:42 AM", or "Reconnecting…" before anything was fetched. */
export function offlineWords(lastSynced: number | null | undefined, now: Date, timeZone: string): string {
  return lastSynced ? t('Offline · last synced {time}', { time: syncedWords(lastSynced, now, timeZone) }) : t('Reconnecting…');
}

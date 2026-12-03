import type { RoomBookingStatus } from '@prisma/client';

/**
 * 1.28 Meeting rooms: the rules every booking follows (design 2026-12-03, v2 "Booking rules"). Pure — the
 * service (rooms.ts) applies them inside a transaction that locks the room.
 */

/** Only these hold the room; the rest (released, ended early, cancelled, declined, clash) leave it free. */
export const HOLDING: ReadonlySet<RoomBookingStatus> = new Set<RoomBookingStatus>(['PENDING', 'CONFIRMED', 'CHECKED_IN']);

export const MAX_BOOKING_MS = 24 * 3600_000;

export interface Slot {
  startAt: Date;
  endAt: Date;
}

/** Do two bookings get in each other's way, keeping the room's buffer free before and after each? */
export function overlaps(a: Slot, b: Slot, bufferMinutes: number): boolean {
  const gap = Math.max(0, bufferMinutes) * 60_000;
  return a.startAt.getTime() < b.endAt.getTime() + gap && b.startAt.getTime() < a.endAt.getTime() + gap;
}

export interface BookableRoom {
  companyId: string;
  /** null = its own company only; "all"; or the ids of the companies it is shared with. */
  sharedWith: unknown;
  bookable: boolean;
  archivedAt: Date | null;
}

/** companyIds: the companies the person works in — null for every company. */
export function canBookRoom(room: BookableRoom, viewer: { roles: string[]; companyIds: string[] | null }): boolean {
  if (!room.bookable || room.archivedAt) return false;
  if (viewer.roles.includes('ADMIN') || viewer.companyIds === null) return true;
  const mine = new Set(viewer.companyIds);
  if (mine.has(room.companyId)) return true;
  if (room.sharedWith === 'all') return true;
  return Array.isArray(room.sharedWith) && room.sharedWith.some((c) => typeof c === 'string' && mine.has(c));
}

/** A booking always has an end: the meeting's, else start + the room's default length (minutes). */
export function bookingEnd(startAt: Date, endAt: Date | null, defaultLength: number): Date {
  return endAt ?? new Date(startAt.getTime() + defaultLength * 60_000);
}

export function roomLabel(room: { name: string }, building: { name: string }): string {
  return `${room.name} · ${building.name}`;
}

/** Why a time can't be booked (in plain words), or null. */
export function validateSlot(startAt: Date, endAt: Date): string | null {
  if (!(endAt.getTime() > startAt.getTime())) return 'The end time must be after the start time.';
  if (endAt.getTime() - startAt.getTime() > MAX_BOOKING_MS) return 'A room can be booked for up to 24 hours.';
  return null;
}

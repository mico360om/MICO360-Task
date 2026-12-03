import type { ApiClient } from '../lib/api-client';

/**
 * 1.28 Meeting rooms (stage 1a): rooms staff may book, free/busy, a day per room, room-only bookings, and
 * Admin › Rooms (buildings and rooms — administrators only).
 */
export interface RoomOption {
  id: string;
  name: string;
  /** "Room 3 · HQ" */
  label: string;
  buildingId: string;
  buildingName: string;
  floor: string | null;
  capacity: number | null;
  equipment: string[];
  colour: string | null;
  /** Minutes a booking lasts when no end is given. */
  defaultLength: number;
  timeZone: string;
}

export interface RoomAvailability extends RoomOption {
  free: boolean;
  /** "Booked 10:00 AM–11:00 AM", or null when free. */
  busyWith: string | null;
}

export type RoomBookingStatus = 'PENDING' | 'CONFIRMED' | 'CHECKED_IN' | 'RELEASED' | 'ENDED_EARLY' | 'CANCELLED' | 'DECLINED' | 'CLASH';

export interface DayBooking {
  id: string;
  roomId: string;
  meetingId: string | null;
  /** null: not yours to see — shown as "Booked". */
  title: string | null;
  organizerName: string;
  startAt: string;
  endAt: string;
  status: RoomBookingStatus;
  mine: boolean;
}

export interface Building {
  id: string;
  companyId: string;
  name: string;
  timeZone: string | null;
  roomCount: number;
}

export type SharedWith = null | 'all' | string[];

export interface AdminRoom {
  id: string;
  companyId: string;
  buildingId: string;
  name: string;
  floor: string | null;
  capacity: number | null;
  equipment: string[];
  colour: string | null;
  bookable: boolean;
  defaultLength: number;
  bufferMinutes: number;
  sharedWith: SharedWith;
  archived: boolean;
}

export type RoomInput = Omit<AdminRoom, 'id' | 'archived'>;
export type BuildingInput = { companyId: string; name: string; timeZone?: string | null };

/** A meeting's room and its booking, as the meeting pages read them. */
export interface MeetingRoomInfo {
  room: { id: string; label: string } | null;
  roomBooking: { status: RoomBookingStatus; clashNote: string | null } | null;
}

/** Dates whose room was taken, sent back with a save. */
export interface RoomClashInfo {
  meetingId: string;
  startAt: string;
  roomLabel: string;
}

export const ROOMS_KEY = ['rooms'] as const;

export function roomsApi(client: ApiClient) {
  return {
    list: () => client.get<{ data: RoomOption[] }>('/rooms').then((r) => r.data),
    availability: (q: { startAt: string; endAt: string; meetingId?: string | null; bookingId?: string | null }) => {
      const p = new URLSearchParams({ startAt: q.startAt, endAt: q.endAt });
      if (q.meetingId) p.set('meetingId', q.meetingId);
      if (q.bookingId) p.set('bookingId', q.bookingId);
      return client.get<{ data: RoomAvailability[] }>(`/rooms/availability?${p}`).then((r) => r.data);
    },
    day: (date: string, buildingId?: string | null) =>
      client.get<{ data: { rooms: RoomOption[]; bookings: DayBooking[] } }>(`/rooms/day?date=${date}${buildingId ? `&buildingId=${encodeURIComponent(buildingId)}` : ''}`).then((r) => r.data),
    mine: () => client.get<{ data: DayBooking[] }>('/room-bookings/mine').then((r) => r.data),
    book: (input: { roomId: string; startAt: string; endAt: string; title: string }) => client.post<{ data: DayBooking }>('/room-bookings', input).then((r) => r.data),
    cancel: (id: string) => client.del<void>(`/room-bookings/${id}`),
    admin: {
      buildings: () => client.get<{ data: Building[] }>('/admin/buildings').then((r) => r.data),
      saveBuilding: (input: BuildingInput, id?: string) =>
        (id ? client.patch<{ data: Building }>(`/admin/buildings/${id}`, input) : client.post<{ data: Building }>('/admin/buildings', input)).then((r) => r.data),
      deleteBuilding: (id: string) => client.del<void>(`/admin/buildings/${id}`),
      rooms: (includeArchived = false) => client.get<{ data: AdminRoom[] }>(`/admin/rooms${includeArchived ? '?archived=1' : ''}`).then((r) => r.data),
      saveRoom: (input: RoomInput, id?: string) =>
        (id ? client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, input) : client.post<{ data: AdminRoom }>('/admin/rooms', input)).then((r) => r.data),
      archiveRoom: (id: string, archived: boolean) => client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, { archived }).then((r) => r.data),
    },
  };
}

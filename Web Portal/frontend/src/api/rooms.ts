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
  /** 1.28 stage 1b: bookings wait for an administrator; the "Private" tick is offered. */
  needsApproval?: boolean;
  privateAllowed?: boolean;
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
  private?: boolean;
}

/** QA 1.28: My bookings — the server names the room and its time zone (it may no longer be one I can book). */
export interface MyBooking extends DayBooking {
  roomLabel?: string;
  timeZone?: string;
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

/** 1.28 stage 1b: a room's booking rules and door settings. */
export interface RoomSettings {
  /** Minutes after midnight (building time); null: any time. */
  openFrom: number | null;
  openUntil: number | null;
  /** 0 = Sunday; null: every day. */
  openDays: number[] | null;
  minLength: number | null;
  maxLength: number | null;
  bookAheadDays: number | null;
  whoMayBook: 'everyone' | 'people' | 'roles';
  bookerIds: string[];
  bookerRoles: string[];
  needsApproval: boolean;
  doorBookNow: boolean;
  doorCheckIn: boolean;
  doorEndEarly: boolean;
  doorExtend: boolean;
  doorIdentify: 'PIN' | 'ANYONE' | 'QR';
  checkInGrace: number;
  privateAllowed: boolean;
}
export type AdminRoomFull = AdminRoom & Partial<RoomSettings>;

export type RoomInput = Omit<AdminRoom, 'id' | 'archived'> & Partial<RoomSettings>;
export type BuildingInput = { companyId: string; name: string; timeZone?: string | null };

/** A meeting's room and its booking, as the meeting pages read them. */
export interface MeetingRoomInfo {
  room: { id: string; label: string; privateAllowed?: boolean } | null;
  roomBooking: { status: RoomBookingStatus; clashNote: string | null; declineReason?: string | null; private?: boolean } | null;
}

/** 1.28 stage 1b: a booking waiting for an administrator. */
export interface PendingBooking {
  id: string;
  roomId: string;
  roomLabel: string;
  meetingId: string | null;
  title: string;
  organizerName: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  repeating: boolean;
}

export type DoorAction = 'BOOK_NOW' | 'CHECK_IN' | 'END_EARLY' | 'EXTEND';

export interface RoomPinStatus {
  /** Still the starting PIN 1234. */
  isDefault: boolean;
  updatedAt: string | null;
}

/** Someone who can act on a booking at the door (tap your name, then your PIN). */
export interface DoorPerson {
  id: string;
  name: string;
}

export interface DoorBooking {
  id: string;
  title: string;
  organizerName: string | null;
  startAt: string;
  endAt: string;
  status: RoomBookingStatus;
  private: boolean;
  /** The current and next booking only: the organizer + invited people (private: the organizer's first name). */
  people: DoorPerson[];
  /** Door design (4 Dec): the booker's company — its name and logo (null: private, booked at the door, or none). */
  company: DoorCompany | null;
  /** Booked at the door: any staff member who may book the room acts on it (GET /door/people). */
  atDoor: boolean;
}

export interface DoorCompany {
  id: string;
  name: string;
  /** /uploads/… or a web address; null: the door shows the name's initials. */
  logoUrl: string | null;
}

/** Owner 4 Dec: one person in "Who are you?" for a booking made at the door. */
export interface DoorStaff {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** What a door screen shows (the tablet, /door, and the preview in Manage rooms). */
export interface DoorStatus {
  room: { id: string; name: string; label: string; colour: string | null; timeZone: string; capacity: number | null };
  door: { bookNow: boolean; checkIn: boolean; endEarly: boolean; extend: boolean; identify: 'PIN' | 'ANYONE' | 'QR'; checkInGrace: number };
  now: string;
  state: 'FREE' | 'BUSY' | 'SOON';
  current: DoorBooking | null;
  next: DoorBooking | null;
  today: DoorBooking[];
  /** Book now: the lengths that fit whole (before the next booking, the closing time, the longest booking). */
  bookNow: number[];
  /** QA 1.28 #6: no length fits but the room is free a while — "Book until <time>" (sent with no minutes). */
  bookNowUntil?: string | null;
  checkInId: string | null;
  extend: number[];
  /** The room's open hours (the door app dims outside them); nulls: no limit. */
  hours?: { openFrom: number | null; openUntil: number | null; openDays: number[] | null };
}

export interface TabletRow {
  id: string;
  roomId: string;
  roomLabel: string;
  name: string;
  state: 'WAITING' | 'ONLINE' | 'OFFLINE' | 'REVOKED';
  pairedAt: string | null;
  lastSeenAt: string | null;
  battery: number | null;
  appVersion: string | null;
  codeExpiresAt: string | null;
}

export type RoomReportKind = 'usage' | 'no-shows' | 'bookings' | 'tablets';
export interface RoomReport {
  kind: RoomReportKind;
  title: string;
  from: string | null;
  to: string | null;
  columns: Array<{ key: string; header: string; kind?: 'text' | 'integer' | 'number' | 'percent' }>;
  rows: Array<Record<string, string | number | null>>;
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
    mine: () => client.get<{ data: MyBooking[] }>('/room-bookings/mine').then((r) => r.data),
    book: (input: { roomId: string; startAt: string; endAt: string; title: string; private?: boolean }) => client.post<{ data: DayBooking }>('/room-bookings', input).then((r) => r.data),
    cancel: (id: string) => client.del<void>(`/room-bookings/${id}`),
    admin: {
      buildings: () => client.get<{ data: Building[] }>('/admin/buildings').then((r) => r.data),
      saveBuilding: (input: BuildingInput, id?: string) =>
        (id ? client.patch<{ data: Building }>(`/admin/buildings/${id}`, input) : client.post<{ data: Building }>('/admin/buildings', input)).then((r) => r.data),
      deleteBuilding: (id: string) => client.del<void>(`/admin/buildings/${id}`),
      rooms: (includeArchived = false) => client.get<{ data: AdminRoomFull[] }>(`/admin/rooms${includeArchived ? '?archived=1' : ''}`).then((r) => r.data),
      saveRoom: (input: RoomInput, id?: string) =>
        (id ? client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, input) : client.post<{ data: AdminRoom }>('/admin/rooms', input)).then((r) => r.data),
      archiveRoom: (id: string, archived: boolean) => client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, { archived }).then((r) => r.data),
      // 1.28 stage 1b
      approvals: () => client.get<{ data: PendingBooking[] }>('/admin/room-approvals').then((r) => r.data),
      decide: (input: { ids: string[]; decision: 'approve' | 'decline'; reason?: string | null }) =>
        client.post<{ data: { decided: number } }>('/admin/room-approvals/decide', input).then((r) => r.data),
      tablets: (roomId?: string) => client.get<{ data: TabletRow[] }>(`/admin/room-tablets${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`).then((r) => r.data),
      addTablet: (input: { roomId: string; name: string }) =>
        client.post<{ data: { tablet: TabletRow; code: string; expiresAt: string } }>('/admin/room-tablets', input).then((r) => r.data),
      newCode: (id: string) => client.post<{ data: { code: string; expiresAt: string } }>(`/admin/room-tablets/${id}/code`, {}).then((r) => r.data),
      revokeTablet: (id: string) => client.del<void>(`/admin/room-tablets/${id}`),
      doorPreview: (roomId: string) => client.get<{ data: DoorStatus }>(`/admin/rooms/${roomId}/door`).then((r) => r.data),
      report: (kind: RoomReportKind, q: { from?: string; to?: string; buildingId?: string | null }) => {
        const p = new URLSearchParams();
        if (q.from) p.set('from', q.from);
        if (q.to) p.set('to', q.to);
        if (q.buildingId) p.set('buildingId', q.buildingId);
        return client.get<{ data: RoomReport }>(`/reports/rooms/${kind}?${p}`).then((r) => r.data);
      },
      reportFile: (kind: RoomReportKind, format: 'pdf' | 'xlsx', q: { from?: string; to?: string; buildingId?: string | null }) => {
        const p = new URLSearchParams();
        if (q.from) p.set('from', q.from);
        if (q.to) p.set('to', q.to);
        if (q.buildingId) p.set('buildingId', q.buildingId);
        return client.getBlob(`/reports/rooms/${kind}.${format}?${p}`);
      },
    },
    // 1.28: the person's own room PIN (chosen, 4–6 digits; isDefault = still 1234), and confirming a door screen's QR code on the phone.
    pin: {
      status: () => client.get<{ data: RoomPinStatus }>('/users/me/room-pin').then((r) => r.data),
      set: (pin: string) => client.post<{ data: RoomPinStatus }>('/users/me/room-pin', { pin }).then((r) => r.data),
      /** Back to the starting PIN 1234. */
      reset: () => client.del<void>('/users/me/room-pin'),
    },
    qr: {
      describe: (token: string) =>
        client.get<{ data: { roomLabel: string; action: DoorAction; actionWords: string; minutes: number | null; expired: boolean; done: boolean } }>(`/door-requests/${encodeURIComponent(token)}`).then((r) => r.data),
      confirm: (token: string) => client.post<{ data: { message: string } }>(`/door-requests/${encodeURIComponent(token)}/confirm`, {}).then((r) => r.data),
    },
  };
}

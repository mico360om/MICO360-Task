import type { ApiClient } from '../lib/api-client';

/**
 * 1.28 Meeting rooms (stage 1a): rooms staff may book, free/busy, a day per room, room-only bookings, and
 * Admin › Rooms (buildings and rooms — administrators only).
 */
export interface RoomOption {
  id: string;
  name: string;
  /**
   * Owner, 5 Dec 2026: the companies I may book this room for (mine that the room serves), A–Z. Missing from an older
   * server (no Company field then).
   */
  companies?: Array<{ id: string; name: string }>;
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
  /** 1.29 room details: the first photo (null: none) and how the seats are set out. */
  coverUrl?: string | null;
  seatingStyle?: SeatingStyle | null;
  /**
   * The room's booking rules, when the server sends them (the booking window shows them as hints; the server
   * is the final check). Minutes after midnight in the room's time; null: no limit.
   */
  openFrom?: number | null;
  openUntil?: number | null;
  openDays?: number[] | null;
  minLength?: number | null;
  maxLength?: number | null;
  bookAheadDays?: number | null;
}

/** 1.29 room details: how the seats are set out. */
export type SeatingStyle = 'BOARDROOM' | 'U_SHAPE' | 'CLASSROOM' | 'THEATRE' | 'HOLLOW_SQUARE' | 'OPEN_SPACE' | 'L_SHAPE_LEFT' | 'L_SHAPE_RIGHT' | 'TABLE_SOFA';

/** 1.29 room details: one photo (the first is the room's cover). */
export interface RoomPhoto {
  id: string;
  url: string;
  /** What it shows, for screen readers (null: not given). */
  alt: string | null;
}

/** 1.29 room details: everything about one room (GET /rooms/:id). */
export interface RoomDetails extends RoomOption {
  photos: RoomPhoto[];
  floorPlanUrl: string | null;
  bookable: boolean;
  archived: boolean;
  /** "Everyone in Contoso and Fabrikam". */
  whoCanBook: string;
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
  /** Owner, 5 Dec 2026: who it is for (null: not chosen). projectName: null where the title is hidden. */
  companyId?: string | null;
  companyName?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  /** Room AI (16 Dec 2026): how many people (yours only; null: not said). */
  people?: number | null;
}

/** Owner, 5 Dec 2026: a room booking to make or change. companyId / projectId null: none. */
export interface RoomBookingInput {
  roomId: string;
  startAt: string;
  endAt: string;
  title: string;
  private?: boolean;
  companyId?: string | null;
  projectId?: string | null;
  /** Room AI (16 Dec 2026): how many people (optional). */
  people?: number | null;
}

/** QA 1.28: My bookings — the server names the room and its time zone (it may no longer be one I can book). */
export interface MyBooking extends DayBooking {
  roomLabel?: string;
  timeZone?: string;
}

/** 1.29: every company (also ones added later), or these companies' ids. */
export type CompanySet = 'all' | string[];

export interface Building {
  id: string;
  /** Its home company (the first picked). */
  companyId: string;
  /** 1.29: the companies whose staff may book its rooms (the home company first). */
  companies: CompanySet;
  name: string;
  timeZone: string | null;
  roomCount: number;
}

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
  /** 1.29: only these of the building's companies may book it (null: everyone in the building's companies). */
  limitTo: string[] | null;
  /** Who may book it: the building's companies, narrowed by limitTo. */
  companies: CompanySet;
  archived: boolean;
  /** 1.29 room details (sent by servers from 1.29). */
  seatingStyle?: SeatingStyle | null;
  floorPlanUrl?: string | null;
  photos?: RoomPhoto[];
  /** Door screen templates (Dec 2026): its own template (null: follows the site default). */
  doorTemplate?: string | null;
  /** Owner, 4 Dec 2026: it has bookings or a planned meeting — archive it, it can't be deleted (Admin › Rooms list). */
  hasHistory?: boolean;
  /** Owner, 4 Dec 2026: door screens paired to it — unpair them first, then it can be deleted (Admin › Rooms list). */
  pairedScreens?: number;
}

/** Door screen templates (Dec 2026): Settings → Door screens. */
export interface DoorTemplateOverview {
  default: string;
  templates: string[];
  rooms: Array<{ id: string; name: string; buildingName: string; doorTemplate: string | null; effective: string }>;
  /** Weather (16 Dec 2026): the designs that don't show the weather (absent: older server — all show it). */
  weatherOff?: string[];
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
  /** Arabic version (Dec 2026): the language its door screens show (absent from an older server: English). */
  doorLanguage?: 'en' | 'ar';
  /** Door clarity (owner, 16 Dec 2026): "Show who booked" on its door screens (absent from an older server: on). */
  doorShowOrganizer?: boolean;
}
export type AdminRoomFull = AdminRoom & Partial<RoomSettings>;

export type RoomInput = Omit<AdminRoom, 'id' | 'archived' | 'companyId' | 'companies' | 'floorPlanUrl' | 'photos'> & Partial<RoomSettings>;
export type BuildingInput = { companies: CompanySet; name: string; timeZone?: string | null };

/** A meeting's room and its booking, as the meeting pages read them. */
export interface MeetingRoomInfo {
  /** canViewDetails (1.28.1): false — this person can't open the room's details (the page hides "Room details"). */
  room: { id: string; label: string; privateAllowed?: boolean; coverUrl?: string | null; canViewDetails?: boolean } | null;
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
  /** 1.31: the room itself, when it was asked for, the organizer's job title, people invited (null: a plain
   * booking, not a meeting) and the "Private" tick. */
  room: RoomOption;
  requestedAt: string;
  organizerJobTitle: string | null;
  invited: number | null;
  private: boolean;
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
  /** Owner, 5 Dec 2026: the project it is for (null: none, private, or booked at the door). Missing from an older server. */
  project?: string | null;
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
  /** Owner decision (Dec 2026): their job title, shown small under the name (null or absent: no line). */
  jobTitle?: string | null;
  avatarUrl: string | null;
}

/** Owner, 5 Dec 2026: the door's "Next 7 days" list (look only). day: YYYY-MM-DD in the building's time. */
export interface DoorWeek {
  timeZone: string;
  days: Array<{ day: string; bookings: DoorBooking[] }>;
}

/** What a door screen shows (the tablet, /door, and the preview in Manage rooms). */
export interface DoorStatus {
  room: {
    id: string;
    name: string;
    label: string;
    colour: string | null;
    timeZone: string;
    capacity: number | null;
    seatingStyle?: SeatingStyle | null;
    /** Door screen templates (Dec 2026): facts some templates show (sent by servers from 1.31). */
    floor?: string | null;
    equipment?: string[];
    coverUrl?: string | null;
    floorPlanUrl?: string | null;
  };
  /** Door screen templates (Dec 2026): the layout to draw (the room's own, else the site default; absent: Classic). */
  template?: string;
  /** Arabic version (Dec 2026): the room's Screen language (absent: an older server — English). */
  language?: 'en' | 'ar';
  /** 1.34.0: the building's home company — the door's brand (its logo; none: the MICO360 logo). Absent: older server. */
  homeCompany?: DoorCompany | null;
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
  /**
   * Several doors per room (Dec 2026): this screen's own name and how many screens the room has — shown on the door
   * when there are several. null/absent: the preview, or an older server.
   */
  screen?: { name: string; count: number } | null;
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
  /** Owner, 4 Dec 2026: the bookings record's totals (by status, hours booked and used, no-shows). */
  summary?: Array<{ label: string; value: string }>;
  /** 1.34.0: the bookings list's summaries and charts (the same filters). */
  insights?: RoomBookingInsights;
}

/** 1.34.0: how a booking was made, and where a step of its history was done. */
export type RoomBookingWay = 'Website' | 'Door screen' | 'Meeting' | 'From the desk';
export type RoomStepWhere = RoomBookingWay | 'By itself';
export interface RoomTotalsRow {
  name: string;
  bookings: number;
  hoursBooked: number;
  hoursUsed: number;
  noShows: number;
}
export interface RoomBookingInsights {
  totals: RoomTotalsRow;
  byRoom: RoomTotalsRow[];
  byCompany: RoomTotalsRow[];
  byProject: RoomTotalsRow[];
  byOrganizer: RoomTotalsRow[];
  /** Sunday first. */
  weekdays: Array<{ day: string; bookings: number }>;
  /** Bookings in the room during each hour (0–23), per weekday. */
  heat: { hours: number[]; rows: Array<{ day: string; counts: number[] }>; max: number };
  overTime: { unit: 'day' | 'week'; points: Array<{ key: string; label: string; bookings: number; hours: number }> };
  ways: Array<{ way: RoomBookingWay; bookings: number }>;
  outcomes: { changed: number; cancelled: number; declined: number; released: number };
}
/** One step of a booking's history: what happened, who did it, where, and when (building time). */
export interface RoomBookingStep {
  at: string;
  when: string;
  what: string;
  details: string[];
  who: string | null;
  where: RoomStepWhere | null;
}
export interface RoomBookingHistory {
  id: string;
  day: string;
  time: string;
  room: string;
  title: string;
  status: string;
  organizer: string;
  company: string | null;
  project: string | null;
  steps: RoomBookingStep[];
  /** "Changes before 6 Dec 2026 weren’t recorded." when that applies. */
  note: string | null;
}

export type RoomBookingStatusKey = 'PENDING' | 'CONFIRMED' | 'CHECKED_IN' | 'RELEASED' | 'ENDED_EARLY' | 'CANCELLED' | 'DECLINED' | 'CLASH';
/** The bookings record's filters (blank: all). */
export interface RoomReportQuery {
  from?: string;
  to?: string;
  buildingId?: string | null;
  roomId?: string | null;
  personId?: string | null;
  status?: RoomBookingStatusKey | null;
  /** 1.34.0: who the booking is for. */
  companyId?: string | null;
  projectId?: string | null;
}
const reportParams = (q: RoomReportQuery) => {
  const p = new URLSearchParams();
  for (const k of ['from', 'to', 'buildingId', 'roomId', 'personId', 'status', 'companyId', 'projectId'] as const) if (q[k]) p.set(k, q[k]!);
  return p;
};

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
    /** 1.29 room details: one room's photos, plan, style and who can book it. */
    details: (id: string) => client.get<{ data: RoomDetails }>(`/rooms/${encodeURIComponent(id)}`).then((r) => r.data),
    mine: () => client.get<{ data: MyBooking[] }>('/room-bookings/mine').then((r) => r.data),
    book: (input: RoomBookingInput) => client.post<{ data: DayBooking }>('/room-bookings', input).then((r) => r.data),
    /** Owner, 5 Dec 2026: change a booking (room, time, title, Private, company, project) while the new room is free. */
    edit: (id: string, input: RoomBookingInput) => client.patch<{ data: DayBooking }>(`/room-bookings/${id}`, input).then((r) => r.data),
    cancel: (id: string) => client.del<void>(`/room-bookings/${id}`),
    admin: {
      buildings: () => client.get<{ data: Building[] }>('/admin/buildings').then((r) => r.data),
      saveBuilding: (input: BuildingInput, id?: string) =>
        (id ? client.patch<{ data: Building }>(`/admin/buildings/${id}`, input) : client.post<{ data: Building }>('/admin/buildings', input)).then((r) => r.data),
      deleteBuilding: (id: string) => client.del<void>(`/admin/buildings/${id}`),
      rooms: (includeArchived = false) => client.get<{ data: AdminRoomFull[] }>(`/admin/rooms${includeArchived ? '?archived=1' : ''}`).then((r) => r.data),
      saveRoom: (input: RoomInput, id?: string) =>
        (id ? client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, input) : client.post<{ data: AdminRoom }>('/admin/rooms', input)).then((r) => r.data),
      // 1.29 room details: photos (up to 6; the first is the cover) and the floor plan.
      addPhoto: (roomId: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        return client.upload<{ data: RoomPhoto[] }>(`/admin/rooms/${roomId}/photos`, form).then((r) => r.data);
      },
      arrangePhotos: (roomId: string, photos: Array<{ id: string; alt: string | null }>) =>
        client.put<{ data: RoomPhoto[] }>(`/admin/rooms/${roomId}/photos`, { photos }).then((r) => r.data),
      removePhoto: (roomId: string, photoId: string) => client.del<{ data: RoomPhoto[] }>(`/admin/rooms/${roomId}/photos/${photoId}`).then((r) => r.data),
      setPlan: (roomId: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        return client.upload<{ data: { floorPlanUrl: string | null } }>(`/admin/rooms/${roomId}/plan`, form).then((r) => r.data);
      },
      clearPlan: (roomId: string) => client.del<{ data: { floorPlanUrl: null } }>(`/admin/rooms/${roomId}/plan`).then((r) => r.data),
      archiveRoom: (id: string, archived: boolean) => client.patch<{ data: AdminRoom }>(`/admin/rooms/${id}`, { archived }).then((r) => r.data),
      /** Owner, 4 Dec 2026: only a room with no booking history (409 otherwise — archive it). */
      deleteRoom: (id: string) => client.del<void>(`/admin/rooms/${id}`),
      // 1.28 stage 1b
      approvals: () => client.get<{ data: PendingBooking[] }>('/admin/room-approvals').then((r) => r.data),
      decide: (input: { ids: string[]; decision: 'approve' | 'decline'; reason?: string | null }) =>
        client.post<{ data: { decided: number } }>('/admin/room-approvals/decide', input).then((r) => r.data),
      tablets: (roomId?: string) => client.get<{ data: TabletRow[] }>(`/admin/room-tablets${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`).then((r) => r.data),
      addTablet: (input: { roomId: string; name: string }) =>
        client.post<{ data: { tablet: TabletRow; code: string; expiresAt: string } }>('/admin/room-tablets', input).then((r) => r.data),
      newCode: (id: string) => client.post<{ data: { code: string; expiresAt: string } }>(`/admin/room-tablets/${id}/code`, {}).then((r) => r.data),
      revokeTablet: (id: string) => client.del<void>(`/admin/room-tablets/${id}`),
      /** Several doors per room (Dec 2026): a screen's new name (unique in its room). */
      renameTablet: (id: string, name: string) => client.patch<{ data: TabletRow }>(`/admin/room-tablets/${id}`, { name }).then((r) => r.data),
      // Door screen templates (Dec 2026): the site default and each room's own.
      doorTemplates: () => client.get<{ data: DoorTemplateOverview }>('/admin/door-templates').then((r) => r.data),
      setDoorTemplateDefault: (template: string) => client.put<{ data: { default: string } }>('/admin/door-templates/default', { template }).then((r) => r.data),
      setRoomDoorTemplate: (roomId: string, template: string | null) =>
        client.put<{ data: { id: string; doorTemplate: string | null; effective: string } }>(`/admin/door-templates/rooms/${encodeURIComponent(roomId)}`, { template }).then((r) => r.data),
      /** Weather (16 Dec 2026): show the weather on this design or not. */
      setDoorTemplateWeather: (template: string, on: boolean) => client.put<{ data: { weatherOff: string[] } }>('/admin/door-templates/weather', { template, on }).then((r) => r.data),
      doorPreview: (roomId: string) => client.get<{ data: DoorStatus }>(`/admin/rooms/${roomId}/door`).then((r) => r.data),
      doorWeek: (roomId: string) => client.get<{ data: DoorWeek }>(`/admin/rooms/${roomId}/door-week`).then((r) => r.data),
      /** Owner, 5 Dec 2026: View tablet screen's buttons — done as the signed-in administrator (no name or PIN). */
      doorAct: (roomId: string, action: DoorAction, minutes: number | null) =>
        client.post<{ data: { message: string; status: DoorStatus } }>(`/admin/rooms/${roomId}/door-actions`, { action, minutes }).then((r) => r.data),
      report: (kind: RoomReportKind, q: RoomReportQuery) => client.get<{ data: RoomReport }>(`/reports/rooms/${kind}?${reportParams(q)}`).then((r) => r.data),
      reportFile: (kind: RoomReportKind, format: 'pdf' | 'xlsx', q: RoomReportQuery) => client.getBlob(`/reports/rooms/${kind}.${format}?${reportParams(q)}`),
      bookingHistory: (id: string) => client.get<{ data: RoomBookingHistory }>(`/reports/rooms/bookings/${encodeURIComponent(id)}/history`).then((r) => r.data),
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

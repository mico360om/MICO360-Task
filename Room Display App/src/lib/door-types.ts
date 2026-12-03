/**
 * What the server's door screen API sends (Web Portal/backend/src/modules/rooms/room-door.ts → DoorStatus).
 * A copy: the app is built on its own. door-types.test.ts checks the field lists against the server's.
 */
export type DoorAction = 'BOOK_NOW' | 'CHECK_IN' | 'END_EARLY' | 'EXTEND';
export type Identify = 'PIN' | 'ANYONE' | 'QR';

export interface DoorBooking {
  id: string;
  /** "Booked" when private. */
  title: string;
  /** null when private. */
  organizerName: string | null;
  startAt: string;
  endAt: string;
  status: string;
  private: boolean;
  /**
   * Who can act on it at the door (tap your name, then your PIN): the current and next booking only; a private one
   * shows only its organizer, by first name.
   */
  people: DoorPerson[];
}

export interface DoorPerson {
  id: string;
  name: string;
}

export interface OpenHours {
  /** Minutes after midnight in the building's time (null: no limit). */
  openFrom: number | null;
  openUntil: number | null;
  /** Weekdays, 0 = Sunday (null: every day). */
  openDays: number[] | null;
}

export interface DoorStatus {
  room: { id: string; name: string; label: string; colour: string | null; timeZone: string; capacity: number | null };
  door: { bookNow: boolean; checkIn: boolean; endEarly: boolean; extend: boolean; identify: Identify; checkInGrace: number };
  now: string;
  state: 'FREE' | 'BUSY' | 'SOON';
  current: DoorBooking | null;
  next: DoorBooking | null;
  /** The rest of today, the current booking first. */
  today: DoorBooking[];
  /** Book now: the lengths (minutes) that fit whole (before the next booking, the closing time, the longest booking). */
  bookNow: number[];
  /** QA 1.28 #6: no length fits but the room is free a while — "Book until <time>" (sent with no minutes). Older servers leave it out. */
  bookNowUntil?: string | null;
  checkInId: string | null;
  /** Extend: the minutes the current booking can be made longer by. */
  extend: number[];
  /** Older servers leave it out: the app then dims at the default night hours. */
  hours?: OpenHours;
}

export interface QrRequest {
  token: string;
  url: string;
  expiresAt: string;
}

export interface QrState {
  done: boolean;
  expired: boolean;
  result: string | null;
}

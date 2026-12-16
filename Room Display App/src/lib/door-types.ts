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
  /** Door design (4 Dec): the booker's company, its name and logo (null: private, booked at the door, or none). */
  company: DoorCompany | null;
  /** Owner, 5 Dec 2026: the project the booking is for; older servers leave it out (null: none). */
  project?: string | null;
  /** Booked at the door: any staff member who may book the room acts on it (GET /door/people). */
  atDoor: boolean;
}

export interface DoorCompany {
  id: string;
  name: string;
  /** /uploads/… (after the server's address) or a web address; null: the name's initials. */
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
  /** seatingStyle: "BOARDROOM", "U_SHAPE", … (older servers leave it out; null: not set). */
  room: { id: string; name: string; label: string; colour: string | null; timeZone: string; capacity: number | null; seatingStyle?: string | null };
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
  /** Door screen templates (Dec 2026): the layout the website's door page draws. The app shows that page, so it only carries it along. */
  template?: string;
  /** 1.34.0: the building's home company (name and logo); older servers leave it out. The app only carries it along. */
  homeCompany?: DoorCompany | null;
  /**
   * Several doors per room (Dec 2026): this screen's own name and how many screens the room has — the website's door
   * page shows the name when there are several. Older servers leave it out; the app only carries it along.
   */
  screen?: { name: string; count: number } | null;
  /** Arabic version (1.42.0): the language the door page shows (the room’s Screen language). Older servers leave it out; the app only carries it along. */
  language?: 'en' | 'ar';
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

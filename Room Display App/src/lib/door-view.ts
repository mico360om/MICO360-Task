import { clock } from './clock';
import { bookNowOffers, progressOf, stateLook, type StateLook } from './door-layout';
import type { DoorAction, DoorPerson, DoorStatus, Identify } from './door-types';

/**
 * The door screen's words and buttons from the server's status — the same rules as the website's door screen
 * (Web Portal/frontend/src/components/rooms/DoorScreen.tsx), as plain TypeScript so they are tested.
 */
/**
 * Door design (4 Dec): the big panel's state word and colours come from door-layout.ts (the website's copy):
 * Free green, Starting soon amber, In use the MICO360 red — never the room's own colour (owner: "Busy" was shown
 * on a green room).
 */
export interface DoorView {
  stateWord: string;
  look: StateLook;
  timeNow: string;
  /** The booking now: "35 min left"; otherwise null. */
  timeLeft: string | null;
}

export function doorView(status: DoorStatus, now: Date): DoorView {
  const look = stateLook(status.state);
  return {
    stateWord: look.word,
    look,
    timeNow: clock(now, status.room.timeZone),
    timeLeft: status.current ? progressOf(status.current, now).words : null,
  };
}

export interface DoorButton {
  key: string;
  action: DoorAction;
  minutes: number | null;
  label: string;
  /** false while offline or while another action runs: door actions are never kept to send later. */
  enabled: boolean;
  /** PIN rooms: the names to tap (the booking's people); none for Book now. */
  people: DoorPerson[];
  /** Owner 4 Dec: a booking made at the door — any staff member who may book the room (the search list). */
  anyone: boolean;
  /** Book now and Check in: the filled brand button; Extend and End now: outlined. */
  primary: boolean;
}

/** Owner change 3 Dec: in a PIN room the person taps their name, then types their PIN — except Book now (no PIN). */
export const asksForPin = (identify: Identify, action: DoorAction) => identify === 'PIN' && action !== 'BOOK_NOW';

/** A room PIN is 4 to 6 digits (everyone starts with 1234). */
export const pinReady = (pin: string) => /^\d{4,6}$/.test(pin);

/**
 * state.now (door redesign, Dec 2026): the screen's time — Book now then offers only the lengths that still end
 * before the next booking (the clock moves on between two reads of the room). Left out: the server's lengths.
 */
export function doorButtons(status: DoorStatus, state: { online: boolean; busy: boolean; now?: Date }): DoorButton[] {
  const enabled = state.online && !state.busy;
  const checkIn = [status.current, status.next].find((b) => b && b.id === status.checkInId) ?? null;
  const nowPeople = status.current?.people ?? [];
  const nowAnyone = !!status.current?.atDoor;
  const lengths = state.now ? bookNowOffers(status.bookNow, status.current ? null : status.next, state.now) : status.bookNow;
  const list: Omit<DoorButton, 'enabled' | 'key'>[] = [
    ...(status.checkInId ? [{ action: 'CHECK_IN' as const, minutes: null, label: 'Check in', people: checkIn?.people ?? [], anyone: !!checkIn?.atDoor, primary: true }] : []),
    ...lengths.map((m) => ({ action: 'BOOK_NOW' as const, minutes: m, label: `Book ${m} min`, people: [], anyone: false, primary: true })),
    // QA 1.28 #6: less than the shortest length free — the real end, never a length silently cut short.
    ...(status.bookNowUntil ? [{ action: 'BOOK_NOW' as const, minutes: null, label: `Book until ${clock(status.bookNowUntil, status.room.timeZone)}`, people: [], anyone: false, primary: true }] : []),
    ...status.extend.map((m) => ({ action: 'EXTEND' as const, minutes: m, label: `Extend +${m}`, people: nowPeople, anyone: nowAnyone, primary: false })),
    ...(status.current && status.door.endEarly ? [{ action: 'END_EARLY' as const, minutes: null, label: 'End now', people: nowPeople, anyone: nowAnyone, primary: false }] : []),
  ];
  return list.map((b) => ({ ...b, key: `${b.action}-${b.minutes ?? ''}`, enabled }));
}

/**
 * QA 1.28 #5: the Android back button closes the open dialog (the "Who are you?" / PIN / QR one, else the unpair
 * one) — null: nothing open, the system's own back behaviour.
 */
export function backPress(open: { asking: boolean; unpairing: boolean }): 'CLOSE_ASK' | 'CLOSE_UNPAIR' | null {
  if (open.asking) return 'CLOSE_ASK';
  if (open.unpairing) return 'CLOSE_UNPAIR';
  return null;
}

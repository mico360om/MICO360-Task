import { clock } from './clock';
import type { DoorAction, DoorPerson, DoorStatus, Identify } from './door-types';

/**
 * The door screen's words and buttons from the server's status — the same rules as the website's door screen
 * (Web Portal/frontend/src/components/rooms/DoorScreen.tsx), as plain TypeScript so they are tested.
 */
export const FALLBACK_COLOUR = '#2F6B4F';
const STATE_WORD = { FREE: 'Free', BUSY: 'Busy', SOON: 'Starting soon' } as const;

export interface DoorView {
  stateWord: string;
  colour: string;
  /** Busy: the panel gets a dark layer over the room's colour. */
  dark: boolean;
  timeNow: string;
  /** "9:00 AM · 8 seats" */
  subtitle: string;
  /** The meeting in the room now ("Booked" when private), or null. */
  headline: string | null;
  /** Busy: "8:30 AM – 9:40 AM · Omar Said"; otherwise the "Next: …" line or "Nothing else booked today." */
  detail: string;
  timeLeft: string | null;
  later: { id: string; title: string; when: string }[];
}

export function doorView(status: DoorStatus, now: Date): DoorView {
  const tz = status.room.timeZone;
  const colour = status.room.colour && /^#[0-9a-f]{6}$/i.test(status.room.colour) ? status.room.colour : FALLBACK_COLOUR;
  const current = status.current;
  const timeNow = clock(now, tz);
  const subtitle = `${timeNow}${status.room.capacity ? ` · ${status.room.capacity} seats` : ''}`;
  let detail: string;
  if (current) detail = `${clock(current.startAt, tz)} – ${clock(current.endAt, tz)}${current.organizerName ? ` · ${current.organizerName}` : ''}`;
  else if (status.next) detail = `Next: ${status.next.title} at ${clock(status.next.startAt, tz)}`;
  else detail = 'Nothing else booked today.';
  const minutesLeft = current ? Math.max(0, Math.round((Date.parse(current.endAt) - now.getTime()) / 60_000)) : 0;
  return {
    stateWord: STATE_WORD[status.state],
    colour,
    dark: status.state === 'BUSY',
    timeNow,
    subtitle,
    headline: current ? current.title : null,
    detail,
    timeLeft: current ? `${minutesLeft} min left` : null,
    later: status.today.filter((b) => b.id !== current?.id).map((b) => ({ id: b.id, title: b.title, when: `${clock(b.startAt, tz)} – ${clock(b.endAt, tz)}` })),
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
}

/** Owner change 3 Dec: in a PIN room the person taps their name, then types their PIN — except Book now (no PIN). */
export const asksForPin = (identify: Identify, action: DoorAction) => identify === 'PIN' && action !== 'BOOK_NOW';

/** A room PIN is 4 to 6 digits (everyone starts with 1234). */
export const pinReady = (pin: string) => /^\d{4,6}$/.test(pin);

export function doorButtons(status: DoorStatus, state: { online: boolean; busy: boolean }): DoorButton[] {
  const enabled = state.online && !state.busy;
  const checkInPeople = [status.current, status.next].find((b) => b && b.id === status.checkInId)?.people ?? [];
  const nowPeople = status.current?.people ?? [];
  const list: Omit<DoorButton, 'enabled' | 'key'>[] = [
    ...status.bookNow.map((m) => ({ action: 'BOOK_NOW' as const, minutes: m, label: `Book ${m} min`, people: [] })),
    // QA 1.28 #6: less than the shortest length free — the real end, never a length silently cut short.
    ...(status.bookNowUntil ? [{ action: 'BOOK_NOW' as const, minutes: null, label: `Book until ${clock(status.bookNowUntil, status.room.timeZone)}`, people: [] }] : []),
    ...(status.checkInId ? [{ action: 'CHECK_IN' as const, minutes: null, label: 'Check in', people: checkInPeople }] : []),
    ...status.extend.map((m) => ({ action: 'EXTEND' as const, minutes: m, label: `Extend +${m}`, people: nowPeople })),
    ...(status.current && status.door.endEarly ? [{ action: 'END_EARLY' as const, minutes: null, label: 'End now', people: nowPeople }] : []),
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

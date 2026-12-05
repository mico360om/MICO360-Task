import type { DoorBooking, DoorCompany, DoorStatus } from '../../../api/rooms';

/**
 * Door screen templates (Dec 2026): a sample room for the Settings gallery (when no real room is picked) — "Meeting
 * Room 01" in "Muscat HQ", 12 seats, boardroom, with a meeting now (In use) or free with bookings later, around `now`.
 * Demo names only (no real clients). 1.34.0: `homeCompany` — the brand the previews show (the admin's own company, so
 * the gallery looks like their doors); none: the MICO360 logo.
 */
const at = (now: Date, minutes: number) => {
  const d = new Date(Math.floor(now.getTime() / 300_000) * 300_000 + minutes * 60_000);
  return d.toISOString();
};

export function sampleDoorStatus(state: 'FREE' | 'BUSY', now = new Date(), timeZone = 'Asia/Muscat', homeCompany: DoorCompany | null = null): DoorStatus {
  const contoso = { id: 'sample-contoso', name: 'Contoso Ltd', logoUrl: null };
  const fabrikam = { id: 'sample-fabrikam', name: 'Fabrikam', logoUrl: null };
  const b = (over: Partial<DoorBooking> & Pick<DoorBooking, 'id' | 'title' | 'startAt' | 'endAt'>): DoorBooking => ({ organizerName: null, status: 'CONFIRMED', private: false, people: [], company: null, atDoor: false, ...over });
  const meeting = b({ id: 's1', title: 'Quarterly project review', project: 'Harbour fit-out', organizerName: 'Omar Haddad', startAt: at(now, -20), endAt: at(now, 40), status: 'CHECKED_IN', company: contoso, people: [{ id: 'p1', name: 'Omar Haddad' }] });
  const later = b({ id: 's2', title: 'Design coordination', organizerName: 'Sara Nasser', startAt: at(now, 120), endAt: at(now, 180), company: fabrikam });
  const priv = b({ id: 's3', title: 'Booked', startAt: at(now, 240), endAt: at(now, 300), private: true });
  const busy = state === 'BUSY';
  return {
    room: { id: 'sample', name: 'Meeting Room 01', label: 'Meeting Room 01 · Muscat HQ', colour: null, timeZone, capacity: 12, seatingStyle: 'BOARDROOM', floor: '2', equipment: ['Display', 'Video call', 'Wi-Fi'], coverUrl: null, floorPlanUrl: null },
    door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
    homeCompany,
    now: now.toISOString(),
    state,
    current: busy ? meeting : null,
    next: later,
    today: busy ? [meeting, later, priv] : [later, priv],
    bookNow: busy ? [] : [15, 30, 45, 60, 90, 120],
    bookNowUntil: null,
    checkInId: null,
    extend: busy ? [15, 30] : [],
  };
}

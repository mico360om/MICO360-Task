import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoorScreen } from '../DoorScreen';
import type { DoorBooking, DoorStatus } from '../../../api/rooms';
import { DOOR_TEMPLATES, normalizeTemplate } from './door-templates';
import { ringArc, roomFacts } from './door-kit';

// Door screen templates (design 4 Dec 2026): every template, landscape and portrait, shows the same facts — room,
// building, seats, clock and date, the state in words, the meeting (title or Booked, organizer, company logo, time
// range, time left), what comes later with its times, and the buttons; private bookings stay hidden everywhere.
const NOW = new Date('2027-01-12T06:10:00.000Z'); // 10:10 AM in Muscat
const contoso = { id: 'c1', name: 'Contoso Ltd', logoUrl: null };
const booking = (over: Partial<DoorBooking>): DoorBooking => ({ id: 'x', title: 'T', organizerName: null, startAt: '', endAt: '', status: 'CONFIRMED', private: false, people: [], company: null, atDoor: false, ...over });
const meetingNow = booking({ id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', company: contoso, people: [{ id: 'u1', name: 'Omar Haddad' }] });
const later = booking({ id: 'b2', title: 'Budget call', organizerName: 'Sara Nasser', startAt: '2027-01-12T09:00:00.000Z', endAt: '2027-01-12T09:30:00.000Z' });
const secret = booking({ id: 'b3', title: 'Secret board', organizerName: 'Hidden Person', startAt: '2027-01-12T11:00:00.000Z', endAt: '2027-01-12T12:00:00.000Z', private: true });

const status = (over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Meeting Room 01', label: 'Meeting Room 01 · Muscat HQ', colour: null, timeZone: 'Asia/Muscat', capacity: 12, seatingStyle: 'BOARDROOM', floor: '2', equipment: ['Display', 'Video call', 'Wi-Fi'], coverUrl: null, floorPlanUrl: null },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'ANYONE', checkInGrace: 10 },
  now: NOW.toISOString(),
  state: 'BUSY',
  current: meetingNow,
  next: later,
  today: [meetingNow, later, secret],
  bookNow: [],
  bookNowUntil: null,
  checkInId: null,
  extend: [15, 30],
  ...over,
});
const free = (over: Partial<DoorStatus> = {}) => status({ state: 'FREE', current: null, next: later, today: [later, secret], extend: [], bookNow: [15, 30, 60], ...over });

const cases = DOOR_TEMPLATES.flatMap((t) => (['landscape', 'portrait'] as const).map((o) => [t, o] as const));

describe.each(cases)('the %s template (%s)', (template, orientation) => {
  it('shows the room, the time, the state, the meeting now and later today, with its buttons; private stays hidden', () => {
    const { container } = render(<DoorScreen status={status()} online template={template} orientation={orientation} fixedNow={NOW} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.doorTemplate).toBe(template);
    expect(root.dataset.doorOrientation).toBe(orientation);
    const text = root.textContent ?? '';
    for (const fact of ['Meeting Room 01', 'Muscat HQ', '12 seats', '10:10', 'Tuesday, 12 January', 'Site review', 'Omar Haddad', '10:00 AM – 11:00 AM', 'Ends in 50 min', '1:00 PM', 'Booked']) {
      expect(text, fact).toContain(fact);
    }
    expect(screen.getByRole('status').textContent).toContain(template === 'classic' ? 'In use' : 'Occupied');
    expect(screen.getAllByRole('img', { name: 'Contoso Ltd logo' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: 'MICO360' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extend +15' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End now' })).toBeTruthy();
    // A private booking: never its title or organizer.
    expect(text).not.toContain('Secret board');
    expect(text).not.toContain('Hidden Person');
    expect(container.innerHTML).not.toContain('Secret board');
  });

  it('a private booking now: "Booked", no title, organizer or company', () => {
    const priv = booking({ ...meetingNow, title: 'Secret merger', organizerName: 'Hidden Person', private: true, company: null });
    const { container } = render(<DoorScreen status={status({ current: priv, today: [priv, later] })} online template={template} orientation={orientation} fixedNow={NOW} />);
    expect(container.textContent).toContain('Booked');
    expect(container.innerHTML).not.toContain('Secret merger');
    expect(container.innerHTML).not.toContain('Hidden Person');
  });

  it('free: says so, and Book now starts a booking (no PIN for anyone-at-the-door rooms)', async () => {
    const act = vi.fn(async () => ({ message: 'Booked until 10:40 AM.' }));
    render(<DoorScreen status={free()} online act={act} template={template} orientation={orientation} fixedNow={NOW} />);
    expect(screen.getByRole('status').textContent).toContain(template === 'classic' ? 'Free' : 'Available');
    // Split (the owner's picture): pick a length, then Start meeting; the others: a button per length.
    if (template === 'split' || template === 'splitclock' || template === 'clock') {
      expect(screen.getByRole('button', { name: '30 min' }).getAttribute('aria-pressed')).toBe('true');
      await userEvent.click(screen.getByRole('button', { name: '15 min' }));
      await userEvent.click(screen.getByRole('button', { name: 'Start meeting →' }));
      expect(act).toHaveBeenCalledWith('BOOK_NOW', 15, null);
    } else {
      await userEvent.click(screen.getByRole('button', { name: 'Book 30 min' }));
      expect(act).toHaveBeenCalledWith('BOOK_NOW', 30, null);
    }
    expect(await screen.findByText('Booked until 10:40 AM.')).toBeTruthy();
  });

  it('a PIN room opens the same "Who are you?" window from any template', async () => {
    render(<DoorScreen status={status({ door: { ...status().door, identify: 'PIN' } })} online act={vi.fn()} template={template} orientation={orientation} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    const dialog = screen.getByRole('dialog', { name: 'End now' });
    expect(within(dialog).getByText('Who are you?')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Omar Haddad' })).toBeTruthy();
  });

  it('view only (Manage rooms → View tablet screen): every button shown but disabled, with the note', () => {
    for (const st of [status(), free()]) {
      const { unmount } = render(<DoorScreen status={st} online readOnly act={vi.fn()} template={template} orientation={orientation} fixedNow={NOW} />);
      const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b.disabled, b.textContent ?? '').toBe(true);
      expect(screen.getAllByText('View only — the buttons work on the room’s tablet.').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('offline: "Reconnecting…" and the buttons wait', () => {
    render(<DoorScreen status={status()} online={false} template={template} orientation={orientation} fixedNow={NOW} />);
    expect(screen.getAllByText(/Reconnecting…/).length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('door templates: choosing and helpers', () => {
  it('draws the template the door data says; unknown names show Classic', () => {
    const { container, rerender } = render(<DoorScreen status={{ ...status(), template: 'ribbon' }} online fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).dataset.doorTemplate).toBe('ribbon');
    rerender(<DoorScreen status={{ ...status(), template: 'retired' }} online fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).dataset.doorTemplate).toBe('classic');
    expect(normalizeTemplate(undefined)).toBe('classic');
  });

  it('the Photo template uses the cover photo; with none, the room’s layout drawing', () => {
    const { container, rerender } = render(<DoorScreen status={status({ room: { ...status().room, coverUrl: '/uploads/room.jpg' } })} online template="photo" fixedNow={NOW} />);
    expect(container.querySelector('img[data-door-photo]')?.getAttribute('src')).toContain('/uploads/room.jpg');
    rerender(<DoorScreen status={status()} online template="photo" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-photo="drawing"] [data-room-drawing="seating"]')).toBeTruthy();
  });

  it('Split + Clock: Split’s cards with the Clock’s ring (time, word, countdown), right now beside it, the facilities', () => {
    const { container, unmount } = render(<DoorScreen status={free()} online template="splitclock" fixedNow={NOW} />);
    const ring = container.querySelector('[data-door-ring]')!;
    expect(ring).toBeTruthy();
    expect(within(ring as HTMLElement).getByRole('status').textContent).toBe('Available');
    expect(ring.querySelector('[data-door-countdown]')?.textContent).toMatch(/^Next meeting in/);
    expect(container.querySelector('[data-door-now]')?.textContent).toMatch(/Right now.*Free until/);
    expect(container.querySelector('[data-room-drawing]')).toBeNull(); // the ring takes the drawing's place
    expect(screen.getByRole('region', { name: 'Today’s schedule' })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Room facilities' })).getByText('Wi-Fi')).toBeTruthy();
    unmount();
    render(<DoorScreen status={status()} online template="splitclock" fixedNow={NOW} />);
    const now = document.querySelector('[data-door-now]') as HTMLElement;
    expect(now.textContent).toContain('In this room now');
    expect(within(now).getByText(/^Ends in/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'This meeting' })).toBeTruthy();
  });

  it('Clock (redesigned): a status pill, the clock-face ring, Right now and Up next, and a labelled action bar', () => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      // Free: the pill, a sweep to the next booking, "Free until 1:00 PM" with the next booking (private: Booked).
      const freeView = render(<DoorScreen status={free({ next: secret, today: [secret] })} online template="clock" orientation={orientation} fixedNow={NOW} />);
      let root = freeView.container.firstElementChild as HTMLElement;
      expect(root.querySelector('[data-door-pill]')?.textContent).toBe('Available');
      expect(root.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('free');
      expect(root.querySelectorAll('[data-door-ring] line').length).toBe(60); // the minute ticks
      const now = within(screen.getByRole('region', { name: 'Right now' }));
      expect(now.getByText(/Free until/).textContent).toBe('Free until 3:00 PM');
      expect(root.querySelector('[data-door-next]')?.textContent).toContain('Next: Booked · 3:00 PM – 4:00 PM');
      expect(root.innerHTML).not.toContain('Secret board');
      expect(screen.getByRole('region', { name: 'Book this room' })).toBeTruthy();
      freeView.unmount();
      // In use: the meeting, a thin bar of the time used, This meeting with Extend / End now.
      const busy = render(<DoorScreen status={status()} online template="clock" orientation={orientation} fixedNow={NOW} />);
      root = busy.container.firstElementChild as HTMLElement;
      expect(root.querySelector('[data-door-pill]')?.textContent).toBe('Occupied');
      expect(root.querySelector('[data-door-ring]')?.getAttribute('data-door-ring')).toBe('83'); // 50 of 60 min
      expect(root.querySelector('[data-door-arc-end]')).toBeTruthy();
      expect(screen.getByRole('progressbar', { name: 'Meeting time used' }).getAttribute('aria-valuenow')).toBe('17');
      expect(screen.getByRole('region', { name: 'This meeting' })).toBeTruthy();
      busy.unmount();
      // Nothing later today: a calm full ring that says so.
      const day = render(<DoorScreen status={free({ next: null, today: [] })} online template="clock" orientation={orientation} fixedNow={NOW} />);
      expect(day.container.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('day');
      expect(day.container.querySelector('[data-door-ring] [data-door-countdown]')?.textContent).toBe('Free for the rest of the day');
      expect(day.container.querySelector('[data-door-arc-end]')).toBeNull();
      day.unmount();
    }
  });

  it('Clock, starting soon: the next meeting, one Check in, and Up next without it again', async () => {
    const act = vi.fn(async () => ({ message: 'Checked in.' }));
    const soon = booking({ id: 'b9', title: 'Design review', organizerName: 'Sara Nasser', startAt: '2027-01-12T06:20:00.000Z', endAt: '2027-01-12T07:00:00.000Z' });
    render(<DoorScreen status={free({ state: 'SOON', next: soon, today: [soon, later], checkInId: 'b9' })} online act={act} template="clock" fixedNow={NOW} />);
    expect(document.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('soon');
    const now = within(screen.getByRole('region', { name: 'Right now' }));
    expect(now.getByText('Design review')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Up next' })).queryByText('Design review')).toBeNull();
    // Ten minutes to go: no Book now length fits, so the bar offers Check in ("Your meeting"); one Check in only.
    expect(screen.getAllByRole('button', { name: 'Check in' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(act).toHaveBeenCalledWith('CHECK_IN', null, null);
  });

  it('Clock, starting soon with time to book: Check in sits with the meeting, Book this room in the bar', () => {
    const soon = booking({ id: 'b9', title: 'Design review', startAt: '2027-01-12T06:50:00.000Z', endAt: '2027-01-12T07:30:00.000Z' });
    render(<DoorScreen status={free({ state: 'SOON', next: soon, today: [soon], checkInId: 'b9' })} online act={vi.fn()} template="clock" fixedNow={NOW} />);
    expect(within(screen.getByRole('region', { name: 'Right now' })).getByRole('button', { name: 'Check in' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Check in' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Book this room' })).toBeTruthy();
  });

  it('Info board and Split show the layout drawing and the equipment', () => {
    for (const template of ['infoboard', 'split']) {
      const { container, unmount } = render(<DoorScreen status={free()} online template={template} fixedNow={NOW} />);
      expect(container.querySelector('[data-room-drawing]'), template).toBeTruthy();
      const facilities = screen.getByRole('list', { name: 'Room facilities' });
      expect(within(facilities).getByText('Wi-Fi')).toBeTruthy();
      // The shared facilities icons (Manage rooms' list): Wi-Fi's own, a plain tag for anything else.
      expect(facilities.querySelector('[data-facility-icon="Wi-Fi"]'), template).toBeTruthy();
      unmount();
    }
  });

  it('helpers: the clock ring and the room line', () => {
    // On a clock face from the minute hand (10:10 → 10 min past): in use, to the meeting's end (11:00, 50 min away).
    expect(ringArc(status(), NOW, 'Asia/Muscat')).toEqual({ kind: 'meeting', start: 10 / 60, sweep: 50 / 60 });
    // Free: to the next booking's start, at most an hour round (1:00 PM is 2 h 50 min away: the whole hour).
    expect(ringArc(free(), NOW, 'Asia/Muscat')).toEqual({ kind: 'free', start: 10 / 60, sweep: 1 });
    const soon = booking({ id: 'b9', startAt: '2027-01-12T06:30:00.000Z', endAt: '2027-01-12T07:00:00.000Z' });
    expect(ringArc(free({ next: soon }), NOW, 'Asia/Muscat').sweep).toBeCloseTo(20 / 60);
    expect(ringArc(free({ state: 'SOON', next: soon }), NOW, 'Asia/Muscat').kind).toBe('soon');
    // Half-hour time zones: the minute hand is the building's (India: 11:40).
    expect(ringArc(status(), NOW, 'Asia/Kolkata').start).toBeCloseTo(40 / 60);
    // Nothing later today: a calm full ring.
    expect(ringArc(free({ next: null }), NOW, 'Asia/Muscat')).toEqual({ kind: 'day', start: 0, sweep: 1 });
    expect(roomFacts(status().room)).toBe('Muscat HQ • 12 seats');
  });
});

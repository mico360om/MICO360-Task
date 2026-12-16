import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoorScreen } from './DoorScreen';
import type { DoorStatus } from '../../api/rooms';

// 1.28 Meeting rooms stage 1b: the door screen — state, the meeting now, the rest of today, the buttons with the
// room's way of saying who is at the door, and "Reconnecting" while offline.
const contoso = { id: 'c1', name: 'Contoso Ltd', logoUrl: null };
const status = (over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Room 3', label: 'Room 3 · HQ', colour: '#1F6F8B', timeZone: 'Asia/Muscat', capacity: 8 },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
  now: '2027-01-12T06:10:00.000Z',
  state: 'BUSY',
  current: { id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', private: false, people: [{ id: 'u1', name: 'Omar Haddad' }, { id: 'u2', name: 'Sara Nasser' }], company: contoso, atDoor: false },
  next: null,
  today: [
    { id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', private: false, people: [], company: contoso, atDoor: false },
    { id: 'b2', title: 'Booked', organizerName: null, startAt: '2027-01-12T09:00:00.000Z', endAt: '2027-01-12T10:00:00.000Z', status: 'CONFIRMED', private: true, people: [], company: null, atDoor: false },
  ],
  bookNow: [],
  bookNowUntil: null,
  checkInId: null,
  extend: [15, 30],
  ...over,
});

describe('the door screen', () => {
  it('shows In use with the meeting now (12-hour, building time), who booked it and their company, and the rest of today — private ones as “Booked”', () => {
    render(<DoorScreen status={status()} online />);
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('In use');
    const panel = within(screen.getByRole('region', { name: 'Room status' }));
    expect(panel.getByText('Site review')).toBeTruthy();
    expect(panel.getByText('10:00 AM – 11:00 AM')).toBeTruthy();
    expect(panel.getByText('Omar Haddad')).toBeTruthy();
    expect(panel.getByText('Contoso Ltd')).toBeTruthy();
    // No logo: the company's initials.
    expect(screen.getAllByRole('img', { name: 'Contoso Ltd logo' })[0]!.textContent).toBe('CL');
    const today = within(screen.getByRole('list', { name: 'Bookings today' }));
    expect(today.getByText('Booked')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'MICO360' })).toBeTruthy();
    // Door redesign (Dec 2026): the door's buttons are in the status panel.
    expect(panel.getByRole('button', { name: 'Extend +15' })).toBeTruthy();
    expect(panel.getByRole('button', { name: 'End now' })).toBeTruthy();
  });

  // Several doors per room (Dec 2026): a room with several screens — each says which door it is (any template).
  it('a room with several screens: the screen shows its own name; one screen, or the preview, shows none', () => {
    for (const template of ['classic', 'split', 'clock', 'photo']) {
      const { unmount } = render(<DoorScreen status={status({ template, screen: { name: 'North door', count: 2 } })} online />);
      expect(screen.getByLabelText('This screen: North door'), template).toHaveTextContent('North door');
      unmount();
    }
    const { unmount } = render(<DoorScreen status={status({ screen: { name: 'North door', count: 1 } })} online />);
    expect(screen.queryByLabelText('This screen: North door')).toBeNull();
    unmount();
    render(<DoorScreen status={status({ screen: null })} online readOnly />);
    expect(screen.queryByLabelText(/This screen/)).toBeNull();
  });

  // 1.40.0 battery (axe): the name's see-through chip over a light page was #807c7a under white words (4.13:1).
  // Its white words must stay at least 4.5:1 over the lightest ground (white), whatever is behind it.
  it('the screen name stays readable (≥ 4.5:1) over any ground, white included', () => {
    render(<DoorScreen status={status({ template: 'split', screen: { name: 'North door', count: 2 } })} online />);
    const bg = screen.getByLabelText('This screen: North door').style.backgroundColor;
    const [r, g, b, a = 1] = bg.match(/[\d.]+/g)!.map(Number);
    const over = (c: number) => c * a + 255 * (1 - a);
    const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const L = 0.2126 * lin(over(r!)) + 0.7152 * lin(over(g!)) + 0.0722 * lin(over(b!));
    expect(1.05 / (L + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it('a PIN room: the person taps their name from the booking’s people, then types their PIN (4–6 digits) and OK', async () => {
    const act = vi.fn(async () => ({ message: 'Extended until 11:15 AM.' }));
    render(<DoorScreen status={status()} online act={act} />);
    await userEvent.click(screen.getByRole('button', { name: 'Extend +15' }));
    expect(screen.getByText('Who are you?')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sara Nasser' }));
    expect(screen.getByText(/Sara Nasser, enter your room PIN/)).toBeTruthy();
    for (const d of '4321') await userEvent.click(screen.getByRole('button', { name: d }));
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(act).toHaveBeenCalledWith('EXTEND', 15, { userId: 'u2', pin: '4321' }));
    expect(await screen.findByText('Extended until 11:15 AM.')).toBeTruthy();
  });

  it('a PIN room: Book now needs no PIN; a booking with nobody to list says so', async () => {
    const act = vi.fn(async () => ({ message: 'Booked until 10:40 AM.' }));
    const { unmount } = render(<DoorScreen status={status({ state: 'FREE', current: null, today: [], extend: [], bookNow: [15, 30] })} online act={act} />);
    await userEvent.click(screen.getByRole('button', { name: 'Book 30 min' }));
    expect(act).toHaveBeenCalledWith('BOOK_NOW', 30, null);
    unmount();
    render(<DoorScreen status={status({ current: { ...status().current!, people: [] } })} online act={act} />);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    expect(screen.getByText(/No one from this booking can do this here/)).toBeTruthy();
  });

  it('anyone at the door: no PIN; a free room offers Book now', async () => {
    const act = vi.fn(async () => ({ message: 'Booked until 10:40 AM.' }));
    render(<DoorScreen status={status({ state: 'FREE', current: null, today: [], extend: [], bookNow: [15, 30], door: { ...status().door, identify: 'ANYONE' } })} online act={act} />);
    expect(screen.getByText('Free')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Book 30 min' }));
    expect(act).toHaveBeenCalledWith('BOOK_NOW', 30, null);
  });

  it('a QR room shows a code for a signed-in phone', async () => {
    const qr = vi.fn(async () => ({ token: 't'.repeat(32), url: 'http://localhost/door/confirm/ttt', expiresAt: '2027-01-12T06:12:00.000Z' }));
    render(<DoorScreen status={status({ checkInId: 'b1', door: { ...status().door, identify: 'QR' } })} online qr={qr} qrState={async () => ({ done: false, expired: false, result: null })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(qr).toHaveBeenCalledWith('CHECK_IN', null);
    expect(await screen.findByRole('img', { name: 'QR code to confirm on your phone' })).toBeTruthy();
  });

  it('QA 1.28 #6: less than the shortest length free → “Book until <time>” (sent with no minutes)', async () => {
    const act = vi.fn(async () => ({ message: 'Booked until 10:17 AM.' }));
    render(<DoorScreen status={status({ state: 'SOON', current: null, today: [], extend: [], bookNow: [], bookNowUntil: '2027-01-12T06:17:00.000Z' })} online act={act} />);
    expect(screen.queryByRole('button', { name: /Book \d+ min/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Book until 10:17 AM' }));
    expect(act).toHaveBeenCalledWith('BOOK_NOW', null, null);
  });

  it('QA 1.28 #5: the “Who are you?” dialog is a proper modal — focus moves in, stays in, Escape closes and focus goes back', async () => {
    render(<DoorScreen status={status()} online act={vi.fn()} />);
    const opener = screen.getByRole('button', { name: 'End now' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Omar Haddad' }));
    // Tab from the last button (Cancel) wraps to the first; Shift+Tab from the first wraps to the last.
    screen.getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Omar Haddad' }));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialog.contains(document.activeElement)).toBe(true);
    // The PIN step: focus moves to the keypad.
    await userEvent.click(screen.getByRole('button', { name: 'Sara Nasser' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('owner 4 Dec: In use is red even in a green room, Free green, Starting soon amber (never the room’s colour)', () => {
    const panel = () => screen.getByRole('region', { name: 'Room status' }) as HTMLElement;
    const { unmount } = render(<DoorScreen status={status({ room: { ...status().room, colour: '#2F6B4F' } })} online />);
    expect(panel().style.backgroundColor).toBe('rgb(139, 30, 30)');
    unmount();
    const free = render(<DoorScreen status={status({ state: 'FREE', current: null, today: [], extend: [] })} online />);
    expect(panel().style.backgroundColor).toBe('rgb(37, 111, 75)');
    expect(screen.getByText('For the rest of today')).toBeTruthy();
    free.unmount();
    render(<DoorScreen status={status({ state: 'SOON', current: null, extend: [], next: { ...status().today[1]!, private: false, title: 'Board', organizerName: 'Sara Nasser', company: contoso } })} online />);
    expect(panel().style.backgroundColor).toBe('rgb(148, 96, 14)');
    expect(screen.getByText('Board')).toBeTruthy();
  });

  it('1.28.1: the room’s own colour is not shown on the door (no coloured dot next to a red “In use”)', () => {
    const { container } = render(<DoorScreen status={status({ room: { ...status().room, colour: '#2F6B4F' } })} online />);
    const used = [...container.querySelectorAll<HTMLElement>('*')].map((el) => el.style.backgroundColor);
    expect(used).not.toContain('rgb(47, 107, 79)');
  });

  it('a private booking now: only “Booked” — no title, name or logo', () => {
    const secret = { ...status().today[1]!, startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z' };
    render(<DoorScreen status={status({ current: secret, today: [secret] })} online />);
    const panel = within(screen.getByRole('region', { name: 'Room status' }));
    expect(panel.getByText('Booked')).toBeTruthy();
    expect(panel.getByText('Private booking')).toBeTruthy();
    const row = within(screen.getByRole('list', { name: 'Bookings today' }));
    expect(row.getByText('Booked')).toBeTruthy();
    expect(screen.queryByText('Omar Haddad')).toBeNull();
    expect(screen.queryByRole('img', { name: /logo/ })).toBeNull();
  });

  it('owner 4 Dec: a booking made at the door — “Who are you?” lists the staff (type to narrow), then the PIN', async () => {
    const act = vi.fn(async () => ({ message: 'The room is free again. Thank you.' }));
    const staff = vi.fn(async () => ({ people: [{ id: 'u9', name: 'Layla Khan', avatarUrl: null }, { id: 'u2', name: 'Sara Nasser', jobTitle: 'Site engineer', avatarUrl: null }], more: false }));
    const atDoor = { ...status().current!, title: 'Booked at the door', company: null, atDoor: true, people: [{ id: 'a1', name: 'Admin Person' }] };
    render(<DoorScreen status={status({ current: atDoor, today: [atDoor] })} online act={act} staff={staff} />);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    expect(await screen.findByRole('button', { name: /Layla Khan/ })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Type your name' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Type your name' }), 'sa');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Layla Khan/ })).toBeNull());
    await waitFor(() => expect(staff).toHaveBeenLastCalledWith('sa'));
    // Owner decision (Dec 2026): the job title in small grey text under the name — never a username; none: no line.
    expect(screen.getByRole('button', { name: /Sara Nasser/ }).querySelector('[data-job-title]')?.textContent).toBe('Site engineer');
    expect(document.querySelector('[data-username]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Sara Nasser/ }));
    for (const d of '1234') await userEvent.click(screen.getByRole('button', { name: d }));
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(act).toHaveBeenCalledWith('END_EARLY', null, { userId: 'u2', pin: '1234' }));
  });

  // Owner request (4 Dec): view only — every button shown but disabled, with a small note.
  it('view only: the buttons are shown, disabled, and say they work on the room’s tablet', async () => {
    const act = vi.fn();
    render(<DoorScreen status={status()} online readOnly act={act} />);
    const b = screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await userEvent.click(b);
    expect(act).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('View only — the buttons work on the room’s door screens.')).toBeTruthy();
  });

  it('offline: “Reconnecting”, and the buttons wait', () => {
    render(<DoorScreen status={status()} online={false} fixedNow={new Date(status().now)} />);
    expect(screen.getByRole('alert').textContent).toContain('Reconnecting');
    expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(true);
  });

  describe('door redesign (Dec 2026)', () => {
    // 10:12 AM in Muscat; the next booking starts at 10:30 AM.
    const clockAt = (iso: string) => vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(iso));
    afterEach(() => vi.useRealTimers());
    const interview = { id: 'b5', title: 'Interview', organizerName: 'Sara Nasser', startAt: '2027-01-12T06:30:00.000Z', endAt: '2027-01-12T08:00:00.000Z', status: 'CONFIRMED' as const, private: false, people: [], company: contoso, atDoor: false };

    it('free: “Until”, a countdown to the next meeting, what is next, and only the Book now lengths that fit before it — in the status panel', () => {
      clockAt('2027-01-12T06:12:00.000Z');
      render(<DoorScreen status={status({ state: 'FREE', current: null, next: interview, today: [interview], extend: [], bookNow: [15, 30, 60] })} online />);
      const panel = within(screen.getByRole('region', { name: 'Room status' }));
      expect(panel.getByText('Until 10:30 AM')).toBeTruthy();
      expect(panel.getByText('Next meeting in 18 min')).toBeTruthy();
      expect(panel.getByText('Interview')).toBeTruthy();
      expect(panel.getByText('Book this room now')).toBeTruthy();
      expect(panel.getByRole('button', { name: 'Book 15 min' })).toBeTruthy();
      expect(panel.queryByRole('button', { name: 'Book 30 min' })).toBeNull();
      expect(panel.queryByRole('button', { name: 'Book 60 min' })).toBeNull();
    });

    it('in use: “Ends in”, the meeting with a bar of the time used, and the Today list with the meeting now highlighted', () => {
      clockAt('2027-01-12T06:35:00.000Z');
      render(<DoorScreen status={status({ checkInId: 'b1', today: [...status().today, interview] })} online />);
      const panel = within(screen.getByRole('region', { name: 'Room status' }));
      expect(panel.getByText('Ends in 25 min')).toBeTruthy();
      expect(panel.getByRole('progressbar', { name: 'Time used' }).getAttribute('aria-valuenow')).toBe('58');
      expect(panel.getByRole('button', { name: 'Check in' })).toBeTruthy();
      const rows = screen.getByRole('list', { name: 'Bookings today' }).querySelectorAll('li');
      expect([...rows].map((r) => r.getAttribute('data-agenda-row'))).toEqual(['now', 'next', 'later']);
      expect(rows[0]!.getAttribute('aria-current')).toBe('true');
      expect(within(rows[0]!).getByText('Now')).toBeTruthy();
      // The private one: only “Booked”.
      expect(within(rows[1]!).getByText('Booked')).toBeTruthy();
      expect(within(rows[1]!).getByText('Private booking')).toBeTruthy();
      expect(screen.getByText('2 upcoming bookings')).toBeTruthy();
    });

    it('nothing left today: “No more bookings today”; the top bar shows the building, seats and seating style', () => {
      clockAt('2027-01-12T12:00:00.000Z');
      render(<DoorScreen status={status({ state: 'FREE', current: null, today: [], extend: [], room: { ...status().room, capacity: 12, seatingStyle: 'BOARDROOM' } })} online />);
      expect(screen.getByText('No more bookings today')).toBeTruthy();
      expect(screen.getByText('For the rest of today')).toBeTruthy();
      expect(screen.queryByText(/Next meeting in/)).toBeNull();
      expect(screen.getByRole('heading', { level: 1, name: 'Room 3' })).toBeTruthy();
      expect(screen.getByText('HQ · 12 seats · Boardroom')).toBeTruthy();
    });
  });
});

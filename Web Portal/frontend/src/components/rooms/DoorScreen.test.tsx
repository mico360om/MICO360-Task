import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoorScreen } from './DoorScreen';
import type { DoorStatus } from '../../api/rooms';

// 1.28 Meeting rooms stage 1b: the door screen — state, the meeting now, the rest of today, the buttons with the
// room's way of saying who is at the door, and "Reconnecting" while offline.
const status = (over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Room 3', label: 'Room 3 · HQ', colour: '#1F6F8B', timeZone: 'Asia/Muscat', capacity: 8 },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
  now: '2027-01-12T06:10:00.000Z',
  state: 'BUSY',
  current: { id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', private: false, people: [{ id: 'u1', name: 'Omar Haddad' }, { id: 'u2', name: 'Sara Nasser' }] },
  next: null,
  today: [
    { id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', private: false, people: [] },
    { id: 'b2', title: 'Booked', organizerName: null, startAt: '2027-01-12T09:00:00.000Z', endAt: '2027-01-12T10:00:00.000Z', status: 'CONFIRMED', private: true, people: [] },
  ],
  bookNow: [],
  checkInId: null,
  extend: [15, 30],
  ...over,
});

describe('the door screen', () => {
  it('shows Busy with the meeting now (12-hour, building time) and the rest of today — private ones as “Booked”', () => {
    render(<DoorScreen status={status()} online />);
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('Busy');
    expect(screen.getByText('Site review')).toBeTruthy();
    expect(screen.getByText(/10:00 AM – 11:00 AM · Omar Haddad/)).toBeTruthy();
    expect(screen.getByText('Booked')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extend +15' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End now' })).toBeTruthy();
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

  it('offline: “Reconnecting”, and the buttons wait', () => {
    render(<DoorScreen status={status()} online={false} />);
    expect(screen.getByRole('alert').textContent).toContain('Reconnecting');
    expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { RoomsPage } from './RoomsPage';
import { useAuthStore } from '../stores/auth-store';
import type { DayBooking, RoomOption } from '../api/rooms';

/**
 * 1.28 Rooms (staff): find a room for a day (each room's bookings on a timeline, someone else's shown as
 * "Booked"), book one on its own, see and cancel my bookings, and make a booking a meeting.
 */
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const opt = (over: Partial<RoomOption> & Pick<RoomOption, 'id' | 'name'>): RoomOption => ({
  label: `${over.name} · ${over.buildingName ?? 'HQ'}`,
  buildingId: 'b1',
  buildingName: 'HQ',
  floor: null,
  capacity: 8,
  equipment: [],
  colour: null,
  defaultLength: 60,
  timeZone: 'Asia/Muscat',
  ...over,
});
const r1 = opt({ id: 'r1', name: 'Room 1' });
const r2 = opt({ id: 'r2', name: 'Room 2', capacity: 20 });
const r3 = opt({ id: 'r3', name: 'Board room', buildingId: 'b2', buildingName: 'Annex' });
// 06:00–07:00 UTC = 10–11 AM in Muscat.
const mine: DayBooking = { id: 'k1', roomId: 'r1', meetingId: null, title: 'Design review', organizerName: 'Omar Said', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CONFIRMED', mine: true };
const theirs: DayBooking = { id: 'k2', roomId: 'r2', meetingId: 'm9', title: null, organizerName: 'Sara Ali', startAt: '2027-01-12T08:00:00.000Z', endAt: '2027-01-12T09:00:00.000Z', status: 'CONFIRMED', mine: false };

let sent: { method: string; path: string; body: unknown }[];
let bookReply: { status: number; body: unknown };

beforeEach(() => {
  sent = [];
  bookReply = { status: 201, body: { data: { ...mine, id: 'k3' } } };
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'o@contoso.test', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(String(url), 'http://x');
    const route = u.pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    sent.push({ method, path: `${route}${u.search}`, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (route === '/config') return json({ data: { timeZone: 'Asia/Muscat' } });
    if (route === '/rooms') return json({ data: [r1, r2, r3] });
    if (route === '/rooms/day') {
      const b = u.searchParams.get('buildingId');
      const rooms = [r1, r2, r3].filter((r) => !b || r.buildingId === b);
      return json({ data: { rooms, bookings: [mine, theirs].filter((x) => rooms.some((r) => r.id === x.roomId)) } });
    }
    if (route === '/room-bookings/mine') return json({ data: [mine] });
    if (route === '/users/me/room-pin') return json({ data: { isDefault: true, updatedAt: null } });
    if (route === '/room-bookings' && method === 'POST') return json(bookReply.body, bookReply.status);
    if (route.startsWith('/room-bookings/') && method === 'DELETE') return json(null, 204);
    if (route.endsWith('/meetings/free-times')) return json({ data: { suggestions: [], clashes: [], day: [], workingHours: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } } });
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderPage(path = '/rooms?date=2027-01-12') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <RoomsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the Rooms page (1.28)', () => {
  it('has the “Your room PIN” section (everyone starts with 1234)', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Your room PIN' })).toBeTruthy();
    expect(await screen.findByText(/starting PIN 1234/)).toBeTruthy();
  });

  it('shows each room’s day: my booking by its title, someone else’s as “Booked”', async () => {
    renderPage();
    const one = await screen.findByRole('group', { name: 'Room 1 · HQ' });
    expect(within(one).getByText('Design review')).toBeInTheDocument();
    expect(within(one).getByText('10:00 AM–11:00 AM')).toBeInTheDocument();
    const two = screen.getByRole('group', { name: 'Room 2 · HQ' });
    expect(within(two).getByText('Booked')).toBeInTheDocument();
    expect(within(two).getByText('20 seats')).toBeInTheDocument();
  });

  it('a building at a time', async () => {
    renderPage();
    await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await userEvent.selectOptions(screen.getByLabelText('Building'), 'b2');
    expect(await screen.findByRole('group', { name: 'Board room · Annex' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Room 1 · HQ' })).toBeNull());
    expect(sent.some((r) => r.path === '/rooms/day?date=2027-01-12&buildingId=b2')).toBe(true);
  });

  it('books a room on its own (title, start and end sent)', async () => {
    renderPage();
    const two = await screen.findByRole('group', { name: 'Room 2 · HQ' });
    await userEvent.click(within(two).getByRole('button', { name: 'Book Room 2 · HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 2 · HQ' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    expect(await within(dialog).findByText('Give the booking a title.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Quick catch-up');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')).toBeTruthy());
    const body = sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')!.body as Record<string, string>;
    expect(body).toMatchObject({ roomId: 'r2', title: 'Quick catch-up' });
    expect(Date.parse(body.endAt!) - Date.parse(body.startAt!)).toBe(30 * 60_000);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Book Room 2 · HQ' })).toBeNull());
  });

  it('a room someone just took: the server’s words, the dialog stays open', async () => {
    bookReply = { status: 409, body: { error: { code: 'ROOM_TAKEN', message: 'Room 2 · HQ was just booked by someone else — pick another time or room.' } } };
    renderPage();
    const two = await screen.findByRole('group', { name: 'Room 2 · HQ' });
    await userEvent.click(within(two).getByRole('button', { name: 'Book Room 2 · HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 2 · HQ' });
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Quick catch-up');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    expect(await within(dialog).findByText('Room 2 · HQ was just booked by someone else — pick another time or room.')).toBeInTheDocument();
  });

  it('my bookings: cancel one, or make it a meeting (the meeting form opens with it filled in)', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    const item = await screen.findByRole('listitem', { name: 'Design review' });
    expect(item).toHaveTextContent('Room 1 · HQ');
    await userEvent.click(within(item).getByRole('button', { name: 'Cancel booking' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(sent.some((r) => r.method === 'DELETE' && r.path === '/room-bookings/k1')).toBe(true));
    await userEvent.click(within(item).getByRole('button', { name: 'Make it a meeting' }));
    const form = await screen.findByRole('dialog', { name: 'New meeting' });
    expect(within(form).getByLabelText(/Title/)).toHaveValue('Design review');
  });
});

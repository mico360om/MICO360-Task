import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { RoomsPage } from './RoomsPage';
import '../test/pointer-events';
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
let myBookings: Array<DayBooking & { roomLabel?: string; timeZone?: string }>;
let dayExtra: DayBooking[];
let emptyDay: boolean;
let rooms3: RoomOption[];
let myCompanies: unknown;
let projects: unknown[];

beforeEach(() => {
  sent = [];
  myBookings = [mine];
  dayExtra = [];
  emptyDay = false;
  rooms3 = [r1, r2, r3];
  myCompanies = { companies: [], primaryCompanyId: null, allArchived: false, siteCompanyCount: 1 };
  projects = [];
  bookReply = { status: 201, body: { data: { ...mine, id: 'k3' } } };
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'o@contoso.test', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(String(url), 'http://x');
    const route = u.pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    sent.push({ method, path: `${route}${u.search}`, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (route === '/config') return json({ data: { timeZone: 'Asia/Muscat' } });
    if (route === '/rooms') return json({ data: rooms3 });
    if (route === '/me/companies') return json({ data: myCompanies });
    if (route === '/projects') return json({ data: projects });
    if (route.startsWith('/room-bookings/') && method === 'PATCH') return json({ data: { ...mine, ...(typeof init?.body === 'string' ? JSON.parse(init.body) : {}) } });
    if (route === '/rooms/day') {
      if (emptyDay) return json({ data: { rooms: [], bookings: [] } });
      const b = u.searchParams.get('buildingId');
      const rooms = rooms3.filter((r) => !b || r.buildingId === b);
      return json({ data: { rooms, bookings: [mine, theirs, ...dayExtra].filter((x) => rooms.some((r) => r.id === x.roomId)) } });
    }
    if (route === '/room-bookings/mine') return json({ data: myBookings });
    if (route === '/users/me/room-pin') return json({ data: { isDefault: true, updatedAt: null } });
    if (route === '/room-bookings' && method === 'POST') return json(bookReply.body, bookReply.status);
    if (route.startsWith('/room-bookings/') && method === 'DELETE') return json(null, 204);
    if (route.endsWith('/meetings/free-times')) return json({ data: { suggestions: [], clashes: [], day: [], workingHours: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } } });
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.useRealTimers();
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
    // Design pass: the length starts on the room's default length (60 min here).
    expect(Date.parse(body.endAt!) - Date.parse(body.startAt!)).toBe(60 * 60_000);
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

  it('QA: a 10:30 PM booking shows on the timeline (it widens past 8 PM)', async () => {
    // 18:30–19:15 UTC = 10:30–11:15 PM in Muscat.
    dayExtra = [{ ...theirs, id: 'k5', roomId: 'r1', title: 'Late call', mine: true, startAt: '2027-01-12T18:30:00.000Z', endAt: '2027-01-12T19:15:00.000Z' }];
    renderPage();
    const one = await screen.findByRole('group', { name: 'Room 1 · HQ' });
    expect(await within(one).findByText('Late call')).toBeInTheDocument();
    expect(within(one).getByText('10:30 PM–11:15 PM')).toBeInTheDocument();
  });

  it('QA: my booking in a room I can no longer book shows the room’s name from the server', async () => {
    myBookings = [{ ...mine, roomId: 'r9', roomLabel: 'Old room · Annex', timeZone: 'Asia/Dubai' }];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    const item = await screen.findByRole('listitem', { name: 'Design review' });
    expect(item).toHaveTextContent('Old room · Annex');
    expect(item).not.toHaveTextContent(/^Room ·/);
  });

  it('QA: after cancelling a booking, focus moves to the next booking’s button, or to the list', async () => {
    const second: DayBooking = { ...mine, id: 'k7', title: 'Second one', startAt: '2027-01-13T06:00:00.000Z', endAt: '2027-01-13T07:00:00.000Z' };
    myBookings = [mine, second];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    const item = await screen.findByRole('listitem', { name: 'Design review' });
    await userEvent.click(within(item).getByRole('button', { name: 'Cancel booking' }));
    myBookings = [second];
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Design review' })).toBeNull());
    const next = screen.getByRole('listitem', { name: 'Second one' });
    // Its first button (5 Dec 2026: Change, for a booking that hasn't started).
    await waitFor(() => expect(document.activeElement).toBe(within(next).getByRole('button', { name: 'Change' })));
    await userEvent.click(within(next).getByRole('button', { name: 'Cancel booking' }));
    myBookings = [];
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, cancel it' }));
    await screen.findByText('No bookings');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tabpanel', { name: 'My bookings' })));
  });

  it('QA: the tabs are real tabs — one Tab stop, arrow keys switch, each controls its panel', async () => {
    renderPage();
    const find = await screen.findByRole('tab', { name: 'Find a room' });
    const minebtn = screen.getByRole('tab', { name: 'My bookings' });
    expect(find).toHaveAttribute('tabindex', '0');
    expect(minebtn).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel', { name: 'Find a room' });
    expect(find).toHaveAttribute('aria-controls', panel.id);
    find.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(minebtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(minebtn);
    expect(screen.getByRole('tabpanel', { name: 'My bookings' })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowLeft}');
    expect(find).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(find);
  });

  it('QA: the empty state points to Admin › Manage rooms (no Add rooms button for staff)', async () => {
    emptyDay = true;
    renderPage();
    expect(await screen.findByText('Ask an administrator to add the meeting rooms (Admin › Manage rooms).')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add rooms' })).toBeNull();
  });
});

const asAdmin = () => useAuthStore.getState().setSession({ user: { id: 'u9', email: 'a@contoso.test', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });

describe('the Rooms page layout (design pass)', () => {
  it('Book a room (header) opens the booking with a room to choose; the booking goes to the chosen room', async () => {
    renderPage();
    await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await userEvent.click(screen.getByRole('button', { name: 'Book a room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book a room' });
    const pick = within(dialog).getByLabelText(/^Room/);
    expect(pick).toHaveValue('r1');
    await userEvent.selectOptions(pick, 'r2');
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Stand-up');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')!.body).toMatchObject({ roomId: 'r2', title: 'Stand-up' });
  });

  it('Manage rooms is for administrators only', async () => {
    renderPage();
    await screen.findByRole('group', { name: 'Room 1 · HQ' });
    expect(screen.queryByRole('link', { name: 'Manage rooms' })).toBeNull();
  });

  it('an administrator sees Manage rooms, and Add rooms on the empty page', async () => {
    asAdmin();
    emptyDay = true;
    renderPage();
    expect(await screen.findByRole('link', { name: 'Add rooms' })).toHaveAttribute('href', '/admin/rooms');
    expect(screen.getByRole('link', { name: 'Manage rooms' })).toHaveAttribute('href', '/admin/rooms');
  });

  it('the day buttons move a day back or forward', async () => {
    renderPage();
    await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await userEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitFor(() => expect(screen.getByLabelText('Day')).toHaveValue('2027-01-13'));
    expect(sent.some((r) => r.path.startsWith('/rooms/day?date=2027-01-13'))).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(screen.getByLabelText('Day')).toHaveValue('2027-01-11'));
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByLabelText('Day')).not.toHaveValue('2027-01-11'));
  });

  it('Your next bookings: the next 3, and See all opens My bookings', async () => {
    const at = (d: number, title: string, id: string): DayBooking => ({ ...mine, id, title, startAt: `2027-01-${d}T06:00:00.000Z`, endAt: `2027-01-${d}T07:00:00.000Z` });
    myBookings = [at(15, 'Fourth', 'n4'), at(12, 'First', 'n1'), at(13, 'Second', 'n2'), at(14, 'Third', 'n3')];
    renderPage();
    const box = await screen.findByRole('region', { name: 'Your next bookings' });
    await within(box).findByText('First');
    expect(within(box).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('First'), expect.stringContaining('Second'), expect.stringContaining('Third')]);
    expect(within(box).queryByText('Fourth')).toBeNull();
    await userEvent.click(within(box).getByRole('button', { name: 'See all' }));
    expect(screen.getByRole('tab', { name: 'My bookings' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('listitem', { name: 'Fourth' })).toBeInTheDocument();
  });

  it('Your next bookings is hidden when there are none', async () => {
    myBookings = [];
    renderPage();
    await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await waitFor(() => expect(sent.some((r) => r.path === '/room-bookings/mine')).toBe(true));
    expect(screen.queryByRole('region', { name: 'Your next bookings' })).toBeNull();
  });
});

describe('the booking window (design pass)', () => {
  const posted = () => sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')?.body as Record<string, string> | undefined;
  async function openBook(name = 'Room 2 · HQ') {
    renderPage();
    const row = await screen.findByRole('group', { name });
    await userEvent.click(within(row).getByRole('button', { name: `Book ${name}` }));
    return screen.findByRole('dialog', { name: `Book ${name}` });
  }

  it('starts on the room’s default length (9:00 AM for 60 min on another day) and shows the room', async () => {
    const dialog = await openBook();
    expect(within(dialog).getByRole('button', { name: '1 h' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('09:00');
    expect(within(dialog).getByText('20 seats')).toBeInTheDocument();
    expect(await within(dialog).findByText('Free 9:00 AM–10:00 AM')).toBeInTheDocument();
    expect(within(dialog).getByText(/Times are Oman time \(Asia\/Muscat, GMT\+4\)/)).toBeInTheDocument();
  });

  it('a length chip sets the end', async () => {
    const dialog = await openBook();
    await userEvent.click(within(dialog).getByRole('button', { name: '1 h 30 min' }));
    expect(within(dialog).getByRole('button', { name: '1 h 30 min' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(dialog).findByText('Free 9:00 AM–10:30 AM')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Long one');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(posted()).toBeTruthy());
    expect(Date.parse(posted()!.endAt!) - Date.parse(posted()!.startAt!)).toBe(90 * 60_000);
  });

  it('an end before the start is caught at once, under End time, and nothing is sent', async () => {
    const dialog = await openBook();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Custom' }));
    const end = within(dialog).getByLabelText(/End time/);
    expect(end).toHaveValue('10:00');
    await userEvent.clear(end);
    await userEvent.type(end, '08:15');
    expect(await within(dialog).findByText('The end must be after the start.')).toBeInTheDocument();
    expect(end).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Backwards');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    expect(await within(dialog).findByText('The end time must be after the start time.')).toBeInTheDocument();
    expect(posted()).toBeUndefined();
  });

  it('says when the time clashes with a booking in the room', async () => {
    const dialog = await openBook('Room 1 · HQ');
    const start = within(dialog).getByLabelText(/Start time/);
    await userEvent.clear(start);
    await userEvent.type(start, '10:30');
    expect(await within(dialog).findByText('Clashes with a booking 10:00 AM–11:00 AM — pick another time')).toBeInTheDocument();
  });
});

describe('click a time to book (1.29.1)', () => {
  // The lane is 1440px wide for the whole day (owner 4 Dec): one pixel a minute.
  function sizeLane(lane: HTMLElement) {
    lane.getBoundingClientRect = () => ({ left: 0, right: 1440, width: 1440, top: 0, bottom: 64, height: 64, x: 0, y: 0, toJSON: () => ({}) });
  }

  it('clicking an empty time opens Book for that room at the time, rounded down to 15 minutes', async () => {
    renderPage();
    const two = await screen.findByRole('group', { name: 'Room 2 · HQ' });
    const lane = within(two).getByRole('button', { name: /^Book Room 2 · HQ at / });
    sizeLane(lane);
    // 814px → 1:34 PM → 1:30 PM. The pointer first lights up the slot with its time.
    fireEvent.pointerMove(lane, { clientX: 814, pointerType: 'mouse' });
    expect(within(two).getByText('1:30 PM')).toBeInTheDocument();
    fireEvent.click(lane, { clientX: 814, detail: 1 });
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 2 · HQ' });
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('13:30');
    expect(within(dialog).getByLabelText(/Date/)).toHaveValue('2027-01-12');
    expect(await within(dialog).findByText('Free 1:30 PM–2:30 PM')).toBeInTheDocument();
  });

  it('with the keyboard: arrow keys move the time 15 minutes, Enter books it', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('group', { name: 'Room 1 · HQ' });
    const lane = within(one).getByRole('button', { name: 'Book Room 1 · HQ at 9:00 AM' });
    lane.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(lane).toHaveAccessibleName('Book Room 1 · HQ at 9:30 AM');
    await user.keyboard('{PageDown}{ArrowLeft}');
    expect(lane).toHaveAccessibleName('Book Room 1 · HQ at 10:15 AM');
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 1 · HQ' });
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('10:15');
    // 10:15 is inside "Design review" (10–11 AM): the window says so.
    expect(await within(dialog).findByText('Clashes with a booking 10:00 AM–11:00 AM — pick another time')).toBeInTheDocument();
  });

  it('a booking on the lane keeps its own button (it is not a click to book)', async () => {
    renderPage();
    const one = await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await userEvent.click(within(one).getByRole('button', { name: 'Design review, 10:00 AM–11:00 AM' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('drag the booking on the booking window’s timeline (1.29.1)', () => {
  async function openBook(name = 'Room 2 · HQ') {
    renderPage();
    const row = await screen.findByRole('group', { name });
    await userEvent.click(within(row).getByRole('button', { name: `Book ${name}` }));
    return screen.findByRole('dialog', { name: `Book ${name}` });
  }
  // The whole day on a 1440px track: one pixel a minute.
  const trackOf = (dialog: HTMLElement) => {
    const track = dialog.querySelector<HTMLElement>('[data-booking-track]')!;
    track.getBoundingClientRect = () => ({ left: 0, right: 1440, width: 1440, top: 0, bottom: 56, height: 56, x: 0, y: 0, toJSON: () => ({}) });
    return track;
  };
  const pressed = (dialog: HTMLElement) => within(dialog).getAllByRole('button', { pressed: true }).map((b) => b.textContent);

  it('keys: arrows move it 15 minutes, Shift + arrows change how long — Start time and How long follow', async () => {
    const user = userEvent.setup();
    const dialog = await openBook();
    const slider = within(dialog).getByRole('slider', { name: 'Booking time' });
    expect(slider).toHaveAttribute('aria-valuetext', '9:00 AM to 10:00 AM, 1 h');
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('09:15');
    expect(pressed(dialog)).toEqual(['1 h']);
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    // 1 h 15 min has no chip: Custom, ending 10:30.
    expect(pressed(dialog)).toEqual(['Custom']);
    expect(within(dialog).getByLabelText(/End time/)).toHaveValue('10:30');
    expect(await within(dialog).findByText('Free 9:15 AM–10:30 AM')).toBeInTheDocument();
    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    // 45 minutes: its chip.
    expect(pressed(dialog)).toEqual(['45 min']);
    await user.keyboard('{ArrowLeft}');
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('09:00');
    expect(await within(dialog).findByText('Free 9:00 AM–9:45 AM')).toBeInTheDocument();
  });

  it('typing a start time moves the booking on the timeline', async () => {
    const dialog = await openBook();
    const start = within(dialog).getByLabelText(/Start time/);
    await userEvent.clear(start);
    await userEvent.type(start, '11:00');
    expect(within(dialog).getByRole('slider', { name: 'Booking time' })).toHaveAttribute('aria-valuenow', String(11 * 60));
  });

  it('drag the booking to move it, an edge to change how long, or click an empty time; it turns red on a clash', async () => {
    const dialog = await openBook();
    const track = trackOf(dialog);
    const slider = within(dialog).getByRole('slider', { name: 'Booking time' });
    // Move: 9:00 → +60 px → 10:00 (the length stays 1 h).
    fireEvent.pointerDown(slider, { clientX: 560, pointerId: 1, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(track, { clientX: 620, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(track, { clientX: 620, pointerId: 1, pointerType: 'mouse' });
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('10:00');
    expect(pressed(dialog)).toEqual(['1 h']);
    // The end edge: +30 px → 1 h 30 min (a touch drag).
    const endEdge = slider.querySelector<HTMLElement>('[data-handle="end"]')!;
    fireEvent.pointerDown(endEdge, { clientX: 660, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerMove(track, { clientX: 691, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerUp(track, { clientX: 691, pointerId: 2, pointerType: 'touch' });
    expect(pressed(dialog)).toEqual(['1 h 30 min']);
    expect(await within(dialog).findByText('Free 10:00 AM–11:30 AM')).toBeInTheDocument();
    // An empty time (12:10 PM → 12:00 PM): someone's booking is 12–1 PM, so it clashes.
    fireEvent.pointerDown(track, { clientX: 730, pointerId: 3, pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(track, { clientX: 730, pointerId: 3, pointerType: 'mouse' });
    expect(within(dialog).getByLabelText(/Start time/)).toHaveValue('12:00');
    expect(await within(dialog).findByText('Clashes with a booking 12:00 PM–1:00 PM — pick another time')).toBeInTheDocument();
    expect(within(dialog).getByRole('slider', { name: 'Booking time' })).toHaveAttribute('aria-invalid', 'true');
  });
});

/** Learn this feature (owner, Dec 2026): which module the page's link asks for. */
const learnAsked = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([u]) => new URL(String(u), 'http://x'))
    .filter((u) => u.pathname.endsWith('/training/learn'));

describe('Learn this feature (owner, Dec 2026)', () => {
  it('asks for the general Meeting rooms module', async () => {
    renderPage();
    await waitFor(() => expect(learnAsked().length).toBeGreaterThan(0));
    expect(learnAsked()[0]!.searchParams.get('module')).toBe('rooms');
    expect(learnAsked()[0]!.searchParams.get('for')).toBe(null);
  });
});

// Owner, 5 Dec 2026: "No option to select the company to book for that company. Give an option to select the project
// also, project is optional. If project is selected that show on Room Screen also." And: change a booking.
describe('who a booking is for, and changing a booking (owner, 5 Dec 2026)', () => {
  const contoso = { id: 'c1', name: 'Contoso' };
  const fabrikam = { id: 'c2', name: 'Fabrikam' };
  const project = (id: string, name: string, companyId: string, extra: Record<string, unknown> = {}) => ({
    id, name, code: id.toUpperCase(), status: 'ACTIVE', color: null, icon: null, imageUrl: null, createdAt: '', updatedAt: '',
    companies: [{ id: companyId, name: companyId, code: companyId, logoUrl: null, isMain: true, timeZone: 'Asia/Muscat', weekStart: 0 }], mainCompanyId: companyId, ...extra,
  });
  beforeEach(() => {
    const both = { ...r2, companies: [contoso, fabrikam] };
    rooms3 = [{ ...r1, companies: [contoso] }, both, r3];
    myCompanies = { companies: [{ ...contoso, code: 'CON' }, { ...fabrikam, code: 'FAB' }], primaryCompanyId: 'c1', allArchived: false, siteCompanyCount: 2 };
    projects = [project('p1', 'Harbour fit-out', 'c2'), project('p2', 'Plant upgrade', 'c1'), project('p3', 'Old works', 'c1', { archived: true })];
  });

  it('Book: choose the company (mine first) and, optionally, one of its projects; both are sent', async () => {
    renderPage();
    const two = await screen.findByRole('group', { name: 'Room 2 · HQ' });
    await userEvent.click(within(two).getByRole('button', { name: 'Book Room 2 · HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 2 · HQ' });
    const company = within(dialog).getByLabelText(/^Company/);
    await waitFor(() => expect(company).toHaveValue('c1'));
    // Only Contoso's open projects; the project is optional.
    const pick = within(dialog).getByRole('button', { name: 'Project' });
    expect(pick).toHaveTextContent('No project');
    await userEvent.click(pick);
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('No project'), expect.stringContaining('Plant upgrade')]);
    await userEvent.keyboard('{Escape}');
    // Fabrikam: its project instead.
    await userEvent.selectOptions(company, 'c2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Project' }));
    await userEvent.click(screen.getByRole('option', { name: /Harbour fit-out/ }));
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Site review');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')!.body).toMatchObject({ roomId: 'r2', title: 'Site review', companyId: 'c2', projectId: 'p1' });
  });

  it('a room for one company says so instead of a list; no project sends null', async () => {
    renderPage();
    const one = await screen.findByRole('group', { name: 'Room 1 · HQ' });
    await userEvent.click(within(one).getByRole('button', { name: 'Book Room 1 · HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book Room 1 · HQ' });
    expect(within(dialog).queryByLabelText(/^Company/)).toBeNull();
    expect(within(dialog).getByText('For Contoso')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Stand-up');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/room-bookings')!.body).toMatchObject({ companyId: 'c1', projectId: null });
  });

  it('My bookings: shows the project, and Change opens the booking filled in; saving sends the change', async () => {
    myBookings = [{ ...mine, roomId: 'r2', startAt: '2099-01-12T06:00:00.000Z', endAt: '2099-01-12T07:30:00.000Z', companyId: 'c1', companyName: 'Contoso', projectId: 'p2', projectName: 'Plant upgrade', roomLabel: 'Room 2 · HQ', timeZone: 'Asia/Muscat' }];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    const row = await screen.findByRole('listitem', { name: 'Design review' });
    expect(within(row).getByText(/Plant upgrade/)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change booking' });
    expect(within(dialog).getByLabelText(/Title/)).toHaveValue('Design review');
    expect(within(dialog).getByLabelText(/^Date/)).toHaveValue('2099-01-12');
    expect(within(dialog).getByLabelText(/^Start time/)).toHaveValue('10:00');
    expect(within(dialog).getByRole('button', { name: '1 h 30 min' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(within(dialog).getByLabelText(/^Company/)).toHaveValue('c1'));
    expect(within(dialog).getByRole('button', { name: 'Project' })).toHaveTextContent('Plant upgrade');
    await userEvent.clear(within(dialog).getByLabelText(/Title/));
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Design review 2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH')).toBeTruthy());
    expect(sent.find((r) => r.method === 'PATCH')).toMatchObject({ path: '/room-bookings/k1', body: { roomId: 'r2', title: 'Design review 2', startAt: '2099-01-12T06:00:00.000Z', endAt: '2099-01-12T07:30:00.000Z', companyId: 'c1', projectId: 'p2' } });
  });

  it('no Change for a meeting’s booking, one that has started, or a room I can no longer book', async () => {
    myBookings = [
      { ...mine, id: 'a', title: 'Started', startAt: '2020-01-12T06:00:00.000Z', endAt: '2099-01-12T07:00:00.000Z' },
      { ...mine, id: 'b', title: 'Gone room', roomId: 'r404', startAt: '2099-01-12T06:00:00.000Z', endAt: '2099-01-12T07:00:00.000Z' },
      { ...mine, id: 'c', title: 'Meeting', meetingId: 'm1', startAt: '2099-01-12T06:00:00.000Z', endAt: '2099-01-12T07:00:00.000Z' },
    ];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    for (const name of ['Started', 'Gone room', 'Meeting']) expect(within(await screen.findByRole('listitem', { name })).queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('1.34: My bookings grouped by day with counts; time on the left; status badges; Cancel styled as a danger action', async () => {
    // 12 Dec 2026: a fixed midday (UTC) clock, so "today" and "in 3 days" can't flip when the test runs near midnight.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    myBookings = [
      { ...mine, id: 'n1', title: 'Running now', status: 'CHECKED_IN', startAt: at(-30), endAt: at(25), roomLabel: 'Room 1 · HQ', timeZone: 'UTC' },
      { ...mine, id: 'n2', title: 'Needs a yes', status: 'PENDING', private: true, startAt: at(60 * 24 * 3), endAt: at(60 * 24 * 3 + 90), roomLabel: 'Room 2 · HQ', timeZone: 'UTC', projectName: 'Plant upgrade', companyName: 'Contoso' },
      { ...mine, id: 'n3', title: 'Team meeting', meetingId: 'm1', startAt: at(60 * 24 * 3 + 120), endAt: at(60 * 24 * 3 + 180), roomLabel: 'Room 1 · HQ', timeZone: 'UTC' },
    ];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'My bookings' }));
    const today = await screen.findByRole('region', { name: /^Today/ });
    expect(within(today).getByText('1 booking')).toBeInTheDocument();
    const running = within(today).getByRole('listitem', { name: 'Running now' });
    expect(running).toHaveAttribute('data-in-use', 'true');
    expect(within(running).getByText(/In use · ends in 2[45] min/)).toBeInTheDocument();
    expect(within(running).getByText('Checked in')).toBeInTheDocument();
    expect(within(running).getByText('55 min')).toBeInTheDocument();
    const later = screen.getAllByRole('region').find((r) => r.querySelector('[data-booking="n2"]'))!;
    expect(within(later).getByText('2 bookings')).toBeInTheDocument();
    const pending = within(later).getByRole('listitem', { name: 'Needs a yes' });
    expect(within(pending).getByText('Waiting for approval')).toBeInTheDocument();
    expect(within(pending).getByText('Private')).toBeInTheDocument();
    expect(within(pending).getByText('Plant upgrade')).toBeInTheDocument();
    expect(within(pending).getByText('Contoso')).toBeInTheDocument();
    expect(within(pending).getByRole('button', { name: 'Cancel booking' })).toHaveAttribute('data-tone', 'danger');
    const meeting = within(later).getByRole('listitem', { name: 'Team meeting' });
    expect(within(meeting).getByText('Meeting')).toBeInTheDocument();
    expect(within(meeting).getByRole('link', { name: 'Open meeting' })).toHaveAttribute('href', '/meetings/m1');
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AdminRoomsPage } from './AdminRoomsPage';
import { useAuthStore } from '../stores/auth-store';
import type { AdminRoom, Building } from '../api/rooms';
import { apiCompany, json } from '../test/company-server';

/**
 * 1.28 Admin › Rooms (administrators): buildings and their rooms — add, edit, archive; a building with rooms
 * can't be deleted.
 */
const contoso = apiCompany({ id: 'c1', name: 'Contoso', code: 'CON' });
const fabrikam = apiCompany({ id: 'c2', name: 'Fabrikam', code: 'FAB' });

const hq: Building = { id: 'b1', companyId: 'c1', name: 'HQ', timeZone: null, roomCount: 2 };
const annex: Building = { id: 'b2', companyId: 'c1', name: 'Annex', timeZone: 'Asia/Dubai', roomCount: 0 };
const room = (over: Partial<AdminRoom> & Pick<AdminRoom, 'id' | 'name'>): AdminRoom => ({
  companyId: 'c1',
  buildingId: 'b1',
  floor: null,
  capacity: null,
  equipment: [],
  colour: null,
  bookable: true,
  defaultLength: 60,
  bufferMinutes: 0,
  sharedWith: null,
  archived: false,
  ...over,
});
const r1 = room({ id: 'r1', name: 'Room 1', floor: '2', capacity: 8, equipment: ['Screen', 'Whiteboard'], sharedWith: 'all' });
const store = room({ id: 'r2', name: 'Store room', bookable: false });

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
let sent: Sent[];
let rooms: AdminRoom[];
let buildings: Building[];

beforeEach(() => {
  sent = [];
  rooms = [r1, store].map((r) => ({ ...r }));
  buildings = [hq, annex].map((b) => ({ ...b }));
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(String(url), 'http://x');
      const route = u.pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
      sent.push({ method, path: `${route}${u.search}`, body });
      if (route === '/companies') return json({ data: [contoso, fabrikam] });
      if (route === '/admin/buildings' && method === 'GET') return json({ data: buildings });
      if (route === '/admin/rooms' && method === 'GET') return json({ data: u.searchParams.get('archived') === '1' ? rooms : rooms.filter((r) => !r.archived) });
      if (route === '/admin/rooms' && method === 'POST') {
        const made = { ...(body as AdminRoom), id: 'r9', archived: false };
        rooms.push(made);
        return json({ data: made }, 201);
      }
      const oneRoom = /^\/admin\/rooms\/(\w+)$/.exec(route);
      if (oneRoom && method === 'PATCH') {
        const r = rooms.find((x) => x.id === oneRoom[1])!;
        if ('archived' in (body as object)) r.archived = (body as { archived: boolean }).archived;
        else Object.assign(r, body);
        return json({ data: r });
      }
      const oneBuilding = /^\/admin\/buildings\/(\w+)$/.exec(route);
      if (oneBuilding && method === 'DELETE') {
        if (rooms.some((r) => r.buildingId === oneBuilding[1])) return json({ error: { code: 'CONFLICT', message: 'Move or remove this building’s rooms first.' } }, 409);
        buildings = buildings.filter((b) => b.id !== oneBuilding[1]);
        return new Response(null, { status: 204 });
      }
      if (route === '/admin/buildings' && method === 'POST') {
        const made = { ...(body as Building), id: 'b9', roomCount: 0 };
        buildings.push(made);
        return json({ data: made }, 201);
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/rooms']}>
        <AdminRoomsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const DEFAULTS_1B = {
  openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null,
  whoMayBook: 'everyone', bookerIds: [], bookerRoles: [], needsApproval: false,
  doorBookNow: false, doorCheckIn: false, doorEndEarly: false, doorExtend: false, doorIdentify: 'PIN', checkInGrace: 10, privateAllowed: true,
};

describe('Admin › Rooms (1.28)', () => {
  it('lists each building with its rooms: floor, seats, equipment, sharing and a not-bookable badge', async () => {
    renderPage();
    const hqCard = await screen.findByRole('region', { name: 'HQ' });
    expect(within(hqCard).getByText('Contoso')).toBeInTheDocument();
    const one = within(hqCard).getByRole('listitem', { name: 'Room 1' });
    expect(one).toHaveTextContent('Floor 2');
    expect(one).toHaveTextContent('8 seats');
    expect(one).toHaveTextContent('Screen, Whiteboard');
    expect(one).toHaveTextContent('Shared with all companies');
    expect(within(hqCard).getByRole('listitem', { name: 'Store room' })).toHaveTextContent('Not bookable');
    const annexCard = screen.getByRole('region', { name: 'Annex' });
    expect(annexCard).toHaveTextContent('No rooms yet');
    expect(annexCard).toHaveTextContent('Asia/Dubai');
  });

  it('adds a room: building, name, seats, equipment, sharing and default length are sent', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add room' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Give the room a name.')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText(/Building/), 'b1');
    await user.type(within(dialog).getByLabelText(/Room name/), 'Room 3');
    await user.type(within(dialog).getByLabelText('Seats'), '10');
    await user.type(within(dialog).getByLabelText('Equipment'), 'Screen{Enter}Video call{Enter}');
    await user.click(within(dialog).getByRole('radio', { name: 'All companies' }));
    await user.clear(within(dialog).getByLabelText('Default length (minutes)'));
    await user.type(within(dialog).getByLabelText('Default length (minutes)'), '45');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')!.body).toEqual({
      companyId: 'c1',
      buildingId: 'b1',
      name: 'Room 3',
      floor: null,
      capacity: 10,
      equipment: ['Screen', 'Video call'],
      colour: null,
      bookable: true,
      defaultLength: 45,
      bufferMinutes: 0,
      sharedWith: 'all',
      // 1.28 stage 1b: a new room's rules and door settings (no limits, Display only, PIN).
      ...DEFAULTS_1B,
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add room' })).toBeNull());
  });

  it('stage 1b: the room’s booking rules and door screen settings are sent', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add room' });
    await user.selectOptions(within(dialog).getByLabelText(/Building/), 'b1');
    await user.type(within(dialog).getByLabelText(/Room name/), 'Boardroom');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Only during set hours' }));
    await user.click(within(dialog).getByRole('button', { name: 'Friday' }));
    await user.click(within(dialog).getByRole('button', { name: 'Saturday' }));
    await user.type(within(dialog).getByLabelText('Longest booking (minutes)'), '120');
    await user.type(within(dialog).getByLabelText('Book up to (days ahead)'), '30');
    await user.click(within(dialog).getByRole('switch', { name: 'Bookings need an administrator’s approval' }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^Check in/ }));
    await user.click(within(dialog).getByRole('radio', { name: /QR code/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')!.body).toMatchObject({
      openFrom: 480,
      openUntil: 1080,
      openDays: [0, 1, 2, 3, 4],
      maxLength: 120,
      bookAheadDays: 30,
      needsApproval: true,
      doorCheckIn: true,
      doorIdentify: 'QR',
      checkInGrace: 10,
    });
  });

  it('QA: the Bookable switch sits in its own row with a gap from its label', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add room' });
    const sw = within(dialog).getByRole('switch', { name: 'People can book this room' });
    expect(sw.parentElement).toContainElement(within(dialog).getByText('Bookable'));
    expect(sw.parentElement!.className).toMatch(/gap-/);
    expect(sw.parentElement!.className).toMatch(/flex/);
  });

  it('archives a room (it leaves the list)', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await user.click(within(one).getByRole('button', { name: 'Archive Room 1' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/rooms/r1')?.body).toEqual({ archived: true }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Room 1' })).toBeNull());
  });

  it('deleting a building that still has rooms shows why it can’t', async () => {
    const user = userEvent.setup();
    renderPage();
    const hqCard = await screen.findByRole('region', { name: 'HQ' });
    await user.click(within(hqCard).getByRole('button', { name: 'Delete building HQ' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Move or remove this building’s rooms first.')).toBeInTheDocument();
  });

  it('adds a building for a company', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add building' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add building' });
    await user.type(within(dialog).getByLabelText(/Building name/), 'Tower B');
    // Review: a time zone is picked from the list (a typed "Muscat" would break every page showing its rooms).
    const zone = within(dialog).getByRole('combobox', { name: 'Time zone' });
    expect((zone as HTMLSelectElement).options[0]!.textContent).toBe('The company’s time zone');
    await user.selectOptions(zone, 'Asia/Dubai');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/buildings')?.body).toEqual({ companyId: 'c1', name: 'Tower B', timeZone: 'Asia/Dubai' }));
  });
});

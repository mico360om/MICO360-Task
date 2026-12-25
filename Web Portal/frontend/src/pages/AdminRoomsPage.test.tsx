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

const northwind = apiCompany({ id: 'c3', name: 'Northwind', code: 'NOR' });

// 1.29: a building is in several companies, or all.
const hq: Building = { id: 'b1', companyId: 'c1', companies: ['c1', 'c2'], name: 'HQ', timeZone: null, roomCount: 2 };
const annex: Building = { id: 'b2', companyId: 'c1', companies: 'all', name: 'Annex', timeZone: 'Asia/Dubai', roomCount: 0 };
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
  limitTo: null,
  companies: ['c1', 'c2'],
  archived: false,
  ...over,
});
const r1 = room({ id: 'r1', name: 'Room 1', floor: '2', capacity: 8, equipment: ['Screen', 'Whiteboard'], limitTo: ['c1'], companies: ['c1'] });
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
      if (route === '/companies') return json({ data: [contoso, fabrikam, northwind] });
      if (route === '/admin/buildings' && method === 'GET') return json({ data: buildings });
      if (route === '/admin/rooms' && method === 'GET') return json({ data: u.searchParams.get('archived') === '1' ? rooms : rooms.filter((r) => !r.archived) });
      if (route === '/admin/rooms' && method === 'POST') {
        // As the server answers: who may book it (the building's companies, narrowed by its limit).
        const made = { ...(body as AdminRoom), id: 'r9', archived: false, companies: (body as AdminRoom).limitTo ?? ['c1', 'c2'] };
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
      if (oneRoom && method === 'DELETE') {
        if (rooms.find((x) => x.id === oneRoom[1])?.hasHistory) return json({ error: { code: 'CONFLICT', message: 'This room has booking history. Archive it instead to keep the record.' } }, 409);
        rooms = rooms.filter((x) => x.id !== oneRoom[1]);
        return new Response(null, { status: 204 });
      }
      const oneBuilding = /^\/admin\/buildings\/(\w+)$/.exec(route);
      if (oneBuilding && method === 'PATCH') {
        const b = buildings.find((x) => x.id === oneBuilding[1])!;
        Object.assign(b, body);
        return json({ data: b });
      }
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

/** 1.29: the room window's parts are tabs. */
async function openTab(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, name: string) {
  await user.click(within(dialog).getByRole('tab', { name: new RegExp(`^${name}`) }));
}

const DEFAULTS_1B = {
  openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null,
  whoMayBook: 'everyone', bookerIds: [], bookerRoles: [], needsApproval: false,
  doorBookNow: false, doorCheckIn: false, doorEndEarly: false, doorExtend: false, doorIdentify: 'PIN', checkInGrace: 10, privateAllowed: true,
};

describe('Admin › Rooms (1.28)', () => {
  it('lists each building with its companies, time zone and rooms: floor, seats, equipment, who can book, not-bookable', async () => {
    renderPage();
    const hqCard = await screen.findByRole('region', { name: 'HQ' });
    // 1.29: the building's companies by name, and its time zone with its offset (also when it follows the company).
    // 1.29.1: as chips.
    const chips = within(hqCard).getByRole('list', { name: 'Companies' });
    expect(within(chips).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Contoso', 'Fabrikam']);
    expect(hqCard).toHaveTextContent(/Asia\/Muscat \(GMT\+04:00\), same as the company/);
    const one = within(hqCard).getByRole('listitem', { name: 'Room 1' });
    expect(one).toHaveTextContent('Floor 2');
    expect(one).toHaveTextContent('8 seats');
    // Owner, 4 Dec 2026: the room's facilities as chips with icons (its words as they are).
    expect(within(within(one).getByRole('list', { name: 'Facilities' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TV screen', 'Whiteboard']);
    expect(one).toHaveTextContent('Only Contoso can book');
    expect(within(hqCard).getByRole('listitem', { name: 'Store room' })).toHaveTextContent('Not bookable');
    expect(within(hqCard).getByRole('listitem', { name: 'Store room' })).not.toHaveTextContent('can book');
    const annexCard = screen.getByRole('region', { name: 'Annex' });
    expect(annexCard).toHaveTextContent('No rooms yet');
    expect(within(annexCard).getByText('All companies')).toBeInTheDocument();
    expect(annexCard).toHaveTextContent('Asia/Dubai (GMT+04:00)');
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
    // Owner, 4 Dec 2026: tick facilities from the list; typed words that name one tick it.
    await user.click(within(dialog).getByRole('checkbox', { name: 'Whiteboard' }));
    await user.type(within(dialog).getByLabelText('Add something else'), 'Screen{Enter}Ping-pong table{Enter}');
    await user.clear(within(dialog).getByLabelText('Default length (minutes)'));
    await user.type(within(dialog).getByLabelText('Default length (minutes)'), '45');
    // 1.29: everyone in the building's companies by default; "Only some of them" lists just the building's.
    await openTab(user, dialog, 'Who can book');
    expect(within(dialog).getByRole('radio', { name: 'Everyone in this building’s companies' })).toBeChecked();
    await user.click(within(dialog).getByRole('radio', { name: 'Only some of them' }));
    expect(within(dialog).queryByRole('checkbox', { name: 'Northwind' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Fabrikam' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')).toBeTruthy());
    expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/rooms')!.body).toEqual({
      buildingId: 'b1',
      name: 'Room 3',
      floor: null,
      capacity: 10,
      equipment: ['LCD / TV screen', 'Whiteboard', 'Ping-pong table'],
      colour: null,
      bookable: true,
      defaultLength: 45,
      bufferMinutes: 0,
      limitTo: ['c2'],
      // 1.28 stage 1b: a new room's rules and door settings (no limits, Display only, PIN).
      ...DEFAULTS_1B,
      // 1.29: no seating style picked.
      seatingStyle: null,
      // Door screen templates (Dec 2026): follows the site default.
      doorTemplate: null,
      // Arabic stage G (Dec 2026): the door screens' language, English unless changed.
      doorLanguage: 'en',
      // Door clarity (Dec 2026): “Show who booked” is on unless turned off.
      doorShowOrganizer: true,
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
    await openTab(user, dialog, 'Booking rules');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Only during set hours' }));
    await user.click(within(dialog).getByRole('button', { name: 'Friday' }));
    await user.click(within(dialog).getByRole('button', { name: 'Saturday' }));
    await user.type(within(dialog).getByLabelText('Longest booking (minutes)'), '120');
    await user.type(within(dialog).getByLabelText('Book up to (days ahead)'), '30');
    await openTab(user, dialog, 'Who can book');
    await user.click(within(dialog).getByRole('switch', { name: 'Bookings need a manager’s or administrator’s approval' }));
    await openTab(user, dialog, 'Door screen');
    await user.click(within(dialog).getByRole('switch', { name: 'Check in' }));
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

  it('QA: the Bookable switch has its label beside it, with a gap', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add room' });
    const sw = within(dialog).getByRole('switch', { name: 'People can book this room' });
    expect(sw.parentElement).toContainElement(within(dialog).getByText('Bookable'));
    expect(sw.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'items-center', 'gap-3']));
  });

  it('archives a room (it leaves the list)', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await user.click(within(one).getByRole('button', { name: 'Archive Room 1' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/rooms/r1')?.body).toEqual({ archived: true }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Room 1' })).toBeNull());
  });

  it('owner, 4 Dec 2026: a room with booking history can’t be deleted — the window says why and offers Archive instead', async () => {
    rooms[0]!.hasHistory = true;
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await user.click(within(one).getByRole('button', { name: 'Delete Room 1' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Room 1?' });
    expect(within(dialog).getByText('This room has booking history. Archive it instead to keep the record.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Archive instead' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/rooms/r1')?.body).toEqual({ archived: true }));
    expect(sent.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('owner, 4 Dec 2026: a room with door screens paired to it can’t be deleted — unpair them first', async () => {
    rooms[1]!.pairedScreens = 2;
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Store room' });
    await user.click(within(one).getByRole('button', { name: 'Delete Store room' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Store room?' });
    expect(within(dialog).getByText('This room has door screens paired to it. Unpair them first (Door screens on the room’s card).')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(sent.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('owner, 4 Dec 2026: a room never booked is deleted after a check', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Store room' });
    await user.click(within(one).getByRole('button', { name: 'Delete Store room' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Store room?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent.some((r) => r.method === 'DELETE' && r.path === '/admin/rooms/r2')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Store room' })).toBeNull());
  });

  it('deleting a building that still has rooms shows why it can’t', async () => {
    const user = userEvent.setup();
    renderPage();
    const hqCard = await screen.findByRole('region', { name: 'HQ' });
    await user.click(within(hqCard).getByRole('button', { name: 'Delete building HQ' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Move or remove this building’s rooms first.')).toBeInTheDocument();
  });

  it('adds a building for several companies (1.29): at least one company; the time zone says what it is', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('region', { name: 'HQ' });
    await user.click(screen.getByRole('button', { name: 'Add building' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add building' });
    await user.type(within(dialog).getByLabelText(/Building name/), 'Tower B');
    const companies = within(dialog).getByRole('group', { name: /Companies/ });
    // Nothing ticked: say so.
    for (const box of within(companies).getAllByRole('checkbox')) if ((box as HTMLInputElement).checked) await user.click(box);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Pick at least one company for the building.')).toBeInTheDocument();
    await user.click(within(companies).getByRole('checkbox', { name: 'Contoso' }));
    await user.click(within(companies).getByRole('checkbox', { name: 'Northwind' }));
    // Review: a time zone is picked from the list (a typed "Muscat" would break every page showing its rooms).
    const zone = within(dialog).getByRole('combobox', { name: 'Time zone' }) as HTMLSelectElement;
    expect(zone.options[0]!.textContent).toMatch(/^Same as the company — Asia\/Muscat \(GMT\+04:00\), now \d{1,2}:\d{2} [AP]M$/);
    expect(dialog).toHaveTextContent(/Rooms in this building will show times in Asia\/Muscat \(GMT\+04:00\) — it is \d{1,2}:\d{2} [AP]M there now\./);
    expect([...zone.options].find((o) => o.value === 'Asia/Dubai')!.textContent).toBe('(GMT+04:00) Dubai — Asia/Dubai');
    await user.selectOptions(zone, 'Asia/Dubai');
    expect(dialog).toHaveTextContent(/Rooms in this building will show times in Asia\/Dubai \(GMT\+04:00\) — it is/);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'POST' && r.path === '/admin/buildings')?.body).toEqual({ companies: ['c1', 'c3'], name: 'Tower B', timeZone: 'Asia/Dubai' }));
  });

  it('edits a building’s companies: "All companies" covers every company, also ones added later', async () => {
    const user = userEvent.setup();
    renderPage();
    const hqCard = await screen.findByRole('region', { name: 'HQ' });
    await user.click(within(hqCard).getByRole('button', { name: 'Edit building HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit building' });
    const companies = within(dialog).getByRole('group', { name: /Companies/ });
    expect(within(companies).getByRole('checkbox', { name: 'Contoso' })).toBeChecked();
    expect(within(companies).getByRole('checkbox', { name: 'Fabrikam' })).toBeChecked();
    expect(within(companies).getByRole('checkbox', { name: 'Northwind' })).not.toBeChecked();
    await user.click(within(companies).getByRole('checkbox', { name: /All companies/ }));
    // Every company is covered: the single boxes show ticked and can't be changed.
    expect(within(companies).getByRole('checkbox', { name: 'Northwind' })).toBeChecked();
    expect(within(companies).getByRole('checkbox', { name: 'Northwind' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/buildings/b1')?.body).toEqual({ companies: 'all', name: 'HQ', timeZone: null }));
  });

  it('Edit room: "Only some of them" starts from the room’s limit and offers only the building’s companies', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await user.click(within(one).getByRole('button', { name: 'Edit Room 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit room' });
    await openTab(user, dialog, 'Who can book');
    expect(within(dialog).getByRole('radio', { name: 'Only some of them' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Contoso' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Fabrikam' })).not.toBeChecked();
    expect(within(dialog).queryByRole('checkbox', { name: 'Northwind' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Contoso' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Pick at least one of the building’s companies.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Everyone in this building’s companies' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/rooms/r1')?.body).toMatchObject({ limitTo: null }));
  });
});

describe('Manage rooms layout (1.29.1)', () => {
  const tablet = (id: string, roomId: string, state: string) => ({ id, roomId, roomLabel: '', name: id, state, pairedAt: null, lastSeenAt: null, battery: null, appVersion: null, codeExpiresAt: null });
  beforeEach(() => {
    const base = (globalThis.fetch as unknown as { getMockImplementation: () => (url: string, init?: RequestInit) => Promise<Response> }).getMockImplementation();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (new URL(String(url), 'http://x').pathname === '/api/v1/admin/room-tablets')
          return json({ data: [tablet('t1', 'r1', 'ONLINE'), tablet('t2', 'r1', 'OFFLINE'), tablet('t3', 'r1', 'REVOKED')] });
        return base(url, init);
      }),
    );
  });

  it('totals at the top: buildings, rooms (how many can be booked), door screens (how many online)', async () => {
    renderPage();
    const totals = await screen.findByRole('group', { name: 'Totals' });
    await waitFor(() => expect(totals).toHaveTextContent('2Door screens1 online'));
    expect(totals).toHaveTextContent('2Buildings');
    expect(totals).toHaveTextContent('2Rooms1 can be booked');
  });

  it('each room card says its door screens (turned-off ones left out) and who can book', async () => {
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await waitFor(() => expect(one).toHaveTextContent('2 door screens1 online'));
    expect(await screen.findByRole('listitem', { name: 'Store room' })).toHaveTextContent('No door screen');
    expect(screen.getByRole('listitem', { name: 'Store room' })).toHaveTextContent('Everyone in the building’s companies');
  });

  // Several doors per room (Dec 2026): a room whose screens are not all in touch says so on its card.
  it('a room card warns when some of its screens are offline (“1 of 2 screens offline”)', async () => {
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await waitFor(() => expect(within(one).getByRole('status')).toHaveTextContent('1 of 2 screens offline'));
    expect(screen.getByRole('listitem', { name: 'Store room' })).not.toHaveTextContent('offline');
  });

  it('archived rooms show (muted) with Bring back when asked', async () => {
    rooms[1]!.archived = true;
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('listitem', { name: 'Room 1' });
    expect(screen.queryByRole('listitem', { name: 'Store room' })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived rooms' }));
    const store = await screen.findByRole('listitem', { name: 'Store room' });
    expect(store).toHaveAttribute('data-archived', 'true');
    expect(store.className).toMatch(/opacity-70/);
    await user.click(within(store).getByRole('button', { name: 'Bring back Store room' }));
    await waitFor(() => expect(sent.find((r) => r.method === 'PATCH' && r.path === '/admin/rooms/r2')?.body).toEqual({ archived: false }));
  });

  it('door screens and preview still open for a room', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    await user.click(within(one).getByRole('button', { name: 'Door screens for Room 1' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Room 1');
  });

  // Owner request (4 Dec): a clear "View tablet screen" on every room card (it was a small "Preview").
  it('View tablet screen opens what the room’s tablet shows', async () => {
    const user = userEvent.setup();
    renderPage();
    const one = await screen.findByRole('listitem', { name: 'Room 1' });
    expect(within(one).queryByRole('button', { name: /^Preview$/ })).toBeNull();
    const b = within(one).getByRole('button', { name: 'View tablet screen for Room 1' });
    expect(b).toHaveTextContent('View tablet screen');
    await user.click(b);
    expect(await screen.findByRole('dialog', { name: 'Tablet screen — Room 1' })).toBeTruthy();
  });

  it('a building with no rooms offers “Add a room”, starting in that building', async () => {
    const user = userEvent.setup();
    renderPage();
    const annexCard = await screen.findByRole('region', { name: 'Annex' });
    await user.click(within(annexCard).getByRole('button', { name: 'Add a room to Annex' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add room' });
    expect(within(dialog).getByLabelText(/Building/)).toHaveValue('b2');
  });
});

/** Learn this feature (owner, Dec 2026): which module the page's link asks for. */
const learnAsked = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([u]) => new URL(String(u), 'http://x'))
    .filter((u) => u.pathname.endsWith('/training/learn'));

describe('Learn this feature (owner, Dec 2026)', () => {
  it('asks for the administrators’ module', async () => {
    renderPage();
    await waitFor(() => expect(learnAsked().length).toBeGreaterThan(0));
    expect(learnAsked()[0]!.searchParams.get('module')).toBe('rooms');
    expect(learnAsked()[0]!.searchParams.get('for')).toBe('admins');
  });
});

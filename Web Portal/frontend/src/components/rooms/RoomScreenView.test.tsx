import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DoorBooking, DoorStatus } from '../../api/rooms';
import { useAuthStore } from '../../stores/auth-store';
import { json } from '../../test/company-server';
import { RoomScreenDialog } from './RoomScreenView';
import { RoomScreenPage } from '../../pages/RoomScreenPage';

// Owner request (4 Dec 2026): Manage rooms → "View tablet screen" — exactly what the room's tablet shows now (its
// template, its real day, private bookings hidden), updating by itself on the room's door channel, view only,
// landscape or portrait, full screen, and the same view in a new tab (/admin/rooms/:id/screen).
type Listener = (p?: unknown) => void;
const live = vi.hoisted(() => ({ emitted: [] as Array<[string, unknown]>, listeners: new Map<string, Listener[]>(), connect: null as null | ((isReconnect: boolean) => void), closed: 0 }));
vi.mock('../../lib/authedSocket', async (orig) => ({
  ...(await orig<typeof import('../../lib/authedSocket')>()),
  openAuthedSocket: (opts: { onConnect?: (s: unknown, r: boolean) => void } = {}) => {
    const socket = {
      connected: true,
      on(ev: string, l: Listener) {
        live.listeners.set(ev, [...(live.listeners.get(ev) ?? []), l]);
        return socket;
      },
      emit(ev: string, p: unknown) {
        live.emitted.push([ev, p]);
        return socket;
      },
    };
    live.connect = (r) => opts.onConnect?.(socket, r);
    return { socket, close: () => void live.closed++ };
  },
}));
const hear = (ev: string, p: unknown) => act(() => (live.listeners.get(ev) ?? []).forEach((l) => l(p)));

const b = (over: Partial<DoorBooking>): DoorBooking => ({ id: 'x', title: 'T', organizerName: null, startAt: '', endAt: '', status: 'CONFIRMED', private: false, people: [], company: null, atDoor: false, ...over });
const nowIso = new Date().toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
let reads = 0;
let doorData: DoorStatus;
let acted: Array<{ path: string; body: unknown }>;

beforeEach(() => {
  reads = 0;
  acted = [];
  live.emitted.length = 0;
  live.listeners.clear();
  live.closed = 0;
  const meeting = b({ id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: inMin(-10), endAt: inMin(50), status: 'CHECKED_IN' });
  // What the server sends: a private booking is already "Booked", with no organizer.
  const secret = b({ id: 'b2', title: 'Booked', startAt: inMin(120), endAt: inMin(180), private: true });
  doorData = {
    room: { id: 'r1', name: 'Room 1', label: 'Room 1 · HQ', colour: null, timeZone: 'Asia/Muscat', capacity: 8, seatingStyle: null, floor: null, equipment: [], coverUrl: null, floorPlanUrl: null },
    door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'PIN', checkInGrace: 10 },
    now: nowIso,
    state: 'BUSY',
    current: meeting,
    next: secret,
    today: [meeting, secret],
    bookNow: [],
    bookNowUntil: null,
    checkInId: null,
    extend: [15, 30],
    template: 'agenda',
  };
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = new URL(String(url), 'http://x').pathname.replace(/^\/api\/v1/, '');
      if (route === '/admin/rooms/r1/door-actions') {
        acted.push({ path: route, body: JSON.parse(String(init?.body)) });
        return json({ data: { message: 'Extended until 11:15 AM.', status: doorData } });
      }
      if (route === '/admin/rooms/r1/door') {
        reads++;
        return json({ data: doorData });
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function wrap(ui: React.ReactNode, at = '/admin/rooms') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const screenEl = () => document.querySelector('[data-door-template]') as HTMLElement | null;

describe('Manage rooms → View tablet screen', () => {
  it('shows the room’s template with its real day, private hidden; the buttons work (owner, 5 Dec 2026)', async () => {
    wrap(<RoomScreenDialog roomId="r1" roomName="Room 1" onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: 'Tablet screen — Room 1' });
    await waitFor(() => expect(screenEl()?.dataset.doorTemplate).toBe('agenda'));
    expect(dialog).toHaveTextContent('Template: Agenda');
    expect(screenEl()!.textContent).toContain('Site review');
    expect(screenEl()!.textContent).toContain('Booked');
    const end = screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement;
    expect(end.disabled).toBe(false);
    expect(screen.queryByText('View only — the buttons work on the room’s door screens.')).toBeNull();
    expect(dialog).toHaveTextContent('The buttons work: they change the real room, as you.');
    expect(screen.getByRole('link', { name: /Open in new tab/ })).toHaveAttribute('href', '/admin/rooms/r1/screen');
    expect(screen.getByRole('link', { name: /Open in new tab/ })).toHaveAttribute('target', '_blank');
    // Seen 5 Dec: a hidden frame scrolled when a button inside took focus — the frame clips and can't scroll.
    const frame = document.querySelector('[data-screen-frame]') as HTMLElement;
    expect(frame.className).toContain('overflow-clip');
    expect(frame.className).not.toContain('overflow-hidden');
  });

  it('updates by itself: listens on the room’s door channel and reads it again when it changes', async () => {
    wrap(<RoomScreenDialog roomId="r1" roomName="Room 1" onClose={() => {}} />);
    await waitFor(() => expect(screenEl()?.textContent).toContain('Site review'));
    act(() => live.connect!(false));
    expect(live.emitted).toContainEqual(['door:watch', { roomId: 'r1' }]);
    const before = reads;
    doorData = { ...doorData, state: 'FREE', current: null, today: [doorData.today[1]!], extend: [], bookNow: [15, 30] };
    await hear('door:changed', { roomId: 'other-room' });
    expect(reads).toBe(before);
    await hear('door:changed', { roomId: 'r1' });
    await waitFor(() => expect(screenEl()?.dataset.doorState).toBe('FREE'));
    expect(screenEl()!.textContent).not.toContain('Site review');
  });

  it('landscape or portrait, and full screen', async () => {
    const user = userEvent.setup();
    wrap(<RoomScreenDialog roomId="r1" roomName="Room 1" onClose={() => {}} />);
    await waitFor(() => expect(screenEl()?.dataset.doorOrientation).toBe('landscape'));
    await user.click(screen.getByRole('button', { name: 'Portrait' }));
    await waitFor(() => expect(screenEl()?.dataset.doorOrientation).toBe('portrait'));
    await user.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(document.querySelector('[data-room-screen-stage][data-full-screen="true"] [data-door-template]')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(document.querySelector('[data-full-screen="true"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
  });

  it('the new-tab page: the same view, from the address', async () => {
    wrap(
      <Routes>
        <Route path="/admin/rooms/:id/screen" element={<RoomScreenPage />} />
      </Routes>,
      '/admin/rooms/r1/screen',
    );
    await waitFor(() => expect(screenEl()?.dataset.doorTemplate).toBe('agenda'));
    expect(screen.getByRole('heading', { name: 'Tablet screen — Room 1' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('link', { name: /Open in new tab/ })).toBeNull();
    expect(reads).toBeGreaterThan(0);
  });
});

// Owner, 5 Dec 2026: View tablet screen's buttons work — as the signed-in administrator (no name or PIN); End now
// asks first.
describe('View tablet screen: the buttons work', () => {
  it('Extend goes straight to the room as me — no "Who are you?" or PIN — and says what happened', async () => {
    wrap(<RoomScreenDialog roomId="r1" roomName="Room 1" onClose={() => {}} />);
    await waitFor(() => expect(screenEl()?.textContent).toContain('Site review'));
    const before = reads;
    await userEvent.click(screen.getByRole('button', { name: 'Extend +15' }));
    await waitFor(() => expect(acted).toEqual([{ path: '/admin/rooms/r1/door-actions', body: { action: 'EXTEND', minutes: 15 } }]));
    expect(screen.queryByText('Who are you?')).toBeNull();
    expect(await screen.findByText('Extended until 11:15 AM.')).toBeTruthy();
    await waitFor(() => expect(reads).toBeGreaterThan(before));
  });

  it('End now asks first; Keep it does nothing', async () => {
    wrap(<RoomScreenDialog roomId="r1" roomName="Room 1" onClose={() => {}} />);
    await waitFor(() => expect(screenEl()?.textContent).toContain('Site review'));
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    const ask = await screen.findByRole('alertdialog', { name: 'End “Site review” now?' });
    expect(ask).toHaveTextContent('The room is freed at once');
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(acted).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, end it now' }));
    await waitFor(() => expect(acted).toEqual([{ path: '/admin/rooms/r1/door-actions', body: { action: 'END_EARLY', minutes: null } }]));
  });
});

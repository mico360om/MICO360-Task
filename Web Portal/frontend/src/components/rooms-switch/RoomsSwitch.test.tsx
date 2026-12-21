import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomsSwitchSettings } from './RoomsSwitchSettings';
import { RoomsGate } from './RoomsGate';
import { Sidebar } from '../Sidebar';
import { useAuthStore } from '../../stores/auth-store';

// Owner, Dec 2026: System Settings → "Meeting rooms: On/Off". Off: Rooms is hidden for everyone (administrators too)
// and its addresses show a plain "Meeting rooms are turned off" page. Nothing is deleted.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let stored: Record<string, unknown>;
let configOn: boolean | undefined;
let puts: Array<{ url: string; body: unknown }>;

beforeEach(() => {
  stored = {};
  configOn = true;
  puts = [];
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url).replace(/^.*\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      if (u === '/config') return json({ data: { timeZone: 'Asia/Muscat', productName: 'MICO360 Tasks', companyName: 'MICO360', serverTime: new Date().toISOString(), ...(configOn === undefined ? {} : { roomsEnabled: configOn }) } });
      if (u === '/system-settings' && method === 'GET') return json({ data: Object.entries(stored).map(([key, value]) => ({ key, value })) });
      if (u.startsWith('/system-settings/') && method === 'PUT') {
        const key = u.slice('/system-settings/'.length);
        const body = JSON.parse(String(init!.body)) as { value: unknown };
        puts.push({ url: u, body });
        stored[key] = body.value;
        configOn = body.value as boolean;
        return json({ data: { key, value: body.value } });
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function wrap(ui: React.ReactNode, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('System Settings → Meeting rooms', () => {
  it('is on until an administrator turns it off, with a plain explanation', async () => {
    wrap(<RoomsSwitchSettings />);
    const toggle = await screen.findByRole('switch', { name: 'Meeting rooms' });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByText('When off, Rooms is hidden for everyone and door screens show that rooms are not in use. Nothing is deleted.')).toBeInTheDocument();
  });

  it('turning it off asks first; "Keep it on" changes nothing', async () => {
    wrap(<RoomsSwitchSettings />);
    const toggle = await screen.findByRole('switch', { name: 'Meeting rooms' });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    await userEvent.click(toggle);
    const ask = await screen.findByRole('alertdialog', { name: 'Turn off meeting rooms?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep it on' }));
    expect(puts).toEqual([]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('confirmed: saved as off; turning it on again needs no question', async () => {
    wrap(<RoomsSwitchSettings />);
    const toggle = await screen.findByRole('switch', { name: 'Meeting rooms' });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    await userEvent.click(toggle);
    const ask = await screen.findByRole('alertdialog', { name: 'Turn off meeting rooms?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(puts).toEqual([{ url: '/system-settings/rooms.enabled', body: { value: false } }]));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Meeting rooms' })).toHaveAttribute('aria-checked', 'false'));
    await userEvent.click(screen.getByRole('switch', { name: 'Meeting rooms' }));
    await waitFor(() => expect(puts.at(-1)).toEqual({ url: '/system-settings/rooms.enabled', body: { value: true } }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Rooms addresses while rooms are off', () => {
  it('off: a plain page instead of the rooms page (nothing of it is shown)', async () => {
    configOn = false;
    wrap(
      <Routes>
        <Route path="/rooms" element={<RoomsGate><p>The rooms page</p></RoomsGate>} />
      </Routes>,
      '/rooms',
    );
    expect(await screen.findByRole('heading', { name: 'Meeting rooms are turned off' })).toBeInTheDocument();
    expect(screen.queryByText('The rooms page')).toBeNull();
  });

  it('on (or not said, an older server): the page itself', async () => {
    configOn = undefined;
    wrap(
      <Routes>
        <Route path="/rooms" element={<RoomsGate><p>The rooms page</p></RoomsGate>} />
      </Routes>,
      '/rooms',
    );
    expect(await screen.findByText('The rooms page')).toBeInTheDocument();
  });
});

describe('the menu while rooms are off', () => {
  it('Rooms, Manage rooms and Room approvals are hidden — for administrators too', () => {
    wrap(<Sidebar isAdmin canLead roomsEnabled={false} />, '/dashboard');
    for (const name of ['Rooms', 'Manage rooms', 'Room approvals']) expect(screen.queryByRole('link', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Meeting rooms' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Meetings' }).length).toBeGreaterThan(0);
  });

  it('on: they are there', () => {
    wrap(<Sidebar isAdmin canLead />, '/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Meeting rooms' }));
    for (const name of ['Rooms', 'Manage rooms', 'Room approvals']) expect(screen.getAllByRole('link', { name }).length).toBeGreaterThan(0);
  });
});

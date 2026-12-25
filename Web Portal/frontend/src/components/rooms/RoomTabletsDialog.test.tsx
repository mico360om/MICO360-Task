import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomTabletsDialog } from './RoomTabletsDialog';
import { useAuthStore } from '../../stores/auth-store';
import type { AdminRoom, TabletRow } from '../../api/rooms';
import { json } from '../../test/company-server';

// Several doors per room (owner, Dec 2026: "One meeting room can have multiple doors, so multiple screens can be
// installed"): Door screens for one room — rename a screen, Turn off asks first, turned-off screens hidden by default.

const room = { id: 'r1', name: 'Big Hall' } as AdminRoom;
const row = (id: string, name: string, state: TabletRow['state'], over: Partial<TabletRow> = {}): TabletRow => ({
  id, roomId: 'r1', roomLabel: 'Big Hall · HQ', name, state, pairedAt: '2027-01-12T05:00:00Z', lastSeenAt: '2027-01-12T06:00:00Z', battery: 80, appVersion: '1.2.0', codeExpiresAt: null, ...over,
});

let tablets: TabletRow[];
let sent: Array<{ method: string; path: string; body: unknown }>;

beforeEach(() => {
  sent = [];
  tablets = [row('t1', 'North door', 'ONLINE'), row('t2', 'South door', 'OFFLINE'), row('t3', 'Old lobby tablet', 'REVOKED')];
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(String(url), 'http://x');
      const route = u.pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
      sent.push({ method, path: route, body });
      if (route === '/admin/room-tablets' && method === 'GET') return json({ data: tablets });
      const one = /^\/admin\/room-tablets\/(\w+)$/.exec(route);
      if (one && method === 'PATCH') {
        const name = (body as { name: string }).name;
        if (name.toLowerCase() === 'north door') return json({ error: { code: 'SCREEN_NAME_TAKEN', message: 'This room already has a door screen called “North door”. Give this one another name.' } }, 409);
        const t = tablets.find((x) => x.id === one[1])!;
        t.name = name;
        return json({ data: t });
      }
      if (one && method === 'DELETE') {
        tablets.find((x) => x.id === one[1])!.state = 'REVOKED';
        return new Response(null, { status: 204 });
      }
      return json({ data: null });
    }),
  );
});

function renderDialog() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RoomTabletsDialog room={room} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

describe('Door screens for a room with several doors', () => {
  it('lists each screen with its state; turned-off screens are hidden until asked for', async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(await screen.findByRole('listitem', { name: 'North door' })).toHaveTextContent('Online');
    expect(screen.getByRole('listitem', { name: 'South door' })).toHaveTextContent('Offline');
    expect(screen.queryByRole('listitem', { name: 'Old lobby tablet' })).toBeNull();
    const hide = screen.getByRole('checkbox', { name: 'Hide turned-off screens (1)' });
    expect(hide).toBeChecked();
    await user.click(hide);
    expect(screen.getByRole('listitem', { name: 'Old lobby tablet' })).toHaveTextContent('Turned off');
  });

  it('rename a screen: the new name is saved; a name already used in the room is explained', async () => {
    const user = userEvent.setup();
    renderDialog();
    const south = await screen.findByRole('listitem', { name: 'South door' });
    await user.click(within(south).getByRole('button', { name: 'Rename South door' }));
    const field = within(south).getByRole('textbox', { name: 'New name for South door' });
    await user.clear(field);
    await user.type(field, 'North Door');
    await user.click(within(south).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This room already has a door screen called “North door”. Give this one another name.');
    await user.clear(field);
    await user.type(field, 'Garden door{Enter}');
    await waitFor(() => expect(sent).toContainEqual({ method: 'PATCH', path: '/admin/room-tablets/t2', body: { name: 'Garden door' } }));
    expect(await screen.findByRole('listitem', { name: 'Garden door' })).toBeInTheDocument();
  });

  it('Turn off asks first; Keep it changes nothing', async () => {
    const user = userEvent.setup();
    renderDialog();
    const north = await screen.findByRole('listitem', { name: 'North door' });
    await user.click(within(north).getByRole('button', { name: 'Turn off North door' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Turn off North door?' });
    expect(ask).toHaveTextContent('It stops showing Big Hall at once');
    await user.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(sent.some((r) => r.method === 'DELETE')).toBe(false);
    await user.click(within(north).getByRole('button', { name: 'Turn off North door' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Turn off North door?' })).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(sent).toContainEqual({ method: 'DELETE', path: '/admin/room-tablets/t1', body: undefined }));
  });

  it('says how to unpair: the Room Display app’s top-left corner; a browser screen is turned off here', async () => {
    renderDialog();
    await screen.findByRole('listitem', { name: 'North door' });
    expect(screen.getByText(/hold the top-left corner for 3 seconds/)).toBeInTheDocument();
    expect(screen.queryByText(/hold the room’s name/)).toBeNull();
    expect(screen.getByText(/Each door’s screen needs its own name/)).toBeInTheDocument();
  });
});

// Room Display 1.3.0 (16 Dec 2026, owner: "make sure the new .apk is ready for the meeting rooms"): the door tablet
// app is offered from the site's own /downloads, only when the site has the file (so never a "not found" link).
describe('Door screens: the Room Display app download', () => {
  const withConfig = (roomDisplayApp: unknown) => {
    const base = vi.mocked(fetch);
    const inner = base.getMockImplementation()!;
    base.mockImplementation(async (url, init) => {
      if (new URL(String(url), 'http://x').pathname === '/api/v1/config') return json({ data: { timeZone: 'Asia/Muscat', productName: 'P', companyName: 'C', serverTime: '2027-01-12T06:00:00Z', roomDisplayApp } });
      return inner(url, init);
    });
  };

  it('links to the hosted file with its version when the site has it', async () => {
    withConfig({ url: '/downloads/MICO360-Room-Display.apk', version: '1.3.0' });
    renderDialog();
    const link = await screen.findByRole('link', { name: 'Download the Room Display app 1.3.0' });
    expect(link).toHaveAttribute('href', '/downloads/MICO360-Room-Display.apk');
    expect(link).toHaveAttribute('download');
  });

  it('shows no link when the site has no file (or the server is older)', async () => {
    withConfig(null);
    renderDialog();
    await screen.findByRole('listitem', { name: 'North door' });
    expect(screen.queryByRole('link', { name: /Room Display app/ })).toBeNull();
  });

  it('never links anywhere but the site’s own downloads', async () => {
    withConfig({ url: 'https://elsewhere.example/app.apk', version: '9.9.9' });
    renderDialog();
    await screen.findByRole('listitem', { name: 'North door' });
    expect(screen.queryByRole('link', { name: /Room Display app/ })).toBeNull();
  });
});

describe('A screen waiting to be paired (video findings, Dec 2026)', () => {
  afterEach(() => vi.useRealTimers());
  const reads = () => sent.filter((c) => c.method === 'GET' && c.path === '/admin/room-tablets').length;

  it('shows Online by itself soon after the tablet pairs, then stops asking so often', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    tablets = [row('t1', 'North door', 'WAITING')];
    const view = renderDialog();
    expect(await screen.findByRole('listitem', { name: 'North door' })).toHaveTextContent('Waiting to be paired');
    tablets = [row('t1', 'North door', 'ONLINE')];
    await vi.advanceTimersByTimeAsync(5_500);
    await waitFor(() => expect(screen.getByRole('listitem', { name: 'North door' })).toHaveTextContent('Online'));
    const paired = reads();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reads()).toBe(paired);
    view.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(paired);
  });
});

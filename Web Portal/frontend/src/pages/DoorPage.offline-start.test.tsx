import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

// Owner, 5 Dec 2026 (option A): a door screen that starts with no network shows its own template with the last
// schedule it had, "Offline · last synced <time>" and its buttons off — and goes live by itself when the network is
// back. Its saved copy goes when the screen is unpaired or rooms are switched off.
const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (ev: string, fn: (...a: unknown[]) => void) => void handlers.set(ev, fn),
    close: () => undefined,
  }),
}));
import { DoorPage, DOOR_TOKEN_KEY } from './DoorPage';
import { DOOR_SAVED_KEY, saveDoorStatus } from '../components/rooms/door/door-saved';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Mode = 'down' | 'up' | 'unpaired' | 'roomsOff';
let mode: Mode = 'down';
const live = sampleDoorStatus('FREE');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(FIXED_NOW);
  syncedAt = Date.now() - 20 * 60_000;
  handlers.clear();
  mode = 'down';
  localStorage.setItem(DOOR_TOKEN_KEY, 'tok-123');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (mode === 'down') throw new TypeError('Failed to fetch');
      if (mode === 'unpaired') return json({ error: { code: 'DOOR_UNPAIRED', message: 'This screen was turned off.' } }, 401);
      if (mode === 'roomsOff') return json({ error: { code: 'ROOMS_OFF', message: 'Meeting rooms are turned off.' } }, 404);
      return String(url).endsWith('/door/status') ? json({ data: live }) : json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

// 12 Dec 2026: the clock is fixed (midday in Muscat and in UTC) so the test gives the same answer at any hour.
const FIXED_NOW = new Date('2026-12-10T08:00:00Z');
let syncedAt = 0;
const saveBusy = () => saveDoorStatus('tok-123', sampleDoorStatus('BUSY'), syncedAt);

describe('a door screen that starts with no network', () => {
  it('shows the last schedule in its template, with "Offline · last synced" and the buttons off', async () => {
    saveBusy();
    const { container } = render(<DoorPage />);
    expect((await screen.findAllByText('Quarterly project review')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/^Offline · last synced \d{1,2}:\d{2} [AP]M$/)).length).toBeGreaterThan(0);
    expect(container.querySelector('[data-door-online="no"]')).not.toBeNull();
    for (const b of screen.queryAllByRole('button', { name: /Extend|End now|Book/ })) expect(b).toBeDisabled();
    expect(screen.queryByText('Reconnecting…')).toBeNull();
  });

  it('nothing saved: "Reconnecting…" as before', async () => {
    render(<DoorPage />);
    expect(await screen.findByText('Reconnecting…')).toBeInTheDocument();
  });

  it('another screen’s saved schedule is never shown', async () => {
    saveDoorStatus('tok-other', sampleDoorStatus('BUSY'), syncedAt);
    render(<DoorPage />);
    expect(await screen.findByText('Reconnecting…')).toBeInTheDocument();
    expect(screen.queryByText('Quarterly project review')).toBeNull();
  });

  it('the network comes back: live data, the offline words go, the copy is refreshed', async () => {
    saveBusy();
    const { container } = render(<DoorPage />);
    await screen.findAllByText('Quarterly project review');
    mode = 'up';
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => handlers.get('connect')?.());
    await waitFor(() => expect(screen.queryAllByText('Quarterly project review')).toHaveLength(0));
    await waitFor(() => expect(container.querySelector('[data-door-online="yes"]')).not.toBeNull());
    expect(screen.queryByText(/Offline · last synced/)).toBeNull();
    const kept = JSON.parse(localStorage.getItem(DOOR_SAVED_KEY)!) as { savedAt: number; status: { state: string } };
    expect(kept.savedAt).toBeGreaterThan(syncedAt);
    expect(kept.status.state).toBe('FREE');
  });

  it('turned off on the website: back to pairing, and the saved schedule is gone', async () => {
    saveBusy();
    mode = 'unpaired';
    render(<DoorPage />);
    expect(await screen.findByRole('button', { name: 'Pair this screen' })).toBeInTheDocument();
    expect(localStorage.getItem(DOOR_SAVED_KEY)).toBeNull();
  });

  it('rooms switched off: "not in use", and the saved schedule is gone', async () => {
    saveBusy();
    mode = 'roomsOff';
    render(<DoorPage />);
    expect(await screen.findByRole('heading', { name: 'Meeting rooms are not in use right now' })).toBeInTheDocument();
    expect(localStorage.getItem(DOOR_SAVED_KEY)).toBeNull();
  });
});

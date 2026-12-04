import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

// Owner, Dec 2026: meeting rooms turned off (System Settings) — a paired door screen shows a calm "not in use"
// screen, stays paired, and comes back by itself when rooms are turned on again.
const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (ev: string, fn: (...a: unknown[]) => void) => void handlers.set(ev, fn),
    close: () => undefined,
  }),
}));
import { DoorPage, DOOR_TOKEN_KEY } from './DoorPage';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let statusCalls = 0;
let roomsOff = true;

beforeEach(() => {
  handlers.clear();
  statusCalls = 0;
  roomsOff = true;
  localStorage.setItem(DOOR_TOKEN_KEY, 'tok-123');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/door/status')) {
        statusCalls++;
        return roomsOff ? json({ error: { code: 'ROOMS_OFF', message: 'Meeting rooms are turned off.' } }, 404) : json({ error: { code: 'ERROR', message: 'x' } }, 500);
      }
      if (roomsOff) return json({ error: { code: 'ROOMS_OFF', message: 'Meeting rooms are turned off.' } }, 404);
      return json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a door screen while meeting rooms are off', () => {
  it('shows that rooms are not in use, with the logo, and stays paired', async () => {
    render(<DoorPage />);
    expect(await screen.findByRole('heading', { name: 'Meeting rooms are not in use right now' })).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /MICO360/ }).length).toBeGreaterThan(0);
    expect(localStorage.getItem(DOOR_TOKEN_KEY)).toBe('tok-123');
    expect(screen.queryByRole('button', { name: 'Pair this screen' })).toBeNull();
  });

  it('asks again when the server says the settings changed (rooms on again: the room comes back)', async () => {
    render(<DoorPage />);
    await screen.findByRole('heading', { name: 'Meeting rooms are not in use right now' });
    const before = statusCalls;
    roomsOff = false;
    await act(async () => handlers.get('config:changed')?.({ roomsEnabled: true }));
    await waitFor(() => expect(statusCalls).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Meeting rooms are not in use right now' })).toBeNull());
    expect(localStorage.getItem(DOOR_TOKEN_KEY)).toBe('tok-123');
  });
});

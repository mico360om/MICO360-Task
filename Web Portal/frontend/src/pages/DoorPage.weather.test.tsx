import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';

// Weather (owner, 16 Dec 2026): a paired door screen reads its weather from the server (/door/weather, its own token)
// — never Open-Meteo, never the tablet's location; off or failed: no weather and the screen carries on.
const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (ev: string, fn: (...a: unknown[]) => void) => void handlers.set(ev, fn),
    close: () => undefined,
  }),
}));
import { DoorPage, DOOR_TOKEN_KEY } from './DoorPage';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const READING = { place: 'Muscat, Oman', temperature: 30.6, code: 0, isDay: true, high: 33, low: 24, observedAt: '2026-12-16T08:00:00.000Z', stale: false };
let answer: () => Response;
const calls: Array<{ url: string; token: string | null }> = [];

beforeEach(() => {
  handlers.clear();
  calls.length = 0;
  answer = () => json({ data: { enabled: true, weather: READING } });
  localStorage.setItem(DOOR_TOKEN_KEY, 'tok-123');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, token: new Headers(init?.headers).get('x-door-token') });
      if (u.endsWith('/door/status')) return json({ data: sampleDoorStatus('FREE') });
      if (u.endsWith('/door/weather')) return answer();
      return json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the weather on a paired door screen', () => {
  it('is read from the server with the door’s token and shown', async () => {
    const { container } = render(<DoorPage />);
    await waitFor(() => expect(container.querySelector('[data-door-weather]')).not.toBeNull());
    expect(container.querySelector('[data-door-weather]')!.textContent).toContain('31°');
    const asked = calls.filter((c) => c.url.endsWith('/door/weather'));
    expect(asked.length).toBe(1);
    expect(asked[0]!.token).toBe('tok-123');
    expect(calls.some((c) => c.url.includes('open-meteo'))).toBe(false);
  });

  it('switched off (the site or this design): nothing shown', async () => {
    answer = () => json({ data: { enabled: false, weather: null } });
    const { container } = render(<DoorPage />);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/door/weather'))).toBe(true));
    await waitFor(() => expect(container.querySelector('[data-door-template]')).not.toBeNull());
    expect(container.querySelector('[data-door-weather]')).toBeNull();
  });

  it('a failed read leaves the screen working, without weather', async () => {
    answer = () => json({ error: { code: 'ERROR', message: 'x' } }, 500);
    const { container } = render(<DoorPage />);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/door/weather'))).toBe(true));
    await waitFor(() => expect(container.querySelector('[data-door-template]')).not.toBeNull());
    expect(container.querySelector('[data-door-weather]')).toBeNull();
  });

  it('asks again soon after the room changes (a design switched off)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { container } = render(<DoorPage />);
      await waitFor(() => expect(container.querySelector('[data-door-weather]')).not.toBeNull());
      answer = () => json({ data: { enabled: false, weather: null } });
      await act(async () => handlers.get('door:changed')?.());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(16_000);
      });
      await waitFor(() => expect(container.querySelector('[data-door-weather]')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});

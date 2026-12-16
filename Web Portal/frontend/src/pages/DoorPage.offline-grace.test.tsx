import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

// Door clarity follow-up (16 Dec 2026): the first second or so after a door page loads — before its live connection
// is up — read as offline (striped "Last known" tag, the buttons' reasons). The offline look now waits until the
// connection has really been down a short while (DOOR_OFFLINE_GRACE_MS) after the load or a drop — except when the
// browser says it is offline, or the screen started from its saved copy because the network is truly down.
const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (ev: string, fn: (...a: unknown[]) => void) => void handlers.set(ev, fn),
    close: () => undefined,
  }),
}));
import { DoorPage, DOOR_TOKEN_KEY, DOOR_OFFLINE_GRACE_MS } from './DoorPage';
import { saveDoorStatus } from '../components/rooms/door/door-saved';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let mode: 'up' | 'down' | 'slow' = 'up';
let release: () => void = () => undefined;
const FIXED_NOW = new Date('2026-12-10T08:00:00Z');

const setBrowserOnline = (on: boolean) => Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(FIXED_NOW);
  handlers.clear();
  mode = 'up';
  setBrowserOnline(true);
  localStorage.setItem(DOOR_TOKEN_KEY, 'tok-123');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (mode === 'down') throw new TypeError('Failed to fetch');
      if (mode === 'slow' && String(url).endsWith('/door/status')) await new Promise<void>((r) => (release = r));
      return String(url).endsWith('/door/status') ? json({ data: sampleDoorStatus('BUSY') }) : json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  setBrowserOnline(true);
});

const flush = () => act(async () => {
  await vi.advanceTimersByTimeAsync(0);
});
const wait = (ms: number) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
});
const stale = () => document.querySelector('[data-door-stale]');
const note = () => document.querySelector('[data-door-actions-note]');
const word = () => document.querySelector('[role="status"][data-door-word]')?.getAttribute('data-door-word');
const endNow = () => screen.getByRole('button', { name: 'End now' });

describe('the door screen waits a moment before it looks offline', () => {
  it('a normal load: no “Last known” tag or button reasons while the live connection comes up', async () => {
    render(<DoorPage />);
    await flush();
    expect(word()).toBe('live');
    expect(stale()).toBeNull();
    expect(note()).toBeNull();
    expect(endNow()).toBeEnabled();
    await wait(1500);
    await act(async () => handlers.get('connect')?.());
    await flush();
    expect(word()).toBe('live');
    expect(stale()).toBeNull();
  });

  it('the connection never comes up: offline after the grace, not before', async () => {
    expect(DOOR_OFFLINE_GRACE_MS).toBeGreaterThanOrEqual(3000);
    expect(DOOR_OFFLINE_GRACE_MS).toBeLessThanOrEqual(10_000);
    render(<DoorPage />);
    await flush();
    await wait(DOOR_OFFLINE_GRACE_MS - 200);
    expect(stale()).toBeNull();
    await wait(400);
    expect(stale()).not.toBeNull();
    expect(word()).toBe('stale');
    expect(note()).not.toBeNull();
    expect(endNow()).toBeDisabled();
  });

  it('a drop after it was live: offline only once it has been down for the grace; back sooner, never shown', async () => {
    render(<DoorPage />);
    await flush();
    await act(async () => handlers.get('connect')?.());
    await flush();
    await act(async () => handlers.get('disconnect')?.());
    await wait(DOOR_OFFLINE_GRACE_MS - 1000);
    expect(stale()).toBeNull();
    await act(async () => handlers.get('connect')?.());
    await wait(DOOR_OFFLINE_GRACE_MS * 2);
    expect(stale()).toBeNull();
    await act(async () => handlers.get('disconnect')?.());
    await wait(DOOR_OFFLINE_GRACE_MS + 200);
    expect(stale()).not.toBeNull();
    expect(endNow()).toBeDisabled();
    await act(async () => handlers.get('connect')?.());
    await flush();
    expect(stale()).toBeNull();
    expect(word()).toBe('live');
  });

  it('the browser says it is offline: shown at once', async () => {
    render(<DoorPage />);
    await flush();
    await act(async () => handlers.get('connect')?.());
    await flush();
    setBrowserOnline(false);
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(stale()).not.toBeNull();
    expect(endNow()).toBeDisabled();
  });

  it('started offline (the saved copy, the network truly down): shown at once', async () => {
    saveDoorStatus('tok-123', sampleDoorStatus('BUSY'), FIXED_NOW.getTime() - 20 * 60_000);
    mode = 'down';
    render(<DoorPage />);
    await flush();
    expect(stale()).not.toBeNull();
    expect(word()).toBe('stale');
    expect(endNow()).toBeDisabled();
  });

  it('started from the saved copy with the network fine but its answer still on the way: no offline look', async () => {
    saveDoorStatus('tok-123', sampleDoorStatus('BUSY'), FIXED_NOW.getTime() - 60_000);
    mode = 'slow';
    render(<DoorPage />);
    await flush();
    await wait(1000);
    expect(stale()).toBeNull();
    expect(word()).toBe('live');
    release();
    await flush();
    await act(async () => handlers.get('connect')?.());
    await flush();
    expect(stale()).toBeNull();
  });
});

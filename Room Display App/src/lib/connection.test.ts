import { describe, expect, it } from 'vitest';
import { INITIAL_LINK, banner, isOnline, linkReducer, retryDelay } from './connection';

describe('the door’s link to the server', () => {
  it('starts offline until the first status arrives and the live channel is up', () => {
    expect(isOnline(INITIAL_LINK)).toBe(false);
    expect(banner(INITIAL_LINK)).toBe('Connecting…');
    let s = linkReducer(INITIAL_LINK, { type: 'fetchOk', at: 1 });
    expect(isOnline(s)).toBe(false); // the live channel is still down
    s = linkReducer(s, { type: 'socket', up: true });
    expect(isOnline(s)).toBe(true);
    expect(banner(s)).toBeNull();
  });
  it('a failed request, a dropped channel or no network: Reconnecting, the last day kept', () => {
    const up = [{ type: 'fetchOk', at: 1 } as const, { type: 'socket', up: true } as const].reduce(linkReducer, INITIAL_LINK);
    for (const ev of [{ type: 'fetchFail' } as const, { type: 'socket', up: false } as const, { type: 'network', up: false } as const]) {
      const s = linkReducer(up, ev);
      expect(isOnline(s)).toBe(false);
      expect(banner(s)).toBe('Reconnecting…');
      expect(s.lastOkAt).toBe(1);
    }
  });
  it('back after a good request', () => {
    let s = [{ type: 'fetchOk', at: 1 } as const, { type: 'socket', up: true } as const, { type: 'fetchFail' } as const, { type: 'fetchFail' } as const].reduce(linkReducer, INITIAL_LINK);
    expect(s.failures).toBe(2);
    s = linkReducer(s, { type: 'fetchOk', at: 9 });
    expect(s.failures).toBe(0);
    expect(isOnline(s)).toBe(true);
  });
  it('the network coming back alone isn’t enough: the next good request decides', () => {
    let s = [{ type: 'fetchOk', at: 1 } as const, { type: 'socket', up: true } as const, { type: 'network', up: false } as const, { type: 'fetchFail' } as const].reduce(linkReducer, INITIAL_LINK);
    s = linkReducer(s, { type: 'network', up: true });
    expect(isOnline(s)).toBe(false);
  });
  it('retries sooner at first, then every 30 seconds at most', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([30_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });
});

import { describe, it, expect } from 'vitest';
import { offlineContextOf } from './offline-context';
import { signSyncToken } from './sync-token';

const SECRET = 'secret';
const NOW = new Date('2026-12-08T10:00:00Z');
const SYNC = new Date('2026-12-07T08:00:00Z');
const req = (headers: Record<string, string>, userId = 'u1') => ({ headers, user: { id: userId } });
const offline = (madeAt: string, over: Record<string, string> = {}, userId = 'u1') =>
  req({ 'x-offline-change': '1', 'x-made-at': madeAt, 'x-sync-token': signSyncToken('u1', SYNC, SECRET), ...over }, userId);

describe('offlineContextOf', () => {
  it('online request → now, null', () => {
    const c = offlineContextOf(req({}), SECRET, NOW);
    expect(c).toEqual({ offline: false, madeAt: NOW, sentAt: null, clientId: undefined });
  });
  it('valid madeAt kept and sentAt set', () => {
    const c = offlineContextOf(offline('2026-12-07T21:30:00Z'), SECRET, NOW);
    expect(c.offline).toBe(true);
    expect(c.madeAt.toISOString()).toBe('2026-12-07T21:30:00.000Z');
    expect(c.sentAt).toEqual(NOW);
  });
  it('madeAt in the future uses arrival time', () => {
    const c = offlineContextOf(offline('2026-12-08T10:03:00Z'), SECRET, NOW);
    expect(c.madeAt).toEqual(NOW);
    expect(c.sentAt).toBeNull();
  });
  it('allows two minutes of clock difference', () => {
    expect(offlineContextOf(offline('2026-12-08T10:01:59Z'), SECRET, NOW).sentAt).toEqual(NOW);
  });
  it('madeAt before token time uses arrival time', () => {
    const c = offlineContextOf(offline('2026-12-07T07:59:00Z'), SECRET, NOW);
    expect(c.madeAt).toEqual(NOW);
    expect(c.sentAt).toBeNull();
  });
  it('token of another user rejected', () => {
    const c = offlineContextOf(offline('2026-12-07T21:30:00Z', {}, 'u2'), SECRET, NOW);
    expect(c.madeAt).toEqual(NOW);
    expect(c.sentAt).toBeNull();
  });
  it('no token, bad date → arrival time', () => {
    expect(offlineContextOf(offline('2026-12-07T21:30:00Z', { 'x-sync-token': '' }), SECRET, NOW).sentAt).toBeNull();
    expect(offlineContextOf(offline('yesterday'), SECRET, NOW).madeAt).toEqual(NOW);
  });
  it('exposes the client id', () => {
    expect(offlineContextOf(req({ 'x-client-id': 'c-1' }), SECRET, NOW).clientId).toBe('c-1');
  });
});

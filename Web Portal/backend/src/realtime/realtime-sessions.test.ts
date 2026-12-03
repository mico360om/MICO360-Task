import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as ioClient } from 'socket.io-client';
import { createRealtime } from './realtime';
import { signToken } from '../lib/tokens';

// 1.28 Your devices: signing one device out closes that sign-in's live connections — and only those.
const SECRET = 'realtime-sessions-secret';
const listen = (server: ReturnType<typeof createServer>) => new Promise<number>((resolve) => server.listen(0, () => resolve((server.address() as AddressInfo).port)));

describe('realtime — one sign-in', () => {
  it('disconnectSession ends the sockets of that sign-in only, telling them first', async () => {
    const httpServer = createServer();
    const rt = createRealtime(httpServer, { accessSecret: SECRET });
    const port = await listen(httpServer);
    const tok = (sid: string) => signToken({ sub: 'u1', type: 'access', roles: [], sid }, SECRET, 60);
    const phone = ioClient(`http://localhost:${port}`, { auth: { token: tok('fam-phone') }, transports: ['websocket'] });
    const laptop = ioClient(`http://localhost:${port}`, { auth: { token: tok('fam-laptop') }, transports: ['websocket'] });
    await Promise.all([phone, laptop].map((c) => new Promise<void>((resolve) => c.on('connect', () => resolve()))));
    const told = new Promise<string>((resolve) => phone.on('session:ended', () => resolve('told')));
    const gone = new Promise<string>((resolve) => phone.on('disconnect', resolve));
    rt.disconnectSession('fam-phone');
    expect(await told).toBe('told');
    expect(await gone).toBe('io server disconnect');
    expect(laptop.connected).toBe(true);
    laptop.close();
    await rt.io.close();
    httpServer.close();
  }, 15000);

  it('the handshake check is given the token’s sign-in, and refuses an ended one', async () => {
    const httpServer = createServer();
    const seen: (string | undefined)[] = [];
    const rt = createRealtime(httpServer, {
      accessSecret: SECRET,
      checkSession: async (_u, _v, sid) => (seen.push(sid), sid === 'fam-ended' ? null : { roles: ['EMPLOYEE'] }),
    });
    const port = await listen(httpServer);
    const ended = ioClient(`http://localhost:${port}`, { auth: { token: signToken({ sub: 'u1', type: 'access', roles: [], sid: 'fam-ended' }, SECRET, 60) }, transports: ['websocket'] });
    expect(await new Promise<string>((resolve) => { ended.on('connect_error', (e: Error) => resolve(e.message)); ended.on('connect', () => resolve('CONNECTED')); })).toBe('unauthorized');
    ended.close();
    const ok = ioClient(`http://localhost:${port}`, { auth: { token: signToken({ sub: 'u1', type: 'access', roles: [], sid: 'fam-ok' }, SECRET, 60) }, transports: ['websocket'] });
    await new Promise<void>((resolve) => ok.on('connect', () => resolve()));
    expect(seen).toEqual(['fam-ended', 'fam-ok']);
    ok.close();
    await rt.io.close();
    httpServer.close();
  }, 15000);
});

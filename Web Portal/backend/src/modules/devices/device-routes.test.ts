import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createDeviceService } from './device-service';
import type { DeviceStore, SignInRow } from './device-store';

const tokenService = createTokenService({
  accessSecret: 'dev-access',
  refreshSecret: 'dev-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

const row = (familyId: string): SignInRow => ({
  familyId,
  purpose: null,
  firstAt: new Date('2026-12-01T08:00:00Z'),
  lastAt: new Date('2026-12-03T08:00:00Z'),
  userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0',
  ip: '203.0.113.7',
});

async function make() {
  const live: Record<string, SignInRow[]> = { u1: [row('fam-me'), row('fam-2'), row('fam-3')], u2: [row('fam-u2')] };
  const ended = new Set<string>();
  const store: DeviceStore = {
    async liveSignIns(userId) { return (live[userId] ?? []).filter((r) => !ended.has(r.familyId)); },
    async endSignIns(_u, ids) { for (const id of ids) ended.add(id); },
    async isEnded(id) { return ended.has(id); },
    async pruneEnded() { return 0; },
  };
  const onEnded = vi.fn();
  const devices = createDeviceService({ store, onEnded });
  const app = await buildApp({ authService, tokenService, devices });
  const as = (id: string, roles: string[], sid: string) => ({ authorization: `Bearer ${tokenService.issueAccessToken({ id, roles }, sid)}` });
  return { app, ended, onEnded, as };
}

describe('Your devices routes', () => {
  it('GET /users/me/devices lists the caller’s own sign-ins with this one marked', async () => {
    const { app, as } = await make();
    const res = await app.inject({ method: 'GET', url: '/api/v1/users/me/devices', headers: as('u1', ['EMPLOYEE'], 'fam-me') });
    expect(res.statusCode).toBe(200);
    const data = res.json().data as { id: string; current: boolean }[];
    expect(data.map((d) => d.id)).toEqual(['fam-me', 'fam-2', 'fam-3']);
    expect(data[0]!.current).toBe(true);
  });

  it('signs one other device out; its access token is refused from the next request', async () => {
    const { app, as, ended, onEnded } = await make();
    const res = await app.inject({ method: 'POST', url: '/api/v1/users/me/devices/fam-2/sign-out', headers: as('u1', ['EMPLOYEE'], 'fam-me') });
    expect(res.statusCode).toBe(200);
    expect(ended.has('fam-2')).toBe(true);
    expect(onEnded).toHaveBeenCalledWith('u1', ['fam-2']);
    const after = await app.inject({ method: 'GET', url: '/api/v1/users/me/devices', headers: as('u1', ['EMPLOYEE'], 'fam-2') });
    expect(after.statusCode).toBe(401);
  });

  it('can’t sign out another person’s device from the own list (404)', async () => {
    const { app, as } = await make();
    const res = await app.inject({ method: 'POST', url: '/api/v1/users/me/devices/fam-u2/sign-out', headers: as('u1', ['EMPLOYEE'], 'fam-me') });
    expect(res.statusCode).toBe(404);
  });

  it('"Sign out all other devices" keeps this one', async () => {
    const { app, as, ended } = await make();
    const res = await app.inject({ method: 'POST', url: '/api/v1/users/me/devices/sign-out-others', headers: as('u1', ['EMPLOYEE'], 'fam-me') });
    expect(res.json().data).toEqual({ signedOut: 2 });
    expect([...ended]).toEqual(['fam-2', 'fam-3']);
  });

  it('administrators see and sign out a person’s devices; others are refused (403)', async () => {
    const { app, as, ended } = await make();
    const list = await app.inject({ method: 'GET', url: '/api/v1/users/u2/devices', headers: as('boss', ['ADMIN'], 'fam-boss') });
    expect(list.statusCode).toBe(200);
    expect(list.json().data[0]).toMatchObject({ id: 'fam-u2', current: false });
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/u2/devices', headers: as('u1', ['EMPLOYEE'], 'fam-me') })).statusCode).toBe(403);
    const one = await app.inject({ method: 'POST', url: '/api/v1/users/u2/devices/fam-u2/sign-out', headers: as('boss', ['ADMIN'], 'fam-boss') });
    expect(one.statusCode).toBe(200);
    expect(ended.has('fam-u2')).toBe(true);
    const all = await app.inject({ method: 'POST', url: '/api/v1/users/u1/devices/sign-out-all', headers: as('boss', ['ADMIN'], 'fam-boss') });
    expect(all.json().data).toEqual({ signedOut: 3 });
  });

  it('needs a signed-in person (401)', async () => {
    const { app } = await make();
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/devices' })).statusCode).toBe(401);
  });
});

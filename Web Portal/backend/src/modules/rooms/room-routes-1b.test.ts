import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError, NotFoundError } from '../../lib/http-errors';
import type { Rooms } from './rooms';
import type { Door } from './room-door';
import type { RoomReports } from './room-reports';

// 1.28 Meeting rooms stage 1b on the routes: approvals and door screens (administrators), a person's room PIN
// and QR confirm, the door screen's own routes (its device token — never a person's sign-in) and room reports.
const tokenService = createTokenService({
  accessSecret: 'rm1b-access',
  refreshSecret: 'rm1b-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const adminOnly = (v: { roles: string[] }) => {
  if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators.');
};

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ...unknown[]]> = [];
  const rooms = {
    async approvals(v: { roles: string[] }) { adminOnly(v); return []; },
    async decide(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['decide', input]); return { decided: 1 }; },
  } as unknown as Rooms;
  const tablet = { id: 't1', roomId: 'r1', name: 'Door', createdById: 'a1' };
  const door = {
    async pinStatus(id: string) { return { isDefault: true, updatedAt: null, id }; },
    async setPin(id: string, pin: string) { calls.push(['setPin', id, pin]); },
    async resetPin(id: string) { calls.push(['resetPin', id]); },
    async describeQr(v: { id: string }, token: string) { calls.push(['describeQr', v.id, token]); return {}; },
    async confirmQr(v: { id: string }, token: string) { calls.push(['confirmQr', v.id, token]); return { message: 'Checked in.' }; },
    async listTablets(v: { roles: string[] }) { adminOnly(v); return []; },
    async createTablet(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['createTablet', input]); return { code: 'ABCD-EFGH' }; },
    async newPairingCode(v: { roles: string[] }) { adminOnly(v); return { code: 'ABCD-EFGH' }; },
    async revokeTablet(v: { roles: string[] }, id: string) { adminOnly(v); calls.push(['revoke', id]); },
    async renameTablet(v: { roles: string[] }, id: string, input: unknown) { adminOnly(v); calls.push(['rename', id, input]); return { id, name: 'Garden door' }; },
    async preview(v: { roles: string[] }) { adminOnly(v); return { state: 'FREE' }; },
    async pair(code: string) { calls.push(['pair', code]); return { token: 'rdt_x', tablet }; },
    async checkAdminCode(code: string, t: { id: string } | null) { calls.push(['checkAdminCode', code, t?.id ?? null]); },
    async unpairSelf(t: { id: string }, code: string) { calls.push(['unpairSelf', t.id, code]); },
    async authenticate(token: string | undefined) { return token === 'rdt_good' ? tablet : null; },
    async seen(t: unknown, info: unknown) { calls.push(['seen', info]); },
    async status(t: { id: string }) { calls.push(['status', t.id]); return { state: 'FREE' }; },
    async week(t: { id: string }) { calls.push(['week', t.id]); return { timeZone: 'Asia/Muscat', days: [] }; },
    async previewWeek(v: { roles: string[] }, roomId: string) { adminOnly(v); calls.push(['previewWeek', roomId]); return { timeZone: 'Asia/Muscat', days: [] }; },
    async act(t: { id: string }, input: unknown) { calls.push(['act', t.id, input]); return { message: 'Booked until 10:30 AM.' }; },
    async qrRequest(t: { id: string }, input: unknown) { calls.push(['qr', t.id, input]); return { token: 'x' }; },
    async qrState() { return { done: false }; },
    async setLanguage(t: { id: string; roomId: string }, input: { language: string; roomId: string | null }) { if (input.roomId && input.roomId !== t.roomId) throw new ForbiddenError('This screen can only change its own room.'); calls.push(['setLanguage', t.id, input]); return { language: input.language }; },
    async staffList(t: { id: string }, input: unknown) { calls.push(['staffList', t.id, input]); return { people: [{ id: 'u1', name: 'Omar Haddad', avatarUrl: null }], more: false }; },
  } as unknown as Door;
  const reports = {
    async history(id: string) { calls.push(['history', id]); if (id === 'gone') throw new NotFoundError('That booking no longer exists.'); return { id, title: 'Catch-up', steps: [] }; },
    async report(kind: string, f: unknown, opts?: unknown) { calls.push(['report', kind, f, ...(opts ? [opts] : [])]); return { kind, title: 'Room usage', from: '2027-01-01', to: '2027-01-31', columns: [{ key: 'room', header: 'Room' }], rows: [{ room: 'Room 1' }] }; },
  } as unknown as RoomReports;
  const app = await buildApp({ authService, tokenService, rooms, roomDoor: door, roomReports: reports, roomTimeZone: 'Asia/Muscat' });
  return { app, calls };
}

describe('meeting rooms stage 1b — the routes', () => {
  it('approvals and door screens are for administrators; the decide body is passed on', async () => {
    const { app, calls } = await makeApp();
    for (const [method, url] of [['GET', '/api/v1/admin/room-approvals'], ['GET', '/api/v1/admin/room-tablets'], ['GET', '/api/v1/admin/rooms/r1/door']] as const) {
      expect((await app.inject({ method, url, headers: await auth() })).statusCode, url).toBe(403);
      expect((await app.inject({ method, url })).statusCode, url).toBe(401);
    }
    // Owner request (4 Dec): View tablet screen — an administrator reads the room's door data, signed in, no device token.
    const view = await app.inject({ method: 'GET', url: '/api/v1/admin/rooms/r1/door', headers: await auth('a1', ['ADMIN']) });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toEqual({ data: { state: 'FREE' } });
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/room-approvals/decide', headers: await auth('a1', ['ADMIN']), payload: { ids: ['b1'], decision: 'decline', reason: 'Board meeting' } });
    expect(res.statusCode).toBe(200);
    expect(calls).toContainEqual(['decide', { ids: ['b1'], decision: 'decline', reason: 'Board meeting' }]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/room-tablets', headers: await auth('a1', ['ADMIN']), payload: { roomId: 'r1', name: 'Lobby' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/room-tablets/t1', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(204);
  });

  // Several doors per room (Dec 2026): an administrator renames a screen.
  it('rename a door screen: administrators only, a name of 1 to 80 characters', async () => {
    const { app, calls } = await makeApp();
    const url = '/api/v1/admin/room-tablets/t1';
    expect((await app.inject({ method: 'PATCH', url, payload: { name: 'Garden door' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PATCH', url, headers: await auth(), payload: { name: 'Garden door' } })).statusCode).toBe(403);
    for (const name of ['', '   ', 'x'.repeat(81)]) expect((await app.inject({ method: 'PATCH', url, headers: await auth('a1', ['ADMIN']), payload: { name } })).statusCode, name).toBe(400);
    const res = await app.inject({ method: 'PATCH', url, headers: await auth('a1', ['ADMIN']), payload: { name: ' Garden door ' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { id: 't1', name: 'Garden door' } });
    expect(calls).toContainEqual(['rename', 't1', { name: 'Garden door' }]);
  });

  it('a person’s own room PIN and the QR confirm page need a sign-in', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'POST', url: '/api/v1/users/me/room-pin', payload: { pin: '4321' } })).statusCode).toBe(401);
    // The person chooses it: 4 to 6 digits.
    const set = await app.inject({ method: 'POST', url: '/api/v1/users/me/room-pin', headers: await auth('u7'), payload: { pin: '4321' } });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ data: { isDefault: true, updatedAt: null, id: 'u7' } });
    expect(calls).toContainEqual(['setPin', 'u7', '4321']);
    for (const pin of ['123', '1234567', '12a4']) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/users/me/room-pin', headers: await auth('u7'), payload: { pin } })).statusCode, pin).toBe(400);
    }
    // Back to 1234.
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/users/me/room-pin', headers: await auth('u7') })).statusCode).toBe(204);
    expect(calls).toContainEqual(['resetPin', 'u7']);
    const token = 'abcdefghijklmnopqrstuvwxyz012345';
    expect((await app.inject({ method: 'POST', url: `/api/v1/door-requests/${token}/confirm` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: `/api/v1/door-requests/${token}/confirm`, headers: await auth('u7') })).statusCode).toBe(200);
    expect(calls).toContainEqual(['confirmQr', 'u7', token]);
  });

  it('the door screen: pairing with a code, then only its device token — a person’s sign-in isn’t enough', async () => {
    const { app, calls } = await makeApp();
    const paired = await app.inject({ method: 'POST', url: '/api/v1/door/pair', payload: { code: 'abcd-efgh' } });
    expect(paired.json().data.token).toBe('rdt_x');
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status', headers: { 'x-door-token': 'rdt_bad' } })).json().error.code).toBe('DOOR_UNPAIRED');
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status', headers: { 'x-door-token': 'rdt_good' } })).statusCode).toBe(200);
    const acted = await app.inject({ method: 'POST', url: '/api/v1/door/actions', headers: { 'x-door-token': 'rdt_good' }, payload: { action: 'CHECK_IN', userId: 'u7', pin: '1234' } });
    expect(acted.statusCode).toBe(200);
    expect(calls).toContainEqual(['act', 't1', { action: 'CHECK_IN', minutes: null, userId: 'u7', pin: '1234' }]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/door/actions', headers: { 'x-door-token': 'rdt_good' }, payload: { action: 'OPEN_DOOR' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/door/heartbeat', headers: { 'x-door-token': 'rdt_good' }, payload: { battery: 80, appVersion: 'web 1.28' } })).statusCode).toBe(200);
    expect(calls).toContainEqual(['seen', { battery: 80, appVersion: 'web 1.28' }]);
    // Owner 4 Dec: the door's staff list for a booking made at the door — its device token only.
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/people?q=om' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/people?q=om', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(401);
    const people = await app.inject({ method: 'GET', url: '/api/v1/door/people?q=om', headers: { 'x-door-token': 'rdt_good' } });
    expect(people.json().data).toEqual({ people: [{ id: 'u1', name: 'Omar Haddad', avatarUrl: null }], more: false });
    expect(calls).toContainEqual(['staffList', 't1', { q: 'om' }]);
  });

  // Owner, 5 Dec 2026: the door's "Next 7 days" list — the screen's device token, or an administrator's preview.
  it('Next 7 days: the door screen with its token; View tablet screen for administrators', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/week' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/week', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(401);
    const week = await app.inject({ method: 'GET', url: '/api/v1/door/week', headers: { 'x-door-token': 'rdt_good' } });
    expect(week.statusCode).toBe(200);
    expect(week.json()).toEqual({ data: { timeZone: 'Asia/Muscat', days: [] } });
    expect(calls).toContainEqual(['week', 't1']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms/r1/door-week' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms/r1/door-week', headers: await auth() })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms/r1/door-week', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(200);
    expect(calls).toContainEqual(['previewWeek', 'r1']);
  });

  // Owner, 16 Dec 2026: the door's language button — its device token only, English or Arabic, its own room.
  it('the door’s language button: its device token only (401), English or Arabic (400), its own room (403)', async () => {
    const { app, calls } = await makeApp();
    const url = '/api/v1/door/language';
    expect((await app.inject({ method: 'POST', url, payload: { language: 'ar' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, headers: await auth('a1', ['ADMIN']), payload: { language: 'ar' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, headers: { 'x-door-token': 'rdt_bad' }, payload: { language: 'ar' } })).json().error.code).toBe('DOOR_UNPAIRED');
    const door = { 'x-door-token': 'rdt_good' };
    for (const payload of [{ language: 'fr' }, { language: 'AR' }, {}, { language: 'ar', extra: 1 }]) expect((await app.inject({ method: 'POST', url, headers: door, payload })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url, headers: door, payload: { language: 'ar', roomId: 'r2' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url, headers: door, payload: { language: 'ar', roomId: 'r1' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ data: { language: 'ar' } });
    expect(calls.filter((c) => c[0] === 'setLanguage')).toEqual([['setLanguage', 't1', { language: 'ar', roomId: 'r1' }]]);
  });

  it('the door screen: an administrator’s code unlocks kiosk mode (no token) or unpairs this screen (its token)', async () => {
    const { app, calls } = await makeApp();
    const unlocked = await app.inject({ method: 'POST', url: '/api/v1/door/unlock', payload: { code: 'abcd-efgh' } });
    expect(unlocked.statusCode).toBe(200);
    expect(calls).toContainEqual(['checkAdminCode', 'abcd-efgh', null]);
    expect(calls.some((c) => c[0] === 'pair')).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/v1/door/unpair', payload: { code: 'abcd-efgh' } })).statusCode).toBe(401);
    const unpaired = await app.inject({ method: 'POST', url: '/api/v1/door/unpair', headers: { 'x-door-token': 'rdt_good' }, payload: { code: 'abcd-efgh' } });
    expect(unpaired.statusCode).toBe(200);
    expect(calls).toContainEqual(['unpairSelf', 't1', 'abcd-efgh']);
  });

  it('room reports: administrators only; screen, PDF and Excel', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/usage', headers: await auth() })).statusCode).toBe(403);
    const json = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/usage?from=2027-01-01&to=2027-01-31', headers: await auth('a1', ['ADMIN']) });
    expect(json.json().data.rows).toEqual([{ room: 'Room 1' }]);
    expect(calls).toContainEqual(['report', 'usage', { from: '2027-01-01', to: '2027-01-31', buildingId: null, roomId: null, personId: null, status: null, companyId: null, projectId: null }]);
    const pdf = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/usage.pdf?from=2027-01-01&to=2027-01-31', headers: await auth('a1', ['ADMIN']) });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('room-usage-2027-01-01-to-2027-01-31.pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const xlsx = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/usage.xlsx', headers: await auth('a1', ['ADMIN']) });
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });

  it('owner, 4 Dec 2026: the bookings record takes a room, a person and a status (blank: all); a made-up status is 400', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const res = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings?from=2027-01-01&to=2027-01-31&buildingId=bd1&roomId=r1&personId=u2&status=CANCELLED', headers: h });
    expect(res.statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(['report', 'bookings', { from: '2027-01-01', to: '2027-01-31', buildingId: 'bd1', roomId: 'r1', personId: 'u2', status: 'CANCELLED', companyId: null, projectId: null }]);
    await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings?from=2027-01-01&to=2027-01-31&roomId=&personId=&status=', headers: h });
    expect(calls.at(-1)).toEqual(['report', 'bookings', { from: '2027-01-01', to: '2027-01-31', buildingId: null, roomId: null, personId: null, status: null, companyId: null, projectId: null }]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings?status=LOST', headers: h })).statusCode).toBe(400);
    const xlsx = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings.xlsx?status=DECLINED', headers: h });
    expect(xlsx.statusCode).toBe(200);
    expect(calls.at(-1)).toMatchObject(['report', 'bookings', { status: 'DECLINED' }, { history: true }]);
  });

  it('1.34.0: company and project filters (blank: all); Excel asks for every booking’s history, the screen and PDF don’t', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings?from=2027-01-01&to=2027-01-31&companyId=c1&projectId=p1', headers: h });
    expect(calls.at(-1)).toEqual(['report', 'bookings', expect.objectContaining({ companyId: 'c1', projectId: 'p1' })]);
    await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings?companyId=&projectId=', headers: h });
    expect(calls.at(-1)).toEqual(['report', 'bookings', expect.objectContaining({ companyId: null, projectId: null })]);
    await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings.xlsx', headers: h });
    expect(calls.at(-1)).toEqual(['report', 'bookings', expect.any(Object), { history: true }]);
    await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings.pdf', headers: h });
    expect(calls.at(-1)).toHaveLength(3);
  });

  it('1.34.0: a booking’s history — administrators only; a booking that’s gone is 404', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings/b1/history', headers: await auth() })).statusCode).toBe(403);
    const res = await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings/b1/history', headers: await auth('a1', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ id: 'b1', title: 'Catch-up' });
    expect(calls.at(-1)).toEqual(['history', 'b1']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/rooms/bookings/gone/history', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(404);
  });
});

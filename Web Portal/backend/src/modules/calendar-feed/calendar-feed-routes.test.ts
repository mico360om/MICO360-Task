import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createCalendarFeedService } from './calendar-feed-service';
import type { CalendarFeedStore } from './calendar-feed-store';
import { createSecretBox } from '../settings/secret-box';

const tokenService = createTokenService({
  accessSecret: 'feed-access',
  refreshSecret: 'feed-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

function store(): CalendarFeedStore {
  const rows = new Map<string, { tokenHash: string; tokenEnc: string }>();
  return {
    async get(u) { return rows.get(u) ?? null; },
    async put(u, tokenHash, tokenEnc) { rows.set(u, { tokenHash, tokenEnc }); },
    async remove(u) { rows.delete(u); },
    async findByHash(h) { for (const [userId, r] of rows) if (r.tokenHash === h) return { userId, tokenHash: h }; return null; },
    async touch() {},
    async owner() { return { firstName: 'Ada', lastName: 'L', username: 'ada', active: true, client: false }; },
    async tasks() { return []; },
    async meetings() { return []; },
  };
}

async function make(perMinute?: number) {
  const service = createCalendarFeedService({ store: store(), box: createSecretBox([{ material: 'm', info: 'i' }]), appUrl: 'https://task.example' });
  const audit = { record: vi.fn(async () => undefined) };
  const app = await buildApp({ authService, tokenService, calendarFeed: { service, ...(perMinute ? { perMinute } : {}) }, auditService: audit as never });
  const auth = { authorization: `Bearer ${tokenService.issueAccessToken({ id: 'u1', roles: ['EMPLOYEE'] })}` };
  return { app, auth, audit };
}
const pathOf = (url: string) => new URL(url).pathname;

describe('calendar feed routes', () => {
  it('Settings: no link, make one, see it again, reset it, turn it off — each audited', async () => {
    const { app, auth, audit } = await make();
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data).toEqual({ url: null });
    const made = (await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data.url as string;
    expect(made).toMatch(/^https:\/\/task\.example\/api\/v1\/calendar-feed\/[A-Za-z0-9_-]{43}\.ics$/);
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data).toEqual({ url: made });
    const reset = (await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data.url as string;
    expect(reset).not.toBe(made);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/users/me/calendar-feed', headers: auth })).statusCode).toBe(204);
    expect(audit.record.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action)).toEqual(['calendar_feed.made', 'calendar_feed.reset', 'calendar_feed.turned_off']);
    // The secret never goes into the audit log.
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(made.split('/').pop()!.slice(0, 20));
  });

  it('the link works without signing in, as a calendar file', async () => {
    const { app, auth } = await make();
    const url = (await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data.url as string;
    const res = await app.inject({ method: 'GET', url: pathOf(url) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['cache-control']).toBe('private, max-age=0, no-cache');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.body).toContain('BEGIN:VCALENDAR');
  });

  it('a reset or turned-off link answers 404, the same as one never made', async () => {
    const { app, auth } = await make();
    const old = (await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data.url as string;
    await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed', headers: auth });
    expect((await app.inject({ method: 'GET', url: pathOf(old) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/calendar-feed/${'q'.repeat(43)}.ics` })).statusCode).toBe(404);
    const now = (await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-feed', headers: auth })).json().data.url as string;
    await app.inject({ method: 'DELETE', url: '/api/v1/users/me/calendar-feed', headers: auth });
    expect((await app.inject({ method: 'GET', url: pathOf(now) })).statusCode).toBe(404);
  });

  it('is rate limited per address', async () => {
    const { app } = await make(3);
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await app.inject({ method: 'GET', url: `/api/v1/calendar-feed/${'q'.repeat(43)}.ics` })).statusCode);
    expect(codes).toEqual([404, 404, 404, 429]);
  });

  it('Settings routes need a signed-in person', async () => {
    const { app } = await make();
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-feed' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-feed' })).statusCode).toBe(401);
  });
});

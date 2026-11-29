import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { NotFoundError } from '../../lib/http-errors';
import type { BookmarkListQuery, BookmarkRow, Bookmarks, BookmarkViewer } from './bookmarks';

// 1.25.0 Bookmarks on the routes: what is accepted and passed on, staff only (the service's own rules have DB
// tests: tests/integration/bookmarks.test.ts).
const tokenService = createTokenService({
  accessSecret: 'bm-access',
  refreshSecret: 'bm-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const row = (over: Partial<BookmarkRow> = {}): BookmarkRow => ({
  id: 'b1',
  kind: 'task',
  note: null,
  createdAt: '2026-11-29T08:00:00.000Z',
  task: { id: 't1', key: 'NET-16', title: 'Send the as-built diagram', dueDate: null, done: false, project: { id: 'p1', name: 'HQ Network Upgrade', code: 'NET', icon: null } },
  ...over,
});

async function makeApp(existing = false) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ...unknown[]]> = [];
  const bookmarks = {
    async list(v: BookmarkViewer, q: BookmarkListQuery) { calls.push(['list', v.id, q]); return { items: [row()], nextCursor: null, otherCompanies: 0 }; },
    async idsForTask(v: BookmarkViewer, taskId: string) { calls.push(['ids', v.id, taskId]); return { task: 'b1', comments: {} }; },
    async create(v: BookmarkViewer, input: unknown) { calls.push(['create', v.id, input]); return { row: row(), created: !existing }; },
    async setNote(v: BookmarkViewer, id: string, note: string | null) {
      calls.push(['note', v.id, id, note]);
      if (id === 'other') throw new NotFoundError('That bookmark no longer exists.');
      return row({ note });
    },
    async remove(v: BookmarkViewer, id: string) { calls.push(['remove', v.id, id]); },
  } as unknown as Bookmarks;
  const app = await buildApp({ authService, tokenService, bookmarks });
  return { app, calls };
}

const URLS = [
  ['GET', '/api/v1/bookmarks'],
  ['GET', '/api/v1/bookmarks/ids?taskId=t1'],
  ['POST', '/api/v1/bookmarks'],
  ['PATCH', '/api/v1/bookmarks/b1'],
  ['DELETE', '/api/v1/bookmarks/b1'],
] as const;

describe('bookmarks — the routes (1.25.0)', () => {
  it('signed out → 401 on every route', async () => {
    const { app } = await makeApp();
    for (const [method, url] of URLS) expect((await app.inject({ method, url })).statusCode, url).toBe(401);
  });

  it('a client account is refused every bookmarks route (403 CLIENT_NOT_ALLOWED)', async () => {
    const { app } = await makeApp();
    const h = await auth('c1', ['CLIENT']);
    for (const [method, url] of URLS) {
      const res = await app.inject({ method, url, headers: h, ...(method === 'POST' || method === 'PATCH' ? { payload: { taskId: 't1', note: null } } : {}) });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code, url).toBe('CLIENT_NOT_ALLOWED');
    }
  });

  it('lists with the parsed query for the signed-in person', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/bookmarks?q=%20pump%20&type=comment&status=done&sort=due&projectId=p1&cursor=50', headers: await auth() });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.items[0].task.key).toBe('NET-16');
    expect(calls[0]).toEqual(['list', 'u1', { q: 'pump', type: 'comment', status: 'done', sort: 'due', projectId: 'p1', cursor: '50', pick: null }]);
  });

  it('rejects a bad type, status or sort (400)', async () => {
    const { app } = await makeApp();
    const h = await auth();
    for (const qs of ['type=meeting', 'status=late', 'sort=oldest', `q=${'x'.repeat(201)}`]) {
      expect((await app.inject({ method: 'GET', url: `/api/v1/bookmarks?${qs}`, headers: h })).statusCode, qs).toBe(400);
    }
  });

  it('ids needs a taskId', async () => {
    const { app, calls } = await makeApp();
    const h = await auth();
    expect((await app.inject({ method: 'GET', url: '/api/v1/bookmarks/ids', headers: h })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'GET', url: '/api/v1/bookmarks/ids?taskId=t1', headers: h });
    expect(ok.json().data).toEqual({ task: 'b1', comments: {} });
    expect(calls.at(-1)).toEqual(['ids', 'u1', 't1']);
  });

  it('POST needs exactly one of taskId and commentId', async () => {
    const { app } = await makeApp();
    const h = await auth();
    for (const payload of [{}, { taskId: 't1', commentId: 'c1' }, { taskId: '' }, { taskId: 5 }, { taskId: 't1', note: 'x'.repeat(301) }, { taskId: 't1', extra: true }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/bookmarks', headers: h, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it('POST answers 201 for a new bookmark and 200 when it was already there', async () => {
    const fresh = await makeApp(false);
    const h = await auth();
    const a = await fresh.app.inject({ method: 'POST', url: '/api/v1/bookmarks', headers: h, payload: { commentId: 'c1', note: 'ask Bilal' } });
    expect(a.statusCode).toBe(201);
    expect(fresh.calls[0]).toEqual(['create', 'u1', { commentId: 'c1', note: 'ask Bilal' }]);
    const again = await makeApp(true);
    expect((await again.app.inject({ method: 'POST', url: '/api/v1/bookmarks', headers: h, payload: { taskId: 't1' } })).statusCode).toBe(200);
  });

  it('PATCH sets the note (null clears it); DELETE removes; someone else’s is 404', async () => {
    const { app, calls } = await makeApp();
    const h = await auth();
    const p = await app.inject({ method: 'PATCH', url: '/api/v1/bookmarks/b1', headers: h, payload: { note: 'later' } });
    expect(p.statusCode).toBe(200);
    expect(p.json().data.note).toBe('later');
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/bookmarks/b1', headers: h, payload: { note: null } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/bookmarks/b1', headers: h, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/bookmarks/other', headers: h, payload: { note: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/bookmarks/b1', headers: h })).statusCode).toBe(204);
    expect(calls.filter((c) => c[0] !== 'note')).toEqual([['remove', 'u1', 'b1']]);
  });
});

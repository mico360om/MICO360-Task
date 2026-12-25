import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { registerBackupRoutes, type BackupRouteDeps } from './backup-routes';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import type { AuditService } from '../audit/audit-service';
import { ForbiddenError, HttpError, ValidationError } from '../../lib/http-errors';
import { createBackupSettingsStore, defaultBackupSettings } from './backup-settings';
import { createOneTimeTokens } from './one-time-tokens';

// Backup and recovery (23 Dec 2026): the settings, Check this copy and one-click Restore — administrators only.
const tokenService = createTokenService({
  accessSecret: 'bk-access',
  refreshSecret: 'bk-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

let audited: Record<string, unknown>[];
let saved: unknown;
let restores: unknown[];
let checks: string[];

async function makeApp() {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    return reply.status(500).send({ error: { code: 'INTERNAL', message: (err as Error).message } });
  });
  const deps: BackupRouteDeps = {
    guard: createAuthGuard(tokenService),
    service: {
      overview: async () => ({ copies: [] }) as never,
      start: async () => ({}) as never,
      fileFor: async () => null,
      startCheck: async (id: string) => {
        if (id === 'gone') return null;
        checks.push(id);
        return { started: id !== 'busy' };
      },
      deleteCopy: async (id: string) => {
        if (id === 'gone') return null;
        removed.push(id);
        return { fileName: 'copy.tar.gz', createdAt: new Date('2026-12-19T22:00:00.000Z'), sizeBytes: 13, trigger: 'NIGHTLY' as const };
      },
    },
    settings: createBackupSettingsStore({ read: async () => saved, write: async (v) => void (saved = v) }),
    restore: {
      start: async (input) => {
        if (input.word !== 'RESTORE') throw new ValidationError('Type RESTORE in capital letters to confirm.');
        if (input.password !== 'right password') throw new ForbiddenError('That is not your password. Nothing was changed.');
        restores.push(input);
        return { id: 'r1', scope: input.scope ?? 'everything', files: null, copyId: input.copyId, copyFileName: 'copy.tar.gz', copyCreatedAt: '2026-12-19T22:00:00.000Z', byName: input.by.name, startedAt: 'now', finishedAt: null, state: 'checking', error: null, safetyFileName: null, filesKeptAside: false };
      },
      status: () => ({ current: restoreNow, history: [{ id: 'r0', state: 'done' } as never] }),
    },
    copyFiles: async (id, query) => {
      if (id === 'gone') return null;
      asked.push(query);
      return { page: { state: 'reading' }, started: asked.length === 1 };
    },
    userName: async (id) => (id === 'admin1' ? 'Hana Test' : ''),
    drive: { connectUrl: () => '', complete: async () => ({ result: 'failed', userId: null, email: null }), disconnect: async () => null },
    downloads: createOneTimeTokens({ secret: 'bk-access', purpose: 'backup-download' }),
    isActiveAdmin: async () => true,
    audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as unknown as AuditService,
    appUrl: 'https://tasks.example.com',
  };
  await app.register(async (api) => registerBackupRoutes(api, deps), { prefix: '/api/v1' });
  return app;
}

let asked: unknown[] = [];
let removed: string[] = [];
let restoreNow: never = null as never;
beforeEach(() => {
  removed = [];
  asked = [];
  restoreNow = null as never;
  audited = [];
  saved = undefined;
  restores = [];
  checks = [];
});

const NEW_ROUTES: [string, string, unknown][] = [
  ['PUT', '/api/v1/backups/settings', defaultBackupSettings()],
  ['POST', '/api/v1/backups/c1/check', undefined],
  ['DELETE', '/api/v1/backups/c1', undefined],
  ['POST', '/api/v1/backups/restore-now', { copyId: 'c1', word: 'RESTORE', password: 'right password' }],
  ['POST', '/api/v1/backups/restore-now', { copyId: 'c1', word: 'RESTORE', password: 'right password', scope: 'files', files: ['files/a'] }],
  ['GET', '/api/v1/backups/c1/files', undefined],
];

describe('backup and recovery routes', () => {
  it('are for administrators only: 401 signed out; 403 for an employee, a manager, a client and a guest — and nothing happens', async () => {
    const app = await makeApp();
    for (const [method, url, payload] of NEW_ROUTES) {
      expect((await app.inject({ method: method as 'POST', url, payload: payload as object })).statusCode, `${method} ${url} signed out`).toBe(401);
      for (const role of ['EMPLOYEE', 'MANAGER', 'PROJECT_MANAGER', 'CLIENT', 'GUEST']) {
        const res = await app.inject({ method: method as 'POST', url, payload: payload as object, headers: await bearer('u1', [role]) });
        expect(res.statusCode, `${method} ${url} as ${role}`).toBe(403);
      }
    }
    expect(restores).toEqual([]);
    expect(checks).toEqual([]);
    expect(asked).toEqual([]);
    expect(removed).toEqual([]);
    expect(saved).toBeUndefined();
    expect(audited).toEqual([]);
    await app.close();
  });

  it('Delete a copy: gone, and in the Audit Log; 404 when it is no longer kept; refused while a restore runs', async () => {
    const app = await makeApp();
    const del = async (id: string) => app.inject({ method: 'DELETE', url: `/api/v1/backups/${id}`, headers: await bearer('admin1', ['ADMIN']) });
    expect((await del('c1')).statusCode).toBe(200);
    expect(removed).toEqual(['c1']);
    expect(audited).toEqual([expect.objectContaining({ userId: 'admin1', action: 'backup.delete', entityId: 'c1', oldValue: expect.objectContaining({ fileName: 'copy.tar.gz', sizeBytes: 13 }) })]);
    expect((await del('gone')).statusCode).toBe(404);
    restoreNow = { id: 'r1', state: 'replacing' } as never;
    expect((await del('c1')).statusCode).toBe(409);
    expect(removed).toEqual(['c1']);
    await app.close();
  });

  it('the overview carries the restore under way and the restore history', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/backups', headers: await bearer('admin1', ['ADMIN']) });
    expect(res.json().data.restore).toEqual({ current: null, history: [{ id: 'r0', state: 'done' }] });
    await app.close();
  });

  it('saves the settings, and writes down what they were and what they are', async () => {
    const app = await makeApp();
    const chosen = { ...defaultBackupSettings(), frequency: '6h', hour: 4, keepDaily: 10, notifySuccess: true };
    const res = await app.inject({ method: 'PUT', url: '/api/v1/backups/settings', payload: chosen, headers: await bearer('admin1', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(chosen);
    expect(saved).toEqual(chosen);
    expect(audited).toEqual([expect.objectContaining({ module: 'backups', action: 'backup.settings', userId: 'admin1', oldValue: defaultBackupSettings(), newValue: chosen })]);
    await app.close();
  });

  it('a page still open from the version before (it doesn’t know the new fields) saves, and what was chosen in them stays', async () => {
    const app = await makeApp();
    const headers = await bearer('admin1', ['ADMIN']);
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/v1/backups/settings', payload, headers });
    await put({ ...defaultBackupSettings(), frequency: 'hourly', monthDay: 20, keepHourly: 6, keepMonthly: 12 });
    const oldPage = { automatic: true, frequency: 'hourly', hour: 4, weekDay: 0, keepDaily: 9, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false };
    const res = await put(oldPage);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ ...oldPage, monthDay: 20, keepHourly: 6, keepMonthly: 12 });
    expect(saved).toEqual({ ...oldPage, monthDay: 20, keepHourly: 6, keepMonthly: 12 });
    await app.close();
  });

  it.each([
    [{ ...defaultBackupSettings(), keepDaily: 0 }],
    [{ ...defaultBackupSettings(), hour: 24 }],
    [{ ...defaultBackupSettings(), frequency: 'every minute' }],
    [{ ...defaultBackupSettings(), monthDay: 31 }],
    [{ automatic: true }],
    [{ ...defaultBackupSettings(), restoreEveryNight: true }],
  ])('refuses settings that are not valid, and saves nothing (%j)', async (payload) => {
    const app = await makeApp();
    const res = await app.inject({ method: 'PUT', url: '/api/v1/backups/settings', payload, headers: await bearer('admin1', ['ADMIN']) });
    expect(res.statusCode).toBe(400);
    expect(saved).toBeUndefined();
    expect(audited).toEqual([]);
    await app.close();
  });

  it('Check this copy: 202 when it starts, 404 for a copy that is gone', async () => {
    const app = await makeApp();
    const admin = await bearer('admin1', ['ADMIN']);
    const res = await app.inject({ method: 'POST', url: '/api/v1/backups/c1/check', headers: admin });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toEqual({ started: true });
    expect((await app.inject({ method: 'POST', url: '/api/v1/backups/busy/check', headers: admin })).json().data).toEqual({ started: false });
    expect((await app.inject({ method: 'POST', url: '/api/v1/backups/gone/check', headers: admin })).statusCode).toBe(404);
    expect(audited.map((a) => [a.action, a.entityId])).toEqual([['backup.check', 'c1']]);
    await app.close();
  });

  it('Restore: the word and the password go to the server’s own check, with who asked; 202 and an audit entry', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/backups/restore-now', payload: { copyId: 'c1', word: 'RESTORE', password: 'right password' }, headers: await bearer('admin1', ['ADMIN']) });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toMatchObject({ id: 'r1', state: 'checking', byName: 'Hana Test' });
    expect(restores).toEqual([{ copyId: 'c1', word: 'RESTORE', password: 'right password', by: { id: 'admin1', name: 'Hana Test' } }]);
    expect(audited).toEqual([expect.objectContaining({ action: 'backup.restore-start', userId: 'admin1', entityId: 'c1', newValue: { restoreId: 'r1', copy: 'copy.tar.gz', copyMadeAt: '2026-12-19T22:00:00.000Z' } })]);
    await app.close();
  });

  it('the files in a copy: page, search and "missing" go through; opening the copy is written down once', async () => {
    const app = await makeApp();
    const get = async (url: string) => app.inject({ method: 'GET', url: `/api/v1/backups/${url}`, headers: await bearer('admin1', ['ADMIN']) });
    const first = await get('c1/files?q=contoso%20plan&page=2&show=missing');
    expect(first.json()).toEqual({ data: { state: 'reading' } });
    await get('c1/files');
    expect(asked).toEqual([{ q: 'contoso plan', page: 2, show: 'missing' }, {}]);
    expect(audited).toEqual([expect.objectContaining({ action: 'backup.files-list', userId: 'admin1', entityId: 'c1' })]);
    expect((await get('gone/files')).statusCode).toBe(404);
    for (const bad of ['page=0', 'pageSize=1000', 'show=everything']) expect((await get(`c1/files?${bad}`)).statusCode).toBe(400);
    await app.close();
  });

  it('only part of a copy: what was chosen goes to the restore, and the audit log says which part', async () => {
    const app = await makeApp();
    const post = async (extra: object) => app.inject({ method: 'POST', url: '/api/v1/backups/restore-now', payload: { copyId: 'c1', word: 'RESTORE', password: 'right password', ...extra }, headers: await bearer('admin1', ['ADMIN']) });
    expect((await post({ scope: 'database' })).statusCode).toBe(202);
    expect((await post({ scope: 'files', files: ['files/a.pdf', 'files/b.png'] })).statusCode).toBe(202);
    expect((await post({ scope: 'files', files: ['files/a.pdf'], password: 'a guess' })).statusCode).toBe(403);
    expect(restores).toMatchObject([{ scope: 'database' }, { scope: 'files', files: ['files/a.pdf', 'files/b.png'] }]);
    expect(audited.map((a) => a.action)).toEqual(['backup.restore-database-start', 'backup.restore-files-start', 'backup.restore-files-refused']);
    expect(audited[1]!.newValue).toMatchObject({ fileCount: 2, files: ['files/a.pdf', 'files/b.png'] });
    expect(JSON.stringify(audited)).not.toMatch(/a guess|right password/);
    for (const bad of [{ scope: 'tables' }, { scope: 'files', files: 'files/a' }, { scope: 'files', files: [''] }, { scope: 'files', files: Array(501).fill('files/a') }]) expect((await post(bad)).statusCode).toBe(400);
    expect(restores).toHaveLength(2);
    await app.close();
  });

  it('Restore refused: the wrong word (400) and the wrong password (403) start nothing; the try is written down without the password', async () => {
    const app = await makeApp();
    const admin = await bearer('admin1', ['ADMIN']);
    const word = await app.inject({ method: 'POST', url: '/api/v1/backups/restore-now', payload: { copyId: 'c1', word: 'restore', password: 'right password' }, headers: admin });
    expect(word.statusCode).toBe(400);
    const pass = await app.inject({ method: 'POST', url: '/api/v1/backups/restore-now', payload: { copyId: 'c1', word: 'RESTORE', password: 'a guess' }, headers: admin });
    expect(pass.statusCode).toBe(403);
    expect(pass.json().error.message).toBe('That is not your password. Nothing was changed.');
    expect((await app.inject({ method: 'POST', url: '/api/v1/backups/restore-now', payload: { copyId: 'c1' }, headers: admin })).statusCode).toBe(400);
    expect(restores).toEqual([]);
    expect(audited.map((a) => a.action)).toEqual(['backup.restore-refused', 'backup.restore-refused']);
    expect(JSON.stringify(audited)).not.toContain('a guess');
    expect(JSON.stringify(audited)).not.toContain('right password');
    await app.close();
  });
});

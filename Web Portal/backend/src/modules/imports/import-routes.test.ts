import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError } from '../../lib/http-errors';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import type { ImportActor, ImportInput, ImportService } from './import-service';

// Excel/CSV import on the routes (3 Dec 2026): who may call what, what is passed on, the files. The service's
// own rules have DB tests (tests/integration/imports.test.ts).
const tokenService = createTokenService({
  accessSecret: 'imp-access',
  refreshSecret: 'imp-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const batch = { id: 'b1', kind: 'tasks', fileName: 'x.csv', createdAt: '2026-12-03T08:00:00.000Z', added: 1, skipped: 0, problems: 0, target: null, undoUntil: '2026-12-04T08:00:00.000Z', canUndo: true, undone: null };

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ImportActor, unknown?]> = [];
  const imports = {
    async preview(a: ImportActor, input: ImportInput) {
      calls.push(['preview', a, input]);
      if (input.kind === 'tasks' && a.id === 'stranger') throw new ForbiddenError('Only the people who run this project (and administrators) can import tasks into it.');
      return { counts: { ready: 1, skipped: 0, problems: 0 }, rows: [], target: null };
    },
    async run(a: ImportActor, input: ImportInput) {
      calls.push(['run', a, input]);
      return { batch, counts: { added: 1, skipped: 0, problems: 0 }, rows: [] };
    },
    async list(a: ImportActor) {
      calls.push(['list', a]);
      return [batch];
    },
    async undo(a: ImportActor, id: string) {
      calls.push(['undo', a, id]);
      return { at: '2026-12-03T09:00:00.000Z', removed: 1, kept: [] };
    },
    async flushWelcomes() {},
  } as unknown as ImportService;
  const app = await buildApp({ authService, tokenService, imports });
  return { app, calls };
}

const body = { fileName: 'tasks.csv', headers: ['Title'], matches: ['title'], rows: [{ rowNumber: 2, cells: ['Pour slab'] }] };

function multipart(fileName: string, content: Buffer | string) {
  const boundary = '----impboundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('import routes (3 Dec 2026)', () => {
  it('signed out → 401 everywhere', async () => {
    const { app } = await makeApp();
    for (const [method, url] of [
      ['GET', '/api/v1/imports/templates/tasks'],
      ['POST', '/api/v1/imports/read?kind=tasks'],
      ['POST', '/api/v1/imports/problems'],
      ['GET', '/api/v1/imports/batches'],
      ['POST', '/api/v1/imports/batches/b1/undo'],
      ['POST', '/api/v1/projects/p1/imports/tasks/preview'],
      ['POST', '/api/v1/projects/p1/imports/tasks'],
      ['POST', '/api/v1/imports/users/preview'],
      ['POST', '/api/v1/imports/users'],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode, url).toBe(401);
    }
  });

  it('templates: .xlsx (default) and .csv, named by the server; an unknown kind is 404', async () => {
    const { app } = await makeApp();
    const x = await app.inject({ method: 'GET', url: '/api/v1/imports/templates/users', headers: await auth() });
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.headers['content-disposition']).toContain('MICO360%20users%20import%20template.xlsx');
    expect(inspectXlsx(x.rawPayload).text[0]).toContain('Email');
    const c = await app.inject({ method: 'GET', url: '/api/v1/imports/templates/guests?format=csv', headers: await auth() });
    expect(c.headers['content-type']).toContain('text/csv');
    expect(c.body).toContain('Name,Company,Designation,Email,Phone');
    expect((await app.inject({ method: 'GET', url: '/api/v1/imports/templates/nope', headers: await auth() })).statusCode).toBe(404);
  });

  it('reads an uploaded file: headers, rows and suggested matches; refuses a wrong file in words', async () => {
    const { app } = await makeApp();
    const ok = multipart('tasks.csv', 'Task title,Due\nPour slab,31/12/2026\n');
    const res = await app.inject({ method: 'POST', url: '/api/v1/imports/read?kind=tasks', headers: { ...(await auth()), ...ok.headers }, payload: ok.payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ fileName: 'tasks.csv', headers: ['Task title', 'Due'], rows: [{ rowNumber: 2, cells: ['Pour slab', '31/12/2026'] }], matches: ['title', 'dueDate'] });
    // The kind's fields, for the "Imports as" choices.
    expect(res.json().data.fields[0]).toEqual({ key: 'title', label: 'Title', required: true, hint: 'Required.' });
    expect(res.json().data.fields).toHaveLength(11);
    const bad = multipart('tasks.xls', 'x');
    const refused = await app.inject({ method: 'POST', url: '/api/v1/imports/read?kind=tasks', headers: { ...(await auth()), ...bad.headers }, payload: bad.payload });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toBe('Choose an Excel (.xlsx) or CSV (.csv) file.');
  });

  it('tasks: preview and import go to the service with the project and the person', async () => {
    const { app, calls } = await makeApp();
    const p = await app.inject({ method: 'POST', url: '/api/v1/projects/p1/imports/tasks/preview', headers: await auth('m1'), payload: body });
    expect(p.statusCode).toBe(200);
    expect(calls[0]![1]).toMatchObject({ id: 'm1', roles: ['EMPLOYEE'] });
    expect(calls[0]![2]).toMatchObject({ kind: 'tasks', projectId: 'p1', fileName: 'tasks.csv', matches: ['title'] });
    const r = await app.inject({ method: 'POST', url: '/api/v1/projects/p1/imports/tasks', headers: await auth('m1'), payload: body });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.batch.id).toBe('b1');
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/imports/tasks/preview', headers: await auth('stranger'), payload: body })).statusCode).toBe(403);
  });

  it('users, guests and projects are administrators’ (403 for anyone else); the welcome tick and the company pass through', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'POST', url: '/api/v1/imports/users/preview', headers: await auth('e1'), payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/imports/projects', headers: await auth('e1'), payload: body })).statusCode).toBe(403);
    const r = await app.inject({ method: 'POST', url: '/api/v1/imports/users', headers: await auth('a1', ['ADMIN']), payload: { ...body, sendWelcome: false } });
    expect(r.statusCode).toBe(201);
    expect(calls.at(-1)![2]).toMatchObject({ kind: 'users', sendWelcome: false });
    await app.inject({ method: 'POST', url: '/api/v1/imports/guests/preview', headers: await auth('a1', ['ADMIN']), payload: { ...body, companyId: 'c1' } });
    expect(calls.at(-1)![2]).toMatchObject({ kind: 'guests', companyId: 'c1' });
    expect((await app.inject({ method: 'POST', url: '/api/v1/imports/tasks/preview', headers: await auth('a1', ['ADMIN']), payload: body })).statusCode).toBe(404);
  });

  it('refuses malformed bodies (400): too many rows, a non-text cell', async () => {
    const { app } = await makeApp();
    const many = { ...body, rows: Array.from({ length: 1001 }, (_, i) => ({ rowNumber: i + 2, cells: ['x'] })) };
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/imports/tasks/preview', headers: await auth(), payload: many })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/imports/tasks/preview', headers: await auth(), payload: { ...body, rows: [{ rowNumber: 2, cells: [5] }] } })).statusCode).toBe(400);
  });

  it('the rows with problems come back as an .xlsx, formulas guarded', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/problems',
      headers: await auth(),
      payload: { kind: 'tasks', headers: ['Title'], rows: [{ rowNumber: 3, cells: ['=1+1'], problems: ['No title.'] }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('MICO360%20tasks%20to%20fix.xlsx');
    expect(inspectXlsx(res.rawPayload).text[0]).toEqual(expect.arrayContaining(["'=1+1", 'No title.']));
  });

  it('the person’s own imports, and Undo', async () => {
    const { app, calls } = await makeApp();
    const list = await app.inject({ method: 'GET', url: '/api/v1/imports/batches', headers: await auth('m1') });
    expect(list.json().data).toEqual([batch]);
    const u = await app.inject({ method: 'POST', url: '/api/v1/imports/batches/b1/undo', headers: await auth('m1') });
    expect(u.statusCode).toBe(200);
    expect(u.json().data).toMatchObject({ removed: 1 });
    expect(calls.at(-1)).toEqual(['undo', expect.objectContaining({ id: 'm1' }), 'b1']);
  });
});

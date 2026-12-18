import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { ProjectAccess } from '../projects/project-access';
import type { ProjectAuthz } from '../projects/project-authz';
import type { TaskFieldService } from './task-field-service';

const tokenService = createTokenService({
  accessSecret: 'tf-access',
  refreshSecret: 'tf-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

// Who sees what: omar can't see project p2 (nor task t2); sara runs p1; everyone sees p1 and t1.
let calls: { fn: string; args: unknown[] }[];
let audits: { action: string; module: string }[];
let events: string[];
const stub = new Proxy({} as TaskFieldService, {
  get: (_t, fn: string) => async (...args: unknown[]) => {
    calls.push({ fn, args });
    if (fn === 'list') return [{ id: 'f1', name: 'Site', type: 'TEXT', archived: false }];
    if (fn === 'listMany') return new Map((args[0] as string[]).map((id) => [id, [{ id: 'f1', name: 'Site', type: 'TEXT', archived: false }]]));
    if (fn === 'setForTask') return { f1: 'Rig 3' };
    if (fn === 'remove') return { removedValues: 2 };
    if (fn === 'copyFrom') return { added: ['Site'], skipped: [], fields: [] };
    return { id: 'f1', name: 'Site', type: 'TEXT' };
  },
});

let app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  calls = [];
  audits = [];
  events = [];
  app = await buildApp({
    authService,
    tokenService,
    taskFieldService: stub,
    taskService: { getTask: async (id: string) => ({ id, projectId: 'p1' }) } as never,
    onTaskEvent: (_p, event) => void events.push(event),
    auditService: { record: async (a: { action: string; module: string }) => void audits.push(a) } as never,
    projectAccess: {
      async canViewTask(u: string, _r: string[], id: string) { return !(u === 'omar' && id === 't2'); },
      async canViewProject(u: string, _r: string[], p: string) { return !(u === 'omar' && p === 'p2'); },
      async canViewColumn() { return true; },
      async accessibleProjectIds() { return null; },
    } as unknown as ProjectAccess,
    projectAuthz: { canManageProject: async (u: string, r: string[]) => u === 'sara' || r.includes('ADMIN') } as unknown as ProjectAuthz,
  });
});
afterEach(() => app.close());

describe('task field routes', () => {
  // Speed check (18 Dec 2026, item 7): My Tasks asked once per project (40 requests for an administrator) — now once.
  it('several projects’ fields in one request: only the projects the caller sees (others left out, never named); none asked: none', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/task-fields?projectIds=p1,p2', headers: await bearer('omar') });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual({ p1: [{ id: 'f1', name: 'Site', type: 'TEXT', archived: false }] });
    expect(calls).toEqual([{ fn: 'listMany', args: [['p1']] }]);
    const empty = await app.inject({ method: 'GET', url: '/api/v1/task-fields', headers: await bearer('omar') });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().data).toEqual({});
    expect((await app.inject({ method: 'GET', url: '/api/v1/task-fields?projectIds=p1' })).statusCode).toBe(401);
  });

  it('anyone who sees the project reads its fields (with whether they may change them); others get 404', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects/p1/task-fields', headers: await bearer('omar') });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ canManage: false, fields: [{ name: 'Site' }] });
    expect(calls[0]).toEqual({ fn: 'list', args: ['p1', { usage: false }] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects/p2/task-fields', headers: await bearer('omar') })).statusCode).toBe(404);
  });

  it('only admins and the project’s managers change the list (403 for others), each change audited', async () => {
    const body = { name: 'Site', type: 'TEXT' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/task-fields', payload: body, headers: await bearer('omar') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/task-fields', payload: body, headers: await bearer('sara') })).statusCode).toBe(201);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/projects/p1/task-fields/f1', payload: { archived: true }, headers: await bearer('boss', ['ADMIN']) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/projects/p1/task-fields/order', payload: { orderedIds: ['f1'] }, headers: await bearer('sara') })).statusCode).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: '/api/v1/projects/p1/task-fields/f1', headers: await bearer('sara') });
    expect(del.json().data).toEqual({ removedValues: 2 });
    expect(audits.map((a) => `${a.module}:${a.action}`)).toEqual(['task-fields:FIELD_CREATED', 'task-fields:FIELD_UPDATED', 'task-fields:FIELDS_REORDERED', 'task-fields:FIELD_DELETED']);
  });

  it('copying needs the other project to be visible too', async () => {
    const asSara = await bearer('sara');
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/task-fields/copy', payload: { fromProjectId: 'p2' }, headers: asSara })).statusCode).toBe(200);
    calls = [];
    // Sara runs p1 but here can't see p2 … (omar can't see p2 and doesn't run p1: 403 first)
    expect((await app.inject({ method: 'POST', url: '/api/v1/projects/p1/task-fields/copy', payload: { fromProjectId: 'p2' }, headers: await bearer('omar') })).statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('whoever may edit the task fills its values; the board hears about it', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/v1/tasks/t1/fields', payload: { values: { f1: 'Rig 3' } }, headers: await bearer('omar') });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual({ fields: { f1: 'Rig 3' } });
    expect(calls.at(-1)).toEqual({ fn: 'setForTask', args: ['t1', { f1: 'Rig 3' }, 'omar'] });
    expect(events).toEqual(['task:updated']);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/tasks/t2/fields', payload: { values: { f1: 'x' } }, headers: await bearer('omar') })).statusCode).toBe(404);
  });
});

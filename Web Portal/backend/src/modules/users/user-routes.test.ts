import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildApp } from '../../app';
import { createUserService } from './user-service';
import { createMemoryUserRepository } from './memory-user-repository';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { AuditService } from '../audit/audit-service';
import type { CompanyAccess } from '../companies/company-access';
import { createCompanyMembership } from '../companies/company-membership';
import type { OnCompanyAccessChanged } from '../companies/company-service';

const tokenService = createTokenService({
  accessSecret: 'usr-access',
  refreshSecret: 'usr-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});

let mem: ReturnType<typeof createMemoryUserRepository>;
let audited: { action: string; entityId: string | null }[];
/** What each audited change recorded (its new values), in order. */
let auditedValues: { action: string; entityId: string | null; newValue: unknown; oldValue?: unknown }[];

async function makeApp() {
  mem = createMemoryUserRepository();
  audited = [];
  auditedValues = [];
  const auditService = {
    async record(d: { action: string; entityId?: string | null; newValue?: unknown; oldValue?: unknown }) {
      audited.push({ action: d.action, entityId: d.entityId ?? null });
      auditedValues.push({ action: d.action, entityId: d.entityId ?? null, newValue: d.newValue, ...(d.oldValue !== undefined ? { oldValue: d.oldValue } : {}) });
      return {} as never;
    },
    async list() {
      return [];
    },
  } as unknown as AuditService;
  const userService = createUserService({
    users: mem.repo,
    issueSession: (user) => tokenService.issueTokens(user),
  });
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  return buildApp({ authService, tokenService, userService, auditService, userDepartments: mem.departments });
}
async function token(roles: string[]) {
  return (await tokenService.issueTokens({ id: 'admin', roles })).accessToken;
}
async function tokenFor(id: string, roles: string[]) {
  return (await tokenService.issueTokens({ id, roles })).accessToken;
}

const newUser = { email: 'sara@x.co', username: 'sara', password: 'Password1!', jobTitle: 'Site Engineer', firstName: 'Sara', lastName: 'A' };

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  app = await makeApp();
});

describe('People directory', () => {
  it('lists everyone (names stay readable in history) and says who is active, so pickers can leave the rest out', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const sara = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: newUser })).json().data;
    const omar = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: { ...newUser, email: 'omar@x.co', username: 'omar', firstName: 'Omar' } })).json().data;
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/users/${omar.id}/status`, headers: admin, payload: { status: 'INACTIVE' } })).statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/api/v1/users/directory', headers: { authorization: `Bearer ${await tokenFor(sara.id, ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    const byName = Object.fromEntries(res.json().data.map((u: { username: string; active: boolean }) => [u.username, u.active]));
    expect(byName).toEqual({ sara: true, omar: false });
    // Still nothing sensitive: no email, phone, roles or status word.
    expect(Object.keys(res.json().data[0]).sort()).toEqual(['active', 'avatarUrl', 'colleague', 'firstName', 'id', 'lastActiveAt', 'lastName', 'username']);
    // One company (no companies module wired): everyone is a colleague, as before.
    expect(res.json().data.every((u: { colleague: boolean }) => u.colleague)).toBe(true);
  });
});

describe('People directory with companies', () => {
  async function appWith(known: (id: Record<string, string>) => Map<string, { colleague: boolean }> | 'everyone') {
    const users = createMemoryUserRepository();
    const userService = createUserService({ users: users.repo });
    const made = await Promise.all(
      ['ana', 'amy', 'ben', 'bob', 'adm'].map((n) =>
        userService.createUser({ email: `${n}@x.co`, username: n, password: 'Password1!', firstName: n, lastName: 'X', ...(n === 'adm' ? { roleNames: ['ADMIN'] } : {}) }),
      ),
    );
    const id = Object.fromEntries(made.map((u) => [u.username, u.id]));
    const companyAccess = { knownPeople: async () => known(id) } as unknown as NonNullable<Parameters<typeof buildApp>[0]['companyAccess']>;
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    return { app: await buildApp({ authService, tokenService, userService, companyAccess }), id };
  }
  const directoryOf = async (a: Awaited<ReturnType<typeof appWith>>['app'], userId: string, roles: string[]) =>
    Object.fromEntries(
      (await a.inject({ method: 'GET', url: '/api/v1/users/directory', headers: { authorization: `Bearer ${await tokenFor(userId, roles)}` } }))
        .json()
        .data.map((u: { username: string; colleague: boolean }) => [u.username, u.colleague]),
    );

  it('shows the people you know — colleagues marked, teammates and chat partners not — and administrators; never strangers', async () => {
    const { app: a, id } = await appWith((id) => new Map([[id.amy!, { colleague: true }], [id.ben!, { colleague: false }]]));
    expect(await directoryOf(a, id.ana!, ['EMPLOYEE'])).toEqual({ ana: true, amy: true, ben: false, adm: true });
  });

  it('administrators see everyone, all colleagues', async () => {
    const { app: a, id } = await appWith(() => 'everyone');
    expect(await directoryOf(a, id.adm!, ['ADMIN'])).toEqual({ ana: true, amy: true, ben: true, bob: true, adm: true });
  });
});

describe('Last sign-in in User Management', () => {
  it('the admin list says when each person last signed in (null: never) and when a welcome email went', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const sara = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: newUser })).json().data;
    await app.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: { ...newUser, email: 'omar@x.co', username: 'omar' } });
    mem.signedIn(sara.id, new Date('2026-10-24T05:12:00.000Z'));
    const res = await app.inject({ method: 'GET', url: '/api/v1/users', headers: admin });
    expect(res.statusCode).toBe(200);
    const byName = Object.fromEntries(res.json().data.map((u: { username: string; lastLoginAt: string | null; welcomeSentAt: string | null }) => [u.username, [u.lastLoginAt, u.welcomeSentAt]]));
    expect(byName).toEqual({ sara: ['2026-10-24T05:12:00.000Z', null], omar: [null, null] });
  });

  it('only administrators see it: the people directory leaves it out', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const sara = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: newUser })).json().data;
    mem.signedIn(sara.id, new Date());
    const employee = { authorization: `Bearer ${await tokenFor(sara.id, ['EMPLOYEE'])}` };
    expect((await app.inject({ method: 'GET', url: '/api/v1/users', headers: employee })).statusCode).toBe(403);
    const dir = await app.inject({ method: 'GET', url: '/api/v1/users/directory', headers: employee });
    expect(dir.json().data[0]).not.toHaveProperty('lastLoginAt');
    expect(dir.json().data[0]).not.toHaveProperty('welcomeSentAt');
  });
});

describe('User routes (admin only)', () => {
  it('Designation (owner, 21 Dec 2026): a new person needs one (2 to 120 characters, trimmed); the refusal names the field', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const post = (jobTitle: unknown) => app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: { ...newUser, jobTitle } });
    for (const [value, says] of [[null, 'Enter a designation, such as Site Engineer.'], ['  ', 'Enter a designation, such as Site Engineer.'], ['E', 'A designation has at least 2 characters.'], ['x'.repeat(121), 'A designation has at most 120 characters.']] as const) {
      const r = await post(value);
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toMatchObject({ message: says, details: { fieldErrors: { jobTitle: [says] } } });
    }
    const ok = await post('  Site   Engineer ');
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data).toMatchObject({ jobTitle: 'Site Engineer' });
  });

  it('the Android app in use sends no designation field: its new user is still made, without one', async () => {
    const { jobTitle: _none, ...fromApp } = newUser as typeof newUser & { jobTitle?: string };
    const r = await app.inject({ method: 'POST', url: '/api/v1/users', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: fromApp });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.jobTitle ?? null).toBeNull();
  });

  it('lets an admin create a user (201)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: newUser });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.username).toBe('sara');
    expect(res.json().data.roles).toEqual(['EMPLOYEE']);
  });

  it('rejects a weak password on create (400 WEAK_PASSWORD)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: { ...newUser, password: '123456' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('WEAK_PASSWORD');
  });

  it('forbids an employee from creating a user (403)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` }, payload: newUser });
    expect(res.statusCode).toBe(403);
  });

  it('rejects an unauthenticated list (401)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/users' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a duplicate user (409)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: newUser });
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: { ...newUser, username: 'sara2' } });
    expect(res.statusCode).toBe(409);
  });

  it('re-creates a deleted user’s account with the same email (201, not 500)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = (await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: newUser })).json().data;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/users/${id}`, headers })).statusCode).toBe(204);
    const again = await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: newUser });
    expect(again.statusCode).toBe(201);
  });
});

describe('User profile & role editing', () => {
  async function createSara(roleNames?: string[]) {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: { ...newUser, ...(roleNames ? { roleNames } : {}) } });
    return res.json().data as { id: string };
  }

  it('lets an admin edit email, username and roles (PUT)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = await createSara();
    const res = await app.inject({
      method: 'PUT',
      url: `/api/v1/users/${id}`,
      headers,
      payload: { firstName: 'Sarah', email: 'sarah@x.co', username: 'sarah', roleNames: ['MANAGER'] },
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.email).toBe('sarah@x.co');
    expect(d.username).toBe('sarah');
    expect(d.roles).toEqual(['MANAGER']);
  });

  it('rejects removing every role (400)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = await createSara();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers, payload: { roleNames: [] } });
    expect(res.statusCode).toBe(400);
  });

  it('refuses to demote or deactivate the last active admin (409 LAST_ADMIN)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = await createSara(['ADMIN']);
    const demote = await app.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers, payload: { roleNames: ['EMPLOYEE'] } });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error.code).toBe('LAST_ADMIN');
    const deactivate = await app.inject({ method: 'PATCH', url: `/api/v1/users/${id}/status`, headers, payload: { status: 'INACTIVE' } });
    expect(deactivate.statusCode).toBe(409);
    const remove = await app.inject({ method: 'DELETE', url: `/api/v1/users/${id}`, headers });
    expect(remove.statusCode).toBe(409);
  });

  it('forbids a non-admin from editing a user (403)', async () => {
    const { id } = await createSara();
    const res = await app.inject({
      method: 'PUT',
      url: `/api/v1/users/${id}`,
      headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` },
      payload: { firstName: 'Nope' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('“Show my projects only” from User Management → Manage account (1.22.3)', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });
  const make = async (roleNames: string[], who = 'sara') =>
    (await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { ...newUser, email: `${who}@x.co`, username: who, ...{ roleNames } } })).json().data as { id: string };
  const put = async (id: string, payload: Record<string, unknown>, headers?: Record<string, string>) =>
    app.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: headers ?? (await admin()), payload });
  const listed = async () =>
    Object.fromEntries((await app.inject({ method: 'GET', url: '/api/v1/users', headers: await admin() })).json().data.map((u: { username: string; myProjectsOnly: boolean }) => [u.username, u.myProjectsOnly]));

  it('the user list and a user’s answer say whether it is on (off for everyone at first)', async () => {
    const { id } = await make(['ADMIN']);
    await make(['EMPLOYEE'], 'omar');
    expect(await listed()).toEqual({ sara: false, omar: false });
    const one = await app.inject({ method: 'GET', url: `/api/v1/users/${id}`, headers: await admin() });
    expect(one.json().data.myProjectsOnly).toBe(false);
  });

  it('an administrator turns it on and off for another administrator; the answer and the list show it', async () => {
    const { id } = await make(['ADMIN']);
    const on = await put(id, { myProjectsOnly: true });
    expect(on.statusCode).toBe(200);
    expect(on.json().data.myProjectsOnly).toBe(true);
    expect(await listed()).toEqual({ sara: true });
    const off = await put(id, { myProjectsOnly: false });
    expect(off.json().data.myProjectsOnly).toBe(false);
    expect(await listed()).toEqual({ sara: false });
  });

  it('is saved with the rest of the form, and audited like other user changes', async () => {
    const { id } = await make(['ADMIN']);
    expect((await put(id, { firstName: 'Sarah', myProjectsOnly: true })).statusCode).toBe(200);
    expect(auditedValues.filter((a) => a.action === 'user.update')).toEqual([{ action: 'user.update', entityId: id, oldValue: { firstName: 'Sara', myProjectsOnly: false }, newValue: { firstName: 'Sarah', myProjectsOnly: true } }]);
  });

  it('a change that doesn’t name it leaves it as it was', async () => {
    const { id } = await make(['ADMIN']);
    await put(id, { myProjectsOnly: true });
    expect((await put(id, { lastName: 'B', roleNames: ['ADMIN'] })).json().data.myProjectsOnly).toBe(true);
  });

  it('only administrators have it: turning it on for anyone else is refused and saves nothing; off is harmless', async () => {
    const { id } = await make(['EMPLOYEE']);
    const res = await put(id, { firstName: 'Sarah', myProjectsOnly: true });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toBe('Only administrators and managers have this setting.');
    const after = (await app.inject({ method: 'GET', url: `/api/v1/users/${id}`, headers: await admin() })).json().data;
    expect(after).toMatchObject({ firstName: 'Sara', myProjectsOnly: false });
    expect((await put(id, { myProjectsOnly: false })).statusCode).toBe(200);
  });

  it('judged by the roles the save leaves them with: made an administrator in the same save, it may be turned on', async () => {
    const { id } = await make(['EMPLOYEE']);
    const res = await put(id, { roleNames: ['ADMIN'], myProjectsOnly: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ roles: ['ADMIN'], myProjectsOnly: true });
    // …and taken off the Administrator role in the same save as turning it on: refused.
    const { id: omar } = await make(['ADMIN'], 'omar');
    expect((await put(omar, { roleNames: ['EMPLOYEE'], myProjectsOnly: true })).statusCode).toBe(403);
  });

  it('only administrators may change it for someone: an employee is refused (403)', async () => {
    const { id } = await make(['ADMIN']);
    expect((await put(id, { myProjectsOnly: true }, { authorization: `Bearer ${await tokenFor('emp', ['EMPLOYEE'])}` })).statusCode).toBe(403);
    expect(await listed()).toEqual({ sara: false });
  });

  it('refuses a value that isn’t on or off (400)', async () => {
    const { id } = await make(['ADMIN']);
    for (const myProjectsOnly of ['yes', null, 1]) expect((await put(id, { myProjectsOnly })).statusCode).toBe(400);
  });
});

describe('Training Center: Reports to, Training manager and Department in User Management', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });
  const make = async (who: string, roleNames: string[] = ['EMPLOYEE']) =>
    (await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { ...newUser, email: `${who}@x.co`, username: who, roleNames } })).json().data as { id: string };
  const put = async (id: string, payload: Record<string, unknown>, headers?: Record<string, string>) =>
    app.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: headers ?? (await admin()), payload });
  const row = async (id: string) => (await app.inject({ method: 'GET', url: '/api/v1/users', headers: await admin() })).json().data.find((u: { id: string }) => u.id === id);

  it('the user list and a user’s answer carry reportsToId, trainingManager, departmentId and departmentName', async () => {
    const { id } = await make('sara');
    expect(await row(id)).toMatchObject({ reportsToId: null, trainingManager: false, departmentId: null, departmentName: null });
    const one = (await app.inject({ method: 'GET', url: `/api/v1/users/${id}`, headers: await admin() })).json().data;
    expect(one).toMatchObject({ reportsToId: null, trainingManager: false, departmentId: null, departmentName: null });
  });

  it('Excel import (3 Dec 2026): a designation (job title) — saved trimmed, audited, cleared with an empty value', async () => {
    const { id } = await make('sara');
    expect(await row(id)).toMatchObject({ jobTitle: 'Site Engineer' });
    const res = await put(id, { jobTitle: '  Senior Engineer ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ jobTitle: 'Senior Engineer' });
    expect(auditedValues.filter((a) => a.action === 'user.update').at(-1)!.newValue).toEqual({ jobTitle: 'Senior Engineer' });
    expect((await put(id, { jobTitle: '' })).json().data).toMatchObject({ jobTitle: null });
    expect((await put(id, { jobTitle: 'x'.repeat(121) })).statusCode).toBe(400);
  });

  it('saves Reports to and the Training manager permission, audited by name', async () => {
    const { id } = await make('sara');
    const { id: boss } = await make('omar');
    const res = await put(id, { reportsToId: boss, trainingManager: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ reportsToId: boss, trainingManager: true });
    expect(await row(id)).toMatchObject({ reportsToId: boss, trainingManager: true });
    const entry = auditedValues.filter((a) => a.action === 'user.update').at(-1)!;
    // 1.24.5: only what changed, before → after; Reports to by name.
    expect(entry.oldValue).toEqual({ reportsTo: null, trainingManager: false });
    expect(entry.newValue).toEqual({ reportsTo: 'Sara A', trainingManager: true });
    expect((await put(id, { reportsToId: null, trainingManager: false })).json().data).toMatchObject({ reportsToId: null, trainingManager: false });
  });

  it('refuses themselves, a client and an unknown person as Reports to; a client can’t be a Training manager (400)', async () => {
    const { id } = await make('sara');
    const client = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { ...newUser, email: 'cli@x.co', username: 'cli', roleNames: ['CLIENT'] } })).json();
    // Client accounts are made with the client form; make one straight in the repository.
    const cli = client.data?.id ?? (await mem.repo.create({ email: 'cli@x.co', username: 'cli', passwordHash: 'x', firstName: 'C', lastName: 'L', roleNames: ['CLIENT'] })).id;
    for (const reportsToId of [id, cli, 'nobody']) {
      const res = await put(id, { reportsToId });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.field).toBe('reportsToId');
    }
    expect((await put(cli, { trainingManager: true })).statusCode).toBe(400);
    expect((await put(id, { trainingManager: 'yes' })).statusCode).toBe(400);
    expect((await put(id, { reportsToId: 7 })).statusCode).toBe(400);
  });

  it('a Department by name: found (any case) or made; empty or null clears it; GET /users/departments lists them A–Z', async () => {
    const { id } = await make('sara');
    const { id: omar } = await make('omar');
    const first = await put(id, { departmentName: '  Sales  ' });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ departmentName: 'Sales' });
    const salesId = first.json().data.departmentId as string;
    expect(salesId).toBeTruthy();
    expect((await put(omar, { departmentName: 'sales' })).json().data).toMatchObject({ departmentId: salesId, departmentName: 'Sales' });
    await put(omar, { departmentName: 'Engineering' });
    const list = await app.inject({ method: 'GET', url: '/api/v1/users/departments', headers: await admin() });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((d: { name: string }) => d.name)).toEqual(['Engineering', 'Sales']);
    expect(await row(omar)).toMatchObject({ departmentName: 'Engineering' });
    const changed = auditedValues.filter((a) => a.action === 'user.update').at(-1)!;
    // 1.24.5: the department by name, before → after.
    expect(changed.oldValue).toEqual({ department: 'Sales' });
    expect(changed.newValue).toEqual({ department: 'Engineering' });
    expect((await put(id, { departmentName: '' })).json().data).toMatchObject({ departmentId: null, departmentName: null });
    expect((await put(omar, { departmentName: null })).json().data).toMatchObject({ departmentId: null, departmentName: null });
  });

  it('a Department name wins over a departmentId sent with it; names over 80 characters are refused', async () => {
    const { id } = await make('sara');
    const res = await put(id, { departmentId: 'ignored', departmentName: 'Finance' });
    expect(res.json().data.departmentName).toBe('Finance');
    expect((await put(id, { departmentName: 'x'.repeat(81) })).statusCode).toBe(400);
  });

  it('final review: a typed name the server refuses (a company’s department) saves nothing at all — not even the other changes', async () => {
    const { id } = await make('sara');
    const { id: boss } = await make('omar');
    mem.companyDepartment('Site Works');
    const before = auditedValues.length;
    const refused = await put(id, { reportsToId: boss, departmentName: 'Site Works' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('NAME_TAKEN');
    expect(await row(id)).toMatchObject({ reportsToId: null, departmentName: null });
    expect(auditedValues.length).toBe(before);
  });

  it('M19: a refused save makes no department (every other check comes first)', async () => {
    const { id } = await make('rami');
    const refused = await put(id, { departmentName: 'Never Made', reportsToId: id });
    expect(refused.statusCode).toBe(400);
    const list = await app.inject({ method: 'GET', url: '/api/v1/users/departments', headers: await admin() });
    expect((list.json().data as { name: string }[]).map((d) => d.name)).not.toContain('Never Made');
    expect((await put(id, { departmentName: 'Made Now' })).json().data).toMatchObject({ departmentName: 'Made Now' });
  });

  it('only administrators: an employee is refused the departments list and these changes (403)', async () => {
    const { id } = await make('sara');
    const emp = { authorization: `Bearer ${await tokenFor(id, ['EMPLOYEE'])}` };
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/departments', headers: emp })).statusCode).toBe(403);
    expect((await put(id, { trainingManager: true }, emp)).statusCode).toBe(403);
  });
});

describe('Account lockout (admin view + unlock)', () => {
  it('shows the lock state in the user list and lets an admin unlock (audited)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = (await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: newUser })).json().data;
    mem.lock(id, new Date(Date.now() + 15 * 60_000));

    const list = await app.inject({ method: 'GET', url: '/api/v1/users', headers });
    expect(list.json().data.find((u: { id: string }) => u.id === id).locked).toBe(true);

    const res = await app.inject({ method: 'POST', url: `/api/v1/users/${id}/unlock`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.locked).toBe(false);
    expect(audited).toContainEqual({ action: 'user.unlock', entityId: id });
  });

  it('forbids a non-admin from unlocking (403)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/users/u0/unlock', headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(403);
  });
});

describe('Password management', () => {
  async function createSara() {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers, payload: newUser });
    return res.json().data as { id: string };
  }

  it('lets an admin reset a user’s password (204)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = await createSara();
    const res = await app.inject({ method: 'POST', url: `/api/v1/users/${id}/password`, headers, payload: { password: 'FreshPass1!' } });
    expect(res.statusCode).toBe(204);
  });

  it('forbids a non-admin from resetting another user’s password (403)', async () => {
    const { id } = await createSara();
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/users/${id}/password`,
      headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` },
      payload: { password: 'FreshPass1!' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects an admin reset with a password that fails the policy (400)', async () => {
    const headers = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const { id } = await createSara();
    for (const password of ['123', '123456', 'aaaaaaaa']) {
      const res = await app.inject({ method: 'POST', url: `/api/v1/users/${id}/password`, headers, payload: { password } });
      expect(res.statusCode).toBe(400);
    }
  });

  it('changes your own password and returns a fresh session (200)', async () => {
    const { id } = await createSara();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users/me/password',
      headers: { authorization: `Bearer ${await tokenFor(id, ['EMPLOYEE'])}` },
      payload: { currentPassword: 'Password1!', newPassword: 'NextPass1!' },
    });
    expect(res.statusCode).toBe(200);
    const { accessToken, refreshToken } = res.json().data;
    expect(typeof refreshToken).toBe('string');
    const claims = tokenService.verifyAccess(accessToken);
    expect(claims.sub).toBe(id);
    expect(claims.ver).toBe(mem.tokenVersion(id));
  });

  it('rejects a weak new password on self change (400 WEAK_PASSWORD)', async () => {
    const { id } = await createSara();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users/me/password',
      headers: { authorization: `Bearer ${await tokenFor(id, ['EMPLOYEE'])}` },
      payload: { currentPassword: 'Password1!', newPassword: 'aaaaaa' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('WEAK_PASSWORD');
  });

  it('rejects a self password change when the current password is wrong (400)', async () => {
    const { id } = await createSara();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users/me/password',
      headers: { authorization: `Bearer ${await tokenFor(id, ['EMPLOYEE'])}` },
      payload: { currentPassword: 'WRONG', newPassword: 'NextPass1!' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('requires authentication to change own password (401)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/users/me/password', payload: { currentPassword: 'x', newPassword: 'NextPass1!' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('Download my data (GET /users/me/export)', () => {
  function exportApp(exported: { calls: string[] }) {
    const auditService = {
      async record(d: { action: string; entityId?: string | null }) {
        audited.push({ action: d.action, entityId: d.entityId ?? null });
        return {} as never;
      },
      async list() { return []; },
    } as unknown as AuditService;
    audited = [];
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const userService = createUserService({ users: createMemoryUserRepository().repo, issueSession: (user) => tokenService.issueTokens(user) });
    return buildApp({
      authService,
      tokenService,
      userService,
      auditService,
      dataExporter: async (userId) => {
        exported.calls.push(userId);
        if (userId === 'gone') return null;
        return {
          exportedAt: '2026-09-28T22:30:00.000Z', // already 29 September in Muscat
          profile: { id: userId, firstName: 'سارة' },
          projects: [], tasksAssignedToMe: [], tasksICreated: [], comments: [], attachments: [],
          chatMessages: [], meetingNotes: [], actionItems: [], activity: [], accountEvents: [], micoAiChats: [], monthlyReports: [], monthlyReportComments: [], monthlyReportFiles: [], managementReports: [], birthdays: { greetings: [], lastAsked: null, toldAbout: [] },
          learning: { choices: null, days: [], milestones: [], courseReminders: [] }, starredProjects: [], starredTasks: [],
        };
      },
    });
  }

  it('sends the signed-in person their own data as a JSON download and records it', async () => {
    const exported = { calls: [] as string[] };
    const app = await exportApp(exported);
    const res = await app.inject({ method: 'GET', url: '/api/v1/users/me/export', headers: { authorization: `Bearer ${await tokenFor('u7', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="mico360-my-data-2026-09-29.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json().profile).toEqual({ id: 'u7', firstName: 'سارة' });
    expect(exported.calls).toEqual(['u7']);
    expect(audited).toContainEqual({ action: 'user.data_exported', entityId: 'u7' });
  });

  it('needs a signed-in user', async () => {
    const app = await exportApp({ calls: [] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/export' })).statusCode).toBe(401);
  });

  it('answers 404 for an account that no longer exists', async () => {
    const app = await exportApp({ calls: [] });
    const res = await app.inject({ method: 'GET', url: '/api/v1/users/me/export', headers: { authorization: `Bearer ${await tokenFor('gone', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(404);
  });
});

describe('People’s companies (User Management)', () => {
  /** A site with these companies (active unless said), people in them, and the membership rules wired. */
  async function companiesApp(companies: { id: string; name: string; status?: 'ACTIVE' | 'ARCHIVED' }[]) {
    const m = createMemoryUserRepository();
    for (const c of companies) m.addCompany({ id: c.id, name: c.name, code: c.id.toUpperCase(), status: c.status });
    const onAccess = vi.fn<OnCompanyAccessChanged>();
    const records: { module: string; action: string; entityId: string | null; newValue?: unknown }[] = [];
    const auditService = {
      async record(d: { module: string; action: string; entityId?: string | null; newValue?: unknown }) {
        records.push({ module: d.module, action: d.action, entityId: d.entityId ?? null, newValue: d.newValue });
        return {} as never;
      },
      async list() {
        return [];
      },
    } as unknown as AuditService;
    const userService = createUserService({ users: m.repo });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    // The picked company is checked by the access module; here every pick is usable.
    const companyAccess = { checkPick: async (_v: unknown, pick: string | null) => pick } as unknown as CompanyAccess;
    const companyMembership = createCompanyMembership({ store: m.membershipStore, onAccessChanged: onAccess, audit: auditService });
    const built = await buildApp({ authService, tokenService, userService, auditService, companyAccess, companyMembership });
    const person = async (firstName: string, lastName: string, companyIds: string[], roleNames = ['EMPLOYEE']) =>
      (await m.repo.create({ email: `${firstName}@x.co`, username: firstName.toLowerCase(), passwordHash: 'x', firstName, lastName, roleNames, companyIds, primaryCompanyId: companyIds[0] ?? null })).id;
    return { app: built, mem: m, onAccess, records, person };
  }
  const adminHeaders = async (extra: Record<string, string> = {}) => ({ authorization: `Bearer ${await token(['ADMIN'])}`, ...extra });
  const newEmployee = { email: 'nia@x.co', username: 'nia', password: 'Password1!', jobTitle: 'Site Engineer', firstName: 'Nia', lastName: 'New' };
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  const TWO = [{ id: 'A', name: 'Alpha Co' }, { id: 'B', name: 'Beta Co' }];

  it('a new employee needs a company when the site has several; the picked company is the default', async () => {
    const { app: a } = await companiesApp(TWO);
    const refused = await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders(), payload: newEmployee });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toBe('Choose at least one company.');
    expect((await a.inject({ method: 'GET', url: '/api/v1/users', headers: await adminHeaders() })).json().data).toEqual([]); // no account was made
    const made = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders({ 'x-company-id': 'B' }), payload: newEmployee })).json().data;
    expect(made.companies.map((c: { id: string }) => c.id)).toEqual(['B']);
    expect(made.primaryCompanyId).toBe('B');
  });

  it('with one active company a new person goes into it', async () => {
    const { app: a } = await companiesApp([{ id: 'prolens', name: 'Prolens Projects LLC' }, { id: 'old', name: 'Old Co', status: 'ARCHIVED' }]);
    const made = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders(), payload: newEmployee })).json().data;
    expect(made).toMatchObject({ companies: [{ id: 'prolens', name: 'Prolens Projects LLC', code: 'PROLENS' }], primaryCompanyId: 'prolens' });
  });

  it('companies and a primary company on create; the primary must be one of them', async () => {
    const { app: a } = await companiesApp(TWO);
    const made = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders(), payload: { ...newEmployee, companyIds: ['A', 'B'], primaryCompanyId: 'B' } })).json().data;
    expect(made).toMatchObject({ companies: [{ id: 'A' }, { id: 'B' }], primaryCompanyId: 'B' });
    const wrong = await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders(), payload: { ...newEmployee, email: 'z@x.co', username: 'zed', companyIds: ['A'], primaryCompanyId: 'B' } });
    expect(wrong.json().error.message).toBe('The primary company must be one of this person’s companies.');
    const admin = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: await adminHeaders(), payload: { ...newEmployee, email: 'ad@x.co', username: 'adm', roleNames: ['ADMIN'] } })).json().data;
    expect(admin).toMatchObject({ companies: [], primaryCompanyId: null }); // administrators may have none
  });

  it('the primary company must be one of theirs; a change takes effect at once', async () => {
    const { app: a, person, onAccess, records } = await companiesApp(TWO);
    const ana = await person('Ana', 'Alpha', ['A']);
    expect((await a.inject({ method: 'PUT', url: `/api/v1/users/${ana}`, headers: await adminHeaders(), payload: { primaryCompanyId: 'B' } })).json().error.message).toBe('The primary company must be one of this person’s companies.');
    const both = (await a.inject({ method: 'PUT', url: `/api/v1/users/${ana}`, headers: await adminHeaders(), payload: { companyIds: ['A', 'B'], primaryCompanyId: 'B' } })).json().data;
    expect(both).toMatchObject({ companies: [{ id: 'A' }, { id: 'B' }], primaryCompanyId: 'B' });
    expect(onAccess).toHaveBeenLastCalledWith([ana]);
    expect(records.at(-1)).toMatchObject({ module: 'users', action: 'user.update', entityId: ana });
    expect(records.some((r) => r.action === 'user.companies' && r.entityId === ana)).toBe(true);
  });

  it('an employee keeps at least one company, and a refused change saves nothing', async () => {
    const { app: a, person, mem: m } = await companiesApp(TWO);
    const ana = await person('Ana', 'Alpha', ['A']);
    const refused = await a.inject({ method: 'PUT', url: `/api/v1/users/${ana}`, headers: await adminHeaders(), payload: { firstName: 'Anna', companyIds: [] } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toEqual({ code: 'LAST_COMPANY', message: 'Ana Alpha must keep at least one company. Add another company first.' });
    expect((await m.repo.findById(ana))!.firstName).toBe('Ana');
  });

  it('filters people by company, or those with none', async () => {
    const { app: a, person } = await companiesApp(TWO);
    const [ana, amy, cat, ben] = [await person('Ana', 'A', ['A']), await person('Amy', 'A', ['A']), await person('Cat', 'AB', ['A', 'B']), await person('Ben', 'B', ['B'])];
    const adminId = await person('Root', 'Admin', [], ['ADMIN']);
    expect(ids((await a.inject({ method: 'GET', url: '/api/v1/users?companyId=A', headers: await adminHeaders() })).json().data)).toEqual([ana, amy, cat].sort());
    expect(ids((await a.inject({ method: 'GET', url: '/api/v1/users?companyId=B', headers: await adminHeaders() })).json().data)).toEqual([cat, ben].sort());
    expect(ids((await a.inject({ method: 'GET', url: '/api/v1/users?companyId=none', headers: await adminHeaders() })).json().data)).toEqual([adminId]);
    expect((await a.inject({ method: 'GET', url: '/api/v1/users', headers: await adminHeaders() })).json().data).toHaveLength(5);
  });

  it('bulk: adds and removes, and says who it couldn’t change', async () => {
    const { app: a, person, records } = await companiesApp(TWO);
    const ana = await person('Ana', 'Alpha', ['A']);
    const bob = await person('Bob', 'Betaonly', ['B']);
    const r = (await a.inject({ method: 'POST', url: '/api/v1/users/companies', headers: await adminHeaders(), payload: { userIds: [ana, bob], removeCompanyIds: ['A'] } })).json().data;
    expect(r).toEqual({ changed: 0, refused: [{ userId: ana, name: 'Ana Alpha', reason: 'Ana Alpha must keep at least one company. Add another company first.' }] }); // bob isn't in A: nothing to change
    const added = (await a.inject({ method: 'POST', url: '/api/v1/users/companies', headers: await adminHeaders(), payload: { userIds: [ana, bob], addCompanyIds: ['A', 'B'] } })).json().data;
    expect(added).toEqual({ changed: 2, refused: [] });
    expect(records.at(-1)).toMatchObject({ module: 'users', action: 'user.companies.bulk', newValue: { userIds: [ana, bob], addCompanyIds: ['A', 'B'], removeCompanyIds: [] } });
    expect((await a.inject({ method: 'POST', url: '/api/v1/users/companies', headers: await adminHeaders(), payload: { userIds: Array(201).fill(ana) } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/v1/users/companies', headers: await adminHeaders(), payload: { userIds: [ana] } })).statusCode).toBe(400); // nothing to add or remove
    const employee = { authorization: `Bearer ${await tokenFor(ana, ['EMPLOYEE'])}` };
    expect((await a.inject({ method: 'POST', url: '/api/v1/users/companies', headers: employee, payload: { userIds: [ana], addCompanyIds: ['B'] } })).statusCode).toBe(403);
  });
});

// 1.23 Client accounts: made with the client form (POST /clients); never mixed with staff roles.
describe('User Management and client accounts', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });
  const makeClient = async () => (await mem.repo.create({ email: 'cliff@client.co', username: 'cliff', passwordHash: 'x', firstName: 'Cliff', lastName: 'Client', roleNames: ['CLIENT'] })).id;

  it('POST /users refuses the Client role: client accounts are made with the client form', async () => {
    for (const roleNames of [['CLIENT'], ['CLIENT', 'EMPLOYEE']]) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { ...newUser, roleNames } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('USE_CLIENT_FORM');
    }
  });

  it('PUT /users/:id can’t turn staff into a client or a client into staff (409 ROLE_CHANGE_NOT_OFFERED)', async () => {
    const sara = (await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: newUser })).json().data;
    const toClient = await app.inject({ method: 'PUT', url: `/api/v1/users/${sara.id}`, headers: await admin(), payload: { roleNames: ['CLIENT'] } });
    expect(toClient.statusCode).toBe(409);
    expect(toClient.json().error.code).toBe('ROLE_CHANGE_NOT_OFFERED');
    const cliff = await makeClient();
    for (const roleNames of [['ADMIN'], ['EMPLOYEE'], ['CLIENT', 'ADMIN']]) {
      const res = await app.inject({ method: 'PUT', url: `/api/v1/users/${cliff}`, headers: await admin(), payload: { roleNames } });
      expect(res.statusCode, roleNames.join()).toBeGreaterThanOrEqual(400);
      expect((await mem.repo.findById(cliff))!.roles).toEqual(['CLIENT']);
    }
    // Their name and email can still be changed here.
    const renamed = await app.inject({ method: 'PUT', url: `/api/v1/users/${cliff}`, headers: await admin(), payload: { firstName: 'Clifford', roleNames: ['CLIENT'] } });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().data.firstName).toBe('Clifford');
  });

  it('the list shows client accounts with their Client role (the page badges them)', async () => {
    const cliff = await makeClient();
    const res = await app.inject({ method: 'GET', url: '/api/v1/users', headers: await admin() });
    expect(res.json().data.find((u: { id: string }) => u.id === cliff)).toMatchObject({ roles: ['CLIENT'] });
  });

  it('the people directory never lists a client account, not even for an administrator', async () => {
    const cliff = await makeClient();
    await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: newUser });
    const res = await app.inject({ method: 'GET', url: '/api/v1/users/directory', headers: await admin() });
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((u: { id: string }) => u.id);
    expect(ids).not.toContain(cliff);
    expect(res.json().data.map((u: { username: string }) => u.username)).toContain('sara');
  });

  it('a client account’s session is refused on every User Management route', async () => {
    const cliff = await makeClient();
    const headers = { authorization: `Bearer ${await tokenFor(cliff, ['CLIENT'])}` };
    for (const [method, url] of [['GET', '/api/v1/users'], ['GET', '/api/v1/users/directory'], ['GET', `/api/v1/users/${cliff}`], ['POST', '/api/v1/users/me/avatar']] as const) {
      const res = await app.inject({ method, url, headers });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code, url).toBe('CLIENT_NOT_ALLOWED');
    }
  });
});

describe('your own account and photo (avatar hotfix follow-ups, 11 Nov)', () => {
  // A 1×1 PNG: the upload checks the bytes are the picture type they claim to be.
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const BOUNDARY = '----mico360avatarboundary';
  const upload = (content: Buffer) =>
    Buffer.concat([
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="me.png"\r\nContent-Type: image/png\r\n\r\n`),
      content,
      Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
    ]);

  async function appWithPhotos() {
    const saved: Buffer[] = [];
    const prepared: Array<{ url: string; bytes: number }> = [];
    mem = createMemoryUserRepository();
    const userService = createUserService({ users: mem.repo, issueSession: (user) => tokenService.issueTokens(user) });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const storage = {
      async save(f: { content: Buffer }) {
        saved.push(f.content);
        return { storageKey: '0b2f6c1e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png', url: '/uploads/0b2f6c1e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png', sizeBytes: f.content.length };
      },
      async remove() {},
    };
    const avatarFaces = { async prepare(url: string, content: Buffer) { prepared.push({ url, bytes: content.length }); } };
    const a = await buildApp({ authService, tokenService, userService, chatAttachmentStorage: storage as never, avatarFaces });
    return { a, saved, prepared };
  }

  it('GET /users/me: what is missing from their own profile — left out when the check fails (the page still opens)', async () => {
    const a = createMemoryUserRepository();
    const service = createUserService({ users: a.repo, issueSession: (user) => tokenService.issueTokens(user) });
    const auth = createAuthService({ users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} }, maxAttempts: 5 });
    const state = { missing: ['phone' as const], total: 5, guideDue: true, birthdayDeclined: false };
    let broken = false;
    const world = await buildApp({ authService: auth, tokenService, userService: service, profileSetup: { mine: async () => { if (broken) throw new Error('down'); return state; } } as never });
    const sara = await a.repo.create({ email: 'sara@x.co', username: 'sara', passwordHash: 'x', firstName: 'Sara', lastName: 'A', roleNames: ['EMPLOYEE'] });
    const me = async (roles: string[]) => (await world.inject({ method: 'GET', url: '/api/v1/users/me', headers: { authorization: `Bearer ${await tokenFor(sara.id, roles)}` } })).json().data;
    expect((await me(['EMPLOYEE'])).profile).toEqual(state);
    broken = true;
    const without = await me(['EMPLOYEE']);
    expect(without).toMatchObject({ firstName: 'Sara' });
    expect(without).not.toHaveProperty('profile');
  });

  it('GET /users/me: the signed-in person’s name and current photo (the header’s face reads it on every load)', async () => {
    const { a } = await appWithPhotos();
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const sara = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: newUser })).json().data;
    const headers = { authorization: `Bearer ${await tokenFor(sara.id, ['EMPLOYEE'])}` };
    const before = await a.inject({ method: 'GET', url: '/api/v1/users/me', headers });
    expect(before.statusCode).toBe(200);
    expect(before.json().data).toEqual({ id: sara.id, email: 'sara@x.co', username: 'sara', firstName: 'Sara', lastName: 'A', roles: expect.any(Array), avatarUrl: null, jobTitle: 'Site Engineer', companyName: null, departmentName: null });
    const up = await a.inject({ method: 'POST', url: '/api/v1/users/me/avatar', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, payload: upload(PNG) });
    expect(up.statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/v1/users/me', headers })).json().data.avatarUrl).toBe('/uploads/0b2f6c1e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png');
    expect((await a.inject({ method: 'GET', url: '/api/v1/users/me' })).statusCode).toBe(401);
  });

  it('an upload keeps the original and also makes its face copy, from the same bytes', async () => {
    const { a, saved, prepared } = await appWithPhotos();
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const sara = (await a.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: newUser })).json().data;
    const headers = { authorization: `Bearer ${await tokenFor(sara.id, ['EMPLOYEE'])}`, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` };
    expect((await a.inject({ method: 'POST', url: '/api/v1/users/me/avatar', headers, payload: upload(PNG) })).statusCode).toBe(200);
    expect(saved).toEqual([PNG]);
    expect(prepared).toEqual([{ url: '/uploads/0b2f6c1e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png', bytes: PNG.length }]);
  });

  it('a client account’s session can’t read /users/me (clients have the portal’s own)', async () => {
    const { a } = await appWithPhotos();
    const res = await a.inject({ method: 'GET', url: '/api/v1/users/me', headers: { authorization: `Bearer ${await tokenFor('cliff', ['CLIENT'])}` } });
    expect(res.statusCode).toBe(403);
  });
});

describe('1.24.5: the audit log of a saved account lists only what really changed', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });
  const make = async (who: string, roleNames: string[] = ['EMPLOYEE']) =>
    (await app.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { ...newUser, email: `${who}@x.co`, username: who, firstName: who === 'sara' ? 'Sara' : 'Omar', roleNames } })).json().data as { id: string };
  const put = async (id: string, payload: Record<string, unknown>) => app.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: await admin(), payload });
  // What Manage account sends on every Save: the whole form, changed or not.
  const wholeForm = { firstName: 'Sara', lastName: 'A', email: 'sara@x.co', username: 'sara', departmentId: null, roleNames: ['EMPLOYEE'], myProjectsOnly: false, reportsToId: null, trainingManager: false, appreciationManager: false, departmentName: '' };
  const updates = () => auditedValues.filter((a) => a.action === 'user.update');

  it('a Save that changes only the status records no profile change — the status entry says before → after', async () => {
    const { id } = await make('sara');
    expect((await put(id, wholeForm)).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/users/${id}/status`, headers: await admin(), payload: { status: 'SUSPENDED' } })).statusCode).toBe(200);
    expect(updates()).toEqual([]);
    expect(auditedValues.filter((a) => a.action === 'user.status')).toEqual([{ action: 'user.status', entityId: id, oldValue: { status: 'ACTIVE' }, newValue: { status: 'SUSPENDED' } }]);
  });

  it('the whole form with one field changed: only that field, before → after', async () => {
    const { id } = await make('sara');
    expect((await put(id, { ...wholeForm, lastName: 'Ahmed' })).statusCode).toBe(200);
    expect(updates()).toEqual([{ action: 'user.update', entityId: id, oldValue: { lastName: 'A' }, newValue: { lastName: 'Ahmed' } }]);
  });

  it('roles before → after; an unchanged role list is left out', async () => {
    const { id } = await make('sara');
    await put(id, { ...wholeForm, roleNames: ['MANAGER', 'EMPLOYEE'] });
    expect(updates().at(-1)).toEqual({ action: 'user.update', entityId: id, oldValue: { roles: ['EMPLOYEE'] }, newValue: { roles: ['EMPLOYEE', 'MANAGER'] } });
    await put(id, { ...wholeForm, roleNames: ['EMPLOYEE', 'MANAGER'] });
    expect(updates()).toHaveLength(1);
  });

  it('Reports to changed between two people with the same name is still recorded, told apart by username (review)', async () => {
    const { id } = await make('sara');
    const { id: omar } = await make('omar');
    const { id: omar2 } = await make('omar2');
    await put(id, { reportsToId: omar });
    await put(id, { reportsToId: omar2 });
    expect(updates().at(-1)).toEqual({ action: 'user.update', entityId: id, oldValue: { reportsTo: 'Omar A (@omar)' }, newValue: { reportsTo: 'Omar A (@omar2)' } });
  });

  it('never records a password or a secret field, and nothing for a save that changes nothing', async () => {
    const { id } = await make('sara');
    await put(id, wholeForm);
    await put(id, { firstName: 'Sara' });
    expect(updates()).toEqual([]);
  });
});

// Data policy (owner, 12 Dec 2026): "Remove personal data…" on Edit user — administrators only, the current email typed
// to confirm, audited without the old personal data.
describe('Remove personal data', () => {
  async function appWith(remover: { remove: (id: string, email: string) => Promise<{ formerName: string; oldAvatarUrl: string | null }> }) {
    const recorded: { action: string; entityId: string | null; newValue: unknown; oldValue?: unknown }[] = [];
    const auditService = {
      async record(d: { action: string; entityId?: string | null; newValue?: unknown; oldValue?: unknown }) {
        recorded.push({ action: d.action, entityId: d.entityId ?? null, newValue: d.newValue, ...(d.oldValue !== undefined ? { oldValue: d.oldValue } : {}) });
        return {} as never;
      },
      async list() {
        return [];
      },
    } as unknown as AuditService;
    const users = createMemoryUserRepository();
    const userService = createUserService({ users: users.repo });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const built = await buildApp({ authService, tokenService, userService, auditService, personalDataRemover: remover });
    return { app: built, recorded };
  }

  it('an administrator removes it with the current email; the audit log keeps only the new name', async () => {
    const calls: [string, string][] = [];
    const { app: a, recorded } = await appWith({ async remove(id, email) { calls.push([id, email]); return { formerName: 'Former user 4821', oldAvatarUrl: null }; } });
    const res = await a.inject({ method: 'POST', url: '/api/v1/users/u-zee/personal-data/remove', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: { confirmEmail: 'zee@contoso.test' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ formerName: 'Former user 4821' });
    expect(calls).toEqual([['u-zee', 'zee@contoso.test']]);
    expect(recorded).toEqual([{ action: 'user.personal-data.remove', entityId: 'u-zee', newValue: { formerName: 'Former user 4821' } }]);
    expect(JSON.stringify(recorded)).not.toContain('zee@contoso.test');
  });

  it('is for administrators only, and needs the email typed', async () => {
    const { app: a, recorded } = await appWith({ async remove() { throw new Error('must not run'); } });
    const employee = await a.inject({ method: 'POST', url: '/api/v1/users/u-zee/personal-data/remove', headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` }, payload: { confirmEmail: 'zee@contoso.test' } });
    expect(employee.statusCode).toBe(403);
    const empty = await a.inject({ method: 'POST', url: '/api/v1/users/u-zee/personal-data/remove', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: {} });
    expect(empty.statusCode).toBe(400);
    expect(recorded).toEqual([]);
  });
});

describe('Department Management: a person’s department is checked only when it changes (design §8)', () => {
  let checked: Array<{ departmentId: string | null; companyIds: string[] }>;
  let deptApp: Awaited<ReturnType<typeof buildApp>>;
  beforeEach(async () => {
    const base = await makeApp();
    await base.close();
    checked = [];
    const userService = createUserService({ users: mem.repo, issueSession: (user) => tokenService.issueTokens(user) });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    deptApp = await buildApp({
      authService,
      tokenService,
      userService,
      userDepartments: mem.departments,
      userDepartmentCheck: async (departmentId, companyIds) => {
        checked.push({ departmentId, companyIds });
        if (departmentId === 'other-company') throw new (await import('../../lib/http-errors')).ValidationError('Choose a department that belongs to this person’s company.');
      },
    });
  });
  const admin = async () => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id: 'admin', roles: ['ADMIN'] })).accessToken}` });

  it('a new department of another company is refused (400); unchanged it isn’t checked, so other edits save', async () => {
    const made = await deptApp.inject({ method: 'POST', url: '/api/v1/users', headers: await admin(), payload: { email: 'amal@contoso.com', username: 'amal', jobTitle: 'Site Engineer', firstName: 'Amal', lastName: 'Haddad', password: 'Passw0rd!x', roleNames: ['EMPLOYEE'] } });
    expect(made.statusCode).toBe(201);
    const id = made.json().data.id as string;
    expect((await deptApp.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: await admin(), payload: { departmentId: 'other-company' } })).statusCode).toBe(400);
    await mem.repo.update(id, { departmentId: 'other-company' }); // as if they left its company since
    checked = [];
    const res = await deptApp.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: await admin(), payload: { firstName: 'Amala', departmentId: 'other-company' } });
    expect(res.statusCode).toBe(200);
    expect(checked).toEqual([]);
    expect((await deptApp.inject({ method: 'PUT', url: `/api/v1/users/${id}`, headers: await admin(), payload: { departmentId: null } })).statusCode).toBe(200);
    expect(checked).toEqual([{ departmentId: null, companyIds: [] }]);
    await deptApp.close();
  });
});

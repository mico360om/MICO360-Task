import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthGuard } from '../auth/auth-guard';
import { HttpError } from '../../lib/http-errors';
import { createProfileSetupService, type ProfileFacts, type ProfileSetupStore } from './profile-setup-service';
import { registerProfileSetupRoutes } from './profile-setup-routes';

let who = { id: 'u1', email: 'u@x.y', roles: ['EMPLOYEE'] as string[] };
const guard = {
  authenticate: async (req: { user?: unknown }) => void (req.user = who),
  requireRoles: () => async () => undefined,
} as unknown as AuthGuard;

const facts = (o: Partial<ProfileFacts> = {}): ProfileFacts => ({
  firstName: 'Sara', lastName: 'Contoso', jobTitle: null, smsPhone: null, avatarUrl: null, birthMonth: null, birthDay: null, birthdayDeclined: false,
  staff: true, mustChangePassword: false, guideShown: false, ...o,
});
const DONE = { jobTitle: 'Engineer', smsPhone: '+96891234567', avatarUrl: '/a', birthMonth: 1, birthDay: 2 };
const asked: unknown[] = [];
function memory(f: ProfileFacts | null): ProfileSetupStore {
  return {
    facts: async () => (f ? { ...f } : null),
    claimGuide: async () => (f!.guideShown ? false : ((f!.guideShown = true), true)),
    setDeclined: async (_id, declined) => (f!.birthMonth ? false : ((f!.birthdayDeclined = declined), true)),
    setDesignation: async (_id, v) => (f!.jobTitle ? false : ((f!.jobTitle = v), true)),
    designations: async (scope) => (asked.push(scope), ['Accountant', 'Site Engineer']),
  };
}
let app: FastifyInstance;
const audit = vi.fn(async (_e: unknown) => undefined);
async function start(f: ProfileFacts | null) {
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: { message: 'Check the details.' } });
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    return reply.status(500).send({ error: { message: String(err) } });
  });
  const service = createProfileSetupService({ store: memory(f), audit });
  await registerProfileSetupRoutes(app, { service, guard });
  return service;
}
beforeEach(() => { who = { id: 'u1', email: 'u@x.y', roles: ['EMPLOYEE'] }; audit.mockClear(); asked.length = 0; });
afterEach(() => app.close());

describe('the person’s own profile state', () => {
  it('says what is missing, and that the guide is still to open', async () => {
    const s = await start(facts());
    expect(await s.mine('u1')).toEqual({ missing: ['designation', 'phone', 'photo', 'birthday'], total: 5, guideDue: true, birthdayDeclined: false });
  });
  it('the guide is not due when it was shown, when nothing is missing, or while the password must be changed', async () => {
    expect((await (await start(facts({ guideShown: true }))).mine('u1'))!.guideDue).toBe(false);
    // TRAINING_TOUR_AUTO=off (test servers): never by itself, like the first-time tour.
    const off = createProfileSetupService({ store: { facts: async () => facts() } as never, auto: false });
    expect((await off.mine('u1'))!.guideDue).toBe(false);
    expect((await (await start(facts(DONE))).mine('u1'))!.guideDue).toBe(false);
    expect((await (await start(facts({ mustChangePassword: true }))).mine('u1'))!.guideDue).toBe(false);
  });
  it('clients (and unknown people) have none', async () => {
    expect(await (await start(facts({ staff: false }))).mine('u1')).toBeNull();
    expect(await (await start(null)).mine('u1')).toBeNull();
  });
});

describe('POST /users/me/profile-setup/shown', () => {
  const shown = () => app.inject({ method: 'POST', url: '/users/me/profile-setup/shown' });
  it('the window opens once: two tabs asking at once, one opens', async () => {
    await start(facts());
    const answers = await Promise.all([shown(), shown()]);
    expect(answers.map((a) => a.json().data.open).sort()).toEqual([false, true]);
    expect((await shown()).json()).toEqual({ data: { open: false } });
  });
  it('never opens for a complete profile, and is not there for clients', async () => {
    await start(facts(DONE));
    expect((await shown()).json()).toEqual({ data: { open: false } });
    who = { ...who, roles: ['CLIENT'] };
    expect((await shown()).statusCode).toBe(404);
  });
});

describe('PUT /users/me/profile-setup/birthday-declined', () => {
  const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/users/me/profile-setup/birthday-declined', payload: payload as object });
  it('“Prefers not to say” completes the birthday, can be taken back, and is audited once', async () => {
    await start(facts());
    const r = await put({ declined: true });
    expect(r.json().data).toMatchObject({ missing: ['designation', 'phone', 'photo'], birthdayDeclined: true });
    await put({ declined: true });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0]![0]).toMatchObject({ userId: 'u1', module: 'users', action: 'user.birthday.declined.own', entityId: 'u1', newValue: { declined: true } });
    expect((await put({ declined: false })).json().data.missing).toContain('birthday');
  });
  it('is refused in plain words while a birthday is saved, and for anything else in the body', async () => {
    await start(facts({ birthMonth: 3, birthDay: 4 }));
    const r = await put({ declined: true });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toBe('Your birthday is saved. Remove it first if you’d rather not say.');
    expect((await put({ declined: true, userId: 'u2' })).statusCode).toBe(400);
    expect((await put({})).statusCode).toBe(400);
  });
  it('clients get 404', async () => {
    await start(facts());
    who = { ...who, roles: ['CLIENT'] };
    expect((await put({ declined: true })).statusCode).toBe(404);
  });
});

describe('PUT /users/me/profile-setup/designation: one’s own, only while it is empty', () => {
  const put = (designation: unknown) => app.inject({ method: 'PUT', url: '/users/me/profile-setup/designation', payload: { designation } });
  it('saves it trimmed, audited, and it counts at once', async () => {
    await start(facts());
    const r = await put('  Site   Engineer ');
    expect(r.json().data).toMatchObject({ designation: 'Site Engineer', missing: ['phone', 'photo', 'birthday'] });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.designation.own', entityId: 'u1', oldValue: { jobTitle: null }, newValue: { jobTitle: 'Site Engineer' } }));
  });
  it('once set, the person can’t change it — and of two at once only one wins', async () => {
    await start(facts());
    const codes = (await Promise.all([put('Engineer'), put('Director')])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
    const again = await put('Chairman');
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toEqual({ code: 'DESIGNATION_SET', message: 'Your designation is already set. Ask an administrator to change it.' });
    expect(audit).toHaveBeenCalledTimes(1);
  });
  it('2 to 120 characters, in plain words', async () => {
    await start(facts());
    expect((await put('  ')).json().error.message).toBe('Enter a designation, such as Site Engineer.');
    expect((await put('E')).json().error.message).toBe('A designation has at least 2 characters.');
    expect((await put('x'.repeat(121))).json().error.message).toBe('A designation has at most 120 characters.');
    expect((await put('x'.repeat(120))).statusCode).toBe(200);
  });
  it('clients get 404', async () => {
    await start(facts());
    who = { ...who, roles: ['CLIENT'] };
    expect((await put('Engineer')).statusCode).toBe(404);
  });
});

describe('GET /users/designations: suggestions', () => {
  const get = (q = '') => app.inject({ method: 'GET', url: `/users/designations${q}` });
  it('words only, from the person’s own companies whatever they ask for', async () => {
    await start(facts());
    expect((await get('?companies=c9')).json()).toEqual({ data: ['Accountant', 'Site Engineer'] });
    expect(asked).toEqual([{ memberId: 'u1' }]);
  });
  it('an administrator asks for the companies chosen in the form, or for all of them', async () => {
    await start(facts());
    who = { ...who, roles: ['ADMIN'] };
    await get('?companies=c1,c2');
    await get();
    expect(asked).toEqual([{ companyIds: ['c1', 'c2'] }, {}]);
  });
  it('clients get 404', async () => {
    await start(facts());
    who = { ...who, roles: ['CLIENT'] };
    expect((await get()).statusCode).toBe(404);
  });
});

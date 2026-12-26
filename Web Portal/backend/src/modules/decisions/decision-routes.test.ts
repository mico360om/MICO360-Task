import Fastify from 'fastify';
import { describe, it, expect } from 'vitest';
import { ZodError } from 'zod';
import { registerDecisionRoutes, type DecisionRouteDeps } from './decision-routes';
import { decodeCursor, encodeCursor, parsePerson, searchWords, type DecisionFilter, type DecisionScope } from './decisions';

async function makeApp(over: Partial<DecisionRouteDeps> = {}, roles = ['EMPLOYEE']) {
  const seen: Array<{ scope: DecisionScope; filter: DecisionFilter }> = [];
  const access: unknown[][] = [];
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => reply.status(err instanceof ZodError ? 400 : ((err as { status?: number }).status ?? 500)).send({ message: (err as Error).message }));
  await registerDecisionRoutes(app, {
    decisions: {
      async list(scope, filter) { seen.push({ scope, filter }); return { items: [], nextCursor: null, total: 0 }; },
      async people(scope, filter) { seen.push({ scope, filter }); return []; },
    },
    guard: { authenticate: async (req: { user?: unknown }) => { req.user = { id: 'u1', roles }; } } as unknown as DecisionRouteDeps['guard'],
    pickOf: async () => 'c1',
    accessibleProjectIds: async (...args) => { access.push(args); return ['p1']; },
    timeZone: 'Asia/Muscat',
    ...over,
  });
  return { app, seen, access };
}

describe('GET /decisions', () => {
  it('follows the picked company, and one named project by its own rule', async () => {
    const { app, seen, access } = await makeApp();
    await app.inject({ url: '/decisions' });
    await app.inject({ url: '/decisions?projectId=p1' });
    await app.inject({ url: '/decisions/people?projectId=none' });
    expect(access).toEqual([['u1', ['EMPLOYEE'], 'c1'], ['u1', ['EMPLOYEE']], ['u1', ['EMPLOYEE'], 'c1']]);
    expect(seen[0]!.scope).toMatchObject({ admin: false, meetings: { pick: { companyId: 'c1' } } });
    expect(seen[1]!.scope.meetings.pick ?? null).toBeNull();
    expect(seen[1]!.filter).toEqual({ projectId: 'p1' });
  });

  it('asks "Show my projects only" for an administrator’s list, not for a named project', async () => {
    let asked = 0;
    const { app } = await makeApp({ myProjectsOnly: async () => { asked++; return true; } }, ['ADMIN']);
    await app.inject({ url: '/decisions?projectId=p1' });
    expect(asked).toBe(0);
    await app.inject({ url: '/decisions' });
    expect(asked).toBe(1);
  });

  it('reads whole days in the company time zone, and the person', async () => {
    const { app, seen } = await makeApp();
    await app.inject({ url: `/decisions?from=2026-12-01&to=2026-12-01&person=${encodeURIComponent('g:Gail Contoso')}&q=slab` });
    expect(seen[0]!.filter).toEqual({ q: 'slab', person: { guestName: 'Gail Contoso' }, from: new Date('2026-11-30T20:00:00Z'), before: new Date('2026-12-01T20:00:00Z') });
  });

  it.each(['cursor=nonsense', 'person=x:1', 'from=yesterday', 'projectId=a%25b'])('refuses %s', async (qs) => {
    const { app, seen } = await makeApp();
    expect((await app.inject({ url: `/decisions?${qs}` })).statusCode).toBe(400);
    expect(seen).toEqual([]);
  });
});

describe('the parts of a request', () => {
  it('a cursor comes back as it went', () => {
    const c = { startAt: new Date(1), meetingId: 'm', createdAt: new Date(2), noteId: 'n' };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(Buffer.from('[1,2,3]').toString('base64url'))).toBeNull();
  });
  it('people and words', () => {
    expect(parsePerson('u:abc')).toEqual({ userId: 'abc' });
    expect(parsePerson('g: ')).toBeNull();
    expect(searchWords('  slab  slab pour ')).toEqual(['slab', 'pour']);
  });
});

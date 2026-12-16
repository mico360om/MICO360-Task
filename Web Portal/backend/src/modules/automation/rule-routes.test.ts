import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import { registerRuleRoutes } from './rule-routes';
import { createRuleService } from './rule-service';
import { createMemoryRuleStore } from './rule-store';
import { createRuleEngine } from './rule-engine';
import type { TaskFacts } from './rule-match';
import { NO_CONDITIONS, RULE_WORDS } from './rule-definition';

const tokenService = createTokenService({
  accessSecret: 'rules-access',
  refreshSecret: 'rules-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const facts: TaskFacts = {
  id: 't1', key: 'ACME-12', title: 'Fix the gate', projectId: 'p1', projectName: 'Contoso tower', projectClosed: false, companyIds: ['c1'],
  priority: 'NORMAL', category: 'DONE', done: true, dueDate: null, tags: [], categories: [], assigneeIds: [], watcherIds: [], createdById: 'u2',
};

let store: ReturnType<typeof createMemoryRuleStore>;
let audited: string[];
/** Send SMS / WhatsApp: texts from rules can go (SMS or WhatsApp on, and the kind on). */
let textsOn = false;

async function makeApp() {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION', message: err.issues[0]?.message } });
    return reply.status(500).send({ error: { code: 'ERR', message: (err as Error).message } });
  });
  store = createMemoryRuleStore();
  audited = [];
  const engine = createRuleEngine({
    store,
    facts: { task: async (id) => (id === 't1' ? facts : null), timeCandidates: async () => [] },
    actions: { run: async (a) => ({ status: 'done', words: `Would ${a.type.toLowerCase()}.` }), historyLine: async () => {} },
    timeZone: 'Asia/Muscat',
    calendarOf: async () => null,
    onError: () => {},
  });
  const rules = createRuleService({
    store,
    engine,
    lookups: {
      companyActive: async (id) => id === 'c1' || id === 'c2',
      projectsInCompany: async (c, ids) => ids.filter((p) => (c === 'c1' ? ['p1', 'p2'] : ['p9']).includes(p)),
      activePeople: async (ids) => ids.filter((i) => i !== 'gone'),
      taskIdByKey: async (key) => (key === 'ACME-12' ? 't1' : null),
      names: async (ids) => new Map(ids.map((i) => [i, i === 'u1' ? 'Sara Ali' : i])),
      // Company Manager 'hana' leads c1 only; u1 belongs to c1, u9 to c2.
      companiesLedBy: async (v) => (v.roles.includes('ADMIN') ? null : v.id === 'hana' ? ['c1'] : []),
      peopleInCompany: async (c, ids) => ids.filter((i) => (c === 'c1' ? ['u1'] : ['u9']).includes(i)),
      textsOn: async () => textsOn,
      scopeNames: async (cs, ps) => ({ companies: new Map(cs.map((c) => [c, c === 'c1' ? 'Contoso' : 'Fabrikam'])), projects: new Map(ps.map((x) => [x, x === 'p1' ? 'Rig 3' : x])) }),
    },
    audit: async (e) => void audited.push(e.action),
    // A rule's reach (17 Dec 2026): c1 has p1 and p2 (Hana runs both, Omar is assigned in p1); c2 has p9.
    reach: {
      today: () => '2026-12-16',
      projects: async (c, ids) => (c === 'c1' ? ['p1', 'p2'] : ['p9']).filter((p) => !ids || ids.includes(p)),
      runners: async (ps) => (ps.length ? ['hana'] : []),
      admins: async () => ['admin1'],
      openTaskPeople: async (ps, want) => ({ assignees: want.assignees && ps.includes('p1') ? ['omar'] : [], creators: [], watchers: [] }),
      activeStaff: async (ids) => ids,
      contactEmails: async (ps) => ps.length,
      sample: async () => null,
    },
  });
  await app.register(async (api) => registerRuleRoutes(api, {
    guard: createAuthGuard(tokenService),
    rules,
    options: async (companyIds) => ({ companies: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }].filter((c) => !companyIds || companyIds.includes(c.id)), projects: [], people: [], tags: [], fields: [], categories: [], textsOn }),
    timeZone: 'Asia/Muscat',
  }));
  return app;
}

const body = { companyId: 'c1', name: 'Tell the manager', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: ['u1'] }] };

describe('Automatic rules routes', () => {
  let app: Awaited<ReturnType<typeof makeApp>>;
  let admin: Record<string, string>;
  beforeEach(async () => {
    app = await makeApp();
    admin = await bearer('admin1', ['ADMIN']);
  });

  it('administrators and company Managers only: employees, client accounts and signed-out callers are refused', async () => {
    for (const roles of [['EMPLOYEE'], ['CLIENT']]) {
      const headers = await bearer('x', roles);
      expect((await app.inject({ method: 'GET', url: '/automation-rules', headers })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/automation-rules', headers, payload: body })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/automation-rules/test', headers, payload: { rule: body, task: 'ACME-12' } })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: '/automation-rules' })).statusCode).toBe(401);
    expect(store.all).toHaveLength(0);
  });

  it('a company Manager (owner, 15 Dec 2026) manages their own companies’ rules — and only those', async () => {
    const hana = await bearer('hana', ['MANAGER']);
    const theirs = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, companyId: 'c2', name: 'Fabrikam rule', actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'] }] } });
    expect(theirs.statusCode).toBe(201);
    const other = theirs.json().data.id;

    // The form offers only their companies.
    expect((await app.inject({ method: 'GET', url: '/automation-rules/options', headers: hana })).json().data.companies).toEqual([{ id: 'c1', name: 'Contoso' }]);
    // Adds, changes, switches off, tests, reads the history and deletes a rule of their company.
    const made = await app.inject({ method: 'POST', url: '/automation-rules', headers: hana, payload: body });
    expect(made.statusCode).toBe(201);
    const mine = made.json().data;
    expect(mine.createdById).toBe('hana');
    expect((await app.inject({ method: 'GET', url: '/automation-rules', headers: hana })).json().data.map((r: { id: string }) => r.id)).toEqual([mine.id]);
    expect((await app.inject({ method: 'GET', url: '/automation-rules?companyId=c1', headers: hana })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/automation-rules/${mine.id}`, headers: hana, payload: { enabled: false } })).json().data).toMatchObject({ enabled: false, updatedById: 'hana' });
    expect((await app.inject({ method: 'POST', url: '/automation-rules/test', headers: hana, payload: { rule: body, task: 'ACME-12' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/automation-rules/${mine.id}/runs`, headers: hana })).statusCode).toBe(200);
    // A person of another company can't be named in their rule.
    const outsider = await app.inject({ method: 'POST', url: '/automation-rules', headers: hana, payload: { ...body, actions: [{ type: 'NOTIFY', userIds: ['u9'] }] } });
    expect(outsider.statusCode).toBe(400);
    expect(outsider.json().error.message).toBe('Some of the chosen people aren’t in this company. Pick them again.');
    expect((await app.inject({ method: 'DELETE', url: `/automation-rules/${mine.id}`, headers: hana })).statusCode).toBe(204);

    // Another company: refused everywhere (403), nothing changed.
    const refused = 'You can manage automatic rules only for your own companies.';
    for (const r of [
      await app.inject({ method: 'GET', url: '/automation-rules?companyId=c2', headers: hana }),
      await app.inject({ method: 'POST', url: '/automation-rules', headers: hana, payload: { ...body, companyId: 'c2' } }),
      await app.inject({ method: 'PATCH', url: `/automation-rules/${other}`, headers: hana, payload: { enabled: false } }),
      await app.inject({ method: 'DELETE', url: `/automation-rules/${other}`, headers: hana }),
      await app.inject({ method: 'GET', url: `/automation-rules/${other}/runs`, headers: hana }),
      await app.inject({ method: 'POST', url: '/automation-rules/test', headers: hana, payload: { rule: { ...body, companyId: 'c2' }, task: 'ACME-12' } }),
    ]) {
      expect(r.statusCode).toBe(403);
      expect(r.json().error.message).toBe(refused);
    }
    expect(store.all.find((r) => r.id === other)).toMatchObject({ enabled: true });
    // A Manager who leads no company sees no rules and can't add one.
    const lone = await bearer('lone', ['MANAGER']);
    expect((await app.inject({ method: 'GET', url: '/automation-rules', headers: lone })).json().data).toEqual([]);
    expect((await app.inject({ method: 'POST', url: '/automation-rules', headers: lone, payload: body })).statusCode).toBe(403);
    // Administrators still see every company's rules.
    expect((await app.inject({ method: 'GET', url: '/automation-rules', headers: admin })).json().data.map((r: { id: string }) => r.id)).toEqual([other]);
  });

  it('adds a rule, lists it with its sentence, switches it off and deletes it — each in the audit log', async () => {
    const made = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body });
    expect(made.statusCode).toBe(201);
    const rule = made.json().data;
    expect(rule).toMatchObject({ name: 'Tell the manager', enabled: true, projectIds: null, createdById: 'admin1', summary: 'When a task is marked Done in any Contoso project, notify the project’s managers and Sara Ali.' });

    const list = (await app.inject({ method: 'GET', url: '/automation-rules?companyId=c1', headers: admin })).json().data;
    expect(list.map((r: { id: string }) => r.id)).toEqual([rule.id]);
    expect((await app.inject({ method: 'GET', url: '/automation-rules?companyId=c2', headers: admin })).json().data).toEqual([]);

    const off = await app.inject({ method: 'PATCH', url: `/automation-rules/${rule.id}`, headers: admin, payload: { enabled: false } });
    expect(off.json().data).toMatchObject({ enabled: false, name: 'Tell the manager', updatedById: 'admin1' });

    expect((await app.inject({ method: 'DELETE', url: `/automation-rules/${rule.id}`, headers: admin })).statusCode).toBe(204);
    expect((await app.inject({ method: 'PATCH', url: `/automation-rules/${rule.id}`, headers: admin, payload: { enabled: true } })).json().error.message).toBe('This rule was deleted.');
    expect(audited).toEqual(['automation.rule.create', 'automation.rule.off', 'automation.rule.delete']);
  });

  it('a rule names only its company’s projects and active people', async () => {
    const wrong = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, projectIds: ['p9'] } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.message).toMatch(/aren’t in this company/);
    const gone = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, actions: [{ type: 'ADD_WATCHER', userId: 'gone' }] } });
    expect(gone.json().error.message).toMatch(/aren’t active any more/);
    const noCompany = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, companyId: 'c9' } });
    expect(noCompany.json().error.message).toBe('Pick a company that is still active.');
    const bad = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, actions: [] } });
    expect(bad.statusCode).toBe(400);
  });

  it('at most 50 rules per company', async () => {
    for (let i = 0; i < 50; i++) await store.create('c1', { ...body, name: `R${i}`, enabled: true, projectIds: null, trigger: { type: 'TASK_DONE' }, conditions: NO_CONDITIONS, actions: [{ type: 'ADD_TAG', tag: 'x' }], delayMinutes: null }, 'a');
    const res = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/up to 50/);
    expect((await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, companyId: 'c2' } })).statusCode).toBe(201);
  });

  it('Test on a task: what would happen, changing nothing', async () => {
    const res = await app.inject({ method: 'POST', url: '/automation-rules/test', headers: admin, payload: { rule: body, task: 'acme-12' } });
    expect(res.json().data).toEqual({ matches: true, reason: null, later: null, task: { id: 't1', key: 'ACME-12', title: 'Fix the gate' }, steps: [{ words: 'Would notify.', status: 'done' }] });
    const other = await app.inject({ method: 'POST', url: '/automation-rules/test', headers: admin, payload: { rule: { ...body, trigger: { type: 'COMMENT_ADDED' } }, task: 'ACME-12' } });
    expect(other.json().data).toMatchObject({ matches: false, reason: 'It is done.' });
    const none = await app.inject({ method: 'POST', url: '/automation-rules/test', headers: admin, payload: { rule: body, task: 'ACME-99' } });
    expect(none.statusCode).toBe(404);
    expect(store.all).toHaveLength(0);
    expect(store.runRows).toHaveLength(0);
  });

  it('the run history of a rule, newest first', async () => {
    const rule = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body })).json().data;
    await store.recordRun(rule.id, { taskId: 't1', taskKey: 'ACME-12', result: 'DONE', summary: 'Told Sara Ali.' }, new Date('2026-12-15T05:00:00Z'));
    await store.recordRun(rule.id, { taskId: 't1', taskKey: 'ACME-12', result: 'NOTHING', summary: 'Nothing to do.' }, new Date('2026-12-15T06:00:00Z'));
    const runs = (await app.inject({ method: 'GET', url: `/automation-rules/${rule.id}/runs`, headers: admin })).json().data;
    expect(runs.map((r: { result: string }) => r.result)).toEqual(['NOTHING', 'DONE']);
    const after = (await app.inject({ method: 'GET', url: '/automation-rules', headers: admin })).json().data[0];
    expect(after).toMatchObject({ runCount: 2, lastRunAt: '2026-12-15T06:00:00.000Z' });
  });

  it('shows the newest 200 runs (1,000 are kept)', async () => {
    const rule = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body })).json().data;
    for (let i = 0; i < 205; i++) await store.recordRun(rule.id, { taskId: 't1', taskKey: 'ACME-12', result: 'DONE', summary: `run ${i}` }, new Date(Date.UTC(2026, 11, 15, 0, i)));
    const runs = (await app.inject({ method: 'GET', url: `/automation-rules/${rule.id}/runs`, headers: admin })).json().data;
    expect(runs).toHaveLength(200);
    expect(runs[0].summary).toBe('run 204');
    expect(store.runRows).toHaveLength(205);
  });

  it('filters the run history by result, words and dates (company days), and exports it to Excel', async () => {
    const rule = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body })).json().data;
    await store.recordRun(rule.id, { taskId: 't1', taskKey: 'ACME-12', result: 'DONE', summary: 'Told Sara Ali.' }, new Date('2026-12-10T05:00:00Z'));
    await store.recordRun(rule.id, { taskId: 't2', taskKey: 'ACME-13', result: 'FAILED', summary: 'Its project has no Done column.' }, new Date('2026-12-14T21:00:00Z')); // 15 Dec in Muscat
    const get = async (q: string) => (await app.inject({ method: 'GET', url: `/automation-rules/${rule.id}/runs?${q}`, headers: admin })).json().data.map((r: { taskKey: string }) => r.taskKey);
    expect(await get('result=FAILED')).toEqual(['ACME-13']);
    expect(await get('q=sara')).toEqual(['ACME-12']);
    expect(await get('q=acme-13')).toEqual(['ACME-13']);
    expect(await get('from=2026-12-15')).toEqual(['ACME-13']);
    expect(await get('to=2026-12-14')).toEqual(['ACME-12']);
    expect((await app.inject({ method: 'GET', url: `/automation-rules/${rule.id}/runs?from=yesterday`, headers: admin })).statusCode).toBe(400);

    const x = await app.inject({ method: 'GET', url: `/automation-rules/${rule.id}/runs/export.xlsx?result=FAILED`, headers: admin });
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.headers['content-disposition']).toMatch(/^attachment; filename="Rule runs Tell the manager .+\.xlsx"$/);
    expect(x.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const hana = await bearer('hana', ['MANAGER']);
    const other = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, companyId: 'c2', actions: [{ type: 'ADD_TAG', tag: 'x' }] } })).json().data;
    expect((await app.inject({ method: 'GET', url: `/automation-rules/${other.id}/runs/export.xlsx`, headers: hana })).statusCode).toBe(403);
  });

  it('counts each rule’s runs in the last 7 and 30 days', async () => {
    const rule = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body })).json().data;
    const day = 24 * 60 * 60 * 1000;
    for (const ago of [1, 3, 10, 20, 40]) await store.recordRun(rule.id, { taskId: 't1', taskKey: 'ACME-12', result: 'DONE', summary: 'x' }, new Date(Date.now() - ago * day));
    const listed = (await app.inject({ method: 'GET', url: '/automation-rules?companyId=c1', headers: admin })).json().data[0];
    expect(listed.counts).toEqual({ week: 2, month: 4 });
  });

  it('puts a company’s rules in order — every rule once, else “changed meanwhile”', async () => {
    const a = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, name: 'A' } })).json().data;
    const b = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, name: 'B' } })).json().data;
    expect([a.position, b.position]).toEqual([0, 1]);
    const res = await app.inject({ method: 'POST', url: '/automation-rules/order', headers: admin, payload: { companyId: 'c1', ids: [b.id, a.id] } });
    expect(res.json().data.map((r: { name: string }) => r.name)).toEqual(['B', 'A']);
    const stale = await app.inject({ method: 'POST', url: '/automation-rules/order', headers: admin, payload: { companyId: 'c1', ids: [a.id] } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.message).toMatch(/changed/i);
    const hana = await bearer('hana', ['MANAGER']);
    expect((await app.inject({ method: 'POST', url: '/automation-rules/order', headers: hana, payload: { companyId: 'c2', ids: [] } })).statusCode).toBe(403);
    expect(audited).toContain('automation.rule.reorder');
  });

  it('a follow-up task goes only to a project of the rule’s company; a delay only on an event rule', async () => {
    const elsewhere = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, actions: [{ type: 'CREATE_TASK', title: 'Check {task}', projectId: 'p9', assign: 'SAME' }] } });
    expect(elsewhere.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, delayMinutes: 120, actions: [{ type: 'CREATE_TASK', title: 'Check {task}', projectId: 'p1', assign: 'SAME' }] } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.summary).toMatch(/wait 2 hours, then create the follow-up task “Check \{task\}” in Rig 3/);
    const timed = await app.inject({ method: 'PATCH', url: `/automation-rules/${ok.json().data.id}`, headers: admin, payload: { trigger: { type: 'OVERDUE', days: 1 } } });
    expect(timed.statusCode).toBe(400);
  });

  it('Send SMS / WhatsApp: saved only while texts are on; switching such a rule off still works when they are off', async () => {
    const text = { type: 'SEND_TEXT', assignees: true, userIds: ['u1'], message: '{task} is done' };
    textsOn = false;
    expect((await app.inject({ method: 'GET', url: '/automation-rules/options', headers: admin })).json().data.textsOn).toBe(false);
    const refused = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, actions: [text] } });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toBe(RULE_WORDS.textsOff);
    textsOn = true;
    expect((await app.inject({ method: 'GET', url: '/automation-rules/options', headers: admin })).json().data.textsOn).toBe(true);
    const made = await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, actions: [text] } });
    expect(made.statusCode).toBe(201);
    expect(made.json().data.summary).toBe('When a task is marked Done in any Contoso project, send a text (SMS or WhatsApp) to the assignees and Sara Ali.');
    textsOn = false;
    const id = made.json().data.id;
    expect((await app.inject({ method: 'PATCH', url: `/automation-rules/${id}`, headers: admin, payload: { enabled: false } })).statusCode).toBe(200);
    const changed = await app.inject({ method: 'PATCH', url: `/automation-rules/${id}`, headers: admin, payload: { actions: [{ ...text, message: 'Changed' }] } });
    expect(changed.statusCode).toBe(400);
    // A company Manager's text names only people of the rule's company.
    textsOn = true;
    const hana = await bearer('hana', ['MANAGER']);
    const outsider = await app.inject({ method: 'POST', url: '/automation-rules', headers: hana, payload: { ...body, actions: [{ ...text, userIds: ['u9'] }] } });
    expect(outsider.statusCode).toBe(400);
    expect(outsider.json().error.message).toBe(RULE_WORDS.personNotInCompany);
    textsOn = false;
  });

  it('a rule’s reach (17 Dec 2026): the draft as the form has it, and every rule of a company — same checks as the rules', async () => {
    const draft = { companyId: 'c1', projectIds: null, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS', 'ASSIGNEES'], userIds: ['u1'] }, { type: 'EMAIL_CONTACTS', message: 'Hi' }] };
    const r = await app.inject({ method: 'POST', url: '/automation-rules/reach', headers: admin, payload: draft });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual({ projects: 2, companyWide: true, people: 3, contacts: 2, tells: true, emails: true, sample: null });
    const chosen = await app.inject({ method: 'POST', url: '/automation-rules/reach', headers: admin, payload: { ...draft, projectIds: ['p2'], actions: [{ type: 'NOTIFY', groups: ['ASSIGNEES'] }] } });
    expect(chosen.json().data).toMatchObject({ projects: 1, companyWide: false, people: 0 });

    // Employees and client accounts are refused; a company Manager only for their own companies.
    for (const roles of [['EMPLOYEE'], ['CLIENT']]) {
      const headers = await bearer('x', roles);
      expect((await app.inject({ method: 'POST', url: '/automation-rules/reach', headers, payload: draft })).statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: '/automation-rules/reach?companyId=c1', headers })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'POST', url: '/automation-rules/reach', payload: draft })).statusCode).toBe(401);
    const hana = await bearer('hana', ['MANAGER']);
    expect((await app.inject({ method: 'POST', url: '/automation-rules/reach', headers: hana, payload: draft })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/automation-rules/reach', headers: hana, payload: { ...draft, companyId: 'c2' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/automation-rules/reach?companyId=c2', headers: hana })).statusCode).toBe(403);

    // The rules list's reach: one entry per rule of the company.
    const made = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: body })).json().data;
    const scoped = (await app.inject({ method: 'POST', url: '/automation-rules', headers: admin, payload: { ...body, name: 'Rig only', projectIds: ['p1'], actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] } })).json().data;
    const all = await app.inject({ method: 'GET', url: '/automation-rules/reach?companyId=c1', headers: admin });
    expect(all.statusCode).toBe(200);
    expect(all.json().data).toEqual({
      [made.id]: { projects: 2, companyWide: true, people: 2, contacts: 0, tells: true, emails: false },
      [scoped.id]: { projects: 1, companyWide: false, people: 0, contacts: 0, tells: false, emails: false },
    });
    expect((await app.inject({ method: 'GET', url: '/automation-rules/reach', headers: admin })).statusCode).toBe(400);
  });
});

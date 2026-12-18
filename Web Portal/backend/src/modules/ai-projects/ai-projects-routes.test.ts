import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../../lib/http-errors';
import { createMemoryAiJobStore } from '../ai-jobs/ai-job-store';
import type { AuthGuard } from '../auth/auth-guard';
import { AI_PROJECT_DEFAULTS, type AiProjectSwitches } from './ai-projects-settings';
import type { AiProjectsSource, ProjectFacts } from './ai-projects-source';
import { registerAiProjectRoutes } from './ai-projects-routes';

// pm runs p1; emp is on its team; out can't see it; admin sees everything.
const ROLES: Record<string, string[]> = { pm: ['EMPLOYEE'], emp: ['EMPLOYEE'], out: ['EMPLOYEE'], admin: ['ADMIN'], arAdmin: ['ADMIN'] };
const NOW = new Date('2027-01-20T06:00:00Z');

const facts = (): ProjectFacts => ({
  id: 'p1',
  name: 'Northwind fit-out',
  code: 'NWF',
  status: 'ACTIVE',
  idleDays: 0,
  managerIds: ['pm'],
  teamIds: ['pm', 'emp', 'sara', 'omar'],
  tasks: [
    { id: 't1', key: 'NWF-1', title: 'Order glass', assigneeIds: ['sara'], category: 'TODO', slips: 2, quietDays: 1, version: 3, due: '2027-01-18', daysLate: 2 },
    { id: 't2', key: 'NWF-2', title: 'Fit doors', assigneeIds: ['sara'], category: 'TODO', slips: 1, quietDays: 1, version: 1, due: '2027-01-25', daysLate: 0 },
    { id: 't3', key: 'NWF-3', title: 'Paint', assigneeIds: ['sara'], category: 'IN_PROGRESS', slips: 1, quietDays: 12, version: 1, due: '2027-01-26', daysLate: 0 },
  ],
});

async function setup(opts: { switches?: Partial<AiProjectSwitches>; ready?: boolean } = {}) {
  const app: FastifyInstance = Fastify();
  const guard = {
    authenticate: async (req: FastifyRequest) => {
      const id = req.headers.authorization?.replace('Bearer ', '');
      if (!id) throw new HttpError('Sign in.', 'UNAUTHENTICATED', 401);
      (req as unknown as { user: unknown }).user = { id, roles: ROLES[id] ?? [] };
    },
  } as unknown as AuthGuard;
  app.setErrorHandler((err, _req, reply) => {
    const e = err as { status?: number; statusCode?: number; code?: string; message: string; issues?: unknown };
    const status = e.issues ? 400 : (e.status ?? e.statusCode ?? 500);
    void reply.status(status).send({ error: { code: e.code ?? 'ERR', message: e.message } });
  });
  const store = createMemoryAiJobStore();
  const notify = vi.fn(async () => null);
  const audit = { record: vi.fn(async () => ({}) as never) };
  const made: { tasks: unknown[]; meetings: unknown[]; swaps: unknown[]; projects: unknown[] } = { tasks: [], meetings: [], swaps: [], projects: [] };
  const source: AiProjectsSource = {
    project: async (id) => (id === 'p1' ? facts() : id === 'p2' ? { ...facts(), id: 'p2', tasks: [] } : null),
    people: async (ids) => ids.filter((i) => i !== 'gone').map((id) => ({ id, name: id === 'sara' ? 'Sara Ali' : id === 'omar' ? 'Omar Said' : id, lang: id === 'omar' || id === 'arAdmin' ? ('ar' as const) : ('en' as const) })),
    openDueCounts: async () => new Map([['sara', 60], ['omar', 2]]),
    doneLately: async () => [{ key: 'NWF-0', title: 'Survey' }],
    liveProjectIds: async () => ['p1'],
  };
  await app.register(
    async (api) => {
      const sees = (req: FastifyRequest) => (req.user!.id === 'out' ? false : true);
      // The page's own routes the feature asks as the person.
      api.get('/projects/:id', { preHandler: guard.authenticate }, async (req, reply) => (sees(req) ? { data: { id: 'p1', name: 'Northwind fit-out', code: 'NWF', number: null, status: 'ACTIVE', startDate: '2027-01-03T00:00:00.000Z', targetDate: '2027-02-11T00:00:00.000Z' } } : reply.status(404).send({ error: { message: 'Project not found.' } })));
      api.get('/projects/:id/health', { preHandler: guard.authenticate }, async () => ({ data: { rag: 'AMBER', reasons: [{ text: '1 task is late' }], completion: { mode: 'COUNT', pct: 25, total: 4, done: 1 }, timeUsedPct: 40, risks: [], counts: { open: 3, overdue: 1 } } }));
      api.get('/projects/:id/next-actions', { preHandler: guard.authenticate }, async () => ({
        data: {
          items: [
            { kind: 'task', reason: { code: 'overdue', days: 2 }, task: { id: 't1', key: 'NWF-1', title: 'Order glass', dueDate: '2027-01-18', assignees: [{ id: 'sara', name: 'Sara Ali' }] } },
            { kind: 'task', reason: { code: 'due-soon', days: 5 }, task: { id: 't2', key: 'NWF-2', title: 'Fit doors', dueDate: '2027-01-25', assignees: [] } },
          ],
        },
      }));
      api.get('/working-time', { preHandler: guard.authenticate }, async () => ({ data: { workingDays: [0, 1, 2, 3, 4], daysOff: [] } }));
      api.get('/projects/:id/columns', { preHandler: guard.authenticate }, async () => ({ data: [{ id: 'c-back', category: 'BACKLOG' }, { id: 'c-todo', category: 'TODO' }] }));
      api.post('/projects', { preHandler: guard.authenticate }, async (req) => (made.projects.push(req.body), { data: { id: 'p-new' } }));
      api.post('/tasks', { preHandler: guard.authenticate }, async (req) => (made.tasks.push(req.body), { data: { id: `new-${made.tasks.length}` } }));
      api.post('/meetings', { preHandler: guard.authenticate }, async (req) => (made.meetings.push(req.body), { data: { id: 'm1' } }));
      api.post('/tasks/:id/assignees/swap', { preHandler: guard.authenticate }, async (req) => (made.swaps.push({ id: (req.params as { id: string }).id, ...(req.body as object) }), { data: [{ id: 'omar' }] }));
      await registerAiProjectRoutes(api, {
        guard,
        source,
        canViewProject: async (u, roles, p) => roles.includes('ADMIN') || (u !== 'out' && (p === 'p1' || p === 'p2')),
        canManageProject: async (u, roles) => roles.includes('ADMIN') || u === 'pm',
        mayPlanNew: async (u, roles) => roles.includes('ADMIN') || u === 'pm',
        switches: async () => ({ ...AI_PROJECT_DEFAULTS, ...opts.switches }),
        dailyLimit: async () => 5,
        ai: { ready: async () => opts.ready ?? true, checkLimits: async () => undefined },
        jobs: { enqueue: (job) => store.create(job, NOW), get: (id) => store.get(id), watch: async () => undefined },
        notify,
        audit,
        userName: async (id) => (id === 'pm' ? 'Hana PM' : id),
        timeZone: 'Asia/Muscat',
        now: () => NOW,
      });
    },
    { prefix: '/api/v1' },
  );
  const call = async (user: string, method: 'GET' | 'POST', url: string, body?: unknown) => {
    const res = await app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${user}` }, ...(body !== undefined ? { payload: body as object } : {}) });
    return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.body, headers: res.headers };
  };
  return { app, call, store, notify, audit, made };
}

describe('AI for projects — who may use what', () => {
  it('abilities: a team member gets the Team update only; the manager everything', async () => {
    const { call } = await setup();
    expect((await call('emp', 'GET', '/projects/p1/ai/abilities')).body.data).toEqual({ status: true, warnings: false, workload: false, plan: false, ai: true, manage: false });
    expect((await call('pm', 'GET', '/projects/p1/ai/abilities')).body.data).toMatchObject({ status: true, warnings: true, workload: true, plan: true });
    expect((await call('out', 'GET', '/projects/p1/ai/abilities')).status).toBe(404);
  });

  it('warnings and workload are refused to a team member (403) and hidden from strangers (404)', async () => {
    const { call } = await setup();
    expect((await call('emp', 'GET', '/projects/p1/ai/warnings')).status).toBe(403);
    expect((await call('emp', 'GET', '/projects/p1/ai/workload')).status).toBe(403);
    expect((await call('out', 'GET', '/projects/p1/ai/warnings')).status).toBe(404);
    expect((await call('emp', 'POST', '/ai-projects/plan', { text: 'Fit-out, 2 weeks' })).status).toBe(403);
  });

  it('a feature turned off in System Settings answers 403', async () => {
    const { call } = await setup({ switches: { status: false, warnings: false } });
    expect((await call('pm', 'POST', '/projects/p1/ai/status')).status).toBe(403);
    expect((await call('pm', 'GET', '/projects/p1/ai/warnings')).status).toBe(403);
    expect((await call('pm', 'GET', '/projects/p1/ai/abilities')).body.data).toMatchObject({ status: false, warnings: false, workload: true });
  });
});

describe('Team update', () => {
  it('answers the plain update at once and queues the AI version for the person', async () => {
    const { call, store } = await setup();
    const res = await call('emp', 'POST', '/projects/p1/ai/status');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.report.headline).toBe('Northwind fit-out is at risk: 25% done, 1 task late, target 11 Feb.');
    expect(d.facts.late).toEqual([{ key: 'NWF-1', title: 'Order glass', daysLate: 2, people: ['Sara Ali'] }]);
    expect(d.facts.doneLately).toEqual([{ key: 'NWF-0', title: 'Survey' }]);
    expect(d.ai).toBe('queued');
    const job = await store.get(d.jobId);
    expect(job).toMatchObject({ kind: 'project-status', subjectId: 'p1:emp', requestedById: 'emp' });
    // Only the requester reads it.
    expect((await call('emp', 'GET', `/ai-projects/jobs/${d.jobId}`)).body.data.status).toBe('QUEUED');
    expect((await call('pm', 'GET', `/ai-projects/jobs/${d.jobId}`)).status).toBe(404);
  });

  it('with AI off: the plain update and no job', async () => {
    const { call, store } = await setup({ ready: false });
    const d = (await call('emp', 'POST', '/projects/p1/ai/status')).body.data;
    expect(d).toMatchObject({ ai: 'off', jobId: null });
    expect(store.rows.size).toBe(0);
  });

  it('a finished job gives the AI report and its text', async () => {
    const { call, store } = await setup();
    const d = (await call('emp', 'POST', '/projects/p1/ai/status')).body.data;
    const [claimed] = await store.claimDue('t', NOW, 60_000, 1);
    const report = { ...d.report, headline: 'Northwind: 25% done.' };
    await store.finish(claimed!.id, claimed!.leaseOwner!, { status: 'DONE', result: { report, aiParts: 1 } }, NOW);
    const done = (await call('emp', 'GET', `/ai-projects/jobs/${d.jobId}`)).body.data;
    expect(done).toMatchObject({ status: 'DONE', aiParts: 1 });
    expect(done.text).toContain('Northwind: 25% done.');
  });

  it('the PDF re-checks the numbers it is sent', async () => {
    const { call } = await setup();
    const d = (await call('emp', 'POST', '/projects/p1/ai/status')).body.data;
    const res = await call('emp', 'POST', '/projects/p1/ai/status.pdf', { report: { ...d.report, headline: '99 tasks are done' }, ai: true });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(String(res.headers['content-disposition'])).toContain('Team update NWF');
  });
});

describe('Early warnings and their actions', () => {
  it('lists the patterns with the people and tasks named', async () => {
    const { call } = await setup();
    const d = (await call('pm', 'GET', '/projects/p1/ai/warnings')).body.data;
    const codes = d.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('SLIPPING_PERSON');
    expect(codes).toContain('STALE');
    expect(codes).toContain('OVERLOADED');
    expect(d.people.sara).toBe('Sara Ali');
    expect(d.tasks.t1).toEqual({ key: 'NWF-1', title: 'Order glass' });
    // Speed (Dec 2026): only the tasks a warning or its actions point to are named.
    const pointed = new Set(d.warnings.flatMap((w: { taskIds: string[]; actions: { taskIds?: string[] }[] }) => [...w.taskIds, ...w.actions.flatMap((a) => a.taskIds ?? [])]));
    expect(Object.keys(d.tasks).every((id) => pointed.has(id))).toBe(true);
  });

  it('asking for an update tells each person in their own language, and is audited', async () => {
    const { call, notify, audit } = await setup();
    const res = await call('pm', 'POST', '/projects/p1/ai/warnings/nudge', { userIds: ['sara', 'omar', 'stranger'], taskIds: ['t1', 't2'] });
    expect(res.body.data).toEqual({ notified: 2 });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'sara', type: 'PROJECT_UPDATE_REQUEST', title: 'Hana PM asks for an update — Northwind fit-out', body: 'Please update: NWF-1, NWF-2' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'omar', title: 'Hana PM يطلب تحديثًا — Northwind fit-out' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ module: 'ai-projects', action: 'warning.nudge' }));
  });

  it('a review meeting is created through the meetings route as the person', async () => {
    const { call, made } = await setup();
    const res = await call('pm', 'POST', '/projects/p1/ai/warnings/meeting', { title: 'Review: slipping tasks', date: '2027-01-21', time: '10:00', minutes: 30, attendeeIds: ['sara', 'stranger'] });
    expect(res.body.data).toEqual({ meetingId: 'm1' });
    expect(made.meetings[0]).toMatchObject({ title: 'Review: slipping tasks', projectId: 'p1', status: 'SCHEDULED', startAt: '2027-01-21T06:00:00.000Z', endAt: '2027-01-21T06:30:00.000Z', attendees: [{ userId: 'sara' }] });
  });
});

describe('Workload suggestions', () => {
  it('suggests handing the overloaded person’s tasks to the teammate with room', async () => {
    const { call } = await setup();
    const d = (await call('pm', 'GET', '/projects/p1/ai/workload')).body.data;
    expect(d.overloaded[0]).toMatchObject({ userId: 'sara' });
    expect(d.suggestions[0]).toMatchObject({ taskId: 't1', from: { id: 'sara' } });
    expect(d.team.find((p: { id: string }) => p.id === 'sara')).toEqual({ id: 'sara', name: 'Sara Ali', due: 60, limit: 50 });
    // Speed (Dec 2026): how many tasks nobody has room for, always; `first` sends only the first ones.
    expect(d.noRoomTotal).toBe(d.noRoom.length);
    const brief = (await call('pm', 'GET', '/projects/p1/ai/workload?first=1')).body.data;
    expect(brief.noRoom.length).toBeLessThanOrEqual(1);
    expect(brief.noRoomTotal).toBe(d.noRoomTotal);
    expect((await call('pm', 'GET', '/projects/p1/ai/workload?first=0')).status).toBe(400);
  });

  it('approve swaps through the assignees route and is audited; a stale one is refused; decline is audited', async () => {
    const { call, made, audit } = await setup();
    expect((await call('pm', 'POST', '/projects/p1/ai/workload/apply', { taskId: 't1', from: 'sara', to: 'omar', version: 3 })).status).toBe(200);
    expect(made.swaps[0]).toEqual({ id: 't1', from: 'sara', to: 'omar', expectedVersion: 3 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'workload.moved', entityId: 't1', newValue: expect.objectContaining({ note: 'Moved after a workload suggestion' }) }));
    expect((await call('pm', 'POST', '/projects/p1/ai/workload/apply', { taskId: 't1', from: 'omar', to: 'emp' })).status).toBe(409);
    expect((await call('pm', 'POST', '/projects/p1/ai/workload/apply', { taskId: 't1', from: 'sara', to: 'stranger' })).status).toBe(400);
    expect((await call('pm', 'POST', '/projects/p1/ai/workload/decline', { taskId: 't2', from: 'sara', to: 'omar' })).status).toBe(200);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'workload.declined' }));
  });
});

describe('Plan from a sentence', () => {
  it('a draft at once (company working days), the AI queued; saving makes a new project and its tasks', async () => {
    const { call, made, audit } = await setup();
    const d = (await call('pm', 'POST', '/ai-projects/plan', { text: 'Office fit-out, 6 weeks, start 1 Feb' })).body.data;
    expect(d.ai).toBe('queued');
    expect(d.draft).toMatchObject({ name: 'Office fit-out', start: '2027-02-01', workingDays: 30 });
    const items = d.draft.items.slice(0, 3).map((i: Record<string, unknown>) => ({ kind: i.kind, title: i.title, start: i.start, due: i.due, priority: i.priority }));
    const saved = (await call('pm', 'POST', '/ai-projects/plan/save', { newProject: { name: 'Office fit-out', code: 'OFO' }, items })).body.data;
    expect(saved).toMatchObject({ projectId: 'p-new', created: 3, failed: [] });
    expect(made.projects[0]).toMatchObject({ name: 'Office fit-out', code: 'OFO' });
    expect(made.tasks[2]).toMatchObject({ projectId: 'p-new', columnId: 'c-todo', isMilestone: true });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'plan.saved', newValue: expect.objectContaining({ note: 'Planned with AI' }) }));
  });

  it('into an existing project only for whoever runs it; AI off still gives the plain draft', async () => {
    const { call } = await setup({ ready: false });
    const d = (await call('pm', 'POST', '/ai-projects/plan', { text: 'Racking, 10 working days', projectId: 'p1' })).body.data;
    expect(d).toMatchObject({ ai: 'off', jobId: null });
    expect(d.draft.workingDays).toBe(10);
    expect((await call('emp', 'POST', '/ai-projects/plan/save', { projectId: 'p1', items: [{ kind: 'task', title: 'X' }] })).status).toBe(403);
    expect((await call('pm', 'POST', '/ai-projects/plan/save', { items: [{ kind: 'task', title: 'X' }] })).status).toBe(400);
  });
});

describe('Arabic, with AI off (owner, 16 Dec 2026: the plain text in each person’s own language too)', () => {
  it('the Team update’s plain version is in Arabic for an Arabic-language viewer, Western digits', async () => {
    const { call } = await setup({ ready: false });
    const d = (await call('omar', 'POST', '/projects/p1/ai/status')).body.data;
    expect(d).toMatchObject({ ai: 'off', jobId: null, lang: 'ar' });
    expect(d.report.headline).toBe('مشروع Northwind fit-out معرّض للخطر: نسبة الإنجاز 25%، ومهمة واحدة متأخرة، والموعد المستهدف 11 فبراير.');
    expect(d.report.progress).toContain('اكتملت 1 من أصل 4 مهمة (25%).');
    expect(d.report.late).toEqual(['NWF-1 Order glass — متأخرة يومين (Sara Ali)']);
    expect(d.report.nextSteps[0]).toBe('NWF-2 Fit doors — تستحق في 25 يناير (تستحق قريبًا)');
    expect(d.text).toContain('تحديث الفريق');
    // The English viewer's stays English.
    expect((await call('emp', 'POST', '/projects/p1/ai/status')).body.data.report.headline).toMatch(/^Northwind fit-out is at risk/);
  });

  it('early warnings and workload reasons in Arabic for an Arabic-language manager', async () => {
    const { call } = await setup({ ready: false });
    const w = (await call('arAdmin', 'GET', '/projects/p1/ai/warnings')).body.data.warnings;
    const slip = w.find((x: { code: string }) => x.code === 'SLIPPING_PERSON');
    expect(slip.title).toBe('تتكرر إزاحة مواعيد 3 مهام، جميعها مسندة إلى Sara Ali');
    expect(slip.detail).toBe('أُجّلت مواعيد استحقاقها 4 مرات خلال آخر 60 يومًا (NWF-1, NWF-2, NWF-3).');
    expect(w.find((x: { code: string }) => x.code === 'OVERLOADED').title).toBe('لدى Sara Ali عمل يفوق طاقته');
    const wl = (await call('arAdmin', 'GET', '/projects/p1/ai/workload')).body.data;
    expect(wl.suggestions[0].reason).toMatch(/^Sara Ali: .*لدى Omar Said 2 مهمة|^Sara Ali: .*لدى /);
    expect(wl.suggestions[0].reason).not.toMatch(/[A-Za-z]{4,} (task|due|limit)/);
    // The same request from an English manager reads in English.
    expect((await call('pm', 'GET', '/projects/p1/ai/warnings')).body.data.warnings[0].title).toMatch(/keep slipping/);
  });
});

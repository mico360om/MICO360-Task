import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import Fastify from 'fastify';
import { HttpError } from '../../lib/http-errors';
import type { AuthGuard } from '../auth/auth-guard';
import { registerProjectExportRoutes, withProjectPictures, type ProjectExportRouteDeps } from './project-export-routes';
import type { ProjectExportData } from './project-export';
import { fullTask, taskRow } from './project-export.fixture';
import type { ActivityRecord } from '../activity/activity-repository';

// The whole project's PDF: the page's own routes are stand-ins here; what reaches the PDF is what is checked.
const wire = { id: 'p1', code: 'CNT', number: null, name: 'Contoso plant', description: null, notes: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#1E5A8B', icon: null, imageUrl: null, startDate: null, targetDate: '2026-11-30T08:00:00.000Z', createdAt: '2026-11-01T08:00:00.000Z', companies: [{ name: 'Fabrikam' }], departments: [] };
const line = (over: Partial<ActivityRecord>): ActivityRecord => ({ id: 'a', taskId: 't1', projectId: 'p1', userId: 'u1', action: 'CREATED', meta: null, createdAt: new Date(), actor: { id: 'u1', name: 'Omar Said' }, task: { id: 't1', key: 'CNT-1', title: 'x' }, ...over });

async function setup(over: Partial<ProjectExportRouteDeps> = {}, pages: Record<string, { status: number; data?: unknown }> = {}) {
  const seen: ProjectExportData[] = [];
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => (err instanceof HttpError ? reply.status(err.status).send({ error: { code: err.code, message: err.message } }) : reply.status(500).send({ error: { code: 'INTERNAL', message: String(err) } })));
  const guard = {
    authenticate: async (req: FastifyRequest, reply: FastifyReply) => {
      const id = req.headers.authorization?.replace('Bearer ', '');
      if (!id) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } });
      (req as unknown as { user: unknown }).user = { id, roles: ['EMPLOYEE'] };
    },
  } as unknown as AuthGuard;
  const page = (path: string, data: unknown) =>
    app.get(path, async (_req, reply) => {
      const as = pages[path];
      return as ? reply.status(as.status).send(as.status === 200 ? { data: as.data } : { error: { code: 'X', message: 'x' } }) : { data };
    });
  page('/projects/:id', wire);
  page('/projects/:id/members', [{ firstName: 'Sara', lastName: 'Ali', username: 'sara', role: 'MEMBER', email: 'sara@contoso.test' }, { firstName: 'Omar', lastName: 'Said', username: 'omar', role: 'MANAGER' }]);
  page('/projects/:id/health', { rag: 'GREEN', reasons: [], completion: { mode: 'COUNT', pct: 0, countPct: 0, weightPct: 0, total: 1, done: 0, weightTotal: 1, weightDone: 0 }, counts: { open: 1, overdue: 0 } });
  page('/projects/:id/inspections', { inspections: [{ id: 'i1' }] });
  page('/kpis/projects/:id', { tiles: [] });
  page('/projects/:id/meetings-overview', { meetings: [] });
  const audit = { record: vi.fn(async () => undefined as never) };
  await registerProjectExportRoutes(app, {
    guard,
    source: {
      facts: async () => ({ owner: 'Omar Said', manager: null, createdBy: 'Omar Said', taskFields: [], statuses: [] }),
      taskRows: async () => ({ rows: [taskRow(1)], total: 1 }),
      meetingTotals: async () => ({ meetings: 0, decisions: 0, actionItems: 0 }),
      activityTotal: async () => 2,
    },
    tasks: {
      loadMany: async (_p, ids) => ids.map(() => fullTask(1, {
        meeting: { id: 'secret-meeting', title: 'Board meeting', startAt: new Date() },
        blockedBy: [{ id: 'secret', key: 'SEC-1', title: 'Secret task', status: 'To do' }, { id: 't1', key: 'CNT-1', title: 'Own task', status: 'To do' }],
        activity: [{ at: new Date(), who: 'Omar Said', action: 'BLOCKER_ADDED', meta: { dependsOnTaskId: 'secret', key: 'SEC-1', title: 'Secret task' } }],
      })),
    },
    render: async (load) => (seen.push((await load()).data), Buffer.from('%PDF-1.7')),
    canViewProject: async (user, _r, id) => id === 'p1' && user !== 'outsider',
    canViewTask: async (_u, _r, id) => id !== 'secret',
    canViewMeeting: async (_u, _r, id) => id !== 'secret-meeting',
    meetings: async () => ({ meetings: [], seriesRoots: [], attendees: [], decisions: [], noteCounts: {}, minutes: [], actionItems: [] }),
    recentActivity: async () => [line({}), line({ id: 'b', action: 'BLOCKER_ADDED', meta: { dependsOnTaskId: 'secret', key: 'SEC-1', title: 'Secret task' } })],
    timeZone: 'Asia/Muscat',
    audit,
    ...over,
  });
  const get = (user = 'omar', id = 'p1') => app.inject({ method: 'GET', url: `/projects/${id}/export.pdf`, headers: user ? { authorization: `Bearer ${user}` } : {} });
  return { app, get, seen, audit };
}

describe('GET /projects/:id/export.pdf', () => {
  it('sends the file, named after the project, and records it', async () => {
    const { get, seen, audit } = await setup();
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="cnt-contoso-plant-project.pdf"');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(seen[0]!.team).toEqual([{ name: 'Omar Said', manager: true }, { name: 'Sara Ali', manager: false }]); // no email addresses
    expect(JSON.stringify(seen[0])).not.toContain('@contoso.test');
    expect(seen[0]!.project.targetDate).toEqual(new Date('2026-11-30T08:00:00.000Z'));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'omar', module: 'projects', action: 'project.exported', entityId: 'p1', newValue: { format: 'pdf', tasks: 1, bytes: 8 } }));
  });

  it('401 signed out; 404 for someone who can’t see the project, one that isn’t there and a bad id', async () => {
    const { get, seen, audit } = await setup();
    expect((await get('')).statusCode).toBe(401);
    for (const r of [await get('outsider'), await get('omar', 'nope'), await get('omar', 'a%20b')]) {
      expect(r.statusCode).toBe(404);
      expect(r.json().error.message).toBe('Project not found.');
    }
    expect(seen).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('never names a linked task or a meeting the reader can’t open', async () => {
    const { get, seen } = await setup();
    await get();
    const said = JSON.stringify(seen[0]);
    expect(said).not.toContain('Secret task');
    expect(said).not.toContain('SEC-1');
    expect(said).not.toContain('Board meeting');
    expect(seen[0]!.tasks[0]!.meeting).toMatchObject({ title: null });
    expect(seen[0]!.tasks[0]!.blockedBy.map((b) => b.title)).toEqual(['Own task']);
  });

  it('leaves out a part whose page refuses the reader, and says when one couldn’t be read', async () => {
    const { get, seen } = await setup({}, { '/kpis/projects/:id': { status: 403 }, '/projects/:id/meetings-overview': { status: 403 }, '/projects/:id/inspections': { status: 500 } });
    expect((await get()).statusCode).toBe(200);
    expect(seen[0]).toMatchObject({ kpis: null, meetings: null, inspections: null, unreadable: ['Inspections'] });
  });

  it('one at a time per person, and a few a minute', async () => {
    let finish = () => {};
    const { get } = await setup({ filesPerMinute: 2, render: async (load) => (await load(), new Promise((resolve) => (finish = () => resolve(Buffer.from('%PDF-1.7'))))) });
    const first = get();
    await new Promise((r) => setTimeout(r, 100));
    const busy = await get();
    expect(busy.statusCode).toBe(429);
    expect(busy.json().error.code).toBe('EXPORT_BUSY');
    finish();
    expect((await first).statusCode).toBe(200);
    const second = get();
    await new Promise((r) => setTimeout(r, 100));
    finish();
    expect((await second).statusCode).toBe(200);
    expect((await get()).json().error.code).toBe('RATE_LIMITED');
  });
});

describe('withProjectPictures', () => {
  const pictures = (n: number, k: number) => fullTask(n, { attachments: Array.from({ length: k }, (_, i) => ({ filename: `${n}-${i}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1, storageKey: `${n}-${i}`, uploadedBy: 'x', uploadedAt: new Date(0) })) });
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

  it('gives every task its first picture before any task its second, and counts the ones left out', async () => {
    const out = await withProjectPictures([pictures(1, 5), pictures(2, 1), pictures(3, 2)], { read: async () => bytes, thumbnail: async (b) => b }, { most: 4, timeMs: 5000 });
    expect(out.tasks.map((t) => t.attachments.filter((a) => a.picture).map((a) => a.filename))).toEqual([['1-0.jpg', '1-1.jpg'], ['2-0.jpg'], ['3-0.jpg']]);
    expect(out.leftOut).toBe(4);
  });

  it('stops when the time is up; a picture that can’t be read is listed, never an error', async () => {
    const none = await withProjectPictures([pictures(1, 3)], { read: async () => bytes }, { most: 10, timeMs: -1 });
    expect(none.leftOut).toBe(3);
    const broken = await withProjectPictures([pictures(1, 1)], { read: async () => { throw new Error('gone'); } }, { most: 10, timeMs: 5000 });
    expect(broken.tasks[0]!.attachments[0]!.picture).toBeNull();
  });
});

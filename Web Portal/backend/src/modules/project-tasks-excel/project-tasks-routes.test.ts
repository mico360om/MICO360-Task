import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthGuard } from '../auth/auth-guard';
import { HttpError } from '../../lib/http-errors';
import { readImportFile } from '../imports/import-read';
import { listOnlyColumns, suggestMatches } from '../imports/import-fields';
import { registerProjectTasksExcelRoutes } from './project-tasks-routes';
import { projectTemplateFile, taskListFile, type TaskListRow } from './project-tasks-files';
import type { ProjectTasksSource } from './project-tasks-source';

const project = { id: 'p1', code: 'CON', name: 'Contoso Tower', columns: [{ id: 'c1', name: 'To Do' }, { id: 'c2', name: 'Done' }], fields: [] };
const row = (over: Partial<TaskListRow> = {}): TaskListRow => ({
  key: 'CON-1', title: '=SUM(A1)', description: 'Line one\nLine two', columnId: 'c1', status: 'To Do', priority: 'SUPER_URGENT', assignees: ['Mariam Al Balushi'], startDate: null, dueDate: new Date('2026-12-31T00:00:00.000Z'),
  estimatedHours: 7.5, categories: ['Civil'], tags: ['Safety'], checklist: ['One', 'Two'], fields: {}, progress: 40, isMilestone: false, overdue: true, createdBy: 'Omar Said', createdAt: new Date('2026-12-01T08:00:00.000Z'), completedAt: null, updatedAt: new Date('2026-12-02T08:00:00.000Z'), ...over,
});

let app: FastifyInstance;
let source: { [K in keyof ProjectTasksSource]: ReturnType<typeof vi.fn> };
const audit = { record: vi.fn(async () => undefined) };

beforeEach(async () => {
  audit.record.mockClear();
  source = { project: vi.fn(async () => project), templateLists: vi.fn(async () => ({ categories: ['Civil'], team: ['Mariam Al Balushi'] })), tasks: vi.fn(async (_p: string, _m: number, only?: string[]) => ({ rows: only ? [row()] : [row(), row({ key: 'CON-2', title: 'Two' })], total: 2 })) };
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    return reply.status(400).send({ error: { code: 'BAD', message: String(err) } });
  });
  const guard = { authenticate: async (req: FastifyRequest) => void (req.user = { id: String(req.headers['x-user'] ?? 'member'), roles: ['EMPLOYEE'] } as never) } as unknown as AuthGuard;
  await registerProjectTasksExcelRoutes(app, { source: source as unknown as ProjectTasksSource, guard, canViewProject: async (user) => user !== 'outsider', timeZone: 'Asia/Muscat', audit: audit as never, filesPerMinute: 3 });
});
afterEach(() => app.close());

const TEMPLATE = '/projects/p1/imports/tasks/template.xlsx';
const EXPORT = '/projects/p1/tasks/export.xlsx';

describe('a project’s Excel template and task list (30 Dec 2026)', () => {
  it('anyone on the project gets both; an outsider reads "not found" and nothing is read or recorded', async () => {
    const t = await app.inject({ method: 'GET', url: TEMPLATE });
    expect([t.statusCode, t.headers['content-disposition'], t.headers['cache-control']]).toEqual([200, 'attachment; filename="con-contoso-tower-import-template.xlsx"', 'no-store']);
    const x = await app.inject({ method: 'POST', url: EXPORT, payload: {} });
    expect([x.statusCode, x.headers['content-disposition']]).toEqual([200, 'attachment; filename="con-contoso-tower-tasks.xlsx"']);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'project.tasksExported', entityId: 'p1', newValue: expect.objectContaining({ tasks: 2, selected: false }) }));
    source.project.mockClear();
    audit.record.mockClear();
    for (const r of [{ method: 'GET' as const, url: TEMPLATE }, { method: 'POST' as const, url: EXPORT, payload: {} }]) {
      expect((await app.inject({ ...r, headers: { 'x-user': 'outsider' } })).statusCode).toBe(404);
    }
    expect(source.project).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('the ticked tasks: each once; one that is gone is said, not left out', async () => {
    expect((await app.inject({ method: 'POST', url: EXPORT, payload: { taskIds: ['t1', 't1'] } })).statusCode).toBe(200);
    expect(source.tasks).toHaveBeenLastCalledWith('p1', 10_000, ['t1']);
    const gone = await app.inject({ method: 'POST', url: EXPORT, payload: { taskIds: ['t1', 't9'] } });
    expect([gone.statusCode, gone.json().error.code]).toEqual([409, 'TASKS_GONE']);
    expect((await app.inject({ method: 'POST', url: EXPORT, payload: { taskIds: [] } })).statusCode).toBe(400);
  });

  it('one list at a time, and so many a minute', async () => {
    let finish!: () => void;
    source.tasks.mockImplementationOnce(() => new Promise((ok) => (finish = () => ok({ rows: [], total: 0 }))));
    const first = app.inject({ method: 'POST', url: EXPORT, payload: {} });
    await vi.waitFor(() => expect(source.tasks).toHaveBeenCalled());
    expect((await app.inject({ method: 'POST', url: EXPORT, payload: {} })).json().error.code).toBe('EXPORT_BUSY');
    finish();
    expect((await first).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: EXPORT, payload: {} });
    await app.inject({ method: 'POST', url: EXPORT, payload: {} });
    expect((await app.inject({ method: 'POST', url: EXPORT, payload: {} })).json().error.code).toBe('RATE_LIMITED');
    expect((await app.inject({ method: 'POST', url: EXPORT, payload: {}, headers: { 'x-user': 'other' } })).statusCode).toBe(200);
  });
});

describe('the files', () => {
  const at = { now: new Date('2026-12-30T08:00:00.000Z'), timeZone: 'Asia/Muscat' };
  it('in English and Arabic: the import knows every column of the list, or knows to leave it out', () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = readImportFile(taskListFile(project, [row()], { ...at, lang, selected: false, total: 1 }).body, 'l.xlsx');
      const m = suggestMatches('tasks', f.headers);
      const out = listOnlyColumns(f.headers);
      expect([lang, f.headers.filter((_, i) => !m[i] && !out[i])]).toEqual([lang, []]);
      expect(f.rows[0]!.cells[m.indexOf('title')]).toBe('=SUM(A1)');
      expect(f.rows[0]!.cells[m.indexOf('dueDate')]).toBe('46387'); // Excel's own date (31 Dec 2026)
      const t = readImportFile(projectTemplateFile({ ...project, categories: [], team: [] }, { ...at, lang }).body, 't.xlsx');
      expect(suggestMatches('tasks', t.headers).includes(null)).toBe(false);
      expect(t.rows).toHaveLength(2);
    }
  });
});

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import { ConflictError, HttpError, NotFoundError } from '../../lib/http-errors';
import { requestLang } from '../../lib/export-i18n';
import type { ImportDownload } from '../imports/import-files';
import { projectTemplateFile, taskListFile } from './project-tasks-files';
import type { ProjectTasksSource } from './project-tasks-source';

/**
 * Board Excel (30 Dec 2026), for anyone who can open the project (a client account is refused by the guard's route table):
 *
 *   GET  /projects/:id/imports/tasks/template.xlsx   the project's own import template
 *   POST /projects/:id/tasks/export.xlsx             its current tasks, or only `taskIds` (the ticked ones)
 */
export interface ProjectTasksExcelRouteDeps {
  source: ProjectTasksSource;
  guard: AuthGuard;
  canViewProject: (userId: string, roles: string[], projectId: string) => Promise<boolean>;
  userName?: (userId: string) => Promise<string | null>;
  timeZone: string;
  audit?: Pick<AuditService, 'record'>;
  /** Task lists per person a minute (default 10). */
  filesPerMinute?: number;
}

/** The most tasks one file holds; the Summary sheet says so when a project has more. */
export const MAX_TASKS_IN_LIST = 10_000;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const exportBody = z.object({ taskIds: z.array(z.string().regex(ID)).min(1).max(MAX_TASKS_IN_LIST).optional() });

const send = (reply: FastifyReply, file: ImportDownload) =>
  reply.header('Content-Type', file.contentType).header('Content-Disposition', `attachment; filename="${file.fileName}"`).header('Cache-Control', 'no-store').send(file.body);

export async function registerProjectTasksExcelRoutes(app: FastifyInstance, deps: ProjectTasksExcelRouteDeps): Promise<void> {
  const perMinute = deps.filesPerMinute ?? 10;
  const made = new Map<string, number[]>();
  const busy = new Set<string>();
  const signedIn = { preHandler: deps.guard.authenticate };

  /** One list at a time per person, and so many a minute. */
  function allow(userId: string) {
    if (busy.has(userId)) throw new HttpError('Your last Excel file is still being made. Please wait for it to finish.', 'EXPORT_BUSY', 429);
    const at = Date.now();
    for (const [k, v] of made) if (!v.some((t) => at - t < 60_000)) made.delete(k);
    const recent = (made.get(userId) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= perMinute) throw new HttpError('Too many Excel files in a minute. Please wait a moment and try again.', 'RATE_LIMITED', 429);
    made.set(userId, [...recent, at]);
  }

  /** The project, when this person can open it; anything else reads the same: not found. */
  async function projectFor(req: FastifyRequest) {
    const { id } = req.params as { id?: string };
    const project = typeof id === 'string' && ID.test(id) && (await deps.canViewProject(req.user!.id, req.user!.roles ?? [], id)) ? await deps.source.project(id) : null;
    if (!project) throw new NotFoundError('Project not found.');
    return project;
  }

  app.get('/projects/:id/imports/tasks/template.xlsx', signedIn, async (req, reply) => {
    const project = await projectFor(req);
    const [lists, lang] = await Promise.all([deps.source.templateLists(project.id), requestLang(req)]);
    return send(reply, projectTemplateFile({ ...project, ...lists }, { lang, now: new Date(), timeZone: deps.timeZone }));
  });

  app.post('/projects/:id/tasks/export.xlsx', signedIn, async (req, reply) => {
    const user = req.user!;
    const { taskIds } = exportBody.parse(req.body ?? {});
    const project = await projectFor(req);
    allow(user.id);
    busy.add(user.id);
    try {
      const only = taskIds ? [...new Set(taskIds)] : undefined;
      const [{ rows, total }, lang, by] = await Promise.all([deps.source.tasks(project.id, MAX_TASKS_IN_LIST, only), requestLang(req), deps.userName ? deps.userName(user.id).catch(() => null) : null]);
      // A ticked task that was moved, archived or deleted meanwhile (or isn't this project's): said, never left out quietly.
      if (only && rows.length !== only.length) throw new ConflictError('Some of the ticked tasks are no longer on this project’s board. Refresh the page, tick them again and export.', 'TASKS_GONE');
      const file = taskListFile(project, rows, { lang, now: new Date(), timeZone: deps.timeZone, by, selected: Boolean(only), total });
      await deps.audit?.record({ userId: user.id, ip: req.ip ?? null, module: 'projects', action: 'project.tasksExported', entityId: project.id, newValue: { format: 'xlsx', tasks: rows.length, selected: Boolean(only), bytes: file.body.length } });
      return send(reply, file);
    } finally {
      busy.delete(user.id);
    }
  });
}

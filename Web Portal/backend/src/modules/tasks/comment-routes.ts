import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { CommentService } from './comment-service';
import type { AuthGuard } from '../auth/auth-guard';
import { noteActivity, type RecordTaskActivity } from '../activity/task-activity';
import { idString, longText } from './validation';
import { offlineStampOf } from '../offline/offline-context';
import { clientIdOf, RepeatedCreateError } from '../offline/client-id';
import { EditConflictError, nameClashes } from '../offline/clash';
import { madeTasksFor, type CommentTaskLinks } from './comment-tasks';

const commentBody = longText.refine((s) => s.trim().length > 0, { message: 'A comment cannot be empty.' });
/** `base` (offline app): the text the person saw — edited since, the edit clashes (409 EDIT_CONFLICT). */
const bodySchema = z.object({ body: commentBody, base: z.record(z.string(), z.unknown()).optional() });
const createSchema = z.object({ body: commentBody, parentId: idString.optional(), clientVisible: z.boolean().optional() });

export interface CommentRouteDeps {
  commentService: CommentService;
  guard: AuthGuard;
  /** Offline app: the secret that checks a phone's sync token (JWT access secret); absent = every request counts at arrival time. */
  offlineSecret?: string;
  /** Broadcast comment changes so open task views update in real time. */
  broadcast?: (projectId: string, event: string, payload: unknown) => void;
  /** Resolve a task's project so a broadcast can be scoped to its board. */
  projectIdOfTask?: (taskId: string) => Promise<string | null>;
  /** Object-level view authorization: may this user see/comment on this task? */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  /** Write a line to the task's activity timeline (who did what). */
  recordActivity?: RecordTaskActivity;
  /** People's names (a clash says who edited the comment). */
  namesOf?: (userIds: string[]) => Promise<Map<string, string>>;
  /** Comment to task: the tasks made from these comments (each comment's `tasks`, only those the reader may open). */
  commentTasks?: Pick<CommentTaskLinks, 'made'>;
}

export async function registerCommentRoutes(app: FastifyInstance, deps: CommentRouteDeps): Promise<void> {
  const { commentService, guard } = deps;

  async function announce(taskId: string, event: string, payload: unknown): Promise<void> {
    if (!deps.broadcast || !deps.projectIdOfTask) return;
    const projectId = await deps.projectIdOfTask(taskId);
    if (projectId) deps.broadcast(projectId, event, payload);
  }
  const canView = (req: { user?: { id: string; roles?: string[] } }, taskId: string) =>
    deps.canViewTask ? deps.canViewTask(req.user!.id, req.user!.roles ?? [], taskId) : Promise.resolve(true);
  const denied = { error: { code: 'FORBIDDEN', message: 'You do not have access to this task.' } };

  app.get('/tasks/:id/comments', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const comments = await commentService.listComments(id);
    const made = deps.commentTasks ? await madeTasksFor(await deps.commentTasks.made(id), (taskId) => canView(req, taskId)) : null;
    return { data: made?.size ? comments.map((c) => (made.has(c.id) ? { ...c, tasks: made.get(c.id) } : c)) : comments };
  });

  // The people an @mention in this task's comments would notify (its project's audience).
  app.get('/tasks/:id/mentionable', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    return { data: await commentService.mentionable(id) };
  });

  app.post('/tasks/:id/comments', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const { body, parentId, clientVisible } = createSchema.parse(req.body);
    const offline = offlineStampOf(req, deps.offlineSecret);
    const clientId = clientIdOf(req);
    let comment;
    try {
      comment = await commentService.addComment(id, req.user!.id, body, parentId, { ...(clientVisible ? { clientVisible: true } : {}), ...(offline ? { createdAt: offline.madeAt } : {}), ...(clientId ? { clientId } : {}) });
    } catch (err) {
      // Offline app: the same comment sent again (same X-Client-Id) answers the first one, 200.
      if (err instanceof RepeatedCreateError) return reply.status(200).send({ data: err.existing });
      throw err;
    }
    await announce(id, 'comment:created', { taskId: id, comment });
    await noteActivity(deps.recordActivity, { taskId: id, userId: req.user!.id, action: 'COMMENTED', meta: { commentId: comment.id }, ...(offline ? { createdAt: offline.madeAt, sentAt: offline.sentAt } : {}) });
    return reply.status(201).send({ data: comment });
  });

  // Editing or deleting also needs access to the comment's task — authorship alone isn't enough
  // once someone has left the project.
  app.put('/comments/:commentId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { commentId } = req.params as { commentId: string };
    const { body, base } = bodySchema.parse(req.body);
    const existing = await commentService.getComment(commentId);
    if (!(await canView(req, existing.taskId))) return reply.status(403).send(denied);
    const comment = await commentService.editComment(commentId, req.user!.id, body, base ? { base } : {}).catch(async (err: unknown) => {
      if (err instanceof EditConflictError) await nameClashes(err.clashes, deps.namesOf);
      throw err;
    });
    await announce(comment.taskId, 'comment:updated', { taskId: comment.taskId, comment });
    return { data: comment };
  });

  app.delete('/comments/:commentId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { commentId } = req.params as { commentId: string };
    const existing = await commentService.getComment(commentId);
    if (!(await canView(req, existing.taskId))) return reply.status(403).send(denied);
    const isAdmin = (req.user!.roles ?? []).includes('ADMIN');
    const removed = await commentService.deleteComment(commentId, req.user!.id, isAdmin);
    if (removed) await announce(removed.taskId, 'comment:deleted', { taskId: removed.taskId, id: commentId });
    return reply.status(204).send();
  });
}

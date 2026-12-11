import type { MeetingHistory } from './meeting-history';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ActionItemService } from './action-item-service';
import type { ActionItemRecord } from './action-item-repository';
import type { AuthGuard } from '../auth/auth-guard';
import { offlineStampOf } from '../offline/offline-context';
import { clientIdOf, RepeatedCreateError } from '../offline/client-id';
import { EditConflictError, nameClashes } from '../offline/clash';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import { queryBoolean } from '../tasks/validation';
import type { MeetingViewOf } from './invitee-view';
import { actionHistoryValue, createActionItemUpdateRule } from './action-item-access';

const statusEnum = z.enum(['OPEN', 'IN_PROGRESS', 'PENDING', 'COMPLETED', 'CANCELLED']);
const priorityEnum = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);

const createSchema = z.object({
  description: z.string().min(1),
  assigneeId: z.string().min(1).nullable().optional(),
  priority: priorityEnum.optional(),
  dueDate: z.coerce.date().nullable().optional(),
  agendaItemId: z.string().min(1).nullable().optional(),
  sourceNoteId: z.string().min(1).nullable().optional(),
});

const patchSchema = z.object({
  description: z.string().min(1).optional(),
  // 1.23.0: the agenda topic it belongs to — one of the same meeting's (the service checks), or null.
  agendaItemId: z.string().min(1).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  priority: priorityEnum.optional(),
  dueDate: z.coerce.date().nullable().optional(),
  progress: z.number().int().min(0).max(100).optional(),
  status: statusEnum.optional(),
  /** Offline app: the item's version the person saw; and each changed field as they saw it. Changed since → 409 EDIT_CONFLICT. */
  baseVersion: z.number().int().min(0).optional(),
  base: z.record(z.string(), z.unknown()).optional(),
});

const mineQuery = z.object({
  status: statusEnum.optional(),
  // Review fix #30: 'false'/'0' mean false (z.coerce.boolean read any text, "false" too, as true).
  openOnly: queryBoolean.optional(),
});

export interface ActionItemRouteDeps {
  /** Offline app: people's names by id (a clash names who changed the field). */
  namesOf?: (userIds: string[]) => Promise<Map<string, string>>;
  /** Offline app: the secret that checks a phone's sync token (JWT access secret); absent = every request counts at arrival time. */
  offlineSecret?: string;
  /** 1.26: the meeting's History (who changed its action items). */
  history?: MeetingHistory;
  actionItemService: ActionItemService;
  guard: AuthGuard;
  /** Object-level view/edit authorization on the parent meeting. */
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** Inherit the meeting's project on creation (so the item shows up in project scope). */
  resolveMeetingProjectId?: (meetingId: string) => Promise<string | null>;
  /**
   * Board keys of linked tasks (id → key), so an item can name and open its task; with `projectIds`,
   * only of the tasks in those projects (null: every project).
   */
  resolveTaskKeys?: (taskIds: string[], projectIds?: readonly string[] | null) => Promise<Record<string, string>>;
  /**
   * 1.22.3 review: the projects whose tasks the person may open (null = every project: an
   * administrator; "Show my projects only" not applied). An item names its task's number only when
   * the task is in one of them — the chip must never open a "not found" panel. Absent: every number.
   */
  visibleProjectIds?: (userId: string, roles: string[]) => Promise<string[] | null>;
  /** companies: the request's picked company (X-Company-Id); My Action Items follows it. Absent: no pick. */
  pickOf?: PickOf;
  /** companies: how a person sees the meeting — an invitee from another company sees only their own items. */
  viewOf?: MeetingViewOf;
  /**
   * companies: may the assignee / creator still work on their own item of this meeting — they are one
   * of its people, or it is in one of their active companies (whether or not they are on its project's team).
   */
  ownItemOpen?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
}

export async function registerActionItemRoutes(app: FastifyInstance, deps: ActionItemRouteDeps): Promise<void> {
  const { actionItemService, guard } = deps;
  const forbidden = { error: { code: 'FORBIDDEN', message: 'You do not have access to this action item.' } };
  const notFound = { error: { code: 'NOT_FOUND', message: 'Meeting not found.' } };
  const keep = (req: FastifyRequest, meetingId: string, action: string, values: { oldValue?: unknown; newValue?: unknown } = {}) =>
    deps.history ? deps.history.record({ meetingId, actorId: req.user!.id, action, ...values }) : Promise.resolve();

  const canViewMeeting = (req: FastifyRequest, meetingId: string): Promise<boolean> =>
    deps.canViewMeeting ? deps.canViewMeeting(req.user!.id, req.user!.roles ?? [], meetingId) : Promise.resolve(true);

  /** Add `taskKey` (null when the item has no task, the task is gone, or — 1.22.3 review — the reader may not open it). */
  async function withTaskKeys<T extends { taskId: string | null }>(req: FastifyRequest, items: T[]): Promise<Array<T & { taskKey: string | null }>> {
    const ids = [...new Set(items.map((i) => i.taskId).filter((t): t is string => Boolean(t)))];
    const resolve = deps.resolveTaskKeys;
    const keys = ids.length && resolve ? await resolve(ids, deps.visibleProjectIds ? await deps.visibleProjectIds(req.user!.id, req.user!.roles ?? []) : null) : {};
    return items.map((i) => ({ ...i, taskKey: (i.taskId && keys[i.taskId]) || null }));
  }

  // The assignee and creator can always work on their own item — even if they never attended the
  // meeting — and admins can touch anything. companies: while the item's meeting is still theirs to
  // reach (one of its people, or in one of their active companies — deps.ownItemOpen).
  const isAdmin = (req: FastifyRequest) => (req.user!.roles ?? []).includes('ADMIN');
  const stillOpen = async (req: FastifyRequest, item: ActionItemRecord): Promise<boolean> =>
    isAdmin(req) || !item.meetingId || !deps.ownItemOpen || deps.ownItemOpen(req.user!.id, req.user!.roles ?? [], item.meetingId);

  // Update: owner/admin, or anyone who can see the item's meeting (action-item-access: the same rule closes
  // the older items a copy came from).
  const updateRule = createActionItemUpdateRule({ canViewMeeting: deps.canViewMeeting, ownItemOpen: deps.ownItemOpen });
  const canUpdateItem = (req: FastifyRequest, item: ActionItemRecord): Promise<boolean> => updateRule({ id: req.user!.id, roles: req.user!.roles ?? [] }, item);

  // Delete: its creator, an admin, or someone who can edit its meeting (not every attendee).
  async function canDeleteItem(req: FastifyRequest, item: ActionItemRecord): Promise<boolean> {
    if (item.createdById === req.user!.id || isAdmin(req)) return stillOpen(req, item);
    if (!item.meetingId) return false;
    return (await canViewMeeting(req, item.meetingId)) && actionItemService.canEditMeeting(req.user!.id, req.user!.roles ?? [], item.meetingId);
  }

  /**
   * Security review (Dec 2026): "Copied from <meeting>" names the older meeting only to someone with its
   * full view; for anyone else it is null (one check per older meeting, not per item).
   */
  async function hideOtherMeetings<T extends { copiedFrom?: { meetingId: string } | null }>(req: FastifyRequest, items: T[]): Promise<T[]> {
    const ids = [...new Set(items.map((i) => i.copiedFrom?.meetingId).filter((m): m is string => Boolean(m)))];
    if (!ids.length) return items;
    const fullView = async (meetingId: string): Promise<boolean> => {
      if (deps.viewOf) return (await deps.viewOf(req.user!.id, req.user!.roles ?? [], meetingId)) === 'full';
      return canViewMeeting(req, meetingId).catch(() => false);
    };
    const seen = new Set((await Promise.all(ids.map(async (m) => ((await fullView(m)) ? m : null)))).filter((m): m is string => Boolean(m)));
    return items.map((i) => (i.copiedFrom && !seen.has(i.copiedFrom.meetingId) ? { ...i, copiedFrom: null } : i));
  }

  // ── Cross-meeting: the caller's own action items ("My Action Items") ──
  app.get('/me/action-items', { preHandler: guard.authenticate }, async (req) => {
    const q = mineQuery.parse(req.query);
    // companies: with a pick, only that company's items (none = everything assigned to them, as before).
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    const scope = pick ? { pick: { companyId: pick } } : {};
    // 1.22 (owner, 4 Nov): "Show my projects only" doesn't narrow this list — My Action Items always
    // shows the administrator's own items, whatever the project; only other people's work and the
    // project lists narrow. The picked company still applies, as above.
    return { data: await withTaskKeys(req, await actionItemService.listMine(req.user!.id, { status: q.status, openOnly: q.openOnly, ...scope, admin: isAdmin(req) })) };
  });

  // ── Meeting-scoped register ──
  app.get('/meetings/:id/action-items', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const view = deps.viewOf ? await deps.viewOf(req.user!.id, req.user!.roles ?? [], id) : (await canViewMeeting(req, id)) ? 'full' : null;
    if (!view) return reply.status(404).send(notFound);
    const items = await hideOtherMeetings(req, await actionItemService.listByMeeting(id));
    // companies: an invitee from another company sees their own items, without the project's tasks.
    if (view === 'invitee') return { data: items.filter((i) => i.assigneeId === req.user!.id).map((i) => ({ ...i, taskId: null, taskKey: null })) };
    return { data: await withTaskKeys(req, items) };
  });

  app.post('/meetings/:id/action-items', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const clientId = clientIdOf(req);
    if (!(await canViewMeeting(req, id))) {
      // A repeat of a create whose meeting the person can no longer open answers as the meeting's list does.
      if (clientId && (await actionItemService.findByClientId(req.user!.id, clientId))) return reply.status(404).send(notFound);
      return reply.status(403).send(forbidden);
    }
    const body = createSchema.parse(req.body);
    const projectId = deps.resolveMeetingProjectId ? await deps.resolveMeetingProjectId(id) : null;
    const offline = offlineStampOf(req, deps.offlineSecret);
    let item;
    try {
      item = await actionItemService.addItem(id, req.user!.id, { ...body, projectId, ...(offline ? { createdAt: offline.madeAt } : {}), ...(clientId ? { clientId } : {}) });
    } catch (err) {
      // Offline app: the same item sent again (same X-Client-Id, same person, same meeting) answers the first one, 200.
      if (err instanceof RepeatedCreateError) return reply.status(200).send({ data: err.existing });
      throw err;
    }
    await keep(req, id, 'action.added', { newValue: { description: item.description, assigneeId: item.assigneeId ?? null } });
    return reply.status(201).send({ data: item });
  });

  app.patch('/action-items/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await actionItemService.getItem(id);
    if (!(await canUpdateItem(req, item))) return reply.status(403).send(forbidden);
    const { base, baseVersion, ...body } = patchSchema.parse(req.body);
    let rec = item;
    const { status, ...fields } = body;
    const pick = actionHistoryValue;
    // Security review (Dec 2026): a copy ticked done closes the items it was copied from only where this
    // person may change them (the same check as this route), and each older meeting's History says so.
    const originals = {
      mayClose: (original: ActionItemRecord) => canUpdateItem(req, original).catch(() => false),
      onClosed: async (before: ActionItemRecord, after: ActionItemRecord) => {
        if (before.meetingId) await keep(req, before.meetingId, 'action.changed', { oldValue: pick(before), newValue: pick(after) });
      },
    };
    const history = async (now: ActionItemRecord) => {
      if (item.meetingId && JSON.stringify(pick(item)) !== JSON.stringify(pick(now))) await keep(req, item.meetingId, 'action.changed', { oldValue: pick(item), newValue: pick(now) });
    };
    if (base || baseVersion !== undefined) {
      // Offline app: checked field by field against what the person saw; a field someone else changed clashes.
      try {
        rec = await actionItemService.updateChecked(id, body, { ...(base ? { base } : {}), ...(baseVersion !== undefined ? { baseVersion } : {}) }, originals);
      } catch (err) {
        if (err instanceof EditConflictError) {
          await nameClashes(err.clashes, deps.namesOf);
          // What did go through is still a change to record.
          if (err.applied.length) await history(await actionItemService.getItem(id));
        }
        throw err;
      }
    } else {
      if (Object.keys(fields).length) rec = await actionItemService.updateItem(id, fields);
      if (status !== undefined) rec = await actionItemService.setStatus(id, status, originals);
    }
    await history(rec);
    return { data: rec };
  });

  app.delete('/action-items/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await actionItemService.getItem(id);
    if (!(await canDeleteItem(req, item))) return reply.status(403).send(forbidden);
    await actionItemService.removeItem(id);
    if (item.meetingId) await keep(req, item.meetingId, 'action.removed', { oldValue: { description: item.description } });
    return reply.status(204).send();
  });
}

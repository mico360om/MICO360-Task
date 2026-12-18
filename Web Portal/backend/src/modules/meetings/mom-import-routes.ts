import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import type { MeetingViewOf } from './invitee-view';
import type { CanEditMeeting } from './meeting-access';
import type { MeetingHistory } from './meeting-history';
import type { InviteTarget, MeetingInvitees } from './meeting-invitees';
import { meetingListScope } from './meeting-repository';
import { finalMinutesShown } from './final-minutes';
import { buildPreview, planImport, type ImportCounts, type MeetingContents, type PreviewOptions } from './mom-import';
import type { MomImportStore } from './prisma-mom-import';

/**
 * Import from previous MOM (owner, 2–3 Dec 2026; design docs/superpowers/specs/2026-12-03-mom-import-design.md):
 *   GET  /meetings/:id/import-sources            — meetings to import from (the Meetings page's scope; related first)
 *   GET  /meetings/:id/import-sources/:sourceId  — what one offers, with "already in this meeting" marked
 *   POST /meetings/:id/import                    — copy the chosen parts in (one transaction)
 * Anyone who may edit the meeting (1.26 canEditMeeting); people only for those who manage it (canManageMeeting).
 * The meeting imported from must be one they see in full; it is only read.
 */
export interface MomImportRouteDeps {
  store: MomImportStore;
  guard: AuthGuard;
  /** How a person sees a meeting ('full', 'invitee' or not at all). Absent: everyone sees everything in full. */
  viewOf?: MeetingViewOf;
  canEditMeeting: CanEditMeeting;
  canManageMeeting: CanEditMeeting;
  /** The meetings list's project scope (as GET /meetings). Absent: no scope (tests). */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  pickOf?: PickOf;
  myProjectsOnly?: (viewer: { id: string; roles: string[] }) => Promise<boolean>;
  /** companies: who may be invited to the meeting (people outside its companies can't be imported). */
  invitees?: MeetingInvitees;
  inviteTargetOf?: (meetingId: string) => Promise<InviteTarget | null>;
  history?: MeetingHistory;
  /** After an import: tell the meeting's open pages (people, agenda, action items, Final MOM). */
  onImported?: (meetingId: string, counts: ImportCounts) => void;
}

const sourcesQuery = z.object({ q: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });
const id = z.string().min(1).max(64);
const importBody = z.object({
  sourceId: id,
  attendeeIds: z.array(id).max(200).optional(),
  agendaItemIds: z.array(id).max(200).optional(),
  actionItems: z
    .array(z.object({ id, assigneeId: id.nullable().optional(), dueDate: z.coerce.date().nullable().optional() }))
    .max(500)
    .optional(),
  discussion: z.array(z.number().int().min(0).max(1000)).max(200).optional(),
  decisions: z.array(z.number().int().min(0).max(1000)).max(200).optional(),
});

export async function registerMomImportRoutes(app: FastifyInstance, deps: MomImportRouteDeps): Promise<void> {
  const { store, guard } = deps;
  const notFound = { error: { code: 'NOT_FOUND', message: 'Meeting not found.' } };
  const cannotEdit = { error: { code: 'FORBIDDEN', message: 'Only the meeting’s organizers and the people invited to it can change it.' } };
  const who = (req: FastifyRequest) => ({ userId: req.user!.id, roles: req.user!.roles ?? [] });
  const fullView = async (req: FastifyRequest, meetingId: string): Promise<boolean> => {
    if (!deps.viewOf) return true;
    const { userId, roles } = who(req);
    return (await deps.viewOf(userId, roles, meetingId)) === 'full';
  };

  /** The meeting imported into: seen in full and editable (404 / 403), else null and the reply is sent. */
  async function editable(req: FastifyRequest, reply: import('fastify').FastifyReply, meetingId: string): Promise<boolean> {
    if (!(await fullView(req, meetingId))) {
      void reply.status(404).send(notFound);
      return false;
    }
    const { userId, roles } = who(req);
    if (!(await deps.canEditMeeting(userId, roles, meetingId))) {
      void reply.status(403).send(cannotEdit);
      return false;
    }
    return true;
  }

  /**
   * The source as this person may see it. 1.34.1 (review 7 Dec 2026, row 17): a draft Final MOM only for
   * someone who may edit the source meeting (the Final MOM panel's rule); otherwise it is left out and its
   * notes are offered instead, as for a meeting with no Final MOM.
   */
  async function seenContents(req: FastifyRequest, contents: MeetingContents): Promise<MeetingContents> {
    if (!contents.finalMinutes || contents.finalMinutesStatus === 'APPROVED') return contents;
    const { userId, roles } = who(req);
    const editor = await deps.canEditMeeting(userId, roles, contents.meeting.id);
    return finalMinutesShown(contents.finalMinutesStatus ?? 'DRAFT', editor) ? contents : { ...contents, finalMinutes: null };
  }

  /** May they add people, and (companies) whom. */
  async function peopleOptions(req: FastifyRequest, meetingId: string): Promise<PreviewOptions> {
    const { userId, roles } = who(req);
    const canImportPeople = await deps.canManageMeeting(userId, roles, meetingId);
    if (!canImportPeople || !deps.invitees || !deps.inviteTargetOf) return { canImportPeople };
    const target = await deps.inviteTargetOf(meetingId);
    if (!target) return { canImportPeople };
    const people = await deps.invitees.candidates({ id: userId, roles }, target).catch(() => []);
    return { canImportPeople, invitable: new Set(people.map((p) => p.id)) };
  }

  app.get('/meetings/:id/import-sources', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId } = req.params as { id: string };
    // The plain Meetings list's scope (GET /meetings): the picked company, "Show my projects only". The pick is
    // checked first, like every list (final test, 19 Dec 2026): a company the person isn't in is 403, whoever asks.
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    if (!(await editable(req, reply, meetingId))) return reply;
    const q = sourcesQuery.parse(req.query);
    const { userId, roles } = who(req);
    const projectIds = deps.accessibleProjectIds ? await deps.accessibleProjectIds(userId, roles, pick) : null;
    const admin = roles.includes('ADMIN');
    const mineOnly = admin && !!deps.myProjectsOnly && (await deps.myProjectsOnly({ id: userId, roles }));
    const rows = await store.sources({ scope: meetingListScope({ userId, projectIds, pick, admin, mineOnly }), targetId: meetingId, q: q.q, limit: q.limit ?? 30 });
    // Only meetings they open in full (never an invitee's own view of another company's meeting).
    const seen = await Promise.all(rows.map((r) => fullView(req, r.id)));
    return { data: rows.filter((_, i) => seen[i]) };
  });

  app.get('/meetings/:id/import-sources/:sourceId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId, sourceId } = req.params as { id: string; sourceId: string };
    if (!(await editable(req, reply, meetingId))) return reply;
    if (sourceId === meetingId) return reply.status(400).send({ error: { code: 'SAME_MEETING', message: 'Pick another meeting to import from.' } });
    if (!(await fullView(req, sourceId))) return reply.status(404).send(notFound);
    const [contents, target] = await Promise.all([store.contents(sourceId), store.targetState(meetingId)]);
    if (!contents || !target) return reply.status(404).send(notFound);
    return { data: buildPreview(await seenContents(req, contents), target, await peopleOptions(req, meetingId)) };
  });

  app.post('/meetings/:id/import', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId } = req.params as { id: string };
    if (!(await editable(req, reply, meetingId))) return reply;
    const body = importBody.parse(req.body ?? {});
    if (body.sourceId === meetingId) return reply.status(400).send({ error: { code: 'SAME_MEETING', message: 'Pick another meeting to import from.' } });
    if (!(await fullView(req, body.sourceId))) return reply.status(404).send(notFound);
    const [contents, target] = await Promise.all([store.contents(body.sourceId), store.targetState(meetingId)]);
    if (!contents || !target) return reply.status(404).send(notFound);
    if (target.meeting.status === 'CANCELLED') return reply.status(400).send({ error: { code: 'MEETING_CANCELLED', message: 'This meeting is cancelled: nothing can be imported into it.' } });
    const selection = {
      attendeeIds: body.attendeeIds ?? [],
      agendaItemIds: body.agendaItemIds ?? [],
      actionItems: (body.actionItems ?? []).map((a) => ({ id: a.id, ...(a.assigneeId !== undefined ? { assigneeId: a.assigneeId } : {}), ...(a.dueDate !== undefined ? { dueDate: a.dueDate } : {}) })),
      discussion: body.discussion ?? [],
      decisions: body.decisions ?? [],
    };
    if (!Object.values(selection).some((list) => list.length)) return reply.status(400).send({ error: { code: 'NOTHING_CHOSEN', message: 'Choose something to import.' } });
    const opts = selection.attendeeIds.length ? await peopleOptions(req, meetingId) : { canImportPeople: false };
    const plan = planImport(await seenContents(req, contents), target, selection, opts);
    const counts = await store.apply(meetingId, plan, req.user!.id);
    const total = counts.attendees + counts.agendaItems + counts.actionItems + counts.discussion + counts.decisions;
    if (total && deps.history) {
      await deps.history.record({
        meetingId,
        actorId: req.user!.id,
        action: 'meeting.imported',
        newValue: { fromId: contents.meeting.id, fromTitle: contents.meeting.title, fromStartAt: contents.meeting.startAt.toISOString(), ...counts },
      });
    }
    if (total) deps.onImported?.(meetingId, counts);
    return { data: counts };
  });
}

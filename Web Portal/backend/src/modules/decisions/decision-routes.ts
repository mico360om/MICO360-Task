import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ValidationError } from '../../lib/http-errors';
import { shiftDayKey, zonedStartOfDay } from '../../lib/due-date';
import type { AuthGuard } from '../auth/auth-guard';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import { meetingListScope } from '../meetings/meeting-repository';
import { decodeCursor, parsePerson, type DecisionScope, type DecisionStore } from './decisions';

/** Decisions list (27 Dec 2026). Staff only: client accounts and door screens are refused by the route tables. */
export interface DecisionRouteDeps {
  decisions: DecisionStore;
  guard: AuthGuard;
  pickOf?: PickOf;
  /** As the Meetings list has it: with the pick named a list ("Show my projects only" applies), without it an object check. */
  accessibleProjectIds: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  myProjectsOnly?: (viewer: { id: string; roles: string[] }) => Promise<boolean>;
  /** The company time zone: a meeting's day is read in it. */
  timeZone: string;
}

const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const projectId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  projectId: projectId.optional(),
  person: z.string().min(3).max(200).optional(),
  /** The meeting's day, both ends included. */
  from: day.optional(),
  to: day.optional(),
  cursor: z.string().max(400).optional(),
});

export async function registerDecisionRoutes(app: FastifyInstance, deps: DecisionRouteDeps): Promise<void> {
  const { decisions, guard, timeZone } = deps;
  const signedIn = { preHandler: guard.authenticate };

  /** GET /meetings' own scope: one named project is an object check (its Meetings tab leads here), else the pick's list. */
  async function scopeOf(req: FastifyRequest, project: string | undefined): Promise<DecisionScope> {
    const viewer = { id: req.user!.id, roles: req.user!.roles ?? [] };
    const admin = viewer.roles.includes('ADMIN');
    const named = !!project && project !== 'none';
    const pick = named ? null : await (deps.pickOf ?? NO_PICK)(req);
    const projectIds = await (named ? deps.accessibleProjectIds(viewer.id, viewer.roles) : deps.accessibleProjectIds(viewer.id, viewer.roles, pick));
    const mineOnly = admin && !named && !!deps.myProjectsOnly && (await deps.myProjectsOnly(viewer));
    return { meetings: meetingListScope({ userId: viewer.id, projectIds, pick, admin, mineOnly }), admin };
  }

  app.get('/decisions', signedIn, async (req) => {
    const q = listQuery.parse(req.query ?? {});
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cursor) throw new ValidationError('This list has changed. Load it again.');
    const person = q.person ? parsePerson(q.person) : null;
    if (q.person && !person) throw new ValidationError('Choose a person from the list.');
    return {
      data: await decisions.list(await scopeOf(req, q.projectId), {
        ...(q.q ? { q: q.q } : {}),
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(person ? { person } : {}),
        ...(q.from ? { from: zonedStartOfDay(q.from, timeZone) } : {}),
        ...(q.to ? { before: zonedStartOfDay(shiftDayKey(q.to, 1), timeZone) } : {}),
        ...(cursor ? { cursor } : {}),
      }),
    };
  });

  // Who the list can be narrowed to: only people named on decisions this person can already see.
  app.get('/decisions/people', signedIn, async (req) => {
    const q = z.object({ projectId: projectId.optional() }).parse(req.query ?? {});
    return { data: await decisions.people(await scopeOf(req, q.projectId), q.projectId ? { projectId: q.projectId } : {}) };
  });
}

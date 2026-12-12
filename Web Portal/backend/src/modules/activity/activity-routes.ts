import type { FastifyInstance } from 'fastify';
import type { ActivityService } from './activity-service';
import type { ActivityRecord } from './activity-repository';
import { withoutHiddenBlockers } from './hidden-blockers';
import type { AuthGuard } from '../auth/auth-guard';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import { actionsOfKind, dayQuery, daysQuery } from './activity-days';
import { ValidationError } from '../../lib/http-errors';
import { z } from 'zod';

/** 1.34.1 (row 50): a task's history, older than `before` (the last line already shown). */
const taskPageQuery = z.object({ before: z.string().trim().min(1).max(64).optional() });

export interface ActivityRouteDeps {
  activityService: ActivityService;
  guard: AuthGuard;
  /** Object-level view authorization: may this user see this task's activity? */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  /** Project ids a user may see (`null` = admin, unscoped) — scopes the global activity feed; with a pick, that company's. */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  /** companies: the request's picked company (X-Company-Id); the global feed follows it. Absent: no pick. */
  pickOf?: PickOf;
  /** The site's time zone: the calendar's days. Default Asia/Muscat. */
  timeZone?: string;
}

export async function registerActivityRoutes(app: FastifyInstance, deps: ActivityRouteDeps): Promise<void> {
  const { activityService, guard } = deps;
  const timeZone = deps.timeZone ?? 'Asia/Muscat';
  /** A blocker's name only for a reader who can open that task (see hidden-blockers.ts). */
  // Sign in as (12 Dec 2026): who really made a change made while signed in as someone is for administrators only.
  const asSeenBy = async <T extends ActivityRecord>(rows: T[], user: { id: string; roles?: string[] }): Promise<T[]> => {
    const shown = deps.canViewTask ? await withoutHiddenBlockers(rows, (taskId) => deps.canViewTask!(user.id, user.roles ?? [], taskId)) : rows;
    if ((user.roles ?? []).includes('ADMIN')) return shown;
    return shown.map((r) => {
      if (!('actedById' in r) && !('actedBy' in r)) return r;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { actedById, actedBy, ...rest } = r;
      return rest as T;
    });
  };

  app.get('/tasks/:id/activity', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (deps.canViewTask && !(await deps.canViewTask(req.user!.id, req.user!.roles ?? [], id))) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You do not have access to this task.' } });
    }
    // 1.34.1 (review 7 Dec 2026, row 50): 100 lines at a time, newest first; `?before=` = the `next` of the page
    // before ("Show older"). `next` is additive: readers of `data` alone get the newest page, as before.
    const { before } = taskPageQuery.parse(req.query ?? {});
    const { rows, next } = await activityService.pageForTask(id, before ?? null);
    return { data: await asSeenBy(rows, req.user!), next };
  });

  app.get('/activity', { preHandler: guard.authenticate }, async (req) => {
    // 1.22, the calendar: `?from=&to=` → how many changes fell on each day; `?day=` → that day's
    // changes, 100 at a time (`before` = the last one shown). Days are the site's; the questions are
    // checked before anything is read.
    const query = (req.query ?? {}) as Record<string, unknown>;
    const asksDay = query.day !== undefined;
    const asksDays = query.from !== undefined || query.to !== undefined;
    if (asksDay && asksDays) throw new ValidationError('Ask for one day, or for a run of days — not both.');
    const days = asksDays ? daysQuery.parse(query) : null;
    const day = asksDay ? dayQuery.parse(query) : null;

    // Object-level scope: a non-admin only sees activity from projects they belong to. The scope
    // goes into the query, so the 50 rows are the newest *they* may see.
    // companies: …and inside the picked company (none = all the person's companies).
    // The calendar's counts and days follow exactly the same scope.
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    const allowed = deps.accessibleProjectIds ? await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? [], pick) : null;
    if (allowed !== null && allowed.length === 0) return day ? { data: [], next: null } : { data: [] };
    if (days) return { data: await activityService.countByDay(days.from, days.to, timeZone, { projectIds: allowed, actions: actionsOfKind(days.kind) }) };
    if (day) {
      const { rows, next } = await activityService.listDay(day.day, timeZone, { projectIds: allowed, actions: actionsOfKind(day.kind) }, day.before);
      return { data: await asSeenBy(rows, req.user!), next };
    }
    const rows = await activityService.listRecent(50, allowed);
    if (allowed === null) return { data: await asSeenBy(rows, req.user!) };
    const allowedSet = new Set(allowed);
    return { data: await asSeenBy(rows.filter((r) => allowedSet.has(r.projectId ?? '')), req.user!) };
  });
}

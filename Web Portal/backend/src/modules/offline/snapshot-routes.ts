import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { TaskService } from '../tasks/task-service';
import { COMPANY_HEADER, NO_PICK, type PickOf } from '../companies/company-pick';
import type { OfflineSettings } from '../settings/settings-service';
import { buildSnapshot, createRunLedger, type MeetingDetails, type SnapshotReader, type TaskDetails } from './snapshot-service';

/** The header an internal read carries so the snapshot's own reads don't count against the person's request limit. */
export const INTERNAL_READ_HEADER = 'x-internal-read';

export interface SnapshotChanges {
  /** Tasks in these projects (null: all) deleted or archived after `since`. */
  removedTaskIds(projectIds: string[] | null, since: Date): Promise<string[]>;
  /** Of these meetings, those changed after `since`: the meeting, its notes, action items, agenda or people. */
  changedMeetingIds(ids: string[], since: Date): Promise<string[]>;
}

export interface OfflineRouteDeps {
  guard: AuthGuard;
  taskService: TaskService;
  /** System Settings: offline use on/off (and the day limit, which the app enforces). */
  settings: () => Promise<OfflineSettings>;
  /** Signs the sync token (the JWT access secret). */
  secret: string;
  pickOf?: PickOf;
  /** The task list's scope (task-routes listAndOwnScopeOf): the person's projects in the pick; null = all. */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  ownProjectIds?: (userId: string, roles: string[], pick: string | null) => Promise<string[] | null>;
  /** A task's comments (the last 20), checklist and files as their own routes answer this person. */
  taskDetails: (taskIds: string[], req: FastifyRequest) => Promise<Map<string, TaskDetails>>;
  /** Every project's categories in one read (the category service); without it, one read per project. */
  categories?: (projectIds: string[]) => Promise<unknown[]>;
  /** e2e fix 3: every project's columns in one read, as GET /projects/:id/columns answers each; without it, none. */
  columns?: (projectIds: string[]) => Promise<Map<string, unknown[]>>;
  changes?: SnapshotChanges;
  /** This server's secret value for INTERNAL_READ_HEADER (app.ts makes one per start). */
  internalKey: string;
  timeZone: string;
  /** Snapshot runs (first pages) a person may start in a minute (6). */
  perMinute?: number;
  /** Continuation pages (with a page token) a person may ask for in a minute (30). */
  pagesPerMinute?: number;
  /** Page sizes (tests). */
  pageSizes?: { tasks?: number; meetings?: number };
  /** Snapshots built at once in this process, everyone together (3); more wait (final review I3: server load). */
  maxBuilds?: number;
  /** Who a request is from, for the limits (the app's own rate-limit key: the user, else the address). */
  rateKeyOf?: (req: FastifyRequest) => string;
}

/** A request for a later page of a run (it carries a page token). */
const isContinuation = (req: FastifyRequest) => {
  const page = (req.query as { page?: unknown } | undefined)?.page;
  return typeof page === 'string' && page.length > 0;
};

const query = z.object({ since: z.string().max(512).optional(), page: z.string().max(512).optional() });
const BUSY_WAIT_SECONDS = 2;
/** Hardening: busy first pages a person may have let past the run limit in a minute (then they count). */
const BUSY_PASSES_PER_MINUTE = 30;
// `busy`: another window or device of this person is syncing (the app skips quietly, unlike the run limit's 429).
const BUSY = { error: { code: 'RATE_LIMITED', message: 'A sync is already running. Please wait a moment.', details: { retryAfterSeconds: BUSY_WAIT_SECONDS, busy: true } } };
/** Final review I3: the server is building as many snapshots as it may — wait 15–30 s (spread, so they don't return together). */
const FULL_WAIT_MIN_SECONDS = 15;
const FULL_WAIT_SPREAD_SECONDS = 15;
const MAX_BUILDS = 3;
const fullWaitSeconds = () => FULL_WAIT_MIN_SECONDS + Math.floor(Math.random() * (FULL_WAIT_SPREAD_SECONDS + 1));
/** The server is full: busy for a first page (the app waits, then asks again); a later page just waits and asks again. */
const full = (seconds: number, firstPage: boolean) => ({ error: { code: 'RATE_LIMITED', message: 'The server is busy with other syncs. Please wait a moment.', details: { retryAfterSeconds: seconds, ...(firstPage ? { busy: true } : {}) } } });
const OFF = { error: { code: 'OFFLINE_OFF', message: 'Offline use is turned off for the installed app.' } };

/**
 * GET /offline/snapshot — the installed app's copy of everything the person can see (snapshot-service.ts).
 * Staff only (the client route table refuses client accounts); 403 OFFLINE_OFF when an administrator turned
 * offline use off; 6 requests a minute per person. Lists and meetings are read through the pages' own GET
 * routes as the person (their session and picked company), so each has exactly that route's access.
 */
export async function registerOfflineRoutes(app: FastifyInstance, deps: OfflineRouteDeps): Promise<void> {
  const prefix = app.prefix;
  const pickOf = deps.pickOf ?? NO_PICK;
  // Pages served per run (forward-only page tokens) and who has a snapshot being built — in this process.
  const runs = createRunLedger();
  // Follow-up: a busy answer must not spend a run. The limiter's key of each run in progress; a first-page request
  // arriving under such a key is let past the limiter (not counted) and answered busy — decided at arrival, so a
  // request let past while busy never runs uncounted.
  const runKeyOf = (req: FastifyRequest) => `offline-snapshot:${isContinuation(req) ? 'page' : 'run'}:${deps.rateKeyOf ? deps.rateKeyOf(req) : req.ip}`;
  // Hardening: every request in progress (later pages too) registers its person's run key; at most
  // BUSY_PASSES_PER_MINUTE busy first pages a key are let past in a minute, then they count as usual.
  const runKeyFor = (req: FastifyRequest) => `offline-snapshot:run:${deps.rateKeyOf ? deps.rateKeyOf(req) : req.ip}`;
  const busyKeys = new Map<string, number>();
  const busyAtArrival = new WeakSet<FastifyRequest>();
  const passes = new Map<string, number[]>();
  const mayPass = (key: string) => {
    const at = Date.now();
    const recent = (passes.get(key) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= BUSY_PASSES_PER_MINUTE) {
      passes.set(key, recent);
      return false;
    }
    recent.push(at);
    passes.set(key, recent);
    return true;
  };
  const inFlight = new Set<string>();
  const maxBuilds = deps.maxBuilds ?? MAX_BUILDS;
  // Final review I3: a first page arriving while the server is full is let past the run limit too (answered busy).
  const fullAtArrival = new WeakSet<FastifyRequest>();

  /** A page's own GET route, asked as this person. Null when it refuses (or isn't on this server). */
  async function read<T>(req: FastifyRequest, path: string): Promise<T | null> {
    return ((await readBody<{ data: T }>(req, path)) ?? { data: null }).data;
  }
  /** A page's own GET route's whole answer (`data` and what it carries beside it). */
  async function readBody<B>(req: FastifyRequest, path: string): Promise<B | null> {
    const headers: Record<string, string> = { [INTERNAL_READ_HEADER]: deps.internalKey };
    if (typeof req.headers.authorization === 'string') headers.authorization = req.headers.authorization;
    const pick = req.headers[COMPANY_HEADER];
    if (typeof pick === 'string') headers[COMPANY_HEADER] = pick;
    const res = await app.inject({ method: 'GET', url: `${prefix}${path}`, headers });
    if (res.statusCode !== 200) {
      // A refusal or a missing route leaves that part out; a server error stops the snapshot (tried again later).
      if (res.statusCode >= 500) throw new Error(`offline snapshot: ${path} answered ${res.statusCode}`);
      return null;
    }
    return res.json() as B;
  }
  const list = async <T>(req: FastifyRequest, path: string): Promise<T[]> => (await read<T[]>(req, path)) ?? [];

  function readerFor(req: FastifyRequest, pick: string | null): SnapshotReader {
    const me = req.user!;
    const roles = me.roles ?? [];
    return {
      async scope() {
        const listIds = deps.accessibleProjectIds ? await deps.accessibleProjectIds(me.id, roles, pick) : null;
        return { list: listIds, own: deps.ownProjectIds ? await deps.ownProjectIds(me.id, roles, pick) : listIds };
      },
      async tasksPage({ projectIds, changedSince, after, take }) {
        const filter = { ...(projectIds ? { projectIds } : {}), ...(changedSince ? { changedSince } : {}), ...(after ? { after } : {}) };
        const page = await deps.taskService.listTasksPage(filter, { sort: 'keyset', skip: 0, take });
        if (page) return page;
        // A repository without paging (tests): the same keyset order, by hand.
        const key = (t: { createdAt: Date; id: string }) => [t.createdAt.getTime(), t.id] as const;
        const later = (t: { createdAt: Date; id: string }) => {
          if (!after) return true;
          const [ms, id] = key(t);
          return ms > after.createdAt.getTime() || (ms === after.createdAt.getTime() && id > after.id);
        };
        const all = (await deps.taskService.listTasks(filter)).filter(later).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return { rows: all.slice(0, take), total: all.length };
      },
      removedTaskIds: ({ projectIds, since }) => (deps.changes ? deps.changes.removedTaskIds(projectIds, since) : Promise.resolve([])),
      taskDetails: (ids) => deps.taskDetails(ids, req),
      projects: () => list<{ id: string }>(req, '/projects'),
      async meetings(from) {
        const at = encodeURIComponent(from.toISOString());
        const [all, mine] = await Promise.all([list<{ id: string }>(req, `/meetings?from=${at}`), list<{ id: string }>(req, `/meetings?from=${at}&mine=true`)]);
        return { all, mine };
      },
      // Without a change source every meeting counts as changed (correct, only slower).
      changedMeetingIds: (ids, since) => (deps.changes ? deps.changes.changedMeetingIds(ids, since) : Promise.resolve(ids)),
      async meetingDetails(ids) {
        // Two meetings at a time (each is five reads of its own routes) — gentle on the connection pool.
        const out = new Map<string, MeetingDetails>();
        for (let i = 0; i < ids.length; i += 2) {
          await Promise.all(
            ids.slice(i, i + 2).map(async (id) => {
              const at = `/meetings/${encodeURIComponent(id)}`;
              const meeting = await read<unknown>(req, at);
              if (!meeting) return;
              const notes = await list(req, `${at}/notes`);
              const actionItems = await list(req, `${at}/action-items`);
              const agenda = await list(req, `${at}/agenda`);
              // e2e fix 4: its people (attendance offline) and their names beside them.
              const roster = await readBody<{ data?: unknown; people?: unknown }>(req, `${at}/attendees`);
              const attendees = Array.isArray(roster?.data) ? roster.data : [];
              const people = Array.isArray(roster?.people) ? roster.people : [];
              out.set(id, { meeting, notes, actionItems, agenda, attendees, people });
            }),
          );
        }
        return out;
      },
      people: () => list(req, '/users/directory'),
      companies: () => list(req, '/me/companies'),
      tags: () => list(req, '/tags'),
      async categories(projectIds) {
        if (deps.categories) return deps.categories(projectIds);
        const out: unknown[] = [];
        for (const projectId of projectIds) {
          const answer = await read<unknown>(req, `/projects/${encodeURIComponent(projectId)}/categories`);
          if (answer) out.push({ projectId, categories: answer });
        }
        return out;
      },
      calendar: (from, to) => read(req, `/calendar?from=${from}&to=${to}`),
      async columns(projectIds) {
        if (!deps.columns) return [];
        const found = await deps.columns(projectIds);
        return projectIds.map((projectId) => ({ projectId, columns: found.get(projectId) ?? [] }));
      },
    };
  }

  app.get(
    '/offline/snapshot',
    {
      preHandler: deps.guard.authenticate,
      config: {
        // Six runs a minute: only a run's first page counts. Its later pages have their own limit (30), so a long
        // full sync always finishes. A page token is no way round the run limit: someone else's or a changed one
        // is 400; one whose scope changed, or a page already served (forward only), is 409 OFFLINE_RESTART with
        // no data; and one snapshot request at a time per person (in this process).
        rateLimit: {
          timeWindow: '1 minute',
          keyGenerator: runKeyOf,
          allowList: (req: FastifyRequest, key: string) => {
            if (isContinuation(req)) return false;
            const own = busyKeys.has(key);
            if (!own && inFlight.size < maxBuilds) return false;
            if (!mayPass(key)) return false;
            (own ? busyAtArrival : fullAtArrival).add(req);
            return true;
          },
          max: (req: FastifyRequest) => (isContinuation(req) ? (deps.pagesPerMinute ?? 30) : (deps.perMinute ?? 6)),
        },
      },
    },
    async (req, reply) => {
      const userId = req.user!.id;
      if (busyAtArrival.has(req) || inFlight.has(userId)) return reply.status(429).header('Retry-After', String(BUSY_WAIT_SECONDS)).send(BUSY);
      if (fullAtArrival.has(req) || inFlight.size >= maxBuilds) {
        const seconds = fullWaitSeconds();
        return reply.status(429).header('Retry-After', String(seconds)).send(full(seconds, !isContinuation(req)));
      }
      inFlight.add(userId);
      const key = runKeyFor(req);
      busyKeys.set(key, (busyKeys.get(key) ?? 0) + 1);
      try {
        const { since, page } = query.parse(req.query);
        if (!(await deps.settings()).enabled) return reply.status(403).send(OFF);
        const pick = await pickOf(req);
        const data = await buildSnapshot(readerFor(req, pick), {
          userId,
          pick,
          since,
          page,
          now: new Date(),
          secret: deps.secret,
          timeZone: deps.timeZone,
          pageSize: deps.pageSizes?.tasks,
          meetingsPerPage: deps.pageSizes?.meetings,
          runs,
        });
        return { data };
      } finally {
        inFlight.delete(userId);
        const n = (busyKeys.get(key) ?? 1) - 1;
        if (n > 0) busyKeys.set(key, n);
        else busyKeys.delete(key);
        // Passes older than a minute: forgotten with the run (nothing kept for people no longer syncing).
        if (!busyKeys.has(key)) {
          const recent = (passes.get(key) ?? []).filter((t) => Date.now() - t < 60_000);
          if (recent.length) passes.set(key, recent);
          else passes.delete(key);
        }
      }
    },
  );
}

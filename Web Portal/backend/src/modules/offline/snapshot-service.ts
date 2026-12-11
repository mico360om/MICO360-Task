import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { shiftDayKey, todayKey } from '../../lib/due-date';
import { ConflictError, ValidationError } from '../../lib/http-errors';
import { signSyncToken } from './sync-token';

/**
 * The installed app's copy of "everything the person can see" (owner answer, 11 Dec 2026), a page at a time.
 *
 * Every read goes through a SnapshotReader the routes build for the person asking — the same scoped reads the
 * pages use (the task list's scope and the picked company, the projects list, the meetings list and each
 * meeting's own routes). Nothing here decides who sees what.
 *
 * Removals (`since` requests). The person's scope — the project ids their task lists reach, and the company
 * pick — is fingerprinted into the cursor. When it differs at the next sync (a project lost, a company left,
 * another pick), or the cursor is over 24 hours old or unreadable, the answer is a FULL refresh (`full: true`)
 * and the app replaces its copy with it: rows the person can no longer see drop out without the server having
 * to remember what each device held. Otherwise the answer has the tasks changed since the cursor plus
 * `removed.tasks` (deleted or archived since, in scope). Projects and the meetings window (90 days back and
 * upcoming) are always complete, so the app replaces them every time.
 *
 * Tokens. The cursor and the page token are the server's own: HMAC-signed with the offline secret and bound
 * to the person (someone else's token, or one with a changed field, never reads). A bad cursor answers a full
 * refresh; a bad page token is refused (400). The sync token is always signed with this request's own server
 * time. The cursor carries when the last FULL refresh was (`f`): 24 hours on, the next sync is full again even
 * when every sync in between moved the cursor. Tasks page by keyset (made-at, id after the last row), so a
 * task deleted between pages never makes a live one skip; meeting details go a few per page.
 */

export const SNAPSHOT_PAGE_SIZE = 500;
/** A cursor older than this answers a full refresh (catches anything an incremental read can't see). */
export const FULL_REFRESH_MS = 24 * 3600_000;
export const MEETINGS_BACK_DAYS = 90;
/** Meeting details read per request (each is five reads); the rest go on the next pages. */
export const MEETING_DETAILS_PER_PAGE = 25;
/** A page token is good for this long after its run began; later, 400 and the app starts the run again. */
export const PAGE_TOKEN_TTL_MS = 30 * 60_000;
/** The answer that tells the app to start its run again from page 1 (without a page token). */
export const OFFLINE_RESTART = 'OFFLINE_RESTART';

/**
 * The pages served of each run, so a page token works once and only forward (best effort, in this process,
 * for PAGE_TOKEN_TTL_MS). Across server processes a token could be used once in each: there the route's
 * continuation limit (30 a minute) and one request at a time per person are the guard.
 */
export interface RunLedger {
  /** True when page n of this run may be served now (higher than any served); records it. */
  claim(runId: string, n: number, now: number): boolean;
}
export function createRunLedger(ttlMs = PAGE_TOKEN_TTL_MS, maxRuns = 10_000): RunLedger {
  const runs = new Map<string, { n: number; at: number }>();
  return {
    claim(runId, n, now) {
      for (const [id, r] of runs) {
        if (now - r.at <= ttlMs && runs.size <= maxRuns) break;
        runs.delete(id);
      }
      const seen = runs.get(runId);
      if (seen && n <= seen.n) return false;
      runs.delete(runId);
      runs.set(runId, { n, at: now });
      return true;
    },
  };
}
const restart = (why: string) => new ConflictError(why, OFFLINE_RESTART);
/** The calendar part: two weeks back, then up to the calendar route's longest range (100 days). */
const CALENDAR_BACK_DAYS = 14;
const CALENDAR_SPAN_DAYS = 100;
const DAY_MS = 86_400_000;

export interface SnapshotScope {
  /** The project ids the person's lists show (null: an administrator's every project). */
  list: string[] | null;
  /** The wider scope of their own work (My Tasks, the calendar); null: every project. */
  own: string[] | null;
}

export interface TaskDetails {
  comments: unknown[];
  checklist: unknown;
  attachments: unknown[];
  /** e2e fix 2: as GET /tasks/:id/assignees answers (the task panel's Assigned). Absent from an older server. */
  assignees?: unknown[];
}

export interface MeetingDetails {
  meeting: unknown;
  notes: unknown[];
  actionItems: unknown[];
  agenda: unknown[];
  /** e2e fix 4: GET /meetings/:id/attendees — its rows (`data`) and the people it names beside them (`people`). */
  attendees?: unknown[];
  people?: unknown[];
}

export interface SnapshotReader {
  scope(): Promise<SnapshotScope>;
  /** One page of the person's tasks (the task list's own query), by keyset: made-at then id, after `after`; total = rows left. */
  tasksPage(q: { projectIds: string[] | null; changedSince: Date | null; after: { createdAt: Date; id: string } | null; take: number }): Promise<{ rows: Array<{ id: string; createdAt: Date | string }>; total: number }>;
  /** Tasks in scope deleted or archived after `since`. */
  removedTaskIds(q: { projectIds: string[] | null; since: Date }): Promise<string[]>;
  /** Details of these tasks; a task gone since the list was read is not in the answer. */
  taskDetails(taskIds: string[]): Promise<Map<string, TaskDetails>>;
  projects(): Promise<Array<{ id: string }>>;
  /** The meetings list from `from` on — everyone's the person sees, and the ones they organize. */
  meetings(from: Date): Promise<{ all: Array<{ id: string }>; mine: Array<{ id: string }> }>;
  /** Of these meetings, the ones changed after `since` (the meeting, its notes, action items, agenda or people). */
  changedMeetingIds(ids: string[], since: Date): Promise<string[]>;
  /** These meetings as their own routes answer the person; one they can't open is not in the answer. */
  meetingDetails(ids: string[]): Promise<Map<string, MeetingDetails>>;
  people(): Promise<unknown[]>;
  companies(): Promise<unknown[]>;
  tags(): Promise<unknown[]>;
  /** Every project's categories in one read: [{ projectId, categories }]. */
  categories(projectIds: string[]): Promise<unknown[]>;
  calendar(from: string, to: string): Promise<unknown>;
  /** e2e fix 3: every project's columns in one read: [{ projectId, columns }] (as GET /projects/:id/columns answers). */
  columns?(projectIds: string[]): Promise<unknown[]>;
}

export interface SnapshotInput {
  userId: string;
  pick: string | null;
  since?: string;
  page?: string;
  now: Date;
  /** Signs the sync token (the JWT access secret, as offline-context reads it). */
  secret: string;
  timeZone?: string;
  /** Tasks a page (500); smaller in tests. */
  pageSize?: number;
  /** Meeting details a page (25); smaller in tests. */
  meetingsPerPage?: number;
  /** Pages served per run (forward-only tokens); without one, tokens are not checked for reuse. */
  runs?: RunLedger;
}

export interface SnapshotPage {
  tasks: Array<{ row: { id: string; createdAt: Date | string } } & TaskDetails>;
  projects: Array<{ id: string }>;
  meetings: { all: Array<{ id: string }>; mine: Array<{ id: string }>; details: Record<string, MeetingDetails> };
  calendar: unknown;
  people: unknown[];
  companies: unknown[];
  categories: unknown[];
  /** e2e fix 3: [{ projectId, columns }] for every project (page 1 only). */
  columns: unknown[];
  tags: unknown[];
  removed: { tasks: string[]; projects: string[]; meetings: string[] };
  /** True: the app replaces its copy with this answer (all its pages); false: it applies the changes. */
  full: boolean;
  /** Always false now (a token whose scope changed answers 409 OFFLINE_RESTART); kept for older apps. */
  restarted: boolean;
  /** The project ids the person's task lists show (null: all) — the Dashboard's "all tasks" list. */
  listProjectIds: string[] | null;
  cursor: string;
  nextPage: string | null;
  syncToken: string;
  serverTime: string;
}

const ms = z.number().int().nonnegative();
const cursorSchema = z.object({ v: z.literal(2), t: ms, s: z.string().min(1).max(64), f: ms });
const pageSchema = z.object({
  v: z.literal(2),
  t: ms,
  s: z.string().min(1).max(64),
  since: ms.nullable(),
  f: ms,
  /** Keyset: the last task row sent ([made-at ms, id]); null when the tasks are all sent. */
  a: z.tuple([ms, z.string().min(1).max(64)]).nullable(),
  /** Tasks all sent. */
  td: z.boolean(),
  /** Keyset: the last meeting whose details were sent (ids in order); null before the first. */
  ml: z.string().min(1).max(64).nullable(),
  /** Meeting details all sent. */
  mdn: z.boolean(),
  /** The run (random, from its first page) and this page's number (2, 3, …). */
  r: z.string().min(8).max(32),
  n: z.number().int().min(2),
});
type Cursor = z.infer<typeof cursorSchema>;
type PageToken = z.infer<typeof pageSchema>;
type Kind = 'cursor' | 'page';

const mac = (kind: Kind, userId: string, payload: string, secret: string) =>
  createHmac('sha256', secret).update(`offline-snapshot-${kind}.${userId}.${payload}`).digest('base64url');
function seal(kind: Kind, userId: string, value: unknown, secret: string): string {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${mac(kind, userId, payload, secret)}`;
}
/** A token this server signed for this person, read; null for anything else (forged, changed, someone else's). */
function unseal<T>(kind: Kind, schema: z.ZodType<T>, token: string | undefined, userId: string, secret: string): T | null {
  if (!token || token.length > 512 || !secret) return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(kind, userId, payload, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The cursor this server signed for this person (time, scope fingerprint, last full refresh); null for anything else. */
export const readCursor = (token: string | undefined, userId: string, secret: string): Cursor | null => unseal('cursor', cursorSchema, token, userId, secret);

const sortedOrAll = (ids: string[] | null) => (ids === null ? null : [...new Set(ids)].sort());
function fingerprint(scope: SnapshotScope, pick: string | null): string {
  return createHash('sha256').update(JSON.stringify({ list: sortedOrAll(scope.list), own: sortedOrAll(scope.own), pick })).digest('base64url').slice(0, 22);
}

const msOf = (d: Date | string) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

export async function buildSnapshot(reader: SnapshotReader, input: SnapshotInput): Promise<SnapshotPage> {
  const now = input.now.getTime();
  const scope = await reader.scope();
  const s = fingerprint(scope, input.pick);
  // The task scope: everything the person's own work reaches (the wider of the two; an admin's: all).
  const projectIds = scope.own;

  let token: PageToken | null = null;
  const restarted = false;
  if (input.page) {
    token = unseal('page', pageSchema, input.page, input.userId, input.secret);
    if (!token) throw new ValidationError('This sync page link is not valid. Start the sync again.');
    if (now - token.t > PAGE_TOKEN_TTL_MS || token.t > now + 60_000) throw new ValidationError('This sync page link has expired. Start the sync again.');
    // Lost access (or another company picked) between pages: nothing is served; the app starts again.
    if (token.s !== s) throw restart('What you can see changed during the sync. Start the sync again.');
    if (input.runs && !input.runs.claim(token.r, token.n, now)) throw restart('This sync page was already sent. Start the sync again.');
  }

  // `at`: this sync run's start (server time; a later page keeps the time its run began, from its signed token).
  let at: number;
  let since: number | null;
  let lastFull: number;
  if (token) {
    at = token.t;
    since = token.since;
    lastFull = token.f;
  } else {
    at = now;
    const cursor = readCursor(input.since, input.userId, input.secret);
    const usable = cursor && cursor.s === s && cursor.t <= at && cursor.f <= cursor.t && at - cursor.f <= FULL_REFRESH_MS;
    since = usable ? cursor.t : null;
    lastFull = usable ? cursor.f : at;
  }
  const full = since === null;
  const firstPage = !token;

  // Tasks, by keyset.
  let tasks: SnapshotPage['tasks'] = [];
  let after: PageToken['a'] = token?.a ?? null;
  let tasksDone = token?.td ?? false;
  if (!tasksDone) {
    const page = await reader.tasksPage({
      projectIds,
      changedSince: since === null ? null : new Date(since),
      after: after ? { createdAt: new Date(after[0]), id: after[1] } : null,
      take: input.pageSize ?? SNAPSHOT_PAGE_SIZE,
    });
    const details = page.rows.length ? await reader.taskDetails(page.rows.map((r) => r.id)) : new Map<string, TaskDetails>();
    // A task gone between the list and its details is left out (the next sync reports it removed).
    tasks = page.rows.flatMap((row) => {
      const d = details.get(row.id);
      return d ? [{ row, ...d }] : [];
    });
    const last = page.rows[page.rows.length - 1];
    tasksDone = !last || page.total <= page.rows.length;
    after = last ? [msOf(last.createdAt), last.id] : after;
  }

  // Meetings: the lists on page 1; their details a few at a time over the pages, by keyset (id order), so a
  // meeting added or deleted between pages never makes another one skip or come twice.
  const perPage = input.meetingsPerPage ?? MEETING_DETAILS_PER_PAGE;
  const readWindow = () => reader.meetings(new Date(at - MEETINGS_BACK_DAYS * DAY_MS));
  const meetingLists = firstPage ? await readWindow() : null;
  const lastSent = token?.ml ?? null;
  const left = meetingLists
    ? await meetingsToRead(reader, meetingLists, since)
    : token && !token.mdn
      ? (await meetingsToRead(reader, await readWindow(), since)).filter((id) => lastSent === null || id > lastSent)
      : [];
  const batch = left.slice(0, perPage);
  const read = batch.length ? await reader.meetingDetails(batch) : new Map<string, MeetingDetails>();
  const details: Record<string, MeetingDetails> = {};
  for (const id of batch) {
    const d = read.get(id);
    if (d) details[id] = d;
  }
  const meetingsDone = left.length <= perPage;

  const more = !tasksDone || !meetingsDone;
  const nextPage = more
    ? seal('page', input.userId, { v: 2, t: at, s, since, f: lastFull, a: tasksDone ? null : after, td: tasksDone, ml: batch[batch.length - 1] ?? lastSent, mdn: meetingsDone, r: token?.r ?? randomBytes(9).toString('base64url'), n: (token?.n ?? 1) + 1 } satisfies PageToken, input.secret)
    : null;

  const rest = firstPage
    ? await firstPageParts(reader, { full, since, at, projectIds, timeZone: input.timeZone })
    : { projects: [] as Array<{ id: string }>, calendar: null, people: [], companies: [], categories: [], columns: [] as unknown[], tags: [], removedTasks: [] as string[] };

  return {
    tasks,
    projects: rest.projects,
    meetings: { all: meetingLists?.all ?? [], mine: meetingLists?.mine ?? [], details },
    calendar: rest.calendar,
    people: rest.people,
    companies: rest.companies,
    categories: rest.categories,
    columns: rest.columns,
    tags: rest.tags,
    removed: { tasks: rest.removedTasks, projects: [], meetings: [] },
    full,
    restarted,
    listProjectIds: scope.list,
    cursor: seal('cursor', input.userId, { v: 2, t: at, s, f: lastFull } satisfies Cursor, input.secret),
    nextPage,
    // Always this request's own server time: never a time read from a token.
    syncToken: signSyncToken(input.userId, input.now, input.secret),
    serverTime: input.now.toISOString(),
  };
}

/** The meetings whose details this run sends (all on a full refresh, else the changed ones), in a fixed order. */
async function meetingsToRead(reader: SnapshotReader, lists: { all: Array<{ id: string }>; mine: Array<{ id: string }> }, since: number | null): Promise<string[]> {
  const ids = [...new Set([...lists.all, ...lists.mine].map((m) => m.id))].sort();
  if (!ids.length) return [];
  return since === null ? ids : [...new Set(await reader.changedMeetingIds(ids, new Date(since)))].sort();
}

/** What only page 1 carries: the projects, people, companies, tags, categories, the calendar, removals. */
async function firstPageParts(
  reader: SnapshotReader,
  q: { full: boolean; since: number | null; at: number; projectIds: string[] | null; timeZone?: string },
) {
  // Two reads at a time at most (gentle on the connection pool).
  const [projects, people] = await Promise.all([reader.projects(), reader.people()]);
  const [companies, tags] = await Promise.all([reader.companies(), reader.tags()]);
  const from = shiftDayKey(todayKey(q.timeZone ?? 'Asia/Muscat', new Date(q.at)), -CALENDAR_BACK_DAYS);
  const calendar = await reader.calendar(from, shiftDayKey(from, CALENDAR_SPAN_DAYS));
  // Task categories change rarely: a full refresh (at least daily) carries them, in one read.
  const categories = q.full ? await reader.categories(projects.map((p) => p.id)) : [];
  // e2e fix 3: the columns (the task panel's Status, the board) on every run, in one read.
  const columns = reader.columns && projects.length ? await reader.columns(projects.map((p) => p.id)) : [];
  const removedTasks = q.since === null ? [] : await reader.removedTaskIds({ projectIds: q.projectIds, since: new Date(q.since) });
  return { projects, calendar, people, companies, categories, columns, tags, removedTasks };
}

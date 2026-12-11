import { createHash } from 'node:crypto';
import { z } from 'zod';
import { shiftDayKey, todayKey } from '../../lib/due-date';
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
 */

export const SNAPSHOT_PAGE_SIZE = 500;
/** A cursor older than this answers a full refresh (catches anything an incremental read can't see). */
export const FULL_REFRESH_MS = 24 * 3600_000;
export const MEETINGS_BACK_DAYS = 90;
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
}

export interface MeetingDetails {
  meeting: unknown;
  notes: unknown[];
  actionItems: unknown[];
  agenda: unknown[];
}

export interface SnapshotReader {
  scope(): Promise<SnapshotScope>;
  /** One page of the person's tasks (the task list's own query, sorted by when made). */
  tasksPage(q: { projectIds: string[] | null; changedSince: Date | null; skip: number; take: number }): Promise<{ rows: Array<{ id: string }>; total: number }>;
  /** Tasks in scope deleted or archived after `since`. */
  removedTaskIds(q: { projectIds: string[] | null; since: Date }): Promise<string[]>;
  taskDetails(taskIds: string[]): Promise<Map<string, TaskDetails>>;
  projects(): Promise<Array<{ id: string }>>;
  /** The meetings list from `from` on — everyone's the person sees, and the ones they organize. */
  meetings(from: Date): Promise<{ all: Array<{ id: string }>; mine: Array<{ id: string }> }>;
  /** Of these meetings, the ones changed after `since` (the meeting, its notes, action items, agenda or people). */
  changedMeetingIds(ids: string[], since: Date): Promise<string[]>;
  /** One meeting as its own routes answer the person; null when they can't open it. */
  meetingDetails(id: string): Promise<MeetingDetails | null>;
  people(): Promise<unknown[]>;
  companies(): Promise<unknown[]>;
  tags(): Promise<unknown[]>;
  categories(projectIds: string[]): Promise<unknown[]>;
  calendar(from: string, to: string): Promise<unknown>;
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
}

export interface SnapshotPage {
  tasks: Array<{ row: { id: string } } & TaskDetails>;
  projects: Array<{ id: string }>;
  meetings: { all: Array<{ id: string }>; mine: Array<{ id: string }>; details: Record<string, MeetingDetails> };
  calendar: unknown;
  people: unknown[];
  companies: unknown[];
  categories: unknown[];
  tags: unknown[];
  removed: { tasks: string[]; projects: string[]; meetings: string[] };
  /** True: the app replaces its copy with this answer (all its pages); false: it applies the changes. */
  full: boolean;
  /** A page token that no longer matched the person's scope: this is page 1 of a new full refresh. */
  restarted: boolean;
  /** The project ids the person's task lists show (null: all) — the Dashboard's "all tasks" list. */
  listProjectIds: string[] | null;
  cursor: string;
  nextPage: string | null;
  syncToken: string;
  serverTime: string;
}

const cursorSchema = z.object({ v: z.literal(1), t: z.number().int().nonnegative(), s: z.string().min(1).max(64) });
const pageSchema = z.object({ v: z.literal(1), t: z.number().int().nonnegative(), s: z.string().min(1).max(64), since: z.number().int().nonnegative().nullable(), skip: z.number().int().positive() });
type Cursor = z.infer<typeof cursorSchema>;
type PageToken = z.infer<typeof pageSchema>;

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
function decode<T>(schema: z.ZodType<T>, token: string | undefined): T | null {
  if (!token || token.length > 512) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The time and scope fingerprint a cursor carries; null for anything that isn't one. */
export const readCursor = (token: string | undefined): Cursor | null => decode(cursorSchema, token);

const sortedOrAll = (ids: string[] | null) => (ids === null ? null : [...new Set(ids)].sort());
function fingerprint(scope: SnapshotScope, pick: string | null): string {
  return createHash('sha256').update(JSON.stringify({ list: sortedOrAll(scope.list), own: sortedOrAll(scope.own), pick })).digest('base64url').slice(0, 22);
}

/** Run `fn` over `items`, at most `width` at a time, keeping order. */
async function inBatches<T, R>(items: T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += width) out.push(...(await Promise.all(items.slice(i, i + width).map(fn))));
  return out;
}

export async function buildSnapshot(reader: SnapshotReader, input: SnapshotInput): Promise<SnapshotPage> {
  const scope = await reader.scope();
  const s = fingerprint(scope, input.pick);
  // The task scope: everything the person's own work reaches (the wider of the two; an admin's: all).
  const projectIds = scope.own;

  let token: PageToken | null = decode(pageSchema, input.page);
  let restarted = false;
  if (input.page && (!token || token.s !== s)) {
    // Lost access (or a pick changed) between pages, or a broken token: start again, as a full refresh.
    token = null;
    restarted = true;
  }

  let at: number;
  let since: number | null;
  if (token) {
    at = token.t;
    since = token.since;
  } else {
    at = input.now.getTime();
    const cursor = restarted ? null : readCursor(input.since);
    const usable = cursor && cursor.s === s && cursor.t <= at && at - cursor.t <= FULL_REFRESH_MS;
    since = usable ? cursor.t : null;
  }
  const full = since === null;
  const skip = token?.skip ?? 0;
  const firstPage = skip === 0;

  const page = await reader.tasksPage({ projectIds, changedSince: since === null ? null : new Date(since), skip, take: SNAPSHOT_PAGE_SIZE });
  const details = page.rows.length ? await reader.taskDetails(page.rows.map((r) => r.id)) : new Map<string, TaskDetails>();
  const tasks = page.rows.map((row) => ({ row, ...(details.get(row.id) ?? { comments: [], checklist: null, attachments: [] }) }));
  const nextSkip = skip + page.rows.length;
  const nextPage = page.rows.length > 0 && nextSkip < page.total ? encode({ v: 1, t: at, s, since, skip: nextSkip } satisfies PageToken) : null;

  const empty = { projects: [] as Array<{ id: string }>, meetings: { all: [], mine: [], details: {} }, calendar: null, people: [], companies: [], categories: [], tags: [], removedTasks: [] as string[] };
  const rest = firstPage ? await firstPageParts(reader, { full, since, at, projectIds, timeZone: input.timeZone }) : empty;

  return {
    tasks,
    projects: rest.projects,
    meetings: rest.meetings,
    calendar: rest.calendar,
    people: rest.people,
    companies: rest.companies,
    categories: rest.categories,
    tags: rest.tags,
    removed: { tasks: rest.removedTasks, projects: [], meetings: [] },
    full,
    restarted,
    listProjectIds: scope.list,
    cursor: encode({ v: 1, t: at, s } satisfies Cursor),
    nextPage,
    syncToken: signSyncToken(input.userId, new Date(at), input.secret),
    serverTime: new Date(at).toISOString(),
  };
}

/** What only page 1 carries: the projects, the meetings window, people, companies, tags, categories, the calendar, removals. */
async function firstPageParts(
  reader: SnapshotReader,
  q: { full: boolean; since: number | null; at: number; projectIds: string[] | null; timeZone?: string },
) {
  const [projects, meetingLists, people, companies, tags] = await Promise.all([
    reader.projects(),
    reader.meetings(new Date(q.at - MEETINGS_BACK_DAYS * DAY_MS)),
    reader.people(),
    reader.companies(),
    reader.tags(),
  ]);
  const meetingIds = [...new Set([...meetingLists.all, ...meetingLists.mine].map((m) => m.id))];
  const detailIds = q.since === null ? meetingIds : await reader.changedMeetingIds(meetingIds, new Date(q.since));
  const details: Record<string, MeetingDetails> = {};
  const read = await inBatches(detailIds, 8, async (id) => [id, await reader.meetingDetails(id)] as const);
  for (const [id, d] of read) if (d) details[id] = d;
  const from = shiftDayKey(todayKey(q.timeZone ?? 'Asia/Muscat', new Date(q.at)), -CALENDAR_BACK_DAYS);
  const [calendar, categories, removedTasks] = await Promise.all([
    reader.calendar(from, shiftDayKey(from, CALENDAR_SPAN_DAYS)),
    // Task categories change rarely: a full refresh (at least daily) carries them.
    q.full ? reader.categories(projects.map((p) => p.id)) : Promise.resolve([]),
    q.since === null ? Promise.resolve([]) : reader.removedTaskIds({ projectIds: q.projectIds, since: new Date(q.since) }),
  ]);
  return { projects, meetings: { ...meetingLists, details }, calendar, people, companies, categories, tags, removedTasks };
}

import { describe, it, expect } from 'vitest';
import { buildSnapshot, readCursor, SNAPSHOT_PAGE_SIZE, type SnapshotReader, type SnapshotScope } from './snapshot-service';
import { readSyncToken } from './sync-token';

const SECRET = 'snap-secret';
const NOW = new Date('2026-12-11T08:00:00.000Z');
const HOUR = 3600_000;

interface FakeTask {
  id: string;
  projectId: string;
  updatedAt: Date;
  removedAt?: Date;
}

/** A reader over a fixed world, recording what it was asked (the routes give it the person's scoped reads). */
function fakeReader(opts: { scope: SnapshotScope; tasks: FakeTask[]; meetings?: { id: string; updatedAt: Date }[] }) {
  const asked = { tasks: [] as Array<{ projectIds: string[] | null; changedSince: Date | null; skip: number; take: number }>, details: [] as string[][], meetingDetails: [] as string[], categories: 0 };
  const inScope = (t: FakeTask, ids: string[] | null) => ids === null || ids.includes(t.projectId);
  const reader: SnapshotReader = {
    scope: async () => opts.scope,
    async tasksPage(q) {
      asked.tasks.push(q);
      const live = opts.tasks.filter((t) => !t.removedAt && inScope(t, q.projectIds) && (!q.changedSince || t.updatedAt > q.changedSince));
      return { rows: live.slice(q.skip, q.skip + q.take).map((t) => ({ id: t.id, projectId: t.projectId })), total: live.length };
    },
    async removedTaskIds(q) {
      return opts.tasks.filter((t) => t.removedAt && t.removedAt > q.since && inScope(t, q.projectIds)).map((t) => t.id);
    },
    async taskDetails(ids) {
      asked.details.push(ids);
      return new Map(ids.map((id) => [id, { comments: [{ id: `c-${id}` }], checklist: { items: [] }, attachments: [] }]));
    },
    projects: async () => [{ id: 'p1' }, { id: 'p2' }].filter((p) => inScope({ id: '', projectId: p.id, updatedAt: NOW }, opts.scope.own)),
    meetings: async () => ({ all: opts.meetings ?? [], mine: [] }),
    changedMeetingIds: async (ids, since) => (opts.meetings ?? []).filter((m) => ids.includes(m.id) && m.updatedAt > since).map((m) => m.id),
    async meetingDetails(id) {
      asked.meetingDetails.push(id);
      return { meeting: { id }, notes: [], actionItems: [], agenda: [] };
    },
    people: async () => [{ id: 'u1' }],
    companies: async () => [{ id: 'c1' }],
    tags: async () => [{ id: 't1' }],
    async categories(projectIds) {
      asked.categories++;
      return projectIds.map((projectId) => ({ projectId, categories: [] }));
    },
    calendar: async (from, to) => ({ from, to, tasks: [] }),
  };
  return { reader, asked };
}

const task = (id: string, projectId: string, updatedAt = new Date(NOW.getTime() - 48 * HOUR)): FakeTask => ({ id, projectId, updatedAt });

describe('offline snapshot (buildSnapshot)', () => {
  it('snapshot returns only visible rows: the person’s scope goes to every task read, with details for each row', async () => {
    const { reader, asked } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks: [task('t1', 'p1'), task('t2', 'p2')], meetings: [{ id: 'm1', updatedAt: NOW }] });
    const page = await buildSnapshot(reader, { userId: 'u1', pick: null, now: NOW, secret: SECRET, timeZone: 'Asia/Muscat' });
    expect(asked.tasks[0]).toMatchObject({ projectIds: ['p1'], changedSince: null, skip: 0, take: SNAPSHOT_PAGE_SIZE });
    expect(page.tasks.map((t) => t.row.id)).toEqual(['t1']);
    expect(page.tasks[0]).toMatchObject({ comments: [{ id: 'c-t1' }], checklist: { items: [] }, attachments: [] });
    expect(page.projects).toEqual([{ id: 'p1' }]);
    expect(page.meetings).toEqual({ all: [{ id: 'm1', updatedAt: NOW }], mine: [], details: { m1: { meeting: { id: 'm1' }, notes: [], actionItems: [], agenda: [] } } });
    expect(page.full).toBe(true);
    expect(page.listProjectIds).toEqual(['p1']);
    expect(page.removed).toEqual({ tasks: [], projects: [], meetings: [] });
    expect(page.nextPage).toBeNull();
    expect(page.serverTime).toBe(NOW.toISOString());
    expect(readSyncToken(page.syncToken, 'u1', SECRET)?.toISOString()).toBe(NOW.toISOString());
    expect(readSyncToken(page.syncToken, 'u2', SECRET)).toBeNull();
    expect(page.people).toEqual([{ id: 'u1' }]);
    expect(page.companies).toEqual([{ id: 'c1' }]);
    expect(page.tags).toEqual([{ id: 't1' }]);
    expect(page.categories).toEqual([{ projectId: 'p1', categories: [] }]);
    expect(page.calendar).toMatchObject({ from: '2026-11-27', to: '2027-03-07' });
  });

  it('pages of 500: page 2 carries only tasks, the same cursor, and no next page at the end', async () => {
    const tasks = Array.from({ length: 501 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));
    const { reader, asked } = fakeReader({ scope: { list: null, own: null }, tasks });
    const first = await buildSnapshot(reader, { userId: 'u1', pick: null, now: NOW, secret: SECRET });
    expect(first.tasks).toHaveLength(500);
    expect(first.nextPage).not.toBeNull();
    const second = await buildSnapshot(reader, { userId: 'u1', pick: null, page: first.nextPage!, now: new Date(NOW.getTime() + 5000), secret: SECRET });
    expect(asked.tasks[1]).toMatchObject({ skip: 500, take: 500 });
    expect(second.tasks.map((t) => t.row.id)).toEqual(['t500']);
    expect(second.projects).toEqual([]);
    expect(second.meetings).toEqual({ all: [], mine: [], details: {} });
    expect(second.cursor).toBe(first.cursor);
    expect(second.full).toBe(true);
    expect(second.nextPage).toBeNull();
  });

  it('since returns changes only: tasks changed after the cursor, removed (deleted/archived) ids, changed meetings’ details', async () => {
    const scope = { list: ['p1'], own: ['p1'] };
    const old = new Date(NOW.getTime() - 48 * HOUR);
    const { reader: r1 } = fakeReader({ scope, tasks: [task('t1', 'p1', old)] });
    const first = await buildSnapshot(r1, { userId: 'u1', pick: null, now: new Date(NOW.getTime() - HOUR), secret: SECRET });
    const tasks = [task('t1', 'p1', old), task('t2', 'p1', NOW), { ...task('t3', 'p1', old), removedAt: NOW }];
    const meetings = [{ id: 'm-old', updatedAt: old }, { id: 'm-new', updatedAt: NOW }];
    const { reader, asked } = fakeReader({ scope, tasks, meetings });
    const page = await buildSnapshot(reader, { userId: 'u1', pick: null, since: first.cursor, now: NOW, secret: SECRET });
    expect(page.full).toBe(false);
    expect(asked.tasks[0]!.changedSince?.toISOString()).toBe(new Date(NOW.getTime() - HOUR).toISOString());
    expect(page.tasks.map((t) => t.row.id)).toEqual(['t2']);
    expect(page.removed.tasks).toEqual(['t3']);
    expect(asked.meetingDetails).toEqual(['m-new']);
    expect(page.meetings.all.map((m) => (m as { id: string }).id)).toEqual(['m-old', 'm-new']);
    // categories are a full refresh's only
    expect(page.categories).toEqual([]);
    expect(readCursor(page.cursor)?.t).toBe(NOW.getTime());
  });

  it('removed ids drop rows (lost project membership): a changed scope answers a full refresh the app replaces with', async () => {
    const tasks = [task('t1', 'p1'), task('t2', 'p2')];
    const { reader: before } = fakeReader({ scope: { list: ['p1', 'p2'], own: ['p1', 'p2'] }, tasks });
    const first = await buildSnapshot(before, { userId: 'u1', pick: null, now: new Date(NOW.getTime() - HOUR), secret: SECRET });
    expect(first.tasks.map((t) => t.row.id)).toEqual(['t1', 't2']);
    const { reader, asked } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks });
    const page = await buildSnapshot(reader, { userId: 'u1', pick: null, since: first.cursor, now: NOW, secret: SECRET });
    expect(page.full).toBe(true);
    expect(asked.tasks[0]!.changedSince).toBeNull();
    expect(page.tasks.map((t) => t.row.id)).toEqual(['t1']);
    expect(page.projects).toEqual([{ id: 'p1' }]);
  });

  it('a different company pick, a cursor older than 24 hours or a broken one is a full refresh too', async () => {
    const scope = { list: ['p1'], own: ['p1'] };
    const { reader } = fakeReader({ scope, tasks: [task('t1', 'p1')] });
    const first = await buildSnapshot(reader, { userId: 'u1', pick: 'c1', now: NOW, secret: SECRET });
    expect((await buildSnapshot(reader, { userId: 'u1', pick: 'c1', since: first.cursor, now: new Date(NOW.getTime() + HOUR), secret: SECRET })).full).toBe(false);
    expect((await buildSnapshot(reader, { userId: 'u1', pick: 'c2', since: first.cursor, now: new Date(NOW.getTime() + HOUR), secret: SECRET })).full).toBe(true);
    expect((await buildSnapshot(reader, { userId: 'u1', pick: 'c1', since: first.cursor, now: new Date(NOW.getTime() + 25 * HOUR), secret: SECRET })).full).toBe(true);
    expect((await buildSnapshot(reader, { userId: 'u1', pick: 'c1', since: 'not-a-cursor', now: NOW, secret: SECRET })).full).toBe(true);
    expect(() => readCursor('%%%')).not.toThrow();
  });

  it('a page token from a different scope (lost access between pages) restarts at page 1 as a full refresh', async () => {
    const tasks = Array.from({ length: 501 }, (_, i) => task(`t${i}`, 'p1'));
    const { reader: wide } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks });
    const first = await buildSnapshot(wide, { userId: 'u1', pick: null, now: NOW, secret: SECRET });
    const { reader: narrow, asked } = fakeReader({ scope: { list: [], own: [] }, tasks });
    const again = await buildSnapshot(narrow, { userId: 'u1', pick: null, page: first.nextPage!, now: NOW, secret: SECRET });
    expect(asked.tasks[0]).toMatchObject({ skip: 0, projectIds: [] });
    expect(again.full).toBe(true);
    expect(again.restarted).toBe(true);
    expect(again.tasks).toEqual([]);
  });
});

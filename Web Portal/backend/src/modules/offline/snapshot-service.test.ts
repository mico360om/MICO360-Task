import { describe, it, expect } from 'vitest';
import { buildSnapshot, createRunLedger, MEETING_DETAILS_PER_PAGE, readCursor, SNAPSHOT_PAGE_SIZE, type SnapshotReader, type SnapshotScope } from './snapshot-service';
import { readSyncToken } from './sync-token';

const SECRET = 'snap-secret';
const NOW = new Date('2026-12-11T08:00:00.000Z');
const HOUR = 3600_000;

interface FakeTask {
  id: string;
  projectId: string;
  createdAt: Date;
  updatedAt: Date;
  removedAt?: Date;
}

const byKey = (a: FakeTask, b: FakeTask) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A reader over a fixed world, recording what it was asked (the routes give it the person's scoped reads). */
function fakeReader(opts: { scope: SnapshotScope; tasks: FakeTask[]; meetings?: { id: string; updatedAt: Date }[]; gone?: string[] }) {
  const asked = {
    tasks: [] as Array<{ projectIds: string[] | null; changedSince: Date | null; after: { createdAt: Date; id: string } | null; take: number }>,
    details: [] as string[][],
    meetingDetails: [] as string[][],
    categories: 0,
    columns: [] as string[][],
  };
  const inScope = (t: FakeTask, ids: string[] | null) => ids === null || ids.includes(t.projectId);
  const reader: SnapshotReader = {
    scope: async () => opts.scope,
    async tasksPage(q) {
      asked.tasks.push(q);
      const live = opts.tasks
        .filter((t) => !t.removedAt && inScope(t, q.projectIds) && (!q.changedSince || t.updatedAt > q.changedSince))
        .sort(byKey)
        .filter((t) => !q.after || t.createdAt.getTime() > q.after.createdAt.getTime() || (t.createdAt.getTime() === q.after.createdAt.getTime() && t.id > q.after.id));
      return { rows: live.slice(0, q.take).map((t) => ({ id: t.id, projectId: t.projectId, createdAt: t.createdAt })), total: live.length };
    },
    async removedTaskIds(q) {
      return opts.tasks.filter((t) => t.removedAt && t.removedAt > q.since && inScope(t, q.projectIds)).map((t) => t.id);
    },
    async taskDetails(ids) {
      asked.details.push(ids);
      return new Map(ids.filter((id) => !opts.gone?.includes(id)).map((id) => [id, { comments: [{ id: `c-${id}` }], checklist: { items: [] }, attachments: [] }]));
    },
    projects: async () => [{ id: 'p1' }, { id: 'p2' }].filter((p) => opts.scope.own === null || opts.scope.own.includes(p.id)),
    meetings: async () => ({ all: opts.meetings ?? [], mine: [] }),
    changedMeetingIds: async (ids, since) => (opts.meetings ?? []).filter((m) => ids.includes(m.id) && m.updatedAt > since).map((m) => m.id),
    async meetingDetails(ids) {
      asked.meetingDetails.push(ids);
      return new Map(ids.map((id) => [id, { meeting: { id }, notes: [], actionItems: [], agenda: [] }]));
    },
    people: async () => [{ id: 'u1' }],
    companies: async () => [{ id: 'c1' }],
    tags: async () => [{ id: 't1' }],
    async categories(projectIds) {
      asked.categories++;
      return projectIds.map((projectId) => ({ projectId, categories: [] }));
    },
    calendar: async (from, to) => ({ from, to, tasks: [] }),
    async columns(projectIds) {
      asked.columns.push(projectIds);
      return projectIds.map((projectId) => ({ projectId, columns: [{ id: `col-${projectId}`, projectId, name: 'To Do' }] }));
    },
  };
  return { reader, asked };
}

const OLD = new Date(NOW.getTime() - 48 * HOUR);
const task = (id: string, projectId: string, updatedAt = OLD, createdAt = OLD): FakeTask => ({ id, projectId, updatedAt, createdAt });
const at = (ms: number) => new Date(NOW.getTime() + ms);
const input = (over: Partial<Parameters<typeof buildSnapshot>[1]> = {}) => ({ userId: 'u1', pick: null, now: NOW, secret: SECRET, timeZone: 'Asia/Muscat', ...over });

/** A token's payload with fields changed, re-encoded with its old signature (or none). */
function forge(token: string, change: Record<string, unknown>): string {
  const [payload, sig] = token.split('.');
  const value = { ...JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')), ...change };
  return `${Buffer.from(JSON.stringify(value)).toString('base64url')}${sig ? `.${sig}` : ''}`;
}

describe('offline snapshot (buildSnapshot)', () => {
  it('snapshot returns only visible rows: the person’s scope goes to every task read, with details for each row', async () => {
    const { reader, asked } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks: [task('t1', 'p1'), task('t2', 'p2')], meetings: [{ id: 'm1', updatedAt: NOW }] });
    const page = await buildSnapshot(reader, input());
    expect(asked.tasks[0]).toMatchObject({ projectIds: ['p1'], changedSince: null, after: null, take: SNAPSHOT_PAGE_SIZE });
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

  it('a task gone between the list and its details is left out (never a failed snapshot)', async () => {
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: [task('t1', 'p1'), task('t2', 'p1')], gone: ['t1'] });
    expect((await buildSnapshot(reader, input())).tasks.map((t) => t.row.id)).toEqual(['t2']);
  });

  it('pages of 500 by keyset: page 2 starts after the last row, carries only tasks, the same cursor, no next page at the end', async () => {
    const tasks = Array.from({ length: 501 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));
    const { reader, asked } = fakeReader({ scope: { list: null, own: null }, tasks });
    const first = await buildSnapshot(reader, input());
    expect(first.tasks).toHaveLength(500);
    expect(first.nextPage).not.toBeNull();
    const second = await buildSnapshot(reader, input({ page: first.nextPage!, now: at(5000) }));
    expect(asked.tasks[1]).toMatchObject({ after: { id: 't499' }, take: 500 });
    expect(second.tasks.map((t) => t.row.id)).toEqual(['t500']);
    expect(second.projects).toEqual([]);
    expect(second.meetings).toEqual({ all: [], mine: [], details: {} });
    expect(second.cursor).toBe(first.cursor);
    expect(second.full).toBe(true);
    expect(second.nextPage).toBeNull();
  });

  it('e2e fix 3: page 1 carries every project’s columns in one read (the task panel’s Status offline); later pages none', async () => {
    const tasks = Array.from({ length: 3 }, (_, i) => task(`t${i}`, 'p1'));
    const { reader, asked } = fakeReader({ scope: { list: null, own: null }, tasks });
    const first = await buildSnapshot(reader, input({ pageSize: 2 }));
    expect(first.columns).toEqual([
      { projectId: 'p1', columns: [{ id: 'col-p1', projectId: 'p1', name: 'To Do' }] },
      { projectId: 'p2', columns: [{ id: 'col-p2', projectId: 'p2', name: 'To Do' }] },
    ]);
    expect(asked.columns).toEqual([['p1', 'p2']]);
    const second = await buildSnapshot(reader, input({ pageSize: 2, page: first.nextPage!, now: at(5000) }));
    expect(second.columns).toEqual([]);
    expect(asked.columns).toHaveLength(1);
  });

  it('keyset paging: a task deleted between pages never makes a live row skip', async () => {
    const tasks = Array.from({ length: 502 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks });
    const first = await buildSnapshot(reader, input());
    tasks[3]!.removedAt = NOW; // deleted on page 1, after it was read
    const second = await buildSnapshot(reader, input({ page: first.nextPage! }));
    expect(second.tasks.map((t) => t.row.id)).toEqual(['t500', 't501']);
  });

  it('meeting details are spread over pages (a few at a time), the lists on page 1 only', async () => {
    const meetings = Array.from({ length: MEETING_DETAILS_PER_PAGE + 3 }, (_, i) => ({ id: `m${String(i).padStart(2, '0')}`, updatedAt: NOW }));
    const { reader, asked } = fakeReader({ scope: { list: null, own: null }, tasks: [task('t1', 'p1')], meetings });
    const first = await buildSnapshot(reader, input());
    expect(Object.keys(first.meetings.details)).toHaveLength(MEETING_DETAILS_PER_PAGE);
    expect(first.meetings.all).toHaveLength(MEETING_DETAILS_PER_PAGE + 3);
    expect(first.nextPage).not.toBeNull();
    const second = await buildSnapshot(reader, input({ page: first.nextPage! }));
    expect(Object.keys(second.meetings.details).sort()).toEqual(meetings.slice(MEETING_DETAILS_PER_PAGE).map((m) => m.id));
    expect(second.meetings.all).toEqual([]);
    expect(second.tasks).toEqual([]);
    expect(second.nextPage).toBeNull();
    expect(asked.meetingDetails.every((ids) => ids.length <= MEETING_DETAILS_PER_PAGE)).toBe(true);
  });

  it('since returns changes only: tasks changed after the cursor, removed (deleted/archived) ids, changed meetings’ details', async () => {
    const scope = { list: ['p1'], own: ['p1'] };
    const { reader: r1 } = fakeReader({ scope, tasks: [task('t1', 'p1')] });
    const first = await buildSnapshot(r1, input({ now: at(-HOUR) }));
    const tasks = [task('t1', 'p1'), task('t2', 'p1', NOW), { ...task('t3', 'p1'), removedAt: NOW }];
    const meetings = [{ id: 'm-old', updatedAt: OLD }, { id: 'm-new', updatedAt: NOW }];
    const { reader, asked } = fakeReader({ scope, tasks, meetings });
    const page = await buildSnapshot(reader, input({ since: first.cursor }));
    expect(page.full).toBe(false);
    expect(asked.tasks[0]!.changedSince?.toISOString()).toBe(at(-HOUR).toISOString());
    expect(page.tasks.map((t) => t.row.id)).toEqual(['t2']);
    expect(page.removed.tasks).toEqual(['t3']);
    expect(asked.meetingDetails).toEqual([['m-new']]);
    expect(page.meetings.all.map((m) => (m as { id: string }).id)).toEqual(['m-old', 'm-new']);
    expect(page.categories).toEqual([]);
    expect(readCursor(page.cursor, 'u1', SECRET)?.t).toBe(NOW.getTime());
  });

  it('removed ids drop rows (lost project membership): a changed scope answers a full refresh the app replaces with', async () => {
    const tasks = [task('t1', 'p1'), task('t2', 'p2')];
    const { reader: before } = fakeReader({ scope: { list: ['p1', 'p2'], own: ['p1', 'p2'] }, tasks });
    const first = await buildSnapshot(before, input({ now: at(-HOUR) }));
    expect(first.tasks.map((t) => t.row.id)).toEqual(['t1', 't2']);
    const { reader, asked } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks });
    const page = await buildSnapshot(reader, input({ since: first.cursor }));
    expect(page.full).toBe(true);
    expect(asked.tasks[0]!.changedSince).toBeNull();
    expect(page.tasks.map((t) => t.row.id)).toEqual(['t1']);
    expect(page.projects).toEqual([{ id: 'p1' }]);
  });

  it('a different company pick or a broken cursor is a full refresh too', async () => {
    const { reader } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks: [task('t1', 'p1')] });
    const first = await buildSnapshot(reader, input({ pick: 'c1' }));
    expect((await buildSnapshot(reader, input({ pick: 'c1', since: first.cursor, now: at(HOUR) }))).full).toBe(false);
    expect((await buildSnapshot(reader, input({ pick: 'c2', since: first.cursor, now: at(HOUR) }))).full).toBe(true);
    expect((await buildSnapshot(reader, input({ pick: 'c1', since: 'not-a-cursor' }))).full).toBe(true);
    expect(readCursor('%%%', 'u1', SECRET)).toBeNull();
  });

  it('daily full refresh: forced 24 hours after the last FULL one, even when every sync in between moved the cursor', async () => {
    const { reader } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks: [task('t1', 'p1')] });
    let page = await buildSnapshot(reader, input());
    expect(page.full).toBe(true);
    for (let h = 6; h <= 18; h += 6) {
      page = await buildSnapshot(reader, input({ since: page.cursor, now: at(h * HOUR) }));
      expect(page.full, `${h} h`).toBe(false);
    }
    page = await buildSnapshot(reader, input({ since: page.cursor, now: at(24 * HOUR + 1000) }));
    expect(page.full).toBe(true);
    page = await buildSnapshot(reader, input({ since: page.cursor, now: at(30 * HOUR) }));
    expect(page.full).toBe(false);
  });

  it('a page token whose scope changed (lost access, another company picked) gets no data: 409 OFFLINE_RESTART', async () => {
    const tasks = Array.from({ length: 501 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));
    const { reader: wide } = fakeReader({ scope: { list: ['p1'], own: ['p1'] }, tasks });
    const first = await buildSnapshot(wide, input());
    const { reader: narrow, asked } = fakeReader({ scope: { list: [], own: [] }, tasks });
    await expect(buildSnapshot(narrow, input({ page: first.nextPage! }))).rejects.toMatchObject({ status: 409, code: 'OFFLINE_RESTART' });
    expect(asked.tasks).toEqual([]);
    await expect(buildSnapshot(wide, input({ pick: 'c2', page: first.nextPage! }))).rejects.toMatchObject({ status: 409, code: 'OFFLINE_RESTART' });
  });

  it('page tokens are forward only: a page served again, or an older one, is refused (409 OFFLINE_RESTART)', async () => {
    const tasks = Array.from({ length: 4 }, (_, i) => task(`t${i}`, 'p1'));
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks });
    const runs = createRunLedger();
    const one = await buildSnapshot(reader, input({ pageSize: 1, runs }));
    const two = await buildSnapshot(reader, input({ page: one.nextPage!, pageSize: 1, runs }));
    await expect(buildSnapshot(reader, input({ page: one.nextPage!, pageSize: 1, runs }))).rejects.toMatchObject({ status: 409, code: 'OFFLINE_RESTART' });
    const three = await buildSnapshot(reader, input({ page: two.nextPage!, pageSize: 1, runs }));
    await expect(buildSnapshot(reader, input({ page: two.nextPage!, pageSize: 1, runs }))).rejects.toMatchObject({ status: 409 });
    expect(three.tasks.map((t) => t.row.id)).toEqual(['t2']);
    // Another run is its own: its page 2 is served.
    const other = await buildSnapshot(reader, input({ pageSize: 1, runs }));
    expect((await buildSnapshot(reader, input({ page: other.nextPage!, pageSize: 1, runs }))).tasks.map((t) => t.row.id)).toEqual(['t1']);
  });
});

describe('offline snapshot: fix round 2', () => {
  it('meeting details go by keyset: a meeting deleted or added between pages is neither skipped nor sent twice', async () => {
    const meetings = Array.from({ length: MEETING_DETAILS_PER_PAGE + 2 }, (_, i) => ({ id: `m${String(i + 10).padStart(2, '0')}`, updatedAt: NOW }));
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: [task('t1', 'p1')], meetings });
    const first = await buildSnapshot(reader, input());
    const sentFirst = Object.keys(first.meetings.details);
    expect(sentFirst).toHaveLength(MEETING_DETAILS_PER_PAGE);
    meetings.splice(0, 1); // one already sent is deleted (by position, the next unsent one would be skipped)
    const second = await buildSnapshot(reader, input({ page: first.nextPage! }));
    const sentSecond = Object.keys(second.meetings.details).sort();
    expect(sentSecond).toEqual(['m35', 'm36']);
    expect(sentSecond.some((id) => sentFirst.includes(id))).toBe(false);
  });

  it('a page token older than 30 minutes is refused (400): the app starts the run again', async () => {
    const tasks = Array.from({ length: 501 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks });
    const first = await buildSnapshot(reader, input());
    expect((await buildSnapshot(reader, input({ page: first.nextPage!, now: at(29 * 60_000) }))).tasks).toHaveLength(1);
    await expect(buildSnapshot(reader, input({ page: first.nextPage!, now: at(31 * 60_000) }))).rejects.toMatchObject({ status: 400 });
  });

  it('page sizes can be set (smaller pages for tests and slow servers)', async () => {
    const tasks = Array.from({ length: 3 }, (_, i) => task(`t${i}`, 'p1'));
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks, meetings: [{ id: 'm1', updatedAt: NOW }, { id: 'm2', updatedAt: NOW }] });
    let page = await buildSnapshot(reader, input({ pageSize: 1, meetingsPerPage: 1 }));
    let pages = 1;
    while (page.nextPage) {
      page = await buildSnapshot(reader, input({ page: page.nextPage, pageSize: 1, meetingsPerPage: 1 }));
      pages++;
    }
    expect(pages).toBe(3);
  });
});

describe('offline snapshot tokens are the server’s own (signed, per person)', () => {
  const many = () => Array.from({ length: 501 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, 'p1'));

  it('a forged page token is refused (400) — it can never date a sync token', async () => {
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: many() });
    const first = await buildSnapshot(reader, input());
    await expect(buildSnapshot(reader, input({ page: forge(first.nextPage!, { t: 0 }) }))).rejects.toMatchObject({ status: 400 });
    await expect(buildSnapshot(reader, input({ page: first.nextPage!.split('.')[0]! }))).rejects.toMatchObject({ status: 400 });
    const bare = Buffer.from(JSON.stringify({ v: 1, t: 0, s: 'x', since: null, skip: 1 })).toString('base64url');
    await expect(buildSnapshot(reader, input({ page: bare }))).rejects.toMatchObject({ status: 400 });
  });

  it('another person’s page token is refused; another person’s cursor reads as none (a full refresh)', async () => {
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: many() });
    const hers = await buildSnapshot(reader, input({ userId: 'u2' }));
    await expect(buildSnapshot(reader, input({ page: hers.nextPage! }))).rejects.toMatchObject({ status: 400 });
    const mine = await buildSnapshot(reader, input({ since: hers.cursor, now: at(HOUR) }));
    expect(mine.full).toBe(true);
    expect(readCursor(hers.cursor, 'u1', SECRET)).toBeNull();
    expect(readCursor(hers.cursor, 'u2', SECRET)).not.toBeNull();
  });

  it('a forged cursor (an older time) is ignored: a full refresh', async () => {
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: [task('t1', 'p1')] });
    const first = await buildSnapshot(reader, input());
    const page = await buildSnapshot(reader, input({ since: forge(first.cursor, { t: 0 }), now: at(HOUR) }));
    expect(page.full).toBe(true);
  });

  it('the sync token is always dated with the server’s own time for this request (never a token’s)', async () => {
    const { reader } = fakeReader({ scope: { list: null, own: null }, tasks: many() });
    const first = await buildSnapshot(reader, input());
    const second = await buildSnapshot(reader, input({ page: first.nextPage!, now: at(7000) }));
    expect(readSyncToken(second.syncToken, 'u1', SECRET)?.getTime()).toBe(at(7000).getTime());
  });
});

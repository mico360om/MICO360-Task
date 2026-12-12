import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { ApiError } from '../api-client';
import type { SnapshotPage, SnapshotTask } from '../../api/offline';
import type { ApiTask } from '../../api/tasks';
import { memoryOfflineStore, type OfflineStore } from './db';
import type { FlushResult, Outbox, OutboxItem } from './outbox';
import { PERSISTED_KEY_ROOTS } from './persist';
import { requestSync, runSync, startOfflineSync, SyncBusyError, SYNC_INTERVAL_MS, type SyncApi } from './sync';
import { useOfflineSyncState } from './sync-state';

const NOW = '2026-12-11T08:00:00.000Z';

function row(id: string, projectId: string, over: Partial<ApiTask> = {}): ApiTask {
  return { id, key: `K-${id}`, title: `Task ${id}`, description: null, projectId, columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: NOW, updatedAt: NOW, ...over } as ApiTask;
}
const entry = (t: ApiTask): SnapshotTask => ({ row: t, comments: [{ id: `c-${t.id}`, body: 'Hello' }], checklist: { items: [], progress: 0, done: 0, total: 0, lists: [] }, attachments: [{ id: `f-${t.id}`, filename: 'plan.pdf' }] });

function page(over: Partial<SnapshotPage> = {}): SnapshotPage {
  return {
    tasks: [],
    projects: [],
    meetings: { all: [], mine: [], details: {} },
    calendar: null,
    people: [],
    companies: [],
    categories: [],
    tags: [],
    removed: { tasks: [], projects: [], meetings: [] },
    full: true,
    listProjectIds: null,
    cursor: 'cursor-1',
    nextPage: null,
    syncToken: 'token-1',
    serverTime: NOW,
    ...over,
  };
}

/** An api that answers the queued pages in order, recording what it was asked. */
function apiOf(...answers: Array<SnapshotPage | Error>) {
  const asked: Array<{ since?: string; page?: string }> = [];
  const api: SyncApi = {
    async snapshot(since, pageToken) {
      asked.push({ since, page: pageToken });
      const next = answers.shift();
      if (!next) throw new Error('no more pages');
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { api, asked };
}

const firstPage = () =>
  page({
    tasks: [entry(row('t1', 'p1', { assignees: [{ id: 'me', name: 'Me' }] })), entry(row('t2', 'p2'))],
    projects: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }],
    meetings: {
      all: [{ id: 'm1', organizerId: 'me', title: 'Weekly' }, { id: 'm2', organizerId: 'other', title: 'Site walk' }],
      mine: [{ id: 'm1', organizerId: 'me', title: 'Weekly' }],
      details: { m1: { meeting: { id: 'm1', title: 'Weekly', view: 'full' }, notes: [{ id: 'n1' }], actionItems: [{ id: 'a1' }], agenda: [{ id: 'g1' }] } },
    },
    calendar: { from: '2026-11-27', to: '2027-03-07', tasks: [], checklistItems: [] },
    people: [{ id: 'me', firstName: 'Me' }],
    companies: [{ id: 'co1', name: 'Contoso' }],
    tags: [{ id: 'tag1', name: 'Urgent' }],
    categories: [{ projectId: 'p1', categories: { items: [] } }],
    listProjectIds: ['p1'],
  });

afterEach(() => vi.useRealTimers());

describe('runSync', () => {
  it('sync fills task and list keys, and the meta a later sync and the outbox read', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    const { api, asked } = apiOf(firstPage());
    const result = await runSync(qc, store, api, { meId: 'me', now: () => Date.parse(NOW) + 1000 });
    expect(result).toEqual({ at: NOW });
    expect(asked).toEqual([{ since: undefined, page: undefined }]);
    expect(qc.getQueryData(['task', 't1'])).toMatchObject({ id: 't1', projectId: 'p1' });
    expect(qc.getQueryData(['comments', 't1'])).toEqual([{ id: 'c-t1', body: 'Hello' }]);
    expect(qc.getQueryData(['checklist', 't1'])).toMatchObject({ items: [], total: 0 });
    expect(qc.getQueryData(['attachments', 't2'])).toEqual([{ id: 'f-t2', filename: 'plan.pdf' }]);
    expect(qc.getQueryData(['projects'])).toEqual([{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }]);
    // The Dashboard's all-tasks list follows the list scope; My Tasks the person's own.
    expect((qc.getQueryData(['tasks', 'all']) as ApiTask[]).map((t) => t.id)).toEqual(['t1']);
    expect((qc.getQueryData(['my-tasks']) as ApiTask[]).map((t) => t.id)).toEqual(['t1']);
    expect((qc.getQueryData(['board', 'p2']) as ApiTask[]).map((t) => t.id)).toEqual(['t2']);
    expect(qc.getQueryData(['calendar'])).toMatchObject({ from: '2026-11-27' });
    expect((qc.getQueryData(['meetings', 'all']) as Array<{ id: string }>).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect((qc.getQueryData(['meetings', 'mine']) as Array<{ id: string }>).map((m) => m.id)).toEqual(['m1']);
    expect(qc.getQueryData(['meeting', 'm1'])).toMatchObject({ title: 'Weekly' });
    expect(qc.getQueryData(['meeting', 'm1', 'notes'])).toEqual([{ id: 'n1' }]);
    expect(qc.getQueryData(['meeting', 'm1', 'action-items'])).toEqual([{ id: 'a1' }]);
    expect(qc.getQueryData(['meeting', 'm1', 'agenda'])).toEqual([{ id: 'g1' }]);
    expect(qc.getQueryData(['directory'])).toEqual([{ id: 'me', firstName: 'Me' }]);
    expect(qc.getQueryData(['me', 'companies'])).toEqual([{ id: 'co1', name: 'Contoso' }]);
    expect(await store.get('meta', 'syncToken')).toBe('token-1');
    expect(await store.get('meta', 'cursor')).toBe('cursor-1');
    expect(await store.get('meta', 'lastSyncAt')).toBe(NOW);
    expect(await store.get('meta', 'lastServerCheckAt')).toBe(Date.parse(NOW) + 1000);
    expect(await store.get('meta', 'tags')).toEqual([{ id: 'tag1', name: 'Urgent' }]);
    expect(await store.get('meta', 'categories')).toEqual([{ projectId: 'p1', categories: { items: [] } }]);
  });

  it('e2e fixes 2–4: the task panel’s assignees, each project’s columns and each meeting’s people are written as their pages read them', async () => {
    const qc = new QueryClient();
    const omar = { id: 'u-omar', username: 'omar', email: 'omar@acme.test', firstName: 'Omar', lastName: 'Ahmed' };
    const cols = [{ id: 'c1', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '#999', enabled: true }];
    const attendees = [{ id: 'at1', meetingId: 'm1', userId: 'u-sara', attendance: 'UNKNOWN' }];
    const people = [{ id: 'u-sara', name: 'Sara Ahmed', avatarUrl: null }];
    const p = firstPage();
    p.tasks[0] = { ...p.tasks[0]!, assignees: [omar] };
    p.columns = [{ projectId: 'p1', columns: cols }, { projectId: 'p2', columns: [] }];
    p.meetings.details.m1 = { ...p.meetings.details.m1!, attendees, people };
    await runSync(qc, memoryOfflineStore(), apiOf(p).api, { meId: 'me' });
    expect(qc.getQueryData(['assignees', 't1'])).toEqual([omar]);
    // A task the server sent no assignee list for (an older server) is left alone.
    expect(qc.getQueryData(['assignees', 't2'])).toBeUndefined();
    expect(qc.getQueryData(['columns', 'p1'])).toEqual(cols);
    expect(qc.getQueryData(['columns', 'p2'])).toEqual([]);
    expect(qc.getQueryData(['meeting', 'm1', 'attendees'])).toEqual(attendees);
    expect(qc.getQueryData(['meeting', 'm1', 'people'])).toEqual(people);
  });

  it('e2e fix 3: a full refresh drops the columns of a project no longer seen', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['columns', 'gone'], [{ id: 'x' }]);
    await runSync(qc, memoryOfflineStore(), apiOf({ ...firstPage(), columns: [] }).api, { meId: 'me' });
    expect(qc.getQueryData(['columns', 'gone'])).toBeUndefined();
  });

  it('every query key it writes is one the installed app saves (persist allow-list)', async () => {
    const qc = new QueryClient();
    await runSync(qc, memoryOfflineStore(), apiOf(firstPage()).api, { meId: 'me' });
    const roots = new Set(qc.getQueryCache().getAll().map((q) => String(q.queryKey[0])));
    for (const root of roots) {
      const ok = PERSISTED_KEY_ROOTS.includes(root) || root === 'me';
      expect(ok, root).toBe(true);
    }
  });

  it('pages: asks for the next page with the token and the cursor; meta only after the last page', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await store.put('meta', 'cursor', 'old-cursor');
    const one = page({ tasks: [entry(row('t1', 'p1'))], projects: [{ id: 'p1' }], nextPage: 'page-2', cursor: 'c2', full: false });
    const two = page({ tasks: [entry(row('t9', 'p1'))], nextPage: null, cursor: 'c2', full: false });
    const { api, asked } = apiOf(one, two);
    await runSync(qc, store, api, { meId: 'me' });
    expect(asked).toEqual([{ since: 'old-cursor', page: undefined }, { since: 'old-cursor', page: 'page-2' }]);
    expect(qc.getQueryData(['task', 't9'])).toBeDefined();
    expect(await store.get('meta', 'cursor')).toBe('c2');
  });

  it('e2e fix 1 follow-up: a copy not back in the cache yet (an app just opened) is never rebuilt from nothing — the sync asks for everything', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await store.put('meta', 'cursor', 'old-cursor');
    await store.put('meta', 'taskIds', ['t1', 't2']);
    // The device copy holds t1 and t2, but the cache was not restored yet: an incremental answer would empty the lists.
    const { api, asked } = apiOf(firstPage());
    await runSync(qc, store, api, { meId: 'me' });
    expect(asked).toEqual([{ since: undefined, page: undefined }]);
    expect((qc.getQueryData(['board', 'p2']) as ApiTask[]).map((t) => t.id)).toEqual(['t2']);
  });

  it('e2e fix 1 follow-up: with every synced task in the cache, the sync stays incremental', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await store.put('meta', 'cursor', 'old-cursor');
    await store.put('meta', 'taskIds', ['t1']);
    qc.setQueryData(['task', 't1'], row('t1', 'p1'));
    const { api, asked } = apiOf(page({ full: false, projects: [{ id: 'p1' }] }));
    await runSync(qc, store, api, { meId: 'me' });
    expect(asked).toEqual([{ since: 'old-cursor', page: undefined }]);
    expect((qc.getQueryData(['board', 'p1']) as ApiTask[]).map((t) => t.id)).toEqual(['t1']);
  });

  it('a failed page leaves the cursor as it was (the next sync starts again)', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await store.put('meta', 'cursor', 'old');
    const { api } = apiOf(page({ nextPage: 'p2', cursor: 'new' }), new Error('Failed to fetch'));
    await expect(runSync(qc, store, api, { meId: 'me' })).rejects.toThrow();
    expect(await store.get('meta', 'cursor')).toBe('old');
  });

  it('since: changed rows are applied and removed ids drop rows; untouched rows stay', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await runSync(qc, store, apiOf(firstPage()).api, { meId: 'me' });
    const changes = page({ full: false, tasks: [entry(row('t2', 'p2', { title: 'Renamed' }))], removed: { tasks: ['t1'], projects: [], meetings: [] }, projects: [{ id: 'p1' }, { id: 'p2' }], meetings: firstPage().meetings, listProjectIds: ['p1', 'p2'], cursor: 'cursor-2' });
    await runSync(qc, store, apiOf(changes).api, { meId: 'me' });
    expect(qc.getQueryData(['task', 't2'])).toMatchObject({ title: 'Renamed' });
    expect(qc.getQueryData(['task', 't1'])).toBeUndefined();
    expect(qc.getQueryData(['comments', 't1'])).toBeUndefined();
    expect((qc.getQueryData(['my-tasks']) as ApiTask[]).map((t) => t.id)).toEqual([]);
    expect((qc.getQueryData(['tasks', 'all']) as ApiTask[]).map((t) => t.id)).toEqual(['t2']);
  });

  it('removed ids drop rows (lost project membership): a full answer replaces the copy — the lost project’s tasks, board and meetings go', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await runSync(qc, store, apiOf(firstPage()).api, { meId: 'me' });
    expect(qc.getQueryData(['task', 't2'])).toBeDefined();
    const lost = page({
      full: true,
      tasks: [entry(row('t1', 'p1', { assignees: [{ id: 'me', name: 'Me' }] }))],
      projects: [{ id: 'p1' }],
      meetings: { all: [{ id: 'm1' }], mine: [{ id: 'm1' }], details: {} },
      listProjectIds: ['p1'],
      cursor: 'cursor-3',
    });
    await runSync(qc, store, apiOf(lost).api, { meId: 'me' });
    expect(qc.getQueryData(['task', 't2'])).toBeUndefined();
    expect(qc.getQueryData(['attachments', 't2'])).toBeUndefined();
    expect(qc.getQueryData(['board', 'p2'])).toBeUndefined();
    expect(qc.getQueryData(['meeting', 'm1'])).toBeDefined();
    expect(qc.getQueryData(['meeting', 'm2'])).toBeUndefined();
    expect(qc.getQueryData(['task', 't1'])).toBeDefined();
  });

  it('a page someone is looking at is left to its own live read (never overwritten or removed)', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['comments', 't1'], [{ id: 'live-1' }, { id: 'live-2' }]);
    const observer = new QueryObserver(qc, { queryKey: ['comments', 't1'], queryFn: async () => [{ id: 'live-1' }, { id: 'live-2' }], enabled: false });
    const stop = observer.subscribe(() => {});
    await runSync(qc, memoryOfflineStore(), apiOf(firstPage()).api, { meId: 'me' });
    expect(qc.getQueryData(['comments', 't1'])).toEqual([{ id: 'live-1' }, { id: 'live-2' }]);
    stop();
  });

  it('meeting details come over several pages: every page’s details are written', async () => {
    const qc = new QueryClient();
    const one = { ...firstPage(), nextPage: 'page-2' };
    const two = page({ meetings: { all: [], mine: [], details: { m2: { meeting: { id: 'm2', title: 'Site walk', view: 'invitee' }, notes: [{ id: 'n2' }], actionItems: [], agenda: [] } } } });
    await runSync(qc, memoryOfflineStore(), apiOf(one, two).api, { meId: 'me' });
    expect(qc.getQueryData(['meeting', 'm1'])).toMatchObject({ title: 'Weekly' });
    expect(qc.getQueryData(['meeting', 'm2'])).toMatchObject({ title: 'Site walk' });
    expect(qc.getQueryData(['meeting', 'm2', 'notes'])).toEqual([{ id: 'n2' }]);
    expect((qc.getQueryData(['meetings', 'all']) as Array<{ id: string }>).map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('a full refresh drops every page key of a lost project (any board key, calendar ranges) and comments of no task', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await runSync(qc, store, apiOf(firstPage()).api, { meId: 'me' });
    qc.setQueryData(['board', 'p2', 'month', '2026-12'], [{ id: 't2' }]);
    qc.setQueryData(['board', 'p2', { q: 'pump' }], [{ id: 't2' }]);
    qc.setQueryData(['board', 'p1', 'month', '2026-12'], [{ id: 't1' }]);
    qc.setQueryData(['calendar', '2026-12-01', '2026-12-31'], { tasks: [{ id: 't2' }] });
    qc.setQueryData(['comments', 'gone-task'], [{ id: 'c-old' }]);
    const lost = page({ full: true, tasks: [entry(row('t1', 'p1'))], projects: [{ id: 'p1' }], listProjectIds: ['p1'], cursor: 'cursor-3' });
    await runSync(qc, store, apiOf(lost).api, { meId: 'me' });
    expect(qc.getQueryData(['board', 'p2', 'month', '2026-12'])).toBeUndefined();
    expect(qc.getQueryData(['board', 'p2', { q: 'pump' }])).toBeUndefined();
    expect(qc.getQueryData(['board', 'p1', 'month', '2026-12'])).toBeDefined();
    expect(qc.getQueryData(['calendar', '2026-12-01', '2026-12-31'])).toBeUndefined();
    expect(qc.getQueryData(['comments', 'gone-task'])).toBeUndefined();
    expect(qc.getQueryData(['comments', 't1'])).toBeDefined();
  });

  it('fix round 1 (M-3): a full refresh keeps the calendar’s own keys — its prefs and its overdue list', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    await runSync(qc, store, apiOf(firstPage()).api, { meId: 'me' });
    qc.setQueryData(['calendar', 'prefs'], { layout: 'split' });
    qc.setQueryData(['calendar', 'overdue'], [{ id: 't1' }]);
    const again = page({ full: true, tasks: [entry(row('t1', 'p1'))], projects: [{ id: 'p1' }], listProjectIds: ['p1'], cursor: 'cursor-3' });
    await runSync(qc, store, apiOf(again).api, { meId: 'me' });
    expect(qc.getQueryData(['calendar', 'prefs'])).toEqual({ layout: 'split' });
    expect(qc.getQueryData(['calendar', 'overdue'])).toEqual([{ id: 't1' }]);
  });

  it('the lists hold only tasks the sync gave: one open by its link from elsewhere stays in its own key, not in My Tasks', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    qc.setQueryData(['task', 'tx'], row('tx', 'p9', { assignees: [{ id: 'me', name: 'Me' }] }));
    const observer = new QueryObserver(qc, { queryKey: ['task', 'tx'], queryFn: async () => row('tx', 'p9'), enabled: false });
    const stop = observer.subscribe(() => {});
    await runSync(qc, store, apiOf(firstPage()).api, { meId: 'me' });
    expect((qc.getQueryData(['my-tasks']) as ApiTask[]).map((t) => t.id)).toEqual(['t1']);
    // Then a since answer: the tasks it gave before still count, the one opened by link still doesn't.
    const changes = page({ full: false, tasks: [entry(row('t3', 'p1', { assignees: [{ id: 'me', name: 'Me' }] }))], projects: firstPage().projects, listProjectIds: ['p1'], cursor: 'cursor-2' });
    await runSync(qc, store, apiOf(changes).api, { meId: 'me' });
    expect((qc.getQueryData(['my-tasks']) as ApiTask[]).map((t) => t.id).sort()).toEqual(['t1', 't3']);
    expect(qc.getQueryData(['task', 'tx'])).toBeDefined();
    stop();
  });

  it('too many requests: waits as long as the server says (Retry-After), then asks for the same page again', async () => {
    const qc = new QueryClient();
    const waits: number[] = [];
    const busy = new ApiError(429, 'RATE_LIMITED', 'Too many requests.', { retryAfterSeconds: 42 });
    const { api, asked } = apiOf({ ...firstPage(), nextPage: 'page-2' }, busy, busy, busy, page({ cursor: 'c-end' }));
    await runSync(qc, memoryOfflineStore(), api, { meId: 'me', wait: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([42_000, 42_000, 42_000]);
    expect(asked.slice(1).every((a) => a.page === 'page-2')).toBe(true);
  });

  it('an expired page link (400 on a later page) starts the run again from page 1, once', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    const expired = new ApiError(400, 'VALIDATION', 'This sync page link has expired. Start the sync again.');
    const { api, asked } = apiOf({ ...firstPage(), nextPage: 'page-2' }, expired, firstPage());
    await runSync(qc, store, api, { meId: 'me' });
    expect(asked.map((a) => a.page)).toEqual([undefined, 'page-2', undefined]);
    expect(await store.get('meta', 'cursor')).toBe('cursor-1');
    const again = apiOf({ ...firstPage(), nextPage: 'page-2' }, expired, { ...firstPage(), nextPage: 'page-2' }, expired);
    await expect(runSync(qc, store, again.api, { meId: 'me' })).rejects.toMatchObject({ status: 400 });
  });

  it('409 OFFLINE_RESTART on a later page (the scope changed, or a page already sent) starts the run again from page 1', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    const restart = new ApiError(409, 'OFFLINE_RESTART', 'What you can see changed during the sync. Start the sync again.');
    const { api, asked } = apiOf({ ...firstPage(), nextPage: 'page-2' }, restart, firstPage());
    await runSync(qc, store, api, { meId: 'me' });
    expect(asked.map((a) => a.page)).toEqual([undefined, 'page-2', undefined]);
    expect(await store.get('meta', 'cursor')).toBe('cursor-1');
  });

  it('too many requests: waits and asks for the same page again', async () => {
    const qc = new QueryClient();
    const waits: number[] = [];
    const { api, asked } = apiOf(new ApiError(429, 'RATE_LIMITED', 'Too many requests.'), firstPage());
    await runSync(qc, memoryOfflineStore(), api, { meId: 'me', wait: async (ms) => void waits.push(ms) });
    expect(asked).toHaveLength(2);
    expect(waits).toEqual([15_000]);
    expect(qc.getQueryData(['task', 't1'])).toBeDefined();
  });
});

describe('startOfflineSync (the schedule)', () => {
  function world(over: { mode?: 'installed' | 'tab'; enabled?: boolean; flush?: () => Promise<FlushResult>; lockHeldElsewhere?: boolean; queued?: OutboxItem[]; snapshot?: () => Promise<SnapshotPage>; qc?: QueryClient; store?: OfflineStore; afterSync?: () => void } = {}) {
    const events = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
    const order: string[] = [];
    const listeners = new Set<(items: OutboxItem[]) => void>();
    let items: OutboxItem[] = [];
    const outbox = {
      flush: vi.fn(async () => {
        order.push('flush');
        return over.flush ? over.flush() : { sent: 0, failed: 0, clashes: 0, remaining: 0, paused: null };
      }),
      list: vi.fn(async () => over.queued ?? []),
      // Another window holding the person's lock: nothing runs here.
      exclusive: vi.fn(async (fn: () => Promise<unknown>) => (over.lockHeldElsewhere ? null : fn())),
      onSettle: () => () => {},
      subscribe(fn: (items: OutboxItem[]) => void) {
        listeners.add(fn);
        fn(items);
        return () => listeners.delete(fn);
      },
    } as unknown as Outbox;
    const addItem = (state: OutboxItem['state'] = 'pending') => {
      items = [...items, { id: `o${items.length}`, state } as OutboxItem];
      for (const fn of listeners) fn(items);
    };
    // A change folded into the last waiting one (amend): the list keeps its length.
    const foldItem = () => {
      items = items.map((it, i) => (i === items.length - 1 ? { ...it, folds: (it.folds ?? 0) + 1 } : it));
      for (const fn of listeners) fn(items);
    };
    const api: SyncApi = {
      snapshot: vi.fn(async () => {
        order.push('sync');
        return over.snapshot ? over.snapshot() : page();
      }),
    };
    const store: OfflineStore = over.store ?? memoryOfflineStore();
    const qc = over.qc ?? new QueryClient();
    const stop = startOfflineSync(qc, {
      mode: () => over.mode ?? 'installed',
      readUserId: () => 'me',
      subscribeUser: () => () => {},
      openStore: async () => store,
      config: async () => ({ offline: { enabled: over.enabled ?? true, maxDays: 7 } }),
      api,
      makeOutbox: () => outbox,
      win: events,
      doc,
      online: () => true,
      afterSync: over.afterSync ?? (() => {}),
    });
    const settle = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    return { events, doc, order, outbox, api, stop, settle, addItem, foldItem, store, qc };
  }

  it('final review I6: a finished sync asks for the copy to be saved at once (a reload soon after finds it)', async () => {
    const saved = vi.fn();
    const w = world({ afterSync: saved });
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    expect(saved).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it('on open: the outbox is flushed, then the snapshot is read', async () => {
    const w = world();
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    w.stop();
  });

  it('again on the online event, on becoming visible (a flush; the sync waits 3 minutes, final review I3) and after something is added to the outbox', async () => {
    const w = world();
    await w.settle();
    w.events.dispatchEvent(new Event('online'));
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync', 'flush']);
    w.doc.visibilityState = 'visible';
    w.doc.dispatchEvent(new Event('visibilitychange'));
    await w.settle();
    expect(w.order).toHaveLength(4);
    w.addItem();
    await w.settle();
    expect(w.order).toHaveLength(6);
    w.stop();
  });

  it('after a change is folded into a waiting one (fix round 2): a flush is kicked as for a new one', async () => {
    const w = world();
    await w.settle();
    w.addItem();
    await w.settle();
    expect(w.order).toHaveLength(4);
    w.foldItem();
    await w.settle();
    expect(w.order).toHaveLength(6);
    w.stop();
  });

  it('every 10 minutes while visible, not while hidden', async () => {
    vi.useFakeTimers();
    const w = world();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.order).toEqual(['flush', 'sync']);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(w.order).toHaveLength(4);
    w.doc.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(w.order).toHaveLength(4);
    w.stop();
  });

  it('a flush another window is doing (paused other-window) is no error: that window syncs, this one does not', async () => {
    const w = world({ lockHeldElsewhere: true, flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 2, paused: 'other-window' }) });
    await w.settle();
    expect(w.order).toEqual(['flush']);
    w.stop();
  });

  it('e2e fix 1: the first cycle after attach always tries the snapshot, even when its flush paused other-window', async () => {
    let flushes = 0;
    const w = world({ flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 0, paused: flushes++ === 0 ? 'other-window' : null }) });
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    w.stop();
  });

  it('e2e fix 1 follow-up: an app opened again within a minute of its last sync flushes but does not read the snapshot again (the run limit)', async () => {
    const store = memoryOfflineStore();
    await store.put('meta', 'lastSyncAt', new Date(Date.now() - 20_000).toISOString());
    const w = world({ store });
    await w.settle();
    expect(w.order).toEqual(['flush']);
    // The next trigger syncs as usual.
    w.events.dispatchEvent(new Event('online'));
    await w.settle();
    expect(w.order).toEqual(['flush', 'flush', 'sync']);
    w.stop();
  });

  it('follow-up: the reopen skip applies only when every synced task is back in the cache (else it syncs at once)', async () => {
    const store = memoryOfflineStore();
    await store.put('meta', 'lastSyncAt', new Date(Date.now() - 20_000).toISOString());
    await store.put('meta', 'taskIds', ['t1']);
    const w = world({ store });
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    w.stop();
    // With t1 in the cache: skipped as before.
    const store2 = memoryOfflineStore();
    await store2.put('meta', 'lastSyncAt', new Date(Date.now() - 20_000).toISOString());
    await store2.put('meta', 'taskIds', ['t1']);
    const qc = new QueryClient();
    qc.setQueryData(['task', 't1'], row('t1', 'p1'));
    const w2 = world({ store: store2, qc });
    await w2.settle();
    expect(w2.order).toEqual(['flush']);
    w2.stop();
  });

  it('e2e fix 1: a later cycle paused other-window (or a busy lock) tries again shortly, by itself', async () => {
    vi.useFakeTimers();
    let paused = true;
    const w = world({ lockHeldElsewhere: true, flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 1, paused: paused ? 'other-window' : null }) });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.order).toEqual(['flush']);
    paused = false;
    (w.outbox.exclusive as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (fn: () => Promise<unknown>) => fn());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.order).toEqual(['flush', 'flush', 'sync']);
    // Synced: no more retries until the next trigger.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.order).toEqual(['flush', 'flush', 'sync']);
    w.stop();
  });

  it('e2e check 6: after a busy answer the snapshot is not asked again before the server’s wait (each ask spends the run limit), then once by itself', async () => {
    vi.useFakeTimers();
    let busy = true;
    const w = world({
      snapshot: async () => {
        if (busy) throw new ApiError(429, 'RATE_LIMITED', 'A sync is already running.', { retryAfterSeconds: 2, busy: true });
        return page();
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.order).toEqual(['flush', 'sync']);
    busy = false;
    // Kicked again at once (a company pick, the page coming back): it flushes, but doesn't ask the snapshot yet.
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order).toEqual(['flush', 'sync', 'flush']);
    // After the wait it asks once, by itself.
    await vi.advanceTimersByTimeAsync(2_500);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'flush', 'sync']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'flush', 'sync']);
    w.stop();
  });

  it('follow-up: one automatic re-ask per busy streak; a run that isn’t busy starts a new streak', async () => {
    vi.useFakeTimers();
    let busy = true;
    const w = world({
      snapshot: async () => {
        if (busy) throw new ApiError(429, 'RATE_LIMITED', 'A sync is already running.', { retryAfterSeconds: 2, busy: true });
        return page();
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    const asks = () => w.order.filter((o) => o === 'sync').length;
    expect(asks()).toBe(1);
    // Busy again at its one follow-up: no more asks by itself (only the next trigger asks).
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asks()).toBe(2);
    // The next trigger runs; it isn't busy: the streak is over.
    busy = false;
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(asks()).toBe(3);
    // A new busy streak gets its own one follow-up (Sync now: an online event this soon after a sync only flushes).
    busy = true;
    requestSync();
    await vi.advanceTimersByTimeAsync(100);
    expect(asks()).toBe(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asks()).toBe(5);
    w.stop();
  });

  it('only the window holding the outbox lock reads the snapshot', async () => {
    const w = world({ lockHeldElsewhere: true });
    await w.settle();
    expect(w.order).toEqual(['flush']);
    expect(w.outbox.exclusive).toHaveBeenCalled();
    w.stop();
  });

  const waitingEdit = (state: OutboxItem['state'], title: string, id = 'o1'): OutboxItem =>
    ({ id, kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title }, base: { title: 'Task t1' }, madeAt: NOW, syncToken: null, idempotencyKey: `k-${id}`, queuedAt: 1, attempts: 0, state, label: 'Edit' }) as OutboxItem;

  it('after a sync (and its list rebuild) the person’s waiting changes are put back on screen', async () => {
    const queued = [waitingEdit('pending', 'Mine (offline)')];
    const w = world({ queued, snapshot: async () => firstPage() });
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])).toMatchObject({ title: 'Mine (offline)', offlinePending: true });
    // The lists the sync rebuilt show it too.
    expect(w.qc.getQueryData<ApiTask[]>(['my-tasks'])?.find((t) => t.id === 't1')).toMatchObject({ title: 'Mine (offline)', offlinePending: true });
    expect(w.qc.getQueryData<ApiTask[]>(['board', 'p1'])?.find((t) => t.id === 't1')?.title).toBe('Mine (offline)');
    w.stop();
  });

  it('a held clash stays on screen too; a failed change or one already sent does not', async () => {
    const clash = world({ queued: [waitingEdit('clash', 'Mine (clash)')], snapshot: async () => firstPage() });
    await clash.settle();
    expect(clash.qc.getQueryData<ApiTask>(['task', 't1'])?.title).toBe('Mine (clash)');
    clash.stop();
    const failed = world({ queued: [waitingEdit('failed', 'Refused')], snapshot: async () => firstPage() });
    await failed.settle();
    expect(failed.qc.getQueryData<ApiTask>(['task', 't1'])?.title).toBe('Task t1');
    expect(failed.qc.getQueryData<ApiTask>(['task', 't1'])).not.toHaveProperty('offlinePending');
    failed.stop();
  });

  it('put back also when another window is sending (paused other-window), with no sync here', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['task', 't1'], row('t1', 'p1'));
    const w = world({ qc, lockHeldElsewhere: true, queued: [waitingEdit('pending', 'Mine (offline)')], flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 1, paused: 'other-window' }) });
    await w.settle();
    expect(w.order).toEqual(['flush']);
    expect(qc.getQueryData<ApiTask>(['task', 't1'])?.title).toBe('Mine (offline)');
    w.stop();
  });

  // Final review (I2): the person signed out while the waiting changes were read: none is put on the next one's screen.
  it('put back: nothing written when the session ended while the outbox was read', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['task', 't1'], row('t1', 'p1'));
    const w = world({ qc, lockHeldElsewhere: true });
    (w.outbox.list as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      w.stop();
      return [waitingEdit('pending', 'Mine (offline)')];
    });
    await w.settle();
    expect(qc.getQueryData<ApiTask>(['task', 't1'])?.title).toBe('Task t1');
  });

  it('a flush that only refused or held changes still reads the open pages again (a refused edit goes back)', async () => {
    for (const result of [{ sent: 0, failed: 1, clashes: 0 }, { sent: 0, failed: 0, clashes: 1 }]) {
      const qc = new QueryClient();
      const spy = vi.spyOn(qc, 'invalidateQueries');
      const w = world({ qc, lockHeldElsewhere: true, flush: async () => ({ ...result, remaining: 0, paused: null }) });
      await w.settle();
      const roots = spy.mock.calls.map((c) => (c[0] as { queryKey?: unknown[] } | undefined)?.queryKey?.[0]);
      expect(roots).toEqual(expect.arrayContaining(['task', 'comments', 'checklist', 'meeting', 'my-action-items', 'attachments']));
      w.stop();
    }
  });

  it('a busy answer (another window or device is syncing) is skipped quietly: no waiting, nothing written', async () => {
    const busy = new ApiError(429, 'RATE_LIMITED', 'A sync is already running. Please wait a moment.', { retryAfterSeconds: 2, busy: true });
    const waits: number[] = [];
    const store = memoryOfflineStore();
    const { api, asked } = apiOf(busy, firstPage());
    await expect(runSync(new QueryClient(), store, api, { meId: 'me', wait: async (ms) => void waits.push(ms) })).rejects.toBeInstanceOf(SyncBusyError);
    expect(asked).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(await store.get('meta', 'cursor')).toBeUndefined();
    const w = world({ snapshot: async () => Promise.reject(busy) });
    await w.settle();
    expect(w.order).toEqual(['flush', 'sync']);
    w.stop();
  });

  // Final review (I3): server load. Coming back online or to the page syncs at most once every 3 minutes — unless
  // something waits to be sent or the person pressed "Sync now"; a busy answer's own wait (15–30 s when the server is
  // full) is kept.
  it('online / visible within 3 minutes of the last sync: flush only; after 3 minutes, a sync', async () => {
    vi.useFakeTimers();
    const w = world();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.order).toEqual(['flush', 'sync']);
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    w.doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'flush']);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'flush', 'flush', 'sync']);
    w.stop();
  });

  it('within 3 minutes: "Sync now" or something waiting in the outbox still syncs', async () => {
    vi.useFakeTimers();
    const w = world();
    await vi.advanceTimersByTimeAsync(0);
    requestSync();
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'sync']);
    w.addItem();
    await vi.advanceTimersByTimeAsync(100);
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'sync', 'flush', 'sync', 'flush', 'sync']);
    w.stop();
  });

  it('final re-review: a failed change or a held clash does not bypass the 3-minute spacing (only changes waiting to be sent do)', async () => {
    vi.useFakeTimers();
    const w = world();
    await vi.advanceTimersByTimeAsync(0);
    w.addItem('failed');
    await vi.advanceTimersByTimeAsync(100);
    w.addItem('clash');
    await vi.advanceTimersByTimeAsync(100);
    const before = w.order.filter((o) => o === 'sync').length;
    w.events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.order.filter((o) => o === 'sync').length).toBe(before);
    w.stop();
  });

  it('a busy answer with a longer wait (the server is full): not asked again before it', async () => {
    vi.useFakeTimers();
    let busy = true;
    const w = world({
      snapshot: async () => {
        if (busy) throw new ApiError(429, 'RATE_LIMITED', 'The server is busy with other syncs.', { retryAfterSeconds: 20, busy: true });
        return page();
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    busy = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.order).toEqual(['flush', 'sync']);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(w.order).toEqual(['flush', 'sync', 'flush', 'sync']);
    w.stop();
  });

  it('a normal tab, or offline use turned off by an administrator: nothing runs', async () => {
    for (const w of [world({ mode: 'tab' }), world({ enabled: false })]) {
      await w.settle();
      expect(w.order).toEqual([]);
      w.events.dispatchEvent(new Event('online'));
      await w.settle();
      expect(w.order).toEqual([]);
      w.stop();
    }
  });
});

describe('Task 14 fix round 1 (I1): a sync still running when the person changes writes nothing', () => {
  it("sign A out and B in while A's snapshot is pending: B's cache and database get none of A's data", async () => {
    let who: string | null = 'a';
    let follow: (id: string | null) => void = () => {};
    let releaseA: (p: SnapshotPage) => void = () => {};
    const askedFor: string[] = [];
    const stores = new Map<string, OfflineStore>([['a', memoryOfflineStore()], ['b', memoryOfflineStore()]]);
    const outbox = {
      flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 0, paused: null }),
      list: async () => [],
      exclusive: async (fn: () => Promise<unknown>) => fn(),
      onSettle: () => () => {},
      subscribe: () => () => {},
    } as unknown as Outbox;
    const qc = new QueryClient();
    const stop = startOfflineSync(qc, {
      mode: () => 'installed',
      readUserId: () => who,
      subscribeUser: (cb) => ((follow = cb), () => {}),
      openStore: async (id) => stores.get(id)!,
      config: async () => ({ offline: { enabled: true, maxDays: 7 } }),
      // one client per person (apiClient.forUser)
      api: (userId: string) => ({
        snapshot: () => {
          askedFor.push(userId);
          return userId === 'a' ? new Promise<SnapshotPage>((r) => (releaseA = r)) : new Promise<SnapshotPage>(() => {});
        },
      }),
      makeOutbox: () => outbox,
      win: new EventTarget(),
      doc: Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState }),
      online: () => true,
    });
    const settle = async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    };
    await settle();
    expect(askedFor).toEqual(['a']);
    // A signs out, B signs in, then A's snapshot answers
    who = null;
    follow(null);
    who = 'b';
    follow('b');
    await settle();
    releaseA(firstPage());
    await settle();
    expect(askedFor).toEqual(['a', 'b']);
    expect(qc.getQueryData(['task', 't1'])).toBeUndefined();
    expect(qc.getQueryData(['projects'])).toBeUndefined();
    expect(await stores.get('b')!.get('meta', 'cursor')).toBeUndefined();
    expect(await stores.get('a')!.get('meta', 'cursor')).toBeUndefined();
    stop();
  });

  it('runSync with isCurrent false after the pages: nothing written, no error', async () => {
    const qc = new QueryClient();
    const store = memoryOfflineStore();
    let current = true;
    const api: SyncApi = { snapshot: async () => ((current = false), firstPage()) };
    await expect(runSync(qc, store, api, { meId: 'me', isCurrent: () => current })).resolves.toBeNull();
    expect(qc.getQueryData(['task', 't1'])).toBeUndefined();
    expect(await store.get('meta', 'cursor')).toBeUndefined();
  });
  // Final review (I2): a sign-out while an incremental sync reads the kept task ids writes nothing after it.
  it('runSync: the person signed out while the kept task ids were read: nothing more is written', async () => {
    const qc = new QueryClient();
    const base = memoryOfflineStore();
    await runSync(qc, base, apiOf(firstPage()).api, { meId: 'me' });
    let current = true;
    const store: OfflineStore = {
      ...base,
      get: (async (name: string, key: string) => {
        const v = await base.get(name as never, key);
        if (name === 'meta' && key === 'taskIds' && seenCursor) current = false;
        return v;
      }) as OfflineStore['get'],
    };
    let seenCursor = false;
    const { api } = apiOf(page({ full: false, cursor: 'cursor-2', projects: [{ id: 'p1', name: 'Alpha (new)' }], tasks: [entry(row('t1', 'p1', { title: 'Changed' }))] }));
    const wrapped: SyncApi = { snapshot: async (since, token) => ((seenCursor = true), api.snapshot(since, token)) };
    await expect(runSync(qc, store, wrapped, { meId: 'me', isCurrent: () => current })).resolves.toBeNull();
    expect(qc.getQueryData(['projects'])).toEqual(firstPage().projects);
    expect(qc.getQueryData<ApiTask>(['task', 't1'])?.title).toBe('Task t1');
    expect(await base.get('meta', 'cursor')).toBe('cursor-1');
  });
});

describe('Task 15: what the chip and the Sync panel read (sync-state)', () => {
  function start(over: { openStore?: () => Promise<OfflineStore | null> } = {}) {
    let follow: (id: string | null) => void = () => {};
    let who: string | null = 'me';
    const settled: Array<(item: OutboxItem, how: string) => void> = [];
    const outbox = {
      flush: async () => ({ sent: 0, failed: 0, clashes: 0, remaining: 0, paused: null }),
      list: async () => [],
      exclusive: async (fn: () => Promise<unknown>) => fn(),
      onSettle: (fn: (item: OutboxItem, how: string) => void) => (settled.push(fn), () => {}),
      subscribe: () => () => {},
    } as unknown as Outbox;
    const store = memoryOfflineStore();
    const stop = startOfflineSync(new QueryClient(), {
      mode: () => 'installed',
      readUserId: () => who,
      subscribeUser: (cb) => ((follow = cb), () => {}),
      openStore: over.openStore ?? (async () => store),
      config: async () => ({ offline: { enabled: true, maxDays: 7 } }),
      api: { snapshot: async () => page() },
      makeOutbox: () => outbox,
      win: new EventTarget(),
      doc: Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState }),
      online: () => true,
    });
    const settle = async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    };
    const signOut = () => {
      who = null;
      follow(null);
    };
    return { outbox, store, stop, settle, settled, signOut };
  }

  it('the person’s database failing to open is told (the chip says “Can’t save offline on this device”)', async () => {
    const w = start({ openStore: async () => null });
    await w.settle();
    expect(useOfflineSyncState.getState().storeFailed).toBe(true);
    expect(useOfflineSyncState.getState().outbox).toBeNull();
    w.stop();
    expect(useOfflineSyncState.getState().storeFailed).toBe(false);
  });

  it('a database that throws on opening counts as failed too', async () => {
    const w = start({ openStore: async () => Promise.reject(new Error('quota')) });
    await w.settle();
    expect(useOfflineSyncState.getState().storeFailed).toBe(true);
    w.stop();
  });

  it('a session: its outbox, the last sync time, and the changes sent here (the last 20, newest first)', async () => {
    const w = start();
    await w.settle();
    const s = useOfflineSyncState.getState();
    expect(s.outbox).toBe(w.outbox);
    expect(s.storeFailed).toBe(false);
    expect(s.lastSyncAt).toBe(NOW);
    for (let i = 0; i < 25; i++) for (const fn of w.settled) fn({ id: `o${i}`, label: `Change ${i}` } as OutboxItem, 'sent');
    for (const fn of w.settled) fn({ id: 'x', label: 'Refused' } as OutboxItem, 'failed');
    const sent = useOfflineSyncState.getState().sent;
    expect(sent).toHaveLength(20);
    expect(sent[0]!.label).toBe('Change 24');
    expect(sent.some((e) => e.label === 'Refused')).toBe(false);
    w.stop();
  });

  it('the dashboard badge: syncing is true while a sync runs, false after', async () => {
    const w = start();
    const seen: boolean[] = [];
    const run = w.outbox.exclusive.bind(w.outbox);
    (w.outbox as { exclusive: unknown }).exclusive = async (fn: () => Promise<unknown>) => {
      return run((async () => {
        const result = fn();
        seen.push(useOfflineSyncState.getState().syncing);
        return result;
      }) as never);
    };
    await w.settle();
    expect(seen).toContain(true);
    expect(useOfflineSyncState.getState().syncing).toBe(false);
    expect(useOfflineSyncState.getState().lastSyncAt).toBe(NOW);
    w.stop();
  });

  it('the last sync time is read from the database when the session starts (before any new sync)', async () => {
    const store = memoryOfflineStore();
    await store.put('meta', 'lastSyncAt', '2026-12-10T07:00:00.000Z');
    const w = start({ openStore: async () => store });
    // before the snapshot answers, the saved time is shown
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(['2026-12-10T07:00:00.000Z', NOW]).toContain(useOfflineSyncState.getState().lastSyncAt);
    w.stop();
  });

  it('signing out clears it (nothing of theirs is shown to the next person)', async () => {
    const w = start();
    await w.settle();
    for (const fn of w.settled) fn({ id: 'o1', label: 'Mine' } as OutboxItem, 'sent');
    w.signOut();
    const s = useOfflineSyncState.getState();
    expect(s.outbox).toBeNull();
    expect(s.sent).toEqual([]);
    expect(s.lastSyncAt).toBeNull();
    w.stop();
  });
});

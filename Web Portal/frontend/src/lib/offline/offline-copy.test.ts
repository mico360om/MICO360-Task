import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ApiTask } from '../../api/tasks';
import type { ApiColumn } from '../../api/columns';
import type { CalendarRange } from '../../api/calendar';
import { ApiError } from '../api-client';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab', session: null as null | { qc: unknown } }));
vi.mock('./mode', () => ({ offlineMode: () => env.mode }));
vi.mock('./sync', () => ({ currentOfflineSession: () => env.session }));

import { allBoardFromCopy, boardFromCopy, calendarFromCopy, failedWithoutCopy, meetingsFromCopy, orFromCopy, overdueFromCopy } from './offline-copy';

afterEach(() => {
  env.mode = 'tab';
  env.session = null;
  vi.restoreAllMocks();
});

const task = (id: string, extra: Partial<ApiTask> = {}) =>
  ({ id, key: `MICO-${id}`, title: `Task ${id}`, description: null, projectId: 'p1', columnId: 'p1-todo', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...extra }) as ApiTask;
const COLUMNS: ApiColumn[] = [
  { id: 'p1-todo', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '', enabled: true },
  { id: 'p1-done', projectId: 'p1', name: 'Finished', category: 'DONE', position: 1, color: '', enabled: true },
];

function installedOffline(qc: QueryClient) {
  env.mode = 'installed';
  env.session = { qc };
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
}

describe('orFromCopy (Task 15: pages read the synced copy offline)', () => {
  it('a normal tab: the request, as today (its error too)', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const online = vi.fn(async () => 'server');
    await expect(orFromCopy(online, () => 'copy')).resolves.toBe('server');
    expect(online).toHaveBeenCalled();
  });

  it('the installed app offline: the copy, without asking the server', async () => {
    installedOffline(new QueryClient());
    const online = vi.fn(async () => 'server');
    await expect(orFromCopy(online, () => 'copy')).resolves.toBe('copy');
    expect(online).not.toHaveBeenCalled();
  });

  it('the installed app online: the server; the copy only when the request finds no connection', async () => {
    env.mode = 'installed';
    env.session = { qc: new QueryClient() };
    await expect(orFromCopy(async () => 'server', () => 'copy')).resolves.toBe('server');
    await expect(orFromCopy(async () => Promise.reject(new TypeError('Failed to fetch')), () => 'copy')).resolves.toBe('copy');
    const refused = new ApiError(403, 'FORBIDDEN', 'No');
    await expect(orFromCopy(async () => Promise.reject(refused), () => 'copy')).rejects.toBe(refused);
  });

  it('no copy: the request goes as today', async () => {
    installedOffline(new QueryClient());
    await expect(orFromCopy(async () => Promise.reject(new TypeError('Failed to fetch')), () => undefined)).rejects.toBeInstanceOf(TypeError);
  });
});

describe('e2e fix 6: the board after an offline reload', () => {
  it('the installed app offline before its sync session is attached: the copy from the page’s own cache (never a failed read)', async () => {
    env.mode = 'installed';
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const qc = new QueryClient();
    qc.setQueryData(['board', 'p1'], [task('1')]);
    const online = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    const got = await orFromCopy(online, (copy) => boardFromCopy(copy, 'p1', null), qc);
    expect(got?.tasks.map((t) => t.id)).toEqual(['1']);
    expect(online).not.toHaveBeenCalled();
  });

  it('every board view reads exactly the key the sync writes ([\'board\', projectId]; All projects: [\'tasks\', \'all\'])', () => {
    const qc = new QueryClient();
    qc.setQueryData(['board', 'p1'], [task('1', { dueDate: '2026-12-11T10:00:00.000Z' })]);
    qc.setQueryData(['tasks', 'all'], [task('1')]);
    // Day and month views (any day, any filters: filters work on what the query gives).
    expect(boardFromCopy(qc, 'p1', null)?.tasks).toHaveLength(1);
    expect(boardFromCopy(qc, 'p1', { month: '2026-12', clock: { timeZone: 'Asia/Muscat', today: '2026-12-11' } })?.tasks).toHaveLength(1);
    expect(allBoardFromCopy(qc, null)).toHaveLength(1);
  });

  it('a read that failed again while the installed app still shows its kept copy is not “Couldn’t load” (a tab: as today)', () => {
    env.mode = 'installed';
    expect(failedWithoutCopy(true, true)).toBe(false);
    expect(failedWithoutCopy(true, false)).toBe(true);
    expect(failedWithoutCopy(false, false)).toBe(false);
    env.mode = 'tab';
    expect(failedWithoutCopy(true, true)).toBe(true);
  });
});

describe('boardFromCopy', () => {
  it('the project’s synced tasks under its columns (as the board reads them)', () => {
    const qc = new QueryClient();
    qc.setQueryData(['board', 'p1'], [task('1'), task('2', { columnId: 'p1-done', columnCategory: 'DONE' })]);
    qc.setQueryData(['columns', 'p1'], COLUMNS);
    const board = boardFromCopy(qc, 'p1', null)!;
    expect(board.columns.map((c) => [c.name, c.tasks.map((t) => t.key)])).toEqual([
      ['To Do', ['MICO-1']],
      ['Finished', ['MICO-2']],
    ]);
    expect(board.idByKey).toEqual({ 'MICO-1': '1', 'MICO-2': '2' });
  });

  it('no columns kept: the columns come from the tasks (named by their status)', () => {
    const qc = new QueryClient();
    qc.setQueryData(['board', 'p1'], [task('1'), task('2', { columnId: 'p1-done', columnCategory: 'DONE' })]);
    const board = boardFromCopy(qc, 'p1', null)!;
    expect(board.columns.map((c) => c.name)).toEqual(['To Do', 'Done']);
  });

  it('the month view keeps the month’s tasks (and undated open ones)', () => {
    const qc = new QueryClient();
    qc.setQueryData(['board', 'p1'], [task('1', { dueDate: '2026-12-05T00:00:00.000Z' }), task('2', { dueDate: '2027-02-05T00:00:00.000Z' }), task('3')]);
    qc.setQueryData(['columns', 'p1'], COLUMNS);
    const board = boardFromCopy(qc, 'p1', { month: '2026-12', clock: { timeZone: 'UTC', today: '2026-12-11' } })!;
    expect(board.tasks!.map((t) => t.id).sort()).toEqual(['1', '3']);
  });

  it('nothing synced for the project: undefined', () => {
    expect(boardFromCopy(new QueryClient(), 'p1', null)).toBeUndefined();
  });

  it('All projects: the synced task list', () => {
    const qc = new QueryClient();
    qc.setQueryData(['tasks', 'all'], [task('1'), task('2', { projectId: 'p2' })]);
    expect(allBoardFromCopy(qc, null)!.map((t) => t.id)).toEqual(['1', '2']);
  });
});

describe('calendarFromCopy', () => {
  const cal: CalendarRange = {
    from: '2026-11-27',
    to: '2027-03-07',
    timeZone: 'UTC',
    tasks: [task('1', { dueDate: '2026-12-05T00:00:00.000Z' }), task('2', { dueDate: '2027-01-20T00:00:00.000Z' })],
    occurrences: [{ taskId: '1', seriesId: '1', date: '2026-12-12' }, { taskId: '1', seriesId: '1', date: '2027-01-12' }],
    series: [],
    checklistItems: [],
  };

  it('the visible days of the synced window', () => {
    const qc = new QueryClient();
    qc.setQueryData(['calendar'], cal);
    const range = calendarFromCopy(qc, '2026-11-29', '2027-01-02')!;
    expect(range.from).toBe('2026-11-29');
    expect(range.to).toBe('2027-01-02');
    expect(range.tasks.map((t) => t.id)).toEqual(['1']);
    expect(range.occurrences.map((o) => o.date)).toEqual(['2026-12-12']);
  });

  it('nothing synced: undefined', () => {
    expect(calendarFromCopy(new QueryClient(), '2026-11-29', '2027-01-02')).toBeUndefined();
  });

  it('meetings in the range and overdue tasks come from the synced lists', () => {
    const qc = new QueryClient();
    qc.setQueryData(['meetings', 'all'], [{ id: 'm1', startAt: '2026-12-02T09:00:00.000Z' }, { id: 'm2', startAt: '2027-02-02T09:00:00.000Z' }]);
    qc.setQueryData(['tasks', 'all'], [task('1', { dueDate: '2026-12-01T00:00:00.000Z' }), task('2', { dueDate: '2026-12-01T00:00:00.000Z', columnCategory: 'DONE' }), task('3', { dueDate: '2027-01-01T00:00:00.000Z' })]);
    expect(meetingsFromCopy<{ id: string; startAt: string }>(qc, '2026-11-29T00:00:00.000Z', '2027-01-02T00:00:00.000Z')!.map((m) => m.id)).toEqual(['m1']);
    expect(overdueFromCopy(qc, new Date('2026-12-11T08:00:00.000Z'))!.map((t) => t.id)).toEqual(['1']);
  });
});

import { afterEach, describe, it, expect } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { isStartCancelled, tasksApi } from './tasks';
import { ApiError, type ApiClient } from '../lib/api-client';

// Task dependencies (18 Dec 2026, warn only): the website asks the server to check a start; while earlier tasks
// aren't finished it shows "Earlier tasks aren't finished yet" — Start anyway sends it again (confirmed), Cancel
// puts it back quietly. A replay with nobody to ask (ask: false) sends no check at all.

const EARLY = new ApiError(409, 'EARLIER_TASKS_NOT_FINISHED', 'Earlier tasks aren’t finished yet.', {
  tasks: [{ id: 'b1', key: 'RIG-12', title: 'Pour the slab', status: 'In progress', assignees: ['Sara Khan'] }],
  hidden: 2,
});

function client(answers: Array<unknown>) {
  const sent: { method: string; path: string; headers?: Record<string, string> }[] = [];
  const answer = (method: string, path: string, opts?: { headers?: Record<string, string> }) => {
    sent.push({ method, path, headers: opts?.headers });
    const a = answers.shift();
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a ?? { data: { id: 't1', columnId: 'c2' } });
  };
  const c = {
    patch: (path: string, _b: unknown, opts?: { headers?: Record<string, string> }) => answer('PATCH', path, opts),
    put: (path: string, _b: unknown, opts?: { headers?: Record<string, string> }) => answer('PUT', path, opts),
    post: (path: string, _b: unknown, opts?: { headers?: Record<string, string> }) => answer('POST', path, opts),
  } as unknown as ApiClient;
  return { c, sent };
}

afterEach(() => cleanup());

describe('starting a task whose earlier tasks aren’t finished', () => {
  it('no warning: one request, asking', async () => {
    const { c, sent } = client([]);
    await tasksApi(c).move('t1', 'c2');
    expect(sent).toEqual([{ method: 'PATCH', path: '/tasks/t1/move', headers: { 'X-Start-Check': 'ask' } }]);
  });

  it('the warning lists the earlier tasks (the hidden ones counted); Start anyway sends it again, confirmed', async () => {
    const { c, sent } = client([EARLY]);
    const moving = tasksApi(c).move('t1', 'c2');
    await screen.findByRole('alertdialog', { name: 'Earlier tasks aren’t finished yet' });
    expect(screen.getByText('RIG-12')).toBeTruthy();
    expect(screen.getByText('Pour the slab')).toBeTruthy();
    expect(screen.getByText(/In progress · Sara Khan/)).toBeTruthy();
    expect(screen.getByTestId('earlier-hidden').textContent).toBe('2 more earlier tasks you can’t see aren’t finished either.');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start anyway' })));
    await expect(moving).resolves.toMatchObject({ id: 't1' });
    expect(sent.map((s) => s.headers)).toEqual([{ 'X-Start-Check': 'ask' }, { 'X-Start-Check': 'confirmed' }]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('Cancel: nothing sent again, and a quiet START_CANCELLED', async () => {
    const { c, sent } = client([EARLY]);
    const saving = tasksApi(c).update('t1', { columnId: 'c2' }).catch((e: unknown) => e);
    await screen.findByRole('alertdialog');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    const err = await saving;
    expect(isStartCancelled(err)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', headers: { 'X-Start-Check': 'ask' } });
  });

  it('only hidden earlier tasks: counted, nothing named', async () => {
    const { c } = client([new ApiError(409, 'EARLIER_TASKS_NOT_FINISHED', 'x', { tasks: [], hidden: 1 })]);
    const moving = tasksApi(c).move('t1', 'c2').catch(() => undefined);
    await screen.findByRole('alertdialog');
    expect(screen.queryByTestId('earlier-list')).toBeNull();
    expect(screen.getByTestId('earlier-hidden').textContent).toBe('1 earlier task you can’t see isn’t finished yet.');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    await moving;
  });

  it('a replay with nobody to ask (ask: false) sends no check; another refusal is passed on as it is', async () => {
    const { c, sent } = client([]);
    await tasksApi(c).move('t1', 'c2', undefined, { ask: false });
    expect(sent[0]!.headers).toBeUndefined();
    const conflict = new ApiError(409, 'VERSION_CONFLICT', 'changed');
    const other = client([conflict]);
    await expect(tasksApi(other.c).move('t1', 'c2')).rejects.toBe(conflict);
  });
});

// Review (18 Dec 2026): moving a task to another project into a started column is a start too — the same warning.
describe('moving a task to another project that starts it', () => {
  it('asks; Start anyway sends it again, confirmed', async () => {
    const { c, sent } = client([EARLY]);
    const moving = tasksApi(c).moveToProject('t1', { projectId: 'p2', columnId: 'c9' });
    await screen.findByRole('alertdialog', { name: 'Earlier tasks aren’t finished yet' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start anyway' })));
    await moving;
    expect(sent).toEqual([
      { method: 'POST', path: '/tasks/t1/move-to-project', headers: { 'X-Start-Check': 'ask' } },
      { method: 'POST', path: '/tasks/t1/move-to-project', headers: { 'X-Start-Check': 'confirmed' } },
    ]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});

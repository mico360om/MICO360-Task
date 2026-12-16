import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TaskNoticeToast } from '../components/TaskNoticeToast';
import { useTaskNotice } from './task-notice';
import { announceNextOccurrence, announceNextOccurrences, nextOccurrenceNotice, nextOccurrencesNotice, type NextOccurrence } from './recur-notice';
import { tasksApi } from '../api/tasks';
import { bulkApi } from '../api/bulk';
import type { ApiClient } from './api-client';

/**
 * 16 Dec 2026 (owner): a repeating task moved to Done makes its next one at once — the person who finished it is
 * told right away, in the task notice at the foot of the window (8 s, Open shows the new task in the task panel).
 */
const NEXT: NextOccurrence = { id: 'c1', key: 'OPS-18', title: 'Weekly rig check', dueDate: '2026-12-23T00:00:00.000Z', startDate: '2026-12-16T06:00:00.000Z', projectId: 'p1' };

function Where() {
  return <div data-testid="where">{useLocation().search}</div>;
}
const renderHost = () =>
  render(
    <MemoryRouter initialEntries={['/board?project=p1']}>
      <TaskNoticeToast />
      <Where />
    </MemoryRouter>,
  );

beforeEach(() => useTaskNotice.setState({ notice: null }));
afterEach(() => vi.useRealTimers());

describe('the words', () => {
  it('one: the new task’s number, title and due day; Open opens it', () => {
    expect(nextOccurrenceNotice(NEXT)).toEqual({ text: 'This task repeats, so the next one was created: OPS-18 · Weekly rig check, due 23 Dec 2026.', taskId: 'c1', key: 'OPS-18' });
    expect(nextOccurrenceNotice({ ...NEXT, dueDate: null }).text).toBe('This task repeats, so the next one was created: OPS-18 · Weekly rig check.');
  });

  it('several (a bulk Done): the count, Open opens the first; one is said as one; none says nothing', () => {
    expect(nextOccurrencesNotice([NEXT, { ...NEXT, id: 'c2', key: 'OPS-31' }, { ...NEXT, id: 'c3', key: 'OPS-40' }])).toEqual({
      text: '3 repeating tasks finished — their next ones were created.',
      taskId: 'c1',
      key: 'OPS-18',
    });
    expect(nextOccurrencesNotice([NEXT])).toEqual(nextOccurrenceNotice(NEXT));
    expect(nextOccurrencesNotice([])).toBeNull();
  });
});

describe('the notice on screen', () => {
  it('shows after the move, stays about 8 seconds, and Open shows the new task in the panel', async () => {
    renderHost();
    act(() => announceNextOccurrence(NEXT));
    expect(screen.getByRole('status')).toHaveTextContent('This task repeats, so the next one was created: OPS-18 · Weekly rig check, due 23 Dec 2026.');
    await userEvent.click(screen.getByRole('button', { name: 'Open OPS-18' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?project=p1&task=c1');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('goes away on its own after 8 seconds', () => {
    vi.useFakeTimers();
    renderHost();
    act(() => announceNextOccurrence(NEXT));
    act(() => vi.advanceTimersByTime(7900));
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('nothing made (null, or an older server without the field): no notice', () => {
    renderHost();
    act(() => {
      announceNextOccurrence(null);
      announceNextOccurrence(undefined);
      announceNextOccurrences(undefined);
      announceNextOccurrences([]);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});

/** A client answering every call with `answer`. */
function clientAnswering(answer: unknown) {
  const reply = () => Promise.resolve(answer);
  return { get: reply, post: reply, put: reply, patch: reply, del: reply } as unknown as ApiClient;
}

describe('every way a task is finished on the website says so (the API layer announces the answer’s copy)', () => {
  const task = { id: 't1', key: 'OPS-17' };

  it('a move (board drag, dashboard tick, inspection offer), an edit (task panel status, table view) and an approval', async () => {
    for (const call of [
      (c: ApiClient) => tasksApi(c).move('t1', 'done'),
      (c: ApiClient) => tasksApi(c).update('t1', { columnId: 'done' }),
      (c: ApiClient) => tasksApi(c).approve('t1'),
    ]) {
      useTaskNotice.setState({ notice: null });
      const answered = await call(clientAnswering({ data: task, nextOccurrence: NEXT }));
      expect(answered).toEqual(task); // callers still get the task, as before
      expect(useTaskNotice.getState().notice?.taskId).toBe('c1');
    }
  });

  it('no copy made (null, or the field missing): the task only, no notice', async () => {
    await tasksApi(clientAnswering({ data: task, nextOccurrence: null })).move('t1', 'done');
    await tasksApi(clientAnswering({ data: task })).move('t1', 'done');
    expect(useTaskNotice.getState().notice).toBeNull();
  });

  it('a bulk change: one notice with the count; a dry run never says it', async () => {
    const result = { action: 'status', dryRun: false, total: 2, changed: [], skipped: [], undo: null, nextOccurrences: [NEXT, { ...NEXT, id: 'c2', key: 'OPS-31' }] };
    await bulkApi(clientAnswering({ data: result })).run(['t1', 't2'], { type: 'status', status: 'DONE' });
    expect(useTaskNotice.getState().notice?.text).toBe('2 repeating tasks finished — their next ones were created.');
    useTaskNotice.setState({ notice: null });
    await bulkApi(clientAnswering({ data: { ...result, dryRun: true, nextOccurrences: [] } })).run(['t1'], { type: 'status', status: 'DONE' }, { dryRun: true });
    expect(useTaskNotice.getState().notice).toBeNull();
  });
});

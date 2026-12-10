import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDuplicateMeeting } from './meeting-actions';

// 1.25.3 (owner, 2 Dec): Duplicate copies everything. Owner "Give Option": when the meeting's notes or action items
// became tasks, the person duplicating chooses what happens to them; otherwise nothing is asked.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let linkedTasks = 0;
let posted: { url: string; body: unknown }[];
let copyReply: Record<string, unknown>;
beforeEach(() => {
  posted = [];
  linkedTasks = 0;
  copyReply = { id: 'm9', title: 'Copy of Weekly sync' };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET') return json({ data: { linkedTasks } });
    posted.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return json({ data: copyReply }, 201);
  }));
});
afterEach(() => vi.restoreAllMocks());

function Harness({ onCopied, onError }: { onCopied: (id: string, note?: string) => void; onError: (t: string) => void }) {
  const dup = useDuplicateMeeting((copy, note) => onCopied(copy.id, note), onError);
  return (
    <>
      <button type="button" onClick={() => dup.mutate('m2')}>Duplicate</button>
      {dup.dialog}
    </>
  );
}

function setup(qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  const onCopied = vi.fn();
  const onError = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <Harness onCopied={onCopied} onError={onError} />
    </QueryClientProvider>,
  );
  return { onCopied, onError };
}

describe('Duplicate meeting', () => {
  it('no tasks in the meeting: copies straight away, asking nothing', async () => {
    const { onCopied } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith('m9', undefined));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(posted).toEqual([{ url: expect.stringMatching(/\/meetings\/m2\/duplicate$/), body: { tasks: 'none' } }]);
  });

  it('tasks in the meeting: asks, "Copy without the task" chosen first', async () => {
    linkedTasks = 2;
    const { onCopied } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    const dialog = await screen.findByRole('alertdialog', { name: /duplicate this meeting/i });
    expect(dialog).toHaveTextContent(/2 of its notes or action items became tasks/i);
    expect(screen.getByRole('radio', { name: /copy without the task/i })).toBeChecked();
    expect(posted).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate meeting' }));
    await waitFor(() => expect(onCopied).toHaveBeenCalled());
    expect(posted[0]!.body).toEqual({ tasks: 'none' });
  });

  it.each([
    [/link to the same tasks/i, 'link'],
    [/create new tasks/i, 'new'],
  ])('choosing %s sends "%s"', async (label, tasks) => {
    linkedTasks = 1;
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await userEvent.click(await screen.findByRole('radio', { name: label }));
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate meeting' }));
    await waitFor(() => expect(posted[0]?.body).toEqual({ tasks }));
  });

  it('keeping it as it is copies nothing', async () => {
    linkedTasks = 1;
    const { onCopied } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(posted).toEqual([]);
    expect(onCopied).not.toHaveBeenCalled();
  });

  it('says so when some new tasks could not be made (the copy is still made)', async () => {
    linkedTasks = 2;
    copyReply = { id: 'm9', title: 'Copy', tasksMade: 1, tasksNotMade: 1 };
    const { onCopied } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await userEvent.click(await screen.findByRole('radio', { name: /create new tasks/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate meeting' }));
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith('m9', expect.stringMatching(/1 new task couldn’t be made/i)));
  });

  // 1.34.1 (review 7 Dec 2026, row 67 item 9).
  it('1.34.1: “Create new tasks” refreshes the task views (My Tasks, boards, calendar…) — the new tasks show at once', async () => {
    linkedTasks = 1;
    copyReply = { id: 'm9', title: 'Copy', tasksMade: 1, tasksNotMade: 0 };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const { onCopied } = setup(qc);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await userEvent.click(await screen.findByRole('radio', { name: /create new tasks/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate meeting' }));
    await waitFor(() => expect(onCopied).toHaveBeenCalled());
    const refreshed = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    for (const root of ['my-tasks', 'board', 'calendar-tasks', 'task']) expect(refreshed).toContain(JSON.stringify([root]));
  });

  it('1.34.1: “Copy without the task” leaves the task views alone', async () => {
    linkedTasks = 1;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const { onCopied } = setup(qc);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate meeting' }));
    await waitFor(() => expect(onCopied).toHaveBeenCalled());
    expect(spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))).not.toContain(JSON.stringify(['my-tasks']));
  });
});

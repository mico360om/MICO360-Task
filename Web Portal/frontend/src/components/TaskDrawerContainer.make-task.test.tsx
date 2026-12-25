import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskDrawerContainer } from './TaskDrawerContainer';
import { useAuthStore } from '../stores/auth-store';
import { useTaskNotice } from '../lib/task-notice';

// Comment to task (25 Dec 2026): "Make a task" under a comment opens the New task form filled in from it; saving
// sends the comment's id, and the comment then shows the new task's number.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const person = (id: string, firstName: string, username: string) => ({ id, firstName, lastName: 'Test', username, email: '', avatarUrl: null });
const column = (projectId: string) => ({ id: `${projectId}-todo`, projectId, name: 'To do', category: 'TODO', position: 0, enabled: true });
const TASK = {
  id: 't1', key: 'ACME-1', title: 'Service the pump', description: null, projectId: 'p1', columnId: 'p1-todo', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0,
  completedAt: null, createdAt: '', updatedAt: '',
};

let posted: Record<string, unknown>[];
let made: { id: string; key: string }[];
let projectStatus: string;
let taskMore: Record<string, unknown>;
let createAnswers: (() => Response | Promise<Response>)[];

beforeEach(() => {
  localStorage.clear();
  posted = [];
  made = [];
  projectStatus = 'ACTIVE';
  taskMore = {};
  createAnswers = [];
  useTaskNotice.setState({ notice: null });
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      if (/\/tasks$/.test(u) && method === 'POST') {
        posted.push(JSON.parse(String(init!.body)));
        const answer = createAnswers.shift();
        if (answer) return answer();
        made = [{ id: 't7', key: 'ACME-7' }];
        return json({ data: { ...TASK, id: 't7', key: 'ACME-7' } }, 201);
      }
      if (u.endsWith('/projects'))
        return json({
          data: [
            { id: 'p1', code: 'ACME', name: 'Acme plant', status: projectStatus, color: '#1E5A8B', icon: null, ownerId: null },
            { id: 'p2', code: 'CON', name: 'Contoso office', status: 'ACTIVE', color: '#0F766E', icon: null, ownerId: null },
          ],
        });
      const cols = /\/projects\/(p\d)\/columns/.exec(u);
      if (cols) return json({ data: [column(cols[1]!)] });
      if (/\/projects\/p1\/members/.test(u)) return json({ data: [person('u1', 'Ada', 'ada'), person('u2', 'Sara', 'sara')] });
      if (/\/projects\/p2\/members/.test(u)) return json({ data: [person('u1', 'Ada', 'ada')] });
      // The administrator can be mentioned, but isn't on the project's team.
      if (u.endsWith('/tasks/t1/mentionable')) return json({ data: [person('u2', 'Sara', 'sara'), person('u3', 'Admin', 'admin')] });
      if (u.endsWith('/tasks/t1/comments'))
        return json({ data: [{ id: 'c1', taskId: 't1', userId: 'u2', body: '@sara @admin check the valves\nand tell @admin', parentId: null, createdAt: '2026-12-25T08:00:00Z', ...(made.length ? { tasks: made } : {}) }] });
      if (u.includes('/checklist')) return json({ data: { items: [], lists: [], progress: 0 } });
      if (u.includes('/dependencies')) return json({ data: { blockedBy: [], blocks: [] } });
      if (u.endsWith('/watch')) return json({ data: { watching: false } });
      if (u.endsWith('/tasks/move-targets')) return json({ data: { managesAll: false, managedProjectIds: [], projects: [] } });
      if (u.endsWith('/tasks/t1')) return json({ data: { ...TASK, ...taskMore } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaskDrawerContainer taskId="t1" onClose={() => {}} />
    </QueryClientProvider>,
  );
async function openForm() {
  open();
  await userEvent.click(await screen.findByRole('button', { name: /^Make a task from comment/ }));
  const form = await screen.findByRole('dialog', { name: 'New task' });
  await waitFor(() => expect(within(form).getByRole('button', { name: /^Create task/ })).toBeEnabled());
  return form;
}
const create = (form: HTMLElement) => userEvent.click(within(form).getByRole('button', { name: /^Create task/ }));

describe('Make a task from a comment', () => {
  it('the form starts from the comment; saving links it, and the comment shows the new task', async () => {
    const form = await openForm();
    expect(within(form).getByLabelText(/^task title/i)).toHaveValue('Check the valves');
    expect(within(form).getByLabelText(/^description/i)).toHaveValue('Sara Test, Admin Test check the valves\nand tell Admin Test');
    expect(within(form).getByText('From a comment on ACME-1')).toBeInTheDocument();
    expect(posted).toEqual([]);
    await waitFor(() => expect(within(form).getAllByText('Acme plant').length).toBeGreaterThan(0));
    await create(form);
    await waitFor(() => expect(posted).toHaveLength(1));
    // Sara is on the team; the administrator isn't, so isn't picked.
    expect(posted[0]).toMatchObject({ title: 'Check the valves', projectId: 'p1', columnId: 'p1-todo', assigneeIds: ['u2'], sourceCommentId: 'c1' });
    expect(await screen.findByRole('link', { name: 'Open ACME-7, a task made from this comment' })).toBeInTheDocument();
    expect(useTaskNotice.getState().notice).toMatchObject({ text: 'Task ACME-7 created' });
    expect(screen.getByRole('button', { name: /^Make a task from comment/ })).toBeInTheDocument();
  });

  it('cancelling an unchanged form just closes it: nothing is made', async () => {
    const form = await openForm();
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
    expect(posted).toEqual([]);
  });

  it('another project: says the link won’t be kept, and doesn’t send it; back again, it does', async () => {
    const form = await openForm();
    const choose = async (name: string) => {
      await userEvent.click(within(form).getByRole('button', { name: 'Project' }));
      await userEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
    };
    await choose('Contoso office');
    expect(within(form).getByText('The comment is on ACME-1, in another project, so the new task won’t be linked to it.')).toBeInTheDocument();
    // Sara isn’t on that project: taken off, as after any project change.
    expect(await within(form).findByText(/isn’t on Contoso office/)).toBeInTheDocument();
    await choose('Acme plant');
    expect(within(form).getByText('From a comment on ACME-1')).toBeInTheDocument();
    await choose('Contoso office');
    await create(form);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ projectId: 'p2', columnId: 'p2-todo' });
    expect(posted[0]).not.toHaveProperty('sourceCommentId');
  });

  it('the comment deleted meanwhile: says so, and the next save makes the task without the link', async () => {
    createAnswers = [() => json({ error: { code: 'SOURCE_COMMENT', message: 'The comment was deleted, or you can’t open it any more.' } }, 400)];
    const form = await openForm();
    await create(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('The comment was deleted, or you can’t open it any more. Save again to create the task without the link to it.');
    await create(form);
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).not.toHaveProperty('sourceCommentId');
  });

  it('no connection: the form stays with its words', async () => {
    createAnswers = [() => Promise.reject(new TypeError('Failed to fetch'))];
    const form = await openForm();
    await create(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Making a task from a comment needs the connection.');
    expect(within(form).getByLabelText(/^task title/i)).toHaveValue('Check the valves');
  });

  it.each([
    ['an archived project', () => { projectStatus = 'ARCHIVED'; }],
    ['a completed project', () => { projectStatus = 'COMPLETED'; }],
    ['an archived task', () => { taskMore = { archivedAt: '2026-12-24T08:00:00Z' }; }],
  ])('%s: no Make a task', async (_name, setUp) => {
    setUp();
    open();
    await screen.findByText(/check the valves/);
    await waitFor(() => expect(screen.getAllByText('Acme plant').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: /^Make a task/ })).toBeNull();
  });
});

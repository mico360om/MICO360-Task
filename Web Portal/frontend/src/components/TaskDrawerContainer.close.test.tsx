import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskDrawerContainer } from './TaskDrawerContainer';
import { useAuthStore } from '../stores/auth-store';

vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }) }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TASK = { id: 't1', key: 'MICO-1', title: 'Prepare report', description: 'Do it', projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 40, completedAt: null, createdAt: '', updatedAt: '' };
let failComments = false;

beforeEach(() => {
  failComments = false;
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/comments') && init?.method === 'POST') return failComments ? json({ error: { code: 'X', message: 'Server down.' } }, 500) : json({ data: { id: 'c9' } });
      if (u.includes('/members')) return json({ data: [] });
      if (u.includes('/checklist')) return json({ data: { items: [], progress: 0 } });
      if (u.includes('/comments') || u.includes('/attachments') || u.includes('/assignees') || u.endsWith('/users') || u.includes('/activity')) return json({ data: [] });
      if (u.includes('/dependencies')) return json({ data: { blockedBy: [], blocks: [] } });
      if (u.endsWith('/columns')) return json({ data: [] });
      if (u.includes('/tasks?')) return json({ data: [TASK] });
      return json({ data: TASK });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

function open(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <TaskDrawerContainer taskId="t1" onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}
const dim = () => document.querySelector('.bg-scrim') as HTMLElement;

describe('1.34.1 (review 7 Dec 2026, row 7): closing the task panel never throws away typed text silently', () => {
  it('Escape with a half-typed comment asks first; Keep editing keeps it, Discard closes', async () => {
    const onClose = open();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Add a comment' }), 'Half a thought');
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('alertdialog', { name: 'Discard your changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveValue('Half a thought');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the dim area asks too; with nothing typed every way closes at once', async () => {
    const onClose = open();
    const box = await screen.findByRole('textbox', { name: 'Add a comment' });
    await userEvent.type(box, 'x');
    fireEvent.mouseDown(dim());
    fireEvent.click(dim());
    expect(await screen.findByRole('alertdialog', { name: 'Discard your changes?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await userEvent.clear(box);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a press that started inside the panel and was let go over the dim area (selecting text) does not close it', async () => {
    const onClose = open();
    await screen.findByRole('textbox', { name: 'Add a comment' });
    fireEvent.mouseDown(screen.getByText('Prepare report'));
    fireEvent.click(dim());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dim());
    fireEvent.click(dim());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a comment marked “Not sent” asks before the panel closes', async () => {
    failComments = true;
    const onClose = open();
    const box = await screen.findByRole('textbox', { name: 'Add a comment' });
    await userEvent.type(box, 'Important note');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(screen.getByText(/Not sent/)).toBeInTheDocument());
    expect(box).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('alertdialog', { name: 'Discard your changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskBookmarkButton, useTaskBookmarks } from './TaskBookmarks';
import { useAuthStore } from '../../stores/auth-store';

// 1.25.0 Bookmarks in the task panel: the header button (with "Add a note" after bookmarking) and the comment
// toggles, all lit by one request per opened task.
type Call = { method: string; url: string; body?: unknown };
let calls: Call[];
let ids: { task: string | null; comments: Record<string, string> };
let failNext = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (over: Record<string, unknown> = {}) => ({
  id: 'b-new',
  kind: 'task',
  note: null,
  createdAt: '2026-11-29T08:00:00.000Z',
  task: { id: 't1', key: 'NET-16', title: 'x', dueDate: null, done: false, project: { id: 'p1', name: 'HQ', code: 'NET', icon: null } },
  ...over,
});

beforeEach(() => {
  calls = [];
  ids = { task: null, comments: {} };
  failNext = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (failNext && method !== 'GET') {
        failNext = false;
        return json({ error: { code: 'VALIDATION', message: 'Could not save the bookmark.' } }, 400);
      }
      if (method === 'GET' && url.includes('/bookmarks/ids')) return json({ data: ids });
      if (method === 'POST') return json({ data: row() }, 201);
      if (method === 'PATCH') return json({ data: row({ note: (calls.at(-1)!.body as { note: string }).note }) });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return json({ data: null });
    }),
  );
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => vi.unstubAllGlobals());

function Harness({ taskId = 't1' }: { taskId?: string }) {
  const bm = useTaskBookmarks(taskId);
  return (
    <>
      <TaskBookmarkButton bm={bm} />
      <button type="button" onClick={() => bm.toggleComment('c1')}>
        toggle c1
      </button>
      <output data-testid="c1">{bm.isCommentBookmarked('c1') ? 'yes' : 'no'}</output>
    </>
  );
}
const renderIt = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
const gets = () => calls.filter((c) => c.method === 'GET');

describe('task panel bookmarks (1.25.0)', () => {
  it('asks once for the task bookmarks', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Bookmark this task' });
    await waitFor(() => expect(gets()).toHaveLength(1));
    expect(gets()[0]!.url).toContain('/bookmarks/ids?taskId=t1');
  });

  it('bookmarks the task, then offers a note that is saved', async () => {
    renderIt();
    const btn = await screen.findByRole('button', { name: 'Bookmark this task' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(btn);
    expect(await screen.findByRole('button', { name: 'Remove bookmark' })).toHaveAttribute('aria-pressed', 'true');
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ taskId: 't1' });
    const note = await screen.findByRole('textbox', { name: 'Note (only you see it)' });
    expect(note).toHaveAttribute('maxLength', '300');
    await userEvent.type(note, 'ask Bilal');
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: expect.stringContaining('/bookmarks/b-new'), body: { note: 'ask Bilal' } }));
  });

  it('removes a bookmark', async () => {
    ids = { task: 'b9', comments: {} };
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove bookmark' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')!.url).toContain('/bookmarks/b9'));
    expect(await screen.findByRole('button', { name: 'Bookmark this task' })).toBeInTheDocument();
  });

  it('puts the button back and says why when saving fails', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Bookmark this task' });
    failNext = true;
    await userEvent.click(screen.getByRole('button', { name: 'Bookmark this task' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the bookmark.');
    expect(screen.getByRole('button', { name: 'Bookmark this task' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('1.25.2: Escape in the note closes only the note (not the task panel), and the button gets the focus back', async () => {
    const panelKeys = vi.fn();
    document.addEventListener('keydown', panelKeys);
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Bookmark this task' }));
    const note = await screen.findByRole('textbox', { name: 'Note (only you see it)' });
    await userEvent.type(note, '{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Note (only you see it)' })).toBeNull();
    expect(panelKeys).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    expect(screen.getByRole('button', { name: 'Remove bookmark' })).toHaveFocus();
    document.removeEventListener('keydown', panelKeys);
  });

  it('1.25.2: Not now gives the focus back to the button', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Bookmark this task' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('button', { name: 'Remove bookmark' })).toHaveFocus();
  });

  it('1.25.2: a second bookmark while the first is still saving is saved too', async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => (release = r));
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (i: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST' && String(init?.body).includes('"commentId":"c1"')) await slow;
      return base(input, init);
    });
    renderIt();
    await screen.findByRole('button', { name: 'Bookmark this task' });
    await userEvent.click(screen.getByRole('button', { name: 'toggle c1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bookmark this task' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toContainEqual({ taskId: 't1' }));
    release();
    await waitFor(() => expect(screen.getByTestId('c1')).toHaveTextContent('yes'));
  });

  it('an answer of another shape counts as no bookmarks (no crash)', async () => {
    ids = [] as unknown as typeof ids;
    renderIt();
    expect(await screen.findByRole('button', { name: 'Bookmark this task' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('c1')).toHaveTextContent('no');
  });

  it('toggles a comment bookmark', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Bookmark this task' });
    await userEvent.click(screen.getByRole('button', { name: 'toggle c1' }));
    await waitFor(() => expect(screen.getByTestId('c1')).toHaveTextContent('yes'));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ commentId: 'c1' });
  });
});

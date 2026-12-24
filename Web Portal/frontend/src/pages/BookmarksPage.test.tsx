import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { BookmarksPage } from './BookmarksPage';
import { useAuthStore } from '../stores/auth-store';

// 1.25.0 Bookmarks page: search, type / status / project filters, sort, open, note, remove with Undo, states.
type Call = { method: string; url: string; body?: unknown };
let calls: Call[];
let page: { items: unknown[]; nextCursor: string | null; otherCompanies: number };
let listStatus = 200;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const taskRow = {
  id: 'b1',
  kind: 'task',
  note: 'ask Bilal on Sunday',
  createdAt: '2026-11-29T08:00:00.000Z',
  task: { id: 't1', key: 'NET-16', title: 'Send the as-built diagram', dueDate: '2026-11-30T00:00:00.000Z', done: false, project: { id: 'p1', name: 'HQ Network Upgrade', code: 'NET', icon: null } },
};
const commentRow = {
  id: 'b2',
  kind: 'comment',
  note: null,
  createdAt: '2026-11-28T08:00:00.000Z',
  task: { id: 't2', key: 'NET-11', title: 'Core switch', dueDate: null, done: true, project: { id: 'p1', name: 'HQ Network Upgrade', code: 'NET', icon: null } },
  comment: { id: 'c9', snippet: 'Client approved option B, go ahead', authorName: 'Bilal Khan', createdAt: '2026-11-24T09:00:00.000Z' },
};

beforeEach(() => {
  calls = [];
  listStatus = 200;
  page = { items: [taskRow, commentRow], nextCursor: null, otherCompanies: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === 'GET' && url.includes('/projects')) return json({ data: [{ id: 'p1', code: 'NET', name: 'HQ Network Upgrade' }, { id: 'p2', code: 'CCT', name: 'Duqm Site CCTV' }] });
      if (method === 'GET' && url.includes('/bookmarks')) return listStatus === 200 ? json({ data: page }) : json({ error: { code: 'X', message: 'down' } }, listStatus);
      if (method === 'PATCH') return json({ data: { ...taskRow, note: (calls.at(-1)!.body as { note: string | null }).note } });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      if (method === 'POST') return json({ data: taskRow }, 201);
      return json({ data: null });
    }),
  );
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => vi.unstubAllGlobals());

function Where() {
  const { search } = useLocation();
  return <output data-testid="where">{search}</output>;
}
function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/bookmarks']}>
        <Routes>
          <Route
            path="/bookmarks"
            element={
              <>
                <BookmarksPage />
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const lastList = () => new URL(calls.filter((c) => c.method === 'GET' && c.url.includes('/bookmarks')).at(-1)!.url, 'http://x');

describe('BookmarksPage (1.25.0)', () => {
  it('1.25.1 (owner): uses the full width of the page, like the other pages', async () => {
    renderPage();
    const root = screen.getByRole('heading', { name: 'Bookmarks' }).closest('[data-bookmarks-page]')!;
    expect(root).not.toBeNull();
    expect(root.className).not.toMatch(/max-w-/);
    expect(root.className).toMatch(/w-full/);
  });

  it('shows the header, the search box (/ focuses it) and both kinds of rows', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Bookmarks' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search bookmarks' })).toHaveAttribute('data-page-search');
    const task = await screen.findByRole('article', { name: 'NET-16 Send the as-built diagram' });
    expect(task).toHaveTextContent('HQ Network Upgrade');
    expect(task).toHaveTextContent('ask Bilal on Sunday');
    expect(task).toHaveTextContent('Open');
    const comment = screen.getByRole('article', { name: 'Comment by Bilal Khan on NET-11' });
    expect(comment).toHaveTextContent('Client approved option B, go ahead');
    expect(comment).toHaveTextContent('Done');
  });

  it('the gap between a task number and its title is on a box of the page’s own direction (Arabic, 24 Dec 2026)', async () => {
    renderPage();
    await screen.findAllByRole('article');
    const chips = [...document.querySelectorAll('article [dir="ltr"]')];
    expect(chips.length).toBeGreaterThan(0);
    // The chip is always left to right: a margin of its own would fall on the wrong side in Arabic.
    for (const chip of chips) expect(chip.className).not.toMatch(/(^| )m[se]-/);
    expect(chips.some((chip) => chip.parentElement!.classList.contains('me-2'))).toBe(true);
  });

  it('searches as you type', async () => {
    renderPage();
    await screen.findByRole('article', { name: /NET-16/ });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search bookmarks' }), 'pump');
    await waitFor(() => expect(lastList().searchParams.get('q')).toBe('pump'));
  });

  it('filters by type, status and project, and sorts', async () => {
    renderPage();
    await screen.findByRole('article', { name: /NET-16/ });
    await userEvent.click(screen.getByRole('radio', { name: 'Comments' }));
    await waitFor(() => expect(lastList().searchParams.get('type')).toBe('comment'));
    await userEvent.click(screen.getByRole('radio', { name: 'Done' }));
    await waitFor(() => expect(lastList().searchParams.get('status')).toBe('done'));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Project' }), 'p2');
    await waitFor(() => expect(lastList().searchParams.get('projectId')).toBe('p2'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'due');
    await waitFor(() => expect(lastList().searchParams.get('sort')).toBe('due'));
    await userEvent.click(screen.getByRole('radio', { name: 'All types' }));
    await waitFor(() => expect(lastList().searchParams.get('type')).toBeNull());
  });

  it('opens a task row at its task, and a comment row at its comment', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('link', { name: 'NET-16 Send the as-built diagram' }));
    expect(screen.getByTestId('where').textContent).toContain('task=t1');
    await userEvent.click(screen.getByRole('link', { name: 'Comment by Bilal Khan on NET-11' }));
    const where = screen.getByTestId('where').textContent!;
    expect(where).toContain('task=t2');
    expect(where).toContain('comment=c9');
  });

  it('adds, edits and clears a note', async () => {
    renderPage();
    const comment = await screen.findByRole('article', { name: /Comment by Bilal Khan/ });
    await userEvent.click(within(comment).getByRole('button', { name: 'Add note' }));
    const box = within(comment).getByRole('textbox', { name: 'Note (only you see it)' });
    expect(box).toHaveAttribute('maxLength', '300');
    await userEvent.type(box, 'decision');
    await userEvent.click(within(comment).getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: expect.stringContaining('/bookmarks/b2'), body: { note: 'decision' } }));
    const task = screen.getByRole('article', { name: /NET-16/ });
    await userEvent.click(within(task).getByRole('button', { name: 'Edit note' }));
    await userEvent.clear(within(task).getByRole('textbox', { name: 'Note (only you see it)' }));
    await userEvent.click(within(task).getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)).toMatchObject({ url: expect.stringContaining('/bookmarks/b1'), body: { note: null } }));
  });

  it('removes a bookmark, and Undo puts it back with its note', async () => {
    renderPage();
    const task = await screen.findByRole('article', { name: /NET-16/ });
    await userEvent.click(within(task).getByRole('button', { name: 'Remove bookmark' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')!.url).toContain('/bookmarks/b1'));
    expect(screen.queryByRole('article', { name: /NET-16/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ taskId: 't1', note: 'ask Bilal on Sunday' }));
  });

  it('1.25.2: after a Remove the list is read again, so Load more stays in step', async () => {
    renderPage();
    const task = await screen.findByRole('article', { name: /NET-16/ });
    const listReads = () => calls.filter((c) => c.method === 'GET' && c.url.includes('/bookmarks?') || (c.method === 'GET' && /\/bookmarks$/.test(c.url))).length;
    const before = listReads();
    await userEvent.click(within(task).getByRole('button', { name: 'Remove bookmark' }));
    await waitFor(() => expect(listReads()).toBeGreaterThan(before));
  });

  it('1.25.2: a comment’s date is its day in the company’s time zone (Oman), not UTC', async () => {
    page = { items: [{ ...commentRow, comment: { ...commentRow.comment, createdAt: '2026-11-24T21:30:00.000Z' } }], nextCursor: null, otherCompanies: 0 };
    renderPage();
    const row = await screen.findByRole('article', { name: /Comment by Bilal Khan/ });
    // 21:30 UTC on 24 Nov is 01:30 on 25 Nov in Muscat.
    expect(row).toHaveTextContent(/25 Nov/);
    expect(row).not.toHaveTextContent(/24 Nov/);
  });

  it('says how to bookmark when there are none, and when nothing matches', async () => {
    page = { items: [], nextCursor: null, otherCompanies: 0 };
    renderPage();
    expect(await screen.findByText('No bookmarks yet')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search bookmarks' }), 'zz');
    expect(await screen.findByText('No bookmarks match')).toBeInTheDocument();
  });

  it('says how many are in other companies', async () => {
    page = { items: [taskRow], nextCursor: null, otherCompanies: 2 };
    renderPage();
    expect(await screen.findByText('2 more in other companies')).toBeInTheDocument();
  });

  it('loads more with the cursor', async () => {
    page = { items: [taskRow], nextCursor: '50', otherCompanies: 0 };
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(lastList().searchParams.get('cursor')).toBe('50'));
  });

  it('shows a problem with Retry', async () => {
    listStatus = 500;
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your bookmarks');
    listStatus = 200;
    await userEvent.click(screen.getByRole('button', { name: /Retry|Try again/ }));
    expect(await screen.findByRole('article', { name: /NET-16/ })).toBeInTheDocument();
  });
});

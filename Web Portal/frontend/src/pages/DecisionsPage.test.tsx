import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DecisionsPage } from './DecisionsPage';
import { useAuthStore } from '../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, body: `Decision ${id}`, bodyFormat: 'PLAIN', decidedBy: [], writtenBy: { id: 'u1', name: 'Wendy Writer' },
  meeting: { id: 'm1', title: 'Contoso weekly', startAt: '2026-12-01T06:00:00.000Z', status: 'COMPLETED' },
  project: { id: 'p1', name: 'Contoso tower', code: 'CON', color: null, icon: null, imageUrl: null }, ...over,
});
let lists: URLSearchParams[];
let pages: Record<string, unknown>;
let status = 200;

beforeEach(() => {
  lists = [];
  status = 200;
  pages = {
    '': { items: [row('a', { bodyFormat: 'RICH', body: '<p><strong>Pour</strong> on Monday</p>', decidedBy: [{ userId: null, attendeeId: 'g', name: 'Gail Fabrikam' }] }), row('b', { project: null })], nextCursor: 'c2', total: 3 },
    c2: { items: [row('c')], nextCursor: null, total: null },
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x');
    if (url.pathname.endsWith('/projects')) return json({ data: [{ id: 'p1', code: 'CON', name: 'Contoso tower' }] });
    if (url.pathname.endsWith('/decisions/people')) return json({ data: [{ key: 'g:Gail Fabrikam', name: 'Gail Fabrikam', guest: true }] });
    if (url.pathname.endsWith('/decisions')) {
      lists.push(url.searchParams);
      return status === 200 ? json({ data: pages[url.searchParams.get('cursor') ?? ''] }) : json({ error: { code: 'X', message: 'down' } }, status);
    }
    return json({ data: null });
  }));
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

const Where = () => <output data-testid="where">{useLocation().search}</output>;
function renderPage(at = '/decisions') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}>
        <DecisionsPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DecisionsPage', () => {
  it('shows each decision with its meeting, day and who decided (or wrote) it; more on request', async () => {
    renderPage();
    const first = (await screen.findByText('Pour')).closest('li')!;
    expect(first).toHaveTextContent('Decided by Gail Fabrikam');
    expect(within(first).getByRole('link', { name: 'Contoso weekly' })).toHaveAttribute('href', '/meetings/m1#note-a');
    expect(first).toHaveTextContent('Contoso tower');
    expect(first).toHaveTextContent('2026');
    expect(screen.getByText('Decision b').closest('li')).toHaveTextContent('Written by Wendy Writer');
    expect(screen.getByText('3 decisions')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Decision c')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('starts from the address (a project’s Meetings tab), and keeps every filter there', async () => {
    renderPage('/decisions?project=p1');
    await screen.findByText('Pour');
    expect(lists[0]!.get('projectId')).toBe('p1');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search decisions' }), 'slab wall');
    await waitFor(() => expect(lists.at(-1)!.get('q')).toBe('slab wall'));
    fireEvent.change(screen.getByLabelText('Meeting from'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(lists.at(-1)!.get('from')).toBe('2026-12-01'));
    await userEvent.click(screen.getByRole('button', { name: /Decided or written by/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Gail Fabrikam/ }));
    await waitFor(() => expect(lists.at(-1)!.get('person')).toBe('g:Gail Fabrikam'));
    const at = new URLSearchParams(screen.getByTestId('where').textContent!);
    expect(Object.fromEntries(at)).toEqual({ project: 'p1', q: 'slab wall', from: '2026-12-01', person: 'g:Gail Fabrikam' });
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByTestId('where')).toBeEmptyDOMElement());
    expect(screen.getByRole('searchbox', { name: 'Search decisions' })).toHaveValue('');
  });

  it('says when nothing matches, when there is nothing yet, and when it couldn’t load', async () => {
    pages[''] = { items: [], nextCursor: null, total: 0 };
    renderPage('/decisions?q=zzz');
    expect(await screen.findByText('No decisions match')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No decisions yet')).toBeInTheDocument();
  });

  it('offers Retry when the list couldn’t load', async () => {
    status = 500;
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 5000 });
    status = 200;
    await userEvent.click(retry);
    expect(await screen.findByText('Pour')).toBeInTheDocument();
  });
});

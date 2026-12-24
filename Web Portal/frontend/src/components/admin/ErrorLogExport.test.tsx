import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ErrorLogPage } from '../../pages/ErrorLogPage';

/** Error Log → Export (24 Dec 2026), on the page itself: what each choice asks for, and the file that is saved. */
let asked: URLSearchParams[];
let answer: () => Response;
let savedAs: string[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  asked = [];
  savedAs = [];
  answer = () => new Response('# Error Log', { headers: { 'content-type': 'text/markdown', 'content-disposition': 'attachment; filename="error-log-2026-12-24.md"' } });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    savedAs.push(this.download);
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = new URL(String(url), 'http://x');
    if (u.pathname.endsWith('/error-log/export')) {
      asked.push(u.searchParams);
      return answer();
    }
    if (u.pathname.endsWith('/error-log')) return json({ data: { groups: [], counts: { errors: 0, blocked: 0, slow: 0, server: 0 }, nextBefore: null } });
    return json({ data: null });
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ErrorLogPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const choose = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name: 'Export' }));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
};

describe('Error Log → Export', () => {
  it('all errors: 30 days, fixed or not, whatever the page shows; saved under the server’s name', async () => {
    show();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search the error log' }), 'slab');
    await choose('All errors, 30 days (.md)');
    await waitFor(() => expect(savedAs).toEqual(['error-log-2026-12-24.md']));
    expect(Object.fromEntries(asked[0]!)).toEqual({ format: 'md', kind: 'all', range: '30d', status: 'all' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('only what is shown: the page’s own filters', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: /^Server/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the error log' }), 'slab');
    await new Promise((r) => setTimeout(r, 600));
    await choose('Only what is shown now (.pdf)');
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(Object.fromEntries(asked[0]!)).toEqual({ format: 'pdf', kind: 'server', range: '7d', status: 'open', q: 'slab' });
  });
  it('a failure is said, and nothing is saved', async () => {
    answer = () => json({ error: { code: 'X', message: 'boom' } }, 500);
    show();
    await choose('All errors, 30 days (.pdf)');
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t make the file. Please try again.');
    expect(savedAs).toEqual([]);
  });
});

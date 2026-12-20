import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DepartmentSearchHits } from './DepartmentSearchHits';

// Department Management (design: people are searchable by their department): the Search page's Departments box lists
// each found department's people (the ones the server says the viewer knows); each opens their card. Demo names only.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
afterEach(() => vi.unstubAllGlobals());

function renderHits(hits: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/departments/search')) return json({ data: hits });
    if (u.includes('/card')) return json({ data: { id: 'u-amal', name: 'Amal Haddad', jobTitle: 'Site Engineer', avatarUrl: null, department: { id: 'eng', name: 'Engineering', active: true, companyId: null }, companies: [] } });
    return json({ data: [] });
  }));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DepartmentSearchHits words="engineering" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DepartmentSearchHits: people by their department', () => {
  it('lists a found department’s people, says how many more its page has, and opens a person’s card', async () => {
    renderHits([{ id: 'eng', name: 'Engineering', active: true, companyId: null, code: 'ENG', companyName: null, people: [{ id: 'u-amal', name: 'Amal Haddad', jobTitle: 'Site Engineer', avatarUrl: null }], peopleCount: 14 }]);
    const people = await screen.findByRole('list', { name: 'People in Engineering' });
    const amal = within(people).getByRole('button', { name: /Amal Haddad/ });
    expect(amal).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: '13 more on the department’s page' })).toHaveAttribute('href', '/departments/eng');
    await userEvent.click(amal);
    expect(amal).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('region', { name: 'About Amal Haddad' })).toBeInTheDocument();
  });

  it('an older server (no people) shows the departments as before', async () => {
    renderHits([{ id: 'eng', name: 'Engineering', active: true, companyId: null, code: null, companyName: null }]);
    expect(await screen.findByRole('link', { name: /Engineering/ })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /People in/ })).toBeNull();
  });
});

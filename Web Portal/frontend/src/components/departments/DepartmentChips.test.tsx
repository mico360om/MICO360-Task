import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import { DepartmentChips } from './DepartmentChips';
import { ProjectDepartmentsEditor } from './ProjectDepartmentsEditor';
import type { ApiProject } from '../../api/projects';

// Department Management (design: "keep it, and flag it"): a project's department of a company the project is no
// longer in shows "Doesn’t fit this company" — on its chips and in its Edit form. Demo names only.
const chips = [
  { id: 'eng', name: 'Engineering', active: true, companyId: null },
  { id: 'c-site', name: 'Site Works', active: true, companyId: 'co-c' },
  { id: 'f-qa', name: 'Quality', active: true, companyId: 'co-f' },
];
afterEach(() => vi.unstubAllGlobals());

describe('DepartmentChips: departments that no longer fit', () => {
  it('flags a company department outside the given companies (shared and fitting ones never)', () => {
    render(<MemoryRouter><DepartmentChips departments={chips} companyIds={['co-c']} /></MemoryRouter>);
    const list = screen.getByRole('list', { name: 'Departments' });
    expect(within(list).getByRole('link', { name: 'Quality — doesn’t fit this company' })).toHaveAttribute('data-misfit');
    expect(within(list).getByRole('link', { name: 'Site Works' })).not.toHaveAttribute('data-misfit');
    expect(within(list).getByRole('link', { name: 'Engineering' })).not.toHaveAttribute('data-misfit');
  });

  it('the server’s flag is shown wherever the chips are (a project card has no companies of its own)', () => {
    render(<MemoryRouter><DepartmentChips departments={[{ ...chips[2]!, misfit: true }, chips[1]!]} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Quality — doesn’t fit this company' })).toHaveAttribute('data-misfit');
    expect(document.querySelectorAll('[data-misfit]')).toHaveLength(1);
  });

  it('without companies (an older server, or a person’s chips) nothing is flagged', () => {
    render(<MemoryRouter><DepartmentChips departments={chips} /></MemoryRouter>);
    expect(document.querySelectorAll('[data-misfit]')).toHaveLength(0);
  });
});

describe('ProjectDepartmentsEditor: a department that no longer fits', () => {
  it('names it “Doesn’t fit this company” (kept until someone unticks it)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'eng', name: 'Engineering', active: true, companyId: null, companyName: null }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const project = { id: 'p1', name: 'Contoso Tower', companies: [{ id: 'co-c', name: 'Contoso' }], departments: [chips[0], chips[2]] } as unknown as ApiProject;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ProjectDepartmentsEditor project={project} />
      </QueryClientProvider>,
    );
    const row = (await screen.findByText('Quality')).closest('label')!;
    expect(within(row).getByText('Doesn’t fit this company')).toBeInTheDocument();
    expect(within(row).getByRole('checkbox')).toBeChecked();
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AutomaticRulesPage } from './AutomaticRulesPage';
import { useAuthStore } from '../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const OPTIONS = {
  companies: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }],
  projects: [{ id: 'p1', name: 'Contoso tower', code: 'ACME', companyIds: ['c1'] }, { id: 'p2', name: 'Fabrikam yard', code: 'FAB', companyIds: ['c2'] }],
  people: [{ id: 'u1', name: 'Sara Ali', companyIds: ['c1'] }, { id: 'u2', name: 'Omar Said', companyIds: ['c2'] }],
  tags: ['Site'],
};
const RULE = {
  id: 'r1', companyId: 'c1', name: 'Tell the manager', enabled: true, projectIds: null, trigger: { type: 'TASK_DONE' },
  conditions: { priorities: [], tags: [], categories: [], assigneeIds: [], createdByIds: [] }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null }],
  summary: 'When a task is marked Done: notify the project’s managers.', createdById: 'me', updatedById: null, lastRunAt: '2026-12-15T06:00:00.000Z', runCount: 3,
  createdAt: '2026-12-15T05:00:00.000Z', updatedAt: '2026-12-15T05:00:00.000Z',
};
let calls: { url: string; method: string; body: unknown }[];
let rules: unknown[];

beforeEach(() => {
  calls = [];
  rules = [RULE];
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url.includes('/automation-rules/options')) return json({ data: OPTIONS });
      if (url.includes('/automation-rules/test')) return json({ data: { matches: true, reason: null, task: { id: 't1', key: 'ACME-12', title: 'Fix the gate' }, steps: [{ words: 'Would notify Sara Ali.', status: 'done' }] } });
      if (url.includes('/runs')) return json({ data: [{ id: 'x1', taskId: 't1', taskKey: 'ACME-12', result: 'PARTLY', summary: 'Notified Sara Ali. Its project has no Done column.', createdAt: '2026-12-15T06:00:00.000Z' }] });
      if (method === 'POST') return json({ data: { ...RULE, ...body, id: 'r2', summary: 'New one.' } }, 201);
      if (method === 'PATCH') return json({ data: { ...RULE, ...body } });
      if (url.includes('/automation-rules')) return json({ data: url.includes('companyId=c1') ? rules : [] });
      return json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AutomaticRulesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Automatic rules page (System Settings, administrators)', () => {
  it('lists the first company’s rules with their sentence, switch and how often they ran', async () => {
    renderPage();
    const card = (await screen.findByText('Tell the manager')).closest('li')!;
    expect(card).toHaveTextContent('When a task is marked Done: notify the project’s managers.');
    expect(card).toHaveTextContent('All projects of the company');
    expect(card).toHaveTextContent('ran 3 times');
    expect(within(card).getByRole('switch', { name: 'Tell the manager: on' })).toHaveAttribute('aria-checked', 'true');
  });

  it('switches a rule off', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('switch', { name: 'Tell the manager: on' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ body: { enabled: false } }));
  });

  it('shows a rule’s run history', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Run history' }));
    const table = await screen.findByRole('table');
    expect(table).toHaveTextContent('ACME-12');
    expect(table).toHaveTextContent('Partly done');
  });

  it('a new rule: checks it first, tests it on a task, then adds it', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    const editor = screen.getByRole('region', { name: 'New rule' });
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the rule a name.');

    await userEvent.type(within(editor).getByLabelText('Name'), 'Late work');
    await userEvent.selectOptions(within(editor).getByLabelText('This happens'), 'OVERDUE');
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'SET_PRIORITY');
    await userEvent.selectOptions(within(editor).getByLabelText('Priority'), 'URGENT');

    await userEvent.type(within(editor).getByLabelText('Test on a task'), 'ACME-12');
    await userEvent.click(within(editor).getByRole('button', { name: 'Test' }));
    expect(await within(editor).findByText('Would notify Sara Ali.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.includes('/test'))!.body).toMatchObject({ task: 'ACME-12', rule: { name: 'Late work', trigger: { type: 'OVERDUE', days: 3, workingDays: false } } });

    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))).toBeDefined());
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))!.body).toEqual({
      companyId: 'c1', name: 'Late work', enabled: true, projectIds: null, trigger: { type: 'OVERDUE', days: 3, workingDays: false },
      conditions: { priorities: [], tags: [], categories: [], assigneeIds: [], createdByIds: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
    });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New rule' })).toBeNull());
  });

  it('offers only the chosen company’s projects and people', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    const editor = screen.getByRole('region', { name: 'New rule' });
    await userEvent.click(within(editor).getByLabelText('Only the projects I choose'));
    expect(within(editor).getByLabelText('Contoso tower')).toBeInTheDocument();
    expect(within(editor).queryByLabelText('Fabrikam yard')).toBeNull();
    expect(within(within(editor).getByLabelText('Also these people')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Add a person…', 'Sara Ali']);
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the rule a name.');
  });

  it('says so when a company has no rules yet', async () => {
    renderPage();
    await screen.findByText('Tell the manager');
    await userEvent.selectOptions(screen.getByLabelText('Company'), 'c2');
    expect(await screen.findByText('No automatic rules yet.')).toBeInTheDocument();
  });
});

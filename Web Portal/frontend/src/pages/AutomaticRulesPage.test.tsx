import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AutomaticRulesPage } from './AutomaticRulesPage';
import { useAuthStore } from '../stores/auth-store';

const downloaded = vi.hoisted(() => [] as string[]);
vi.mock('../lib/download', async (orig) => ({ ...(await orig<typeof import('../lib/download')>()), downloadBlob: (name: string) => void downloaded.push(name) }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const OPTIONS = {
  companies: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }],
  projects: [{ id: 'p1', name: 'Contoso tower', code: 'ACME', companyIds: ['c1'] }, { id: 'p2', name: 'Fabrikam yard', code: 'FAB', companyIds: ['c2'] }],
  people: [{ id: 'u1', name: 'Sara Ali', companyIds: ['c1'] }, { id: 'u2', name: 'Omar Said', companyIds: ['c2'] }],
  tags: ['Site'],
  fields: [{ name: 'Site', type: 'TEXT', options: [], projectIds: ['p1'] }],
  categories: [{ name: 'Snag', projectIds: ['p1'] }],
};
const NONE = { match: 'ALL', priorities: [], statuses: [], tags: [], excludeTags: [], categories: [], assigneeIds: [], noAssignee: false, createdByIds: [], due: null, text: '', fields: [] };
const RULE = {
  id: 'r1', companyId: 'c1', name: 'Tell the manager', enabled: true, projectIds: null, trigger: { type: 'TASK_DONE' },
  conditions: NONE, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null }], delayMinutes: null, position: 0, counts: { week: 2, month: 3 },
  summary: 'When a task is marked Done in any Contoso project, notify the project’s managers.', createdById: 'me', updatedById: null, lastRunAt: '2026-12-15T06:00:00.000Z', runCount: 3,
  createdAt: '2026-12-15T05:00:00.000Z', updatedAt: '2026-12-15T05:00:00.000Z',
};
let calls: { url: string; method: string; body: unknown }[];
let rules: unknown[];
/** Send SMS / WhatsApp: texts from rules go out on this site (the options say so). */
let textsOn = false;
const RULE2 = { ...RULE, id: 'r9', name: 'Raise late work', position: 1, summary: 'When a task is overdue by 3 days in any Contoso project, set the priority to Urgent.' };

beforeEach(() => {
  calls = [];
  rules = [RULE];
  textsOn = false;
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url.includes('/automation-rules/options')) return json({ data: { ...OPTIONS, textsOn } });
      if (url.includes('/automation-rules/order')) return json({ data: (body as { ids: string[] }).ids.map((id) => (rules as { id: string }[]).find((r) => r.id === id)) });
      if (url.includes('/runs/export.xlsx')) return new Response(new Blob(['PK']), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="Rule runs.xlsx"' } });
      if (url.includes('/automation-rules/test')) return json({ data: { matches: true, reason: null, later: null, task: { id: 't1', key: 'ACME-12', title: 'Fix the gate' }, steps: [{ words: 'Would notify Sara Ali.', status: 'done' }] } });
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

const editorOf = () => screen.getByRole('dialog', { name: 'New rule' });
async function openBlank() {
  await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'New rule' })).getByRole('button', { name: 'Blank rule' }));
  return editorOf();
}

describe('Automatic rules page (System Settings, administrators)', () => {
  it('lists the first company’s rules with their sentence, switch and run counts', async () => {
    renderPage();
    const card = (await screen.findByText('Tell the manager')).closest('li')!;
    expect(card).toHaveTextContent('When a task is marked Done in any Contoso project, notify the project’s managers.');
    expect(card).toHaveTextContent('2 runs in the last 7 days · 3 in 30 days');
    expect(within(card).getByRole('switch', { name: 'Tell the manager: on' })).toHaveAttribute('aria-checked', 'true');
  });

  it('switches a rule off', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('switch', { name: 'Tell the manager: on' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ body: { enabled: false } }));
  });

  it('shows a rule’s run history, filters it and exports it', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Run history' }));
    const table = await screen.findByRole('table');
    expect(table).toHaveTextContent('ACME-12');
    expect(table).toHaveTextContent('Partly done');
    await userEvent.selectOptions(screen.getByLabelText('Result'), 'FAILED');
    await waitFor(() => expect(calls.some((c) => c.url.includes('/runs?result=FAILED'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Export to Excel' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/runs/export.xlsx?result=FAILED'))).toBe(true));
    await waitFor(() => expect(downloaded).toEqual(['Rule runs.xlsx']));
  });

  it('a new rule: checks it first, reads it back as a sentence, tests it on a task, then adds it', async () => {
    renderPage();
    const editor = await openBlank();
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the rule a name.');

    await userEvent.type(within(editor).getByLabelText('Name'), 'Late work');
    await userEvent.selectOptions(within(editor).getByLabelText('This happens'), 'OVERDUE');
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'SET_PRIORITY');
    await userEvent.selectOptions(within(editor).getByLabelText('Priority'), 'URGENT');
    // Only if: a status row, and tasks tagged "Hold" left out.
    await userEvent.selectOptions(within(editor).getByLabelText('Add a condition'), 'statuses');
    await userEvent.selectOptions(within(editor).getByLabelText('Add a condition'), 'excludeTags');
    await userEvent.type(within(editor).getByLabelText('Leave out tasks with the tag (any)'), 'Hold');
    expect(within(editor).getByText(/When a task is overdue by 3 days in any Contoso project, if it is in In progress, unless it has the tag “Hold”, set the priority to Urgent\./)).toBeInTheDocument();

    await userEvent.type(within(editor).getByLabelText('Test on a task'), 'ACME-12');
    await userEvent.click(within(editor).getByRole('button', { name: 'Test' }));
    expect(await within(editor).findByText('Would notify Sara Ali.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.includes('/test'))!.body).toMatchObject({ task: 'ACME-12', rule: { name: 'Late work', trigger: { type: 'OVERDUE', days: 3, workingDays: false } } });

    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))).toBeDefined());
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))!.body).toEqual({
      companyId: 'c1', name: 'Late work', enabled: true, projectIds: null, trigger: { type: 'OVERDUE', days: 3, workingDays: false },
      conditions: { ...NONE, statuses: ['IN_PROGRESS'], excludeTags: ['Hold'] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }], delayMinutes: null,
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New rule' })).toBeNull());
  });

  it('a delay: only with a “When” that follows a change, sent in minutes', async () => {
    renderPage();
    const editor = await openBlank();
    await userEvent.type(within(editor).getByLabelText('Name'), 'Later');
    await userEvent.click(within(editor).getByLabelText('Wait first'));
    await userEvent.clear(within(editor).getByLabelText('How long to wait'));
    await userEvent.type(within(editor).getByLabelText('How long to wait'), '3');
    expect(within(editor).getByText(/wait 3 hours, then notify the project’s managers\./)).toBeInTheDocument();
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ delayMinutes: 180 }));
  });

  it('starts from a ready-made rule', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    await userEvent.click(screen.getByRole('button', { name: /No update for 7 days → remind the assignee/ }));
    const editor = editorOf();
    expect(within(editor).getByLabelText('Name')).toHaveValue('Remind about quiet tasks');
    expect(within(editor).getByLabelText('This happens')).toHaveValue('STALE');
    expect(within(editor).getByText(/When a task has had no update for 7 days in any Contoso project, notify the assignees\./)).toBeInTheDocument();
  });

  it('duplicates a rule as a new one, switched off', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    const editor = editorOf();
    expect(within(editor).getByLabelText('Name')).toHaveValue('Tell the manager (copy)');
    expect(within(editor).getByLabelText('On')).not.toBeChecked();
  });

  it('puts the rules in order', async () => {
    rules = [RULE, RULE2];
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Move “Raise late work” up' }));
    await waitFor(() => expect(calls.find((c) => c.url.includes('/order'))?.body).toEqual({ companyId: 'c1', ids: ['r9', 'r1'] }));
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Raise late work', 'Tell the manager']));
  });

  it('offers only the chosen company’s projects and people', async () => {
    renderPage();
    const editor = await openBlank();
    await userEvent.click(within(editor).getByLabelText('Only the projects I choose'));
    expect(within(editor).getByLabelText('Contoso tower')).toBeInTheDocument();
    expect(within(editor).queryByLabelText('Fabrikam yard')).toBeNull();
    expect(within(within(editor).getByLabelText('Also these people')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Add a person…', 'Sara Ali']);
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the rule a name.');
  });

  it('Send SMS / WhatsApp: offered only while texts are on for the site', async () => {
    renderPage();
    const editor = await openBlank();
    const values = () => within(within(editor).getByLabelText('Action 1')).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(values()).toContain('EMAIL_CONTACTS');
    expect(values()).not.toContain('SEND_TEXT');
  });

  it('Send SMS / WhatsApp: who and the message (counted), read back in plain English, then saved', async () => {
    textsOn = true;
    renderPage();
    const editor = await openBlank();
    await userEvent.type(within(editor).getByLabelText('Name'), 'Text the crew');
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'SEND_TEXT');
    expect(within(editor).getByLabelText('The task’s assignees')).toBeChecked();
    const message = within(editor).getByLabelText('Text message');
    expect(message).toHaveAttribute('maxLength', '300');
    await userEvent.clear(message);
    await userEvent.type(message, '{{task} is done');
    expect(within(editor).getByText(/^14 of 300 characters\./)).toBeInTheDocument();
    expect(within(editor).getByText('This will send a text (SMS or WhatsApp) to the assignees.')).toBeInTheDocument();
    await userEvent.selectOptions(within(editor).getByLabelText('Also these people'), 'u1');
    expect(within(editor).getByText('This will send a text (SMS or WhatsApp) to the assignees and Sara Ali.')).toBeInTheDocument();
    expect(within(editor).getByText(/When a task is marked Done in any Contoso project, send a text \(SMS or WhatsApp\) to the assignees and Sara Ali\./)).toBeInTheDocument();
    // Nobody: it can't be saved.
    await userEvent.click(within(editor).getByLabelText('The task’s assignees'));
    await userEvent.click(within(editor).getByRole('button', { name: 'Remove Sara Ali' }));
    expect(within(editor).getByText('Choose who gets the text.')).toBeInTheDocument();
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Choose who gets the text.');
    await userEvent.click(within(editor).getByLabelText('The task’s assignees'));
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))?.body).toMatchObject({ actions: [{ type: 'SEND_TEXT', assignees: true, userIds: [], message: '{task} is done' }] }));
  });

  it('Send SMS / WhatsApp: a saved rule still shows its text action when texts were turned off, with a warning', async () => {
    rules = [{ ...RULE, actions: [{ type: 'SEND_TEXT', assignees: true, userIds: [], message: '{task} is done' }], summary: 'When a task is marked Done in any Contoso project, send a text (SMS or WhatsApp) to the assignees.' }];
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const editor = await screen.findByRole('dialog');
    expect(within(editor).getByLabelText('Action 1')).toHaveValue('SEND_TEXT');
    expect(within(editor).getByText(/Texts are off on this site, so this action is skipped/)).toBeInTheDocument();
  });

  it('a company with no rules yet offers the ready-made ones', async () => {
    renderPage();
    await screen.findByText('Tell the manager');
    await userEvent.selectOptions(screen.getByLabelText('Company'), 'c2');
    expect(await screen.findByText('No automatic rules yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Done → tell the manager/ })).toBeInTheDocument();
  });
});

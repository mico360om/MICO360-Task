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
/** The server's reach, made up: Contoso has 18 projects; a notice or text may reach 42 people; 5 outside contacts. */
let sample: unknown = null;
const reachOf = (d: { projectIds: string[] | null; actions: { type: string }[] }) => ({
  projects: d.projectIds === null ? 18 : d.projectIds.length,
  companyWide: d.projectIds === null,
  people: d.actions.some((a) => ['NOTIFY', 'SEND_TEXT', 'ADD_COMMENT'].includes(a.type)) ? 42 : 0,
  contacts: d.actions.some((a) => a.type === 'EMAIL_CONTACTS') ? 5 : 0,
  tells: d.actions.some((a) => ['NOTIFY', 'SEND_TEXT', 'ADD_COMMENT'].includes(a.type)),
  emails: d.actions.some((a) => a.type === 'EMAIL_CONTACTS'),
  sample,
});
/** "Turn on for the whole company?" — confirmed. */
async function confirmWholeCompany(label = 'Add and turn it on') {
  const ask = await screen.findByRole('alertdialog', { name: 'Turn on for the whole company?' });
  await userEvent.click(within(ask).getByRole('button', { name: label }));
}
let rules: unknown[];
/** Send SMS / WhatsApp: texts from rules go out on this site (the options say so). */
let textsOn = false;
const RULE2 = { ...RULE, id: 'r9', name: 'Raise late work', position: 1, summary: 'When a task is overdue by 3 days in any Contoso project, set the priority to Urgent.' };

beforeEach(() => {
  calls = [];
  sample = null;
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
      // A rule's reach (17 Dec 2026): the draft's, and each saved rule's.
      if (url.includes('/automation-rules/reach') && method === 'POST') return json({ data: reachOf(body as { projectIds: string[] | null; actions: { type: string }[] }) });
      if (url.includes('/automation-rules/reach')) return json({ data: Object.fromEntries((rules as { id: string; projectIds: string[] | null; actions: { type: string }[] }[]).map((r) => [r.id, reachOf(r)])) });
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
    await confirmWholeCompany();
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
    await confirmWholeCompany();
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))?.body).toMatchObject({ delayMinutes: 180 }));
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
    await confirmWholeCompany();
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

  // 17 Dec 2026 (owner): the rule's reach before it is switched on, and the message editor.
  it('the form says the rule’s reach by Save, and marks a company-wide rule plainly', async () => {
    renderPage();
    const editor = await openBlank();
    expect(await within(editor).findByText(/^Applies to 18 projects and may notify 42 people\./)).toBeInTheDocument();
    expect(within(editor).getAllByText('Whole company')).toHaveLength(2);
    expect(within(editor).getByText(/all 18 projects, including new ones/)).toBeInTheDocument();
    // Only the chosen projects: no whole-company mark; nothing chosen yet says so.
    await userEvent.click(within(editor).getByLabelText('Only the projects I choose'));
    expect(await within(editor).findByText('Pick at least one project to see who it reaches.')).toBeInTheDocument();
    expect(within(editor).queryByText('Whole company')).toBeNull();
    await userEvent.click(within(editor).getByLabelText('Contoso tower'));
    expect(await within(editor).findByText(/^Applies to 1 project and may notify 42 people\./)).toBeInTheDocument();
    // Outside contacts are counted apart.
    await userEvent.click(within(editor).getByRole('button', { name: 'Add another action' }));
    await userEvent.selectOptions(within(editor).getByLabelText('Action 2'), 'EMAIL_CONTACTS');
    expect(await within(editor).findByText(/^Applies to 1 project and may notify 42 people and email 5 outside contacts\./)).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/automation-rules/reach')).at(-1)!.body).toEqual({
      companyId: 'c1', projectIds: ['p1'], actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [] }, { type: 'EMAIL_CONTACTS' }],
    });
  });

  it('a project-scoped rule saves at once; a company-wide one switched on asks first (Go back keeps the form)', async () => {
    renderPage();
    let editor = await openBlank();
    await userEvent.type(within(editor).getByLabelText('Name'), 'Everyone');
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Turn on for the whole company?' });
    await waitFor(() => expect(ask).toHaveTextContent('Applies to 18 projects and may notify 42 people.'));
    expect(ask).toHaveTextContent('“Everyone” covers every project of Contoso, including projects added later');
    await userEvent.click(within(ask).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))).toBe(false);
    // Switched off: no question.
    await userEvent.click(within(editor).getByLabelText('On'));
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))?.body).toMatchObject({ name: 'Everyone', enabled: false, projectIds: null }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    calls = [];
    editor = await openBlank();
    await userEvent.type(within(editor).getByLabelText('Name'), 'Tower only');
    await userEvent.click(within(editor).getByLabelText('Only the projects I choose'));
    await userEvent.click(within(editor).getByLabelText('Contoso tower'));
    await userEvent.click(within(editor).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/automation-rules'))?.body).toMatchObject({ name: 'Tower only', enabled: true, projectIds: ['p1'] }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('each card says its reach; switching a company-wide rule on asks first, a project rule switches at once', async () => {
    rules = [{ ...RULE, enabled: false }, { ...RULE2, enabled: false, projectIds: ['p1'] }];
    renderPage();
    const card = (await screen.findByText('Tell the manager')).closest('li')!;
    await waitFor(() => expect(card).toHaveTextContent('Applies to 18 projects and may notify 42 people.'));
    expect(card).toHaveTextContent('Whole company');
    const other = screen.getByText('Raise late work').closest('li')!;
    await waitFor(() => expect(other).toHaveTextContent('Applies to 1 project and may notify 42 people.'));
    expect(other).not.toHaveTextContent('Whole company');
    expect(calls.filter((c) => c.url.includes('/automation-rules/reach?companyId=c1'))).toHaveLength(1);

    await userEvent.click(within(card).getByRole('switch'));
    const ask = await screen.findByRole('alertdialog', { name: 'Turn on for the whole company?' });
    expect(ask).toHaveTextContent('Applies to 18 projects and may notify 42 people.');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(within(ask).getByRole('button', { name: 'Turn it on' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/automation-rules/r1'))?.body).toEqual({ enabled: true }));

    await userEvent.click(within(other).getByRole('switch'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/automation-rules/r9'))?.body).toEqual({ enabled: true }));
  });

  it('a message: Insert field puts it at the cursor (mouse and keyboard), the preview fills it, and says how it is sent', async () => {
    renderPage();
    const editor = await openBlank();
    const box = within(editor).getByLabelText('Message (optional)') as HTMLInputElement;
    await userEvent.type(box, 'Late:  now');
    box.setSelectionRange(6, 6);
    await userEvent.click(within(editor).getByRole('button', { name: /Insert field/ }));
    const menu = within(editor).getByRole('menu', { name: 'Fields to insert' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      '{task}The task’s number and title',
      '{project}The project’s name',
      '{days}The days overdue or until the due date (for “No update” and “Waiting for approval”: the days waited)',
      '{rule}This rule’s name',
    ]);
    await userEvent.click(within(menu).getByRole('menuitem', { name: /\{task\}/ }));
    expect(box).toHaveValue('Late: {task} now');
    await waitFor(() => expect(box.selectionStart).toBe(12), { timeout: 5000 });
    // The keyboard: Down opens it on the first field, Down again, Enter puts it in; Escape closes it.
    const button = within(editor).getByRole('button', { name: /Insert field/ });
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toHaveTextContent('{task}'), { timeout: 5000 });
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(box).toHaveValue('Late: {task}{days} now');
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toHaveTextContent('{task}'), { timeout: 5000 });
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New rule' })).toBeInTheDocument();
    expect(within(editor).queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();

    // The preview: sample values, then without a due date.
    await userEvent.clear(box);
    await userEvent.type(box, '{{task} in {{project}: due in {{days} days');
    const preview = within(editor).getAllByText(/^Preview with sample values$/)[0]!.closest('[data-rule-preview]') as HTMLElement;
    expect(within(preview).getByText('TSK-128 · Pour slab level 3 in Contoso Tower: due in 3 days')).toBeInTheDocument();
    await userEvent.click(within(preview).getByLabelText(/Without a due date/));
    expect(within(preview).getByText('TSK-128 · Pour slab level 3 in Contoso Tower: due in no due date')).toBeInTheDocument();
    expect(within(editor).getByText(/a notice in each person’s bell/)).toBeInTheDocument();
    expect(within(editor).getByText(/a task with no due date gets “no due date” instead/)).toBeInTheDocument();
  }, 20000);

  it('the preview uses a real open task of the rule’s projects when there is one; each kind of message says how it is sent', async () => {
    sample = { key: 'ACME-7', title: 'Fix the gate', project: 'Contoso tower', days: 1, hasDue: true };
    textsOn = true;
    renderPage();
    const editor = await openBlank();
    await userEvent.type(within(editor).getByLabelText('Message (optional)'), '{{task} is due in {{days} days');
    expect(await within(editor).findByText('ACME-7 · Fix the gate is due in 1 day')).toBeInTheDocument();
    expect(within(editor).getByText('Preview with ACME-7')).toBeInTheDocument();
    const how = () => within(editor).getAllByText('How it’s sent:').map((x) => x.parentElement!.textContent);
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'ADD_COMMENT');
    expect(how()[0]).toMatch(/a comment on the task, marked as written by this automatic rule/);
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'EMAIL_CONTACTS');
    expect(how()[0]).toMatch(/an email to each of the task’s outside contacts that has an email address/);
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'CREATE_TASK');
    expect(how()[0]).toMatch(/this becomes the new task’s title/);
    await userEvent.selectOptions(within(editor).getByLabelText('Action 1'), 'SEND_TEXT');
    expect(how()[0]).toMatch(/SMS or WhatsApp, as this site’s settings and each person’s own choice say/);
    const text = within(editor).getByLabelText('Text message');
    await userEvent.clear(text);
    await userEvent.type(text, '{{task} needs you');
    expect(within(editor).getByText('#ACME-7 Fix the gate needs you')).toBeInTheDocument();
    expect(within(editor).getByText(/As sent, with “MICO360:” and the link: about \d+ of 306 characters \(two SMS\)\./)).toBeInTheDocument();
  });
});


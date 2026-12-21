import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ImportPage } from './ImportPage';
import { useAuthStore } from '../stores/auth-store';

// Excel/CSV import page (3 Dec 2026): upload → match columns → preview → import, the problem rows file,
// welcome emails for users, Recent imports and Undo.
type Call = { method: string; url: string; body?: unknown };
let calls: Call[];
let taskFields: unknown[] = [];
let batches: unknown[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const readFile = {
  fileName: 'tasks.csv',
  headers: ['Task title', 'Due', 'Notes'],
  rows: [
    { rowNumber: 2, cells: ['Order steel', '31/12/2026', ''] },
    { rowNumber: 3, cells: ['Pour slab', '', ''] },
    { rowNumber: 4, cells: ['', '31/02/2026', ''] },
  ],
  matches: ['title', 'dueDate', null],
  fields: [
    { key: 'title', label: 'Title', required: true, hint: 'Required.' },
    { key: 'description', label: 'Description', required: false, hint: 'Optional.' },
    { key: 'dueDate', label: 'Due date', required: false, hint: 'A date.' },
  ],
};
const preview = {
  counts: { ready: 1, skipped: 1, problems: 1 },
  target: { type: 'project', id: 'p1', name: 'Northwind Fit-out' },
  rows: [
    { rowNumber: 2, status: 'ready', label: 'Order steel' },
    { rowNumber: 3, status: 'skipped', label: 'Pour slab', reason: 'Already here — skipped' },
    { rowNumber: 4, status: 'problem', label: 'Row 4', problems: ['No title.', '“31/02/2026” isn’t a real date.'] },
  ],
};
const batch = { id: 'b1', kind: 'tasks', fileName: 'tasks.csv', createdAt: '2026-12-03T08:00:00.000Z', added: 1, skipped: 1, problems: 1, target: preview.target, undoUntil: '2026-12-04T08:00:00.000Z', canUndo: true, undone: null };

beforeEach(() => {
  calls = [];
  taskFields = [];
  batches = [];
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (method === 'GET' && url.includes('/imports/batches')) return json({ data: batches });
      // A company zone unlike any test machine's (row 67 item 8 checks the times are said in it).
      if (method === 'GET' && url.endsWith('/config')) return json({ data: { timeZone: 'America/New_York' } });
      if (method === 'GET' && url.includes('/projects/p1/task-fields')) return json({ data: { fields: taskFields, canManage: true } });
      if (method === 'GET' && url.includes('/projects')) return json({ data: [{ id: 'p1', code: 'NWF', name: 'Northwind Fit-out', canManage: true, status: 'ACTIVE' }, { id: 'p2', code: 'FAB', name: 'Fabrikam Depot', canManage: false, status: 'ACTIVE' }] });
      if (method === 'GET' && url.includes('/companies')) return json({ data: [{ id: 'c1', name: 'Contoso', code: 'CON', status: 'ACTIVE' }] });
      if (method === 'GET' && url.includes('/imports/templates/')) return new Response('Title\n', { status: 200, headers: { 'content-disposition': 'attachment; filename="MICO360 tasks import template.csv"' } });
      if (method === 'POST' && url.includes('/imports/read')) return json({ data: readFile });
      if (method === 'POST' && url.endsWith('/preview')) return json({ data: url.includes('/imports/users') ? { ...preview, target: null, welcome: { available: true }, rows: [{ ...preview.rows[0], warnings: ['No designation: the profile will show it as missing.'] }, ...preview.rows.slice(1)] } : preview });
      if (method === 'POST' && url.includes('/imports/problems')) return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="MICO360 tasks to fix.xlsx"' } });
      if (method === 'POST' && url.includes('/undo')) return json({ data: { at: '2026-12-03T09:00:00.000Z', removed: 1, kept: [] } });
      if (method === 'POST') {
        batches = [batch];
        return json({ data: { batch, counts: { added: 1, skipped: 1, problems: 1 }, rows: preview.rows, ...(url.includes('/imports/users') ? { welcome: { sending: 1 } } : {}) } }, 201);
      }
      return json({ data: null });
    }),
  );
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

let client: QueryClient;
function renderPage(path = '/import?kind=tasks&project=p1') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/import" element={<ImportPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const csv = () => new File(['Task title,Due\nOrder steel,31/12/2026\n'], 'tasks.csv', { type: 'text/csv' });

async function toPreview() {
  renderPage();
  await userEvent.upload(await screen.findByLabelText('Choose a file'), csv());
  expect(await screen.findByRole('heading', { name: 'Match the columns' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
  await screen.findByRole('heading', { name: 'Preview' });
}

describe('ImportPage', () => {
  it('1.34.1 (review 7 Dec 2026, row 67 item 8): Recent imports says its times in the company’s zone, not the PC’s', async () => {
    batches = [batch];
    renderPage();
    const recent = await screen.findByRole('region', { name: 'Recent imports' });
    // 08:00 UTC = 03:00 in New York (the company's zone here).
    expect(await within(recent).findByText(/^3 Dec, 03:00 · /)).toBeInTheDocument();
    expect(within(recent).getByText('Undo is possible until 4 Dec, 03:00.')).toBeInTheDocument();
  });

  it('only offers the projects the person runs, and the templates', async () => {
    renderPage('/import?kind=tasks');
    const select = await screen.findByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a project', 'Northwind Fit-out (NWF)']));
    await userEvent.click(screen.getByRole('button', { name: /Excel template/ }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/imports/templates/tasks?format=xlsx'))).toBe(true));
  });

  it('matches columns automatically and lets the person change a match', async () => {
    renderPage();
    await userEvent.upload(await screen.findByLabelText('Choose a file'), csv());
    expect(await screen.findByRole('combobox', { name: 'Task title imports as' })).toHaveValue('title');
    expect(screen.getByRole('combobox', { name: 'Notes imports as' })).toHaveValue('');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Notes imports as' }), 'description');
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('heading', { name: 'Preview' });
    const sent = calls.find((c) => c.url.endsWith('/projects/p1/imports/tasks/preview'))!.body as { matches: unknown; rows: unknown[] };
    expect(sent.matches).toEqual(['title', 'dueDate', 'description']);
    expect(sent.rows).toHaveLength(3);
  });

  it('custom task fields: a column named like one of the project’s fields shows as matched to it, and is sent so', async () => {
    taskFields = [{ id: 'fs', projectId: 'p1', name: 'Notes', type: 'TEXT', options: null, currency: null, required: false, helpText: null, showOnCard: false, clientVisible: false, position: 0, archived: false, archivedAt: null }];
    renderPage();
    await userEvent.upload(await screen.findByLabelText('Choose a file'), csv());
    const notes = await screen.findByRole('combobox', { name: 'Notes imports as' });
    await waitFor(() => expect(notes).toHaveValue('field:fs'));
    expect(within(notes).getByRole('option', { name: 'Notes (task field)' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('heading', { name: 'Preview' });
    const sent = calls.find((c) => c.url.endsWith('/projects/p1/imports/tasks/preview'))!.body as { matches: unknown };
    expect(sent.matches).toEqual(['title', 'dueDate', 'field:fs']);
  });

  it('previews ready, already here and problems with counts, and downloads the problem rows', async () => {
    await toPreview();
    expect(screen.getByText('1 ready')).toBeInTheDocument();
    expect(screen.getByText('1 already here')).toBeInTheDocument();
    expect(screen.getByText('1 with problems')).toBeInTheDocument();
    expect(screen.getByText('Already here — skipped')).toBeInTheDocument();
    expect(screen.getByText('No title.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download the rows with problems' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/imports/problems'))).toBe(true));
    const sent = calls.find((c) => c.url.includes('/imports/problems'))!.body as { rows: Array<{ rowNumber: number; cells: string[]; problems: string[] }> };
    expect(sent.rows).toEqual([{ rowNumber: 4, cells: ['', '31/02/2026', ''], problems: ['No title.', '“31/02/2026” isn’t a real date.'] }]);
  });

  it('QA: on a phone the preview table keeps readable columns and scrolls sideways inside its own box', async () => {
    await toPreview();
    const table = screen.getByRole('columnheader', { name: 'Item' }).closest('table')!;
    expect(table.className).toMatch(/min-w-\[/);
    expect(table.parentElement!.className).toMatch(/overflow-auto|overflow-x-auto/);
    expect(screen.getByRole('columnheader', { name: 'Item' }).className).toMatch(/min-w-\[/);
  });

  it('imports the ready rows, says what happened, and Undo works from Recent imports', async () => {
    await toPreview();
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 task' }));
    expect(await screen.findByText(/^1 task added\. 1 already here \(skipped\)\. 1 with problems \(not imported\)\.$/)).toBeInTheDocument();
    const recent = await screen.findByRole('region', { name: 'Recent imports' });
    await userEvent.click(await within(recent).findByRole('button', { name: 'Undo this import' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo this import' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/imports/batches/b1/undo'))).toBe(true));
  });

  it('users (administrators): “Send welcome emails now” is on by default and sent with the import', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    renderPage('/import?kind=users');
    await userEvent.upload(await screen.findByLabelText('Choose a file'), new File(['Email\n'], 'users.csv'));
    await userEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    const tick = await screen.findByRole('checkbox', { name: 'Send welcome emails now' });
    expect(tick).toBeChecked();
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 user' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/imports/users'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/imports/users'))!.body).toMatchObject({ sendWelcome: false });
  });

  it('users: a row without a designation is still ready, with a plain note (owner, 21 Dec 2026)', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    renderPage('/import?kind=users');
    await userEvent.upload(await screen.findByLabelText('Choose a file'), new File(['Email\n'], 'users.csv'));
    await userEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    const note = await screen.findByText('No designation: the profile will show it as missing.');
    expect(within(note.closest('tr')!).getByText('Ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 1 user' })).toBeEnabled();
  });

  it('users: “Fill in missing details for people already here” is off by default; ticked, it is sent with the preview and the import', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    renderPage('/import?kind=users');
    await userEvent.upload(await screen.findByLabelText('Choose a file'), new File(['Email\n'], 'users.csv'));
    const tick = await screen.findByRole('checkbox', { name: 'Fill in missing details for people already here' });
    expect(tick).not.toBeChecked();
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('heading', { name: 'Preview' });
    expect(calls.find((c) => c.url.endsWith('/imports/users/preview'))!.body).toMatchObject({ fillMissing: true });
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 user' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/imports/users'))?.body).toMatchObject({ fillMissing: true }));
  });

  it('tasks never send fillMissing', async () => {
    await toPreview();
    expect(screen.queryByRole('checkbox', { name: /Fill in missing details/ })).toBeNull();
    expect(calls.find((c) => c.url.endsWith('/preview'))!.body).not.toHaveProperty('fillMissing');
  });

  it('someone who isn’t an administrator gets the “for administrators” page for users, guests and projects', async () => {
    for (const kind of ['users', 'guests', 'projects']) {
      const view = renderPage(`/import?kind=${kind}`);
      expect(await screen.findByRole('heading', { name: 'This page is for administrators' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to Dashboard' })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('a tasks import refreshes every task view, not just the board', async () => {
    await toPreview();
    const spy = vi.spyOn(client, 'invalidateQueries');
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 task' }));
    await screen.findByText(/^1 task added\./);
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    for (const k of [['board'], ['my-tasks'], ['tasks'], ['calendar-tasks']]) expect(keys).toContain(JSON.stringify(k));
  });

  it('undoing a tasks import refreshes the task views and the Recycle Bin', async () => {
    batches = [batch];
    renderPage();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const recent = await screen.findByRole('region', { name: 'Recent imports' });
    await userEvent.click(await within(recent).findByRole('button', { name: 'Undo this import' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo this import' }));
    await waitFor(() => expect(spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))).toContain(JSON.stringify(['recycle-bin'])));
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['my-tasks']));
    expect(keys).toContain(JSON.stringify(['board']));
  });

  it('undoing a guest contacts import refreshes the guest contacts', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    batches = [{ ...batch, kind: 'guests', fileName: 'guests.csv', target: null }];
    renderPage('/import?kind=guests');
    const spy = vi.spyOn(client, 'invalidateQueries');
    const recent = await screen.findByRole('region', { name: 'Recent imports' });
    await userEvent.click(await within(recent).findByRole('button', { name: 'Undo this import' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo this import' }));
    await waitFor(() => expect(spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))).toContain(JSON.stringify(['guests'])));
  });
});

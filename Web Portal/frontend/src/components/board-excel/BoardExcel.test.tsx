import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { BoardExcelMenu } from './BoardExcelMenu';
import { useAuthStore } from '../../stores/auth-store';

// Board Excel (30 Dec 2026): the Excel button on one project's board, and its import window.
let calls: Array<{ method: string; url: string; body?: unknown }>;
let file: Record<string, unknown>;
let exportAnswer: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const xlsx = () => new Response('x', { status: 200, headers: { 'content-disposition': 'attachment; filename="con-tasks.xlsx"' } });
const columns = [{ id: 'c1', name: 'To Do' }, { id: 'c2', name: 'Done' }];
const preview = {
  counts: { ready: 2, skipped: 1, problems: 1 }, target: { type: 'project', id: 'p1', name: 'Contoso Tower' }, columns,
  rows: [
    { rowNumber: 2, status: 'ready', label: 'Order steel', columnId: 'c1' },
    { rowNumber: 3, status: 'ready', label: 'Pour slab', columnId: 'c2', warnings: ['It waits for approval.'] },
    { rowNumber: 4, status: 'skipped', label: 'Old one', reason: 'Already here — skipped' },
    { rowNumber: 5, status: 'problem', label: 'Row 5', problems: ['No title.'] },
  ],
};
const batch = { id: 'b1', kind: 'tasks', fileName: 't.xlsx', createdAt: '2026-12-30T08:00:00.000Z', added: 2, skipped: 1, problems: 1, target: preview.target, undoUntil: '2026-12-31T08:00:00.000Z', canUndo: true, undone: null };

beforeEach(() => {
  calls = [];
  exportAnswer = xlsx;
  file = { fileName: 't.xlsx', headers: ['Title', 'Progress'], rows: [{ rowNumber: 2, cells: ['Order steel', '1'] }], matches: ['title', null], listOnly: [false, true], fields: [{ key: 'title', label: 'Title', required: true, hint: '' }] };
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (url.includes('/task-fields')) return json({ data: { fields: [], canManage: false } });
    if (url.endsWith('/template.xlsx')) return xlsx();
    if (url.endsWith('/tasks/export.xlsx')) return exportAnswer();
    if (url.includes('/imports/read')) return json({ data: file });
    if (url.endsWith('/imports/tasks/preview')) return json({ data: preview });
    if (url.endsWith('/undo')) return json({ data: { at: '2026-12-30T09:00:00.000Z', removed: 2, kept: [] } });
    if (url.endsWith('/projects/p1/imports/tasks')) return json({ data: { batch, counts: { added: 2, skipped: 1, problems: 1 }, columns, rows: preview.rows.map((r) => (r.status === 'ready' ? { ...r, status: 'added' } : r)) } }, 201);
    return json({ data: [] });
  }));
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => vi.unstubAllGlobals());

function show(over: Partial<Parameters<typeof BoardExcelMenu>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><BoardExcelMenu project={{ id: 'p1', name: 'Contoso Tower' }} selectedIds={[]} readOnly={false} restores={false} {...over} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const open = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Excel' }));
const items = () => screen.getAllByRole('menuitem').map((m) => m.textContent);
async function choose(user: ReturnType<typeof userEvent.setup>) {
  await open(user);
  await user.click(screen.getByRole('menuitem', { name: 'Import tasks' }));
  const dialog = await screen.findByRole('dialog', { name: 'Import tasks from Excel' }, { timeout: 8000 });
  await user.upload(within(dialog).getByLabelText('Fill it in, save it, then choose it here.'), new File(['x'], 't.xlsx'));
  return dialog;
}

describe('Excel on a project’s board', () => {
  it('offers import, template and export; the ticked tasks when some are; a read-only project exports only', async () => {
    const user = show({ selectedIds: ['t1', 't2'] });
    await open(user);
    expect(items()).toEqual(['Import tasks', 'Download the template', 'Export all tasks', 'Export 2 ticked tasks']);
    await user.click(screen.getByRole('menuitem', { name: 'Export 2 ticked tasks' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/projects/p1/tasks/export.xlsx'))?.body).toEqual({ taskIds: ['t1', 't2'] }));
  });

  it('a read-only project: export only; a refusal is shown in words', async () => {
    exportAnswer = () => json({ error: { code: 'RATE_LIMITED', message: 'Too many Excel files in a minute.' } }, 429);
    const user = show({ readOnly: true });
    await open(user);
    expect(items()).toEqual(['Export all tasks']);
    await user.click(screen.getByRole('menuitem', { name: 'Export all tasks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many Excel files in a minute.');
  });

  it('a known file goes straight to the preview by column, then import and undo', async () => {
    const user = show();
    const dialog = await choose(user);
    const todo = await within(dialog).findByRole('group', { name: 'To Do' });
    expect(todo).toHaveTextContent('Order steel');
    expect(within(dialog).getByRole('group', { name: 'Done' })).toHaveTextContent('It waits for approval.');
    expect(calls.some((c) => c.url.endsWith('/projects/p1/imports/tasks'))).toBe(false); // nothing saved yet
    await user.click(within(dialog).getByRole('radio', { name: 'Problems' }));
    expect(dialog).toHaveTextContent('No title.');
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 tasks' }));
    expect(await within(dialog).findByRole('heading', { name: 'Import finished' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Undo this import' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Undo this import?' });
    // A team member can't open the Recycle Bin: the words don't send them there.
    expect(ask).toHaveTextContent('The project’s manager can restore them for 60 days.');
    await user.click(within(ask).getByRole('button', { name: 'Undo this import' }));
    expect(await screen.findByText('Import undone: 2 tasks taken off the board.')).toBeInTheDocument();
  });

  it('the columns can be changed from the preview; another project closes the window', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (id: string) => <QueryClientProvider client={qc}><MemoryRouter><BoardExcelMenu key={id} project={{ id, name: id }} selectedIds={[]} readOnly={false} restores={false} /></MemoryRouter></QueryClientProvider>;
    const view = render(ui('p1'));
    const dialog = await choose(user);
    await user.click(await within(dialog).findByRole('button', { name: 'Change columns' }));
    expect(await within(dialog).findByRole('combobox', { name: 'Title imports as' })).toBeInTheDocument();
    view.rerender(ui('p2'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a column nobody knows asks what it is first', async () => {
    file = { ...file, headers: ['Title', 'Colour'], listOnly: [false, false] };
    const user = show();
    const dialog = await choose(user);
    expect(await within(dialog).findByRole('combobox', { name: 'Colour imports as' })).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/preview'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }));
    expect(await within(dialog).findByRole('group', { name: 'To Do' })).toBeInTheDocument();
  });
});

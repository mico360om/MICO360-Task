import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewTaskModal } from './NewTaskModal';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

let posted: { url: string; body: Record<string, unknown>; headers: Record<string, string> } | null;
let assigned: Record<string, unknown> | null;
let parsed: Record<string, unknown> | null;

beforeEach(() => {
  posted = null;
  assigned = null;
  parsed = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      if (u.includes('/projects/p1/columns')) {
        return json({
          data: [
            { id: 'c1', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '#000', enabled: true },
            { id: 'c2', projectId: 'p1', name: 'Done', category: 'DONE', position: 1, color: '#000', enabled: true },
          ],
        });
      }
      if (u.includes('/projects/p1/members')) {
        return json({ data: [{ id: 'u9', username: 'omar', email: '', firstName: 'Omar', lastName: 'A' }] });
      }
      if (u.endsWith('/projects')) {
        return json({ data: [{ id: 'p1', code: 'MICO', name: 'MICO360', description: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#000', createdAt: '', updatedAt: '' }] });
      }
      if (u.endsWith('/config')) {
        return json({ data: { timeZone: 'Asia/Muscat', productName: 'x', companyName: 'y', serverTime: '' } });
      }
      // Speed pass (Dec 2026): the Describe box shows only when AI is set up.
      if (u.endsWith('/ai/daily/status')) return json({ data: { aiReady: true } });
      if (u.endsWith('/ai/parse-task') && method === 'POST') {
        parsed = JSON.parse(String(init?.body));
        return json({ data: { title: 'Review the report', dueDate: null, priority: null } });
      }
      if (u.endsWith('/tasks') && method === 'POST') {
        posted = { url: u, body: JSON.parse(String(init?.body)), headers: (init?.headers ?? {}) as Record<string, string> };
        return json({ data: { id: 't99', key: 'MICO-1', title: 'X', columnId: 'c1', projectId: 'p1' } }, 201);
      }
      if (u.includes('/assignees') && method === 'POST') {
        assigned = JSON.parse(String(init?.body));
        return json({ data: [] });
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());
beforeEach(() => localStorage.clear());

async function pickOmar() {
  const box = screen.getByRole('combobox', { name: 'Add people' });
  await userEvent.click(box);
  await userEvent.type(box, 'om');
  await userEvent.click(await screen.findByRole('option', { name: /Omar A/ }));
}

function renderModal(props: Partial<{ onClose: () => void; onCreated: () => void }> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NewTaskModal onClose={props.onClose ?? vi.fn()} onCreated={props.onCreated} />
    </QueryClientProvider>,
  );
}

describe('NewTaskModal', () => {
  it('creates a task in the selected project and column with chosen assignees', async () => {
    const onCreated = vi.fn();
    const onClose = vi.fn();
    renderModal({ onCreated, onClose });

    await waitFor(() => expect(screen.getByRole('button', { name: /^status$/i })).toHaveTextContent('To Do'));
    await userEvent.type(screen.getByLabelText(/task title/i), 'Ship it');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Add people' })).toBeEnabled());
    await pickOmar();
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));

    await waitFor(() => expect(posted).toBeTruthy());
    // Assignees go in the create request itself — no second call, no project-owner default on top.
    expect(posted!.body).toMatchObject({ projectId: 'p1', columnId: 'c1', title: 'Ship it', assigneeIds: ['u9'] });
    expect(posted!.headers['Idempotency-Key']).toBeTruthy();
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(assigned).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it('creates a repeating task with its rule in the same request', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByRole('button', { name: /^status$/i })).toHaveTextContent('To Do'));
    await userEvent.type(screen.getByLabelText(/task title/i), 'Daily check');
    await userEvent.click(screen.getByRole('button', { name: 'Repeat' }));
    await userEvent.click(screen.getByRole('option', { name: 'Daily' }));
    await userEvent.selectOptions(screen.getByLabelText(/create the next copy/i), 'ON_SCHEDULE');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(posted).toBeTruthy());
    expect(posted!.body).toMatchObject({ title: 'Daily check', recurrenceRule: { freq: 'DAILY', interval: 1, createNext: 'ON_SCHEDULE' } });
  });

  it('fits short screens: the fields scroll between a fixed header and footer, so "Create task" stays in view', async () => {
    renderModal();
    const dialog = await screen.findByRole('dialog', { name: /new task/i });
    expect(dialog.className).toMatch(/sm:max-h-\[calc\(var\(--visible-height\)-2rem\)\]/);
    const body = screen.getByLabelText(/task title/i).closest('.overflow-y-auto')!;
    expect(body.contains(screen.getByRole('button', { name: 'Create task' }))).toBe(false);
  });

  it('leaves assigneeIds out when nobody is picked (the project default applies)', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByRole('button', { name: /^status$/i })).toHaveTextContent('To Do'));
    await userEvent.type(screen.getByLabelText(/task title/i), 'Solo');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(posted).toBeTruthy());
    expect(posted!.body).not.toHaveProperty('assigneeIds');
  });

  it('sends the company-time-zone "today" to the AI task parser', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-26T21:30:00Z')); // already Sep 27 in Muscat (UTC+4)
    try {
      renderModal();
      await waitFor(() => expect(screen.getByRole('button', { name: /^status$/i })).toHaveTextContent('To Do'));
      await userEvent.type(screen.getByLabelText(/describe it in plain english/i), 'review the report tomorrow');
      await userEvent.click(screen.getByRole('button', { name: 'Fill task details' }));
      await waitFor(() => expect(parsed).toBeTruthy());
      expect(parsed).toMatchObject({ text: 'review the report tomorrow', today: '2026-09-27' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the user create in a different column', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByRole('button', { name: /^status$/i })).toHaveTextContent('To Do'));
    await userEvent.click(screen.getByRole('button', { name: /^status$/i }));
    await userEvent.click(screen.getByRole('option', { name: 'Done' }));
    await userEvent.type(screen.getByLabelText(/task title/i), 'Done task');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(posted).toBeTruthy());
    expect(posted!.body).toMatchObject({ columnId: 'c2', title: 'Done task' });
  });

  it('shows a hint when there are no projects', async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (String(url).endsWith('/projects')) return json({ data: [] });
      return json({ data: [] });
    });
    renderModal();
    await waitFor(() => expect(screen.getByText(/create a project first/i)).toBeInTheDocument());
  });
});

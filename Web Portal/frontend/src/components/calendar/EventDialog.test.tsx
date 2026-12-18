import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventDialog, type EventDialogMode } from './EventDialog';
import { useAuthStore } from '../../stores/auth-store';
import type { CalEvent } from '../../api/calendar-layers';

/** Calendar integration: the important-event dialog (add, see, change, delete — delete asks first). */
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }>;
const event: CalEvent = { id: 'e1', title: 'Site visit — block B', kind: 'SITE_VISIT', allDay: true, start: '2027-01-12', end: '2027-01-13', location: 'Gate 3', notes: null, projectId: 'p1', projectName: 'Northwind tower', companyId: null, companyName: null, canEdit: true };

beforeEach(() => {
  calls = [];
  useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/v1/, '');
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ method, path, body });
      if (path === '/calendar/events/options') return json({ data: { projects: [{ id: 'p1', name: 'Northwind tower' }], companies: [{ id: 'c1', name: 'Contoso' }] } });
      if (path === '/calendar/events' && method === 'POST') return json({ data: { ...event, ...body, id: 'e2' } }, 201);
      if (path === '/calendar/events/e1' && method === 'DELETE') return json(null, 204);
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const wrap = (mode: EventDialogMode, onChanged = vi.fn(), onClose = vi.fn()) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <EventDialog mode={mode} timeZone="Asia/Dubai" onClose={onClose} onChanged={onChanged} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('important event dialog', () => {
  it('adds a timed company event: times in the person’s zone, the company chosen', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    wrap({ kind: 'new', day: '2027-01-14' }, onChanged);
    await user.type(screen.getByLabelText(/^Title/), 'ISO audit');
    await user.selectOptions(screen.getByLabelText(/^Type/), 'AUDIT');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Contoso (everyone)' })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText(/^For/), 'c:c1');
    await user.click(screen.getByLabelText('All day'));
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const post = calls.find((c) => c.method === 'POST')!;
    // 09:00–10:00 in Dubai (UTC+4).
    expect(post.body).toMatchObject({ title: 'ISO audit', kind: 'AUDIT', allDay: false, start: '2027-01-14T05:00:00.000Z', end: '2027-01-14T06:00:00.000Z', companyId: 'c1' });
  });

  it('asks for a title and a project or company before saving', async () => {
    const user = userEvent.setup();
    wrap({ kind: 'new', day: '2027-01-14' });
    await screen.findByRole('option', { name: 'Contoso (everyone)' });
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    expect(screen.getByText('Give the event a title.')).toBeInTheDocument();
    expect(screen.getByText('Choose a project or a company for the event.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('shows an event; delete asks first', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    wrap({ kind: 'open', event }, onChanged);
    expect(screen.getByText('Site visit')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Northwind tower' })).toHaveAttribute('href', '/projects/p1');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete this event?' });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(confirm).getByRole('button', { name: 'Delete event' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/calendar/events/e1')).toBe(true);
  });

  it('someone who may only see it gets no Edit or Delete', () => {
    wrap({ kind: 'open', event: { ...event, canEdit: false } });
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

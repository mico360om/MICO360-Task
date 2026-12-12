import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { EmailLogPage } from './EmailLogPage';
import { useAuthStore } from '../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ROWS = [
  { id: 'e1', createdAt: '2026-12-19T08:00:00.000Z', toAddress: 'ada.long.address@contoso.test', subject: 'You were mentioned', template: 'mention', status: 'QUEUED', attempts: 2, nextAttemptAt: '2026-12-19T08:06:00.000Z', error: 'The mail service had a problem (HTTP 503).', canResend: false },
  { id: 'e2', createdAt: '2026-12-19T07:00:00.000Z', toAddress: 'bo@fabrikam.test', subject: 'Task assigned', template: 'task-assigned', status: 'FAILED', attempts: 5, nextAttemptAt: null, error: 'Gave up after 5 tries.', canResend: true },
  { id: 'e3', createdAt: '2026-12-19T06:00:00.000Z', toAddress: 'cy@northwind.test', subject: 'Meeting invitation', template: 'meeting-invite', status: 'SENT', attempts: 1, nextAttemptAt: null, error: null, canResend: false },
];
let calls: { url: string; method: string }[];
let resendReply: () => Response;

beforeEach(() => {
  calls = [];
  resendReply = () => json({ data: { status: 'SENT', reason: null } });
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/resend')) return resendReply();
      if (url.includes('/email-log')) return json({ data: ROWS, meta: { total: 61, page: url.includes('page=2') ? 2 : 1, pageSize: 50, types: ['meeting-invite', 'mention', 'task-assigned'] } });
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
        <EmailLogPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const logCalls = () => calls.filter((c) => c.url.includes('/email-log') && c.method === 'GET').map((c) => c.url.slice(c.url.indexOf('/email-log')));

describe('Email log page (System Settings, administrators)', () => {
  it('lists the emails newest first: when, the full address, subject, type, status, tries and reason', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('ada.long.address@contoso.test');
    expect(rows[0]).toHaveTextContent('You were mentioned');
    expect(rows[0]).toHaveTextContent('Waiting to retry');
    expect(rows[0]).toHaveTextContent('The mail service had a problem (HTTP 503).');
    expect(rows[1]).toHaveTextContent('Failed');
    expect(rows[1]).toHaveTextContent('5');
    expect(rows[2]).toHaveTextContent('Sent');
    expect(screen.getByRole('columnheader', { name: 'Attempts' })).toBeInTheDocument();
    expect(screen.getByText('61 emails')).toBeInTheDocument();
  });

  it('filters by status, type, dates and recipient, and pages', async () => {
    renderPage();
    await screen.findByRole('table');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'FAILED');
    await waitFor(() => expect(logCalls().at(-1)).toBe('/email-log?status=FAILED'));
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'mention');
    await waitFor(() => expect(logCalls().at(-1)).toBe('/email-log?status=FAILED&template=mention'));
    await userEvent.type(screen.getByLabelText('Recipient'), 'fabrikam{Enter}');
    await waitFor(() => expect(logCalls().at(-1)).toBe('/email-log?status=FAILED&template=mention&q=fabrikam'));
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(logCalls().at(-1)).toContain('page=2'));
    // The Status filter offers the three states the owner asked for.
    const options = within(screen.getByLabelText('Status')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Any status', 'Sent', 'Waiting to retry', 'Failed']);
  });

  it('offers Send again only on failed emails with a copy, and says how it went', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    const buttons = within(table).getAllByRole('button', { name: /send again/i });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]!);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/email-log/e2/resend'))).toBe(true));
    expect(await screen.findByText(/sent again to bo@fabrikam.test/i)).toBeInTheDocument();
  });

  it('shows why Send again failed', async () => {
    resendReply = () => json({ error: { code: 'NOT_RESENDABLE', message: 'This email can’t be sent again.' } }, 409);
    renderPage();
    const table = await screen.findByRole('table');
    await userEvent.click(within(table).getByRole('button', { name: /send again/i }));
    expect(await screen.findByText('This email can’t be sent again.')).toBeInTheDocument();
  });
});

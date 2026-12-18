import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarLinksSettings } from './CalendarLinksSettings';
import { useAuthStore } from '../../stores/auth-store';

/** Calendar integration: My settings → Your other calendars (pasted Google / Outlook links). */
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Row = { id: string; name: string; color: string; hint: string; status: string; problem: string | null; lastTriedAt: string | null; lastOkAt: string | null; eventCount: number };
let rows: Row[];
let calls: Array<{ method: string; path: string; body: unknown }>;

beforeEach(() => {
  rows = [];
  calls = [];
  useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/v1/, '');
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, path, body });
      if (path === '/users/me/calendar-links/test') {
        if (body.url.includes('busy')) return json({ error: { code: 'CALENDAR_BUSY', message: 'A calendar is being read. Try again in a moment.' } }, 429);
        return json({ data: body.url.includes('broken') ? { ok: false, problem: 'NOT_FOUND' } : { ok: true, count: 12 } });
      }
      if (path === '/users/me/calendar-links' && method === 'POST') {
        const row: Row = { id: `l${rows.length + 1}`, name: body.name, color: body.color, hint: 'calendar.example.com/…', status: 'ok', problem: null, lastTriedAt: null, lastOkAt: new Date().toISOString(), eventCount: 12 };
        rows.push(row);
        return json({ data: row }, 201);
      }
      if (path.startsWith('/users/me/calendar-links/') && method === 'DELETE') {
        rows = rows.filter((r) => !path.endsWith(r.id));
        return json(null, 204);
      }
      if (path === '/users/me/calendar-links') return json({ data: rows });
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CalendarLinksSettings /></QueryClientProvider>);

describe('Your other calendars', () => {
  it('a busy reader says to try again in a moment (not "wait a minute")', async () => {
    const user = userEvent.setup();
    wrap();
    await user.click(await screen.findByRole('button', { name: 'Add a calendar' }));
    await user.type(screen.getByLabelText(/^Private iCal address/), 'https://calendar.example.com/busy.ics');
    await user.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A calendar is being read. Try again in a moment.');
  });

  it('Test says whether a link works, in plain words; Add keeps it and shows only its host', async () => {
    const user = userEvent.setup();
    wrap();
    await user.click(await screen.findByRole('button', { name: 'Add a calendar' }));
    await user.type(screen.getByLabelText(/^Name/), 'Personal');
    await user.type(screen.getByLabelText(/^Private iCal address/), 'https://calendar.example.com/broken.ics');
    await user.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was found at that link. Check the link.');
    await user.clear(screen.getByLabelText(/^Private iCal address/));
    await user.type(screen.getByLabelText(/^Private iCal address/), 'https://calendar.example.com/secret/basic.ics');
    await user.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByRole('status')).toHaveTextContent('It works: 12 events found.');
    await user.click(screen.getByRole('button', { name: 'Add calendar' }));
    const list = await screen.findByRole('list', { name: 'Your other calendars' });
    expect(within(list).getByText('Personal')).toBeInTheDocument();
    expect(within(list).getByText('calendar.example.com/…')).toBeInTheDocument();
    // The link itself is never shown again.
    expect(screen.queryByText(/secret\/basic\.ics/)).toBeNull();
    expect(calls.find((c) => c.method === 'POST' && c.path === '/users/me/calendar-links')?.body).toMatchObject({ name: 'Personal', url: 'https://calendar.example.com/secret/basic.ics' });
  });

  it('remove asks first; up to three calendars', async () => {
    rows = ['A', 'B', 'C'].map((n, i) => ({ id: `l${i + 1}`, name: n, color: '#2563eb', hint: 'calendar.example.com/…', status: i === 2 ? 'error' : 'ok', problem: i === 2 ? 'NO_ACCESS' : null, lastTriedAt: null, lastOkAt: null, eventCount: 3 }));
    const user = userEvent.setup();
    wrap();
    expect(await screen.findByText('That calendar is private. Use its secret (private) address.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a calendar' })).toBeNull();
    expect(screen.getByText(/You can add up to 3 calendars/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove A' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('A')).toBeNull());
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/users/me/calendar-links/l1')).toBe(true);
  });
});

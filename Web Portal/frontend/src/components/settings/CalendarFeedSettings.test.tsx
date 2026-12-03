import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarFeedSettings } from './CalendarFeedSettings';
import { useAuthStore } from '../../stores/auth-store';

/** 1.28 Settings → Calendar & dates → Calendar feed. */
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let url: string | null;
let calls: string[];
let n: number;

beforeEach(() => {
  url = null;
  calls = [];
  n = 0;
  useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${new URL(String(input), 'http://x').pathname.replace(/^\/api\/v1/, '')}`);
      if (String(input).endsWith('/users/me/calendar-feed')) {
        if (method === 'POST') url = `https://task.example/api/v1/calendar-feed/secret${++n}.ics`;
        if (method === 'DELETE') {
          url = null;
          return json(null, 204);
        }
        return json({ data: { url } });
      }
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CalendarFeedSettings /></QueryClientProvider>);

describe('Calendar feed', () => {
  it('explains it and makes the link on request', async () => {
    wrap();
    expect(await screen.findByText(/Add your tasks and meetings to Outlook, Google Calendar or your phone’s calendar/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Make my calendar link' }));
    const box = await screen.findByRole('textbox', { name: 'Your calendar link' });
    expect(box).toHaveValue('https://task.example/api/v1/calendar-feed/secret1.ics');
    expect(box).toHaveAttribute('readonly');
    expect(screen.getByText(/Anyone with this link can see your tasks and meetings/)).toBeInTheDocument();
  });

  it('Copy puts the link on the clipboard', async () => {
    url = 'https://task.example/api/v1/calendar-feed/secret0.ics';
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    wrap();
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(write).toHaveBeenCalledWith('https://task.example/api/v1/calendar-feed/secret0.ics');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('Reset link asks first, then shows a new link', async () => {
    url = 'https://task.example/api/v1/calendar-feed/secret0.ics';
    wrap();
    await userEvent.click(await screen.findByRole('button', { name: 'Reset link' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('The old link stops working');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset link' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Your calendar link' })).toHaveValue('https://task.example/api/v1/calendar-feed/secret1.ics'));
  });

  it('Turn off asks first, then the link is gone', async () => {
    url = 'https://task.example/api/v1/calendar-feed/secret0.ics';
    wrap();
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('button', { name: 'Make my calendar link' })).toBeInTheDocument();
    expect(calls).toContain('DELETE /users/me/calendar-feed');
  });
});

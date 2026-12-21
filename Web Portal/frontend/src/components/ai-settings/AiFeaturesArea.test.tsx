import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AI_FEATURE_GROUPS, AiFeaturesArea } from './AiFeaturesArea';
import { useAuthStore } from '../../stores/auth-store';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
let puts: Array<{ url: string; body: { value: unknown } }> = [];
let stored: Record<string, unknown> = {};

beforeEach(() => {
  puts = [];
  stored = { 'aiFeatures.smartReply': false };
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { value: unknown };
        const key = decodeURIComponent(u.split('/system-settings/')[1] ?? '');
        puts.push({ url: u, body });
        stored[key] = body.value;
        return json({ data: { key, value: body.value } });
      }
      if (u.includes('/companies')) return json({ data: [] });
      return json({ data: Object.entries(stored).map(([key, value]) => ({ key, value })) });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AiFeaturesArea />
    </QueryClientProvider>,
  );
}

describe('AI Management → AI features (1.41.0: one area for every AI switch)', () => {
  it('groups the switches by Daily work, Projects, Meetings, Rooms and Language & files', async () => {
    renderIt();
    expect(await screen.findByRole('heading', { name: 'AI features' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Meetings' }); // its card loads on its own
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(['Daily work', 'Projects', 'Meetings', 'Rooms', 'Language & files']);
    // Every key once, across all the groups.
    const keys = AI_FEATURE_GROUPS.flatMap((g) => g.rows.map((r) => r.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('shows each switch as saved (unset = its default) and saves a change at once', async () => {
    renderIt();
    const daily = (await screen.findByRole('heading', { name: 'Daily work' })).closest('section')!;
    await waitFor(() => expect(within(daily).getByRole('switch', { name: 'Smart reply' })).toHaveAttribute('aria-checked', 'false'));
    expect(within(daily).getByRole('switch', { name: 'Morning brief' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Weekly early-warning notice' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Monthly room usage email' })).toHaveAttribute('aria-checked', 'false');

    await userEvent.click(screen.getByRole('switch', { name: 'Translate with AI' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.url).toContain('/system-settings/aiFeature.translate');
    expect(puts[0]!.body).toEqual({ value: false });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Translate with AI' })).toHaveAttribute('aria-checked', 'false'));
  });

  it('counts what is on in each group, and finds a switch by its name or what it does', async () => {
    renderIt();
    const daily = (await screen.findByRole('heading', { name: 'Daily work' })).closest('section')!;
    expect(await within(daily).findByText('3 of 4 on')).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: 'Search AI features' });
    await userEvent.type(search, 'handwritten');
    expect(screen.getAllByRole('switch').map((s) => s.getAttribute('aria-label'))).toEqual(['Inbox to tasks']);
    await userEvent.clear(search);
    await userEvent.type(search, 'zzz');
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('switch', { name: 'Morning brief' })).toBeInTheDocument();
  });
});

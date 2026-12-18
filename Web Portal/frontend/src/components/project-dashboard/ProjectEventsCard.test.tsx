import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProjectEventsCard } from './ProjectEventsCard';
import { useAuthStore } from '../../stores/auth-store';

// Calendar integration (review, 18 Dec 2026): "+ Event" on the project dashboard starts on today in the person's zone.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/v1/, '');
      if (path === '/projects/p1/calendar-events') return json({ data: { events: [], canAdd: true } });
      if (path === '/calendar/events/options') return json({ data: { projects: [{ id: 'p1', name: 'Northwind tower' }], companies: [] } });
      return json({ data: null });
    }),
  );
  // 21:30 UTC on 10 Jan = already 11 Jan in Muscat.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T21:30:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

describe('ProjectEventsCard', () => {
  it('a new event starts on today in the person’s time zone, not in UTC', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <ProjectEventsCard projectId="p1" timeZone="Asia/Muscat" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: '+ Event' }));
    expect(await screen.findByLabelText('First day')).toHaveValue('2027-01-11');
  });
});

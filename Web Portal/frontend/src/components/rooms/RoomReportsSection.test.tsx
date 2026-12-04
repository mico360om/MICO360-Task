import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomReportsSection } from './RoomReportsSection';
import { useAuthStore } from '../../stores/auth-store';

// Owner, 4 Dec 2026: "a complete room booking record with complete report" — Reports › Meeting rooms › Bookings
// list: filters for a room, a person and a status (blank: all), the totals above, and a wide table that scrolls
// sideways on its own (never the page).
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let asked: URL[];
const RECORD = {
  kind: 'bookings',
  title: 'Room bookings',
  from: '2027-01-01',
  to: '2027-01-31',
  columns: [
    { key: 'day', header: 'Date' },
    { key: 'title', header: 'Meeting or booking' },
    { key: 'used', header: 'Used minutes', kind: 'integer' },
    { key: 'status', header: 'Status' },
    { key: 'meetingStatus', header: 'Meeting status' },
    { key: 'cancelledBy', header: 'Cancelled by' },
  ],
  rows: [
    { day: '12 Jan 2027', title: 'Fabrikam site visit (Private)', used: 45, status: 'Booked', meetingStatus: 'Deleted', cancelledBy: null },
    { day: '13 Jan 2027', title: 'Catch-up', used: null, status: 'Cancelled', meetingStatus: null, cancelledBy: 'Not recorded' },
  ],
  summary: [
    { label: 'Bookings', value: '1' },
    { label: 'Hours used', value: '0.8' },
  ],
};

beforeEach(() => {
  asked = [];
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = new URL(String(url), 'http://x');
      asked.push(u);
      const route = u.pathname.replace(/^\/api\/v1/, '');
      if (route === '/admin/buildings') return json({ data: [{ id: 'b1', companyId: 'c1', companies: 'all', name: 'HQ', timeZone: null, roomCount: 1 }] });
      if (route === '/admin/rooms') return json({ data: [{ id: 'r1', name: 'Room 1', buildingId: 'b1', archived: false }, { id: 'r2', name: 'Old room', buildingId: 'b1', archived: true }] });
      if (route === '/users/directory') return json({ data: [{ id: 'u2', username: 'sara', firstName: 'Sara', lastName: 'Ali', avatarUrl: null, active: true }] });
      if (route.startsWith('/reports/rooms/')) return json({ data: route.endsWith('/bookings') ? RECORD : { ...RECORD, kind: 'usage', title: 'Room usage', summary: undefined } });
      return json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

const renderSection = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoomReportsSection />
    </QueryClientProvider>,
  );

async function openBookings(user: ReturnType<typeof userEvent.setup>) {
  renderSection();
  await user.click(screen.getByRole('button', { name: 'Show room reports' }));
  await user.selectOptions(screen.getByLabelText('Report'), 'bookings');
}

describe('Reports › Meeting rooms — the bookings record', () => {
  it('room, person and status filters (blank = all) are sent with the report', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Old room (archived)' })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Room'), 'r2');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Sara Ali' })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Person'), 'u2');
    await user.selectOptions(screen.getByLabelText('Status'), 'CANCELLED');
    await waitFor(() => {
      const last = asked.filter((u) => u.pathname.endsWith('/reports/rooms/bookings')).at(-1)!;
      expect(Object.fromEntries(last.searchParams)).toMatchObject({ roomId: 'r2', personId: 'u2', status: 'CANCELLED' });
    });
    expect(screen.getByLabelText('Status')).toHaveDisplayValue('Cancelled');
    await user.selectOptions(screen.getByLabelText('Status'), '');
    await waitFor(() => expect(asked.filter((u) => u.pathname.endsWith('/reports/rooms/bookings')).at(-1)!.searchParams.has('status')).toBe(false));
  });

  it('shows the totals above the table; the wide table scrolls sideways on its own', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    const totals = await screen.findByRole('list', { name: 'Totals' });
    expect(within(totals).getByText('Bookings')).toBeInTheDocument();
    expect(within(totals).getByText('0.8')).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Fabrikam site visit (Private)')).toBeInTheDocument();
    const scroller = table.parentElement!;
    expect(scroller.className.split(' ')).toEqual(expect.arrayContaining(['overflow-x-auto', 'max-w-full']));
  });

  it('owner, 4 Dec 2026: a Meeting status column ("Deleted" for a meeting in the Recycle Bin; a dash for a room booked on its own)', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.slice(headers.indexOf('Status'), headers.indexOf('Status') + 2)).toEqual(['Status', 'Meeting status']);
    const [, first, second] = within(table).getAllByRole('row');
    expect(within(first!).getByText('Deleted')).toBeInTheDocument();
    expect(within(second!).getAllByRole('cell')[headers.indexOf('Meeting status')]).toHaveTextContent('—');
    expect(within(second!).getByText('Not recorded')).toBeInTheDocument();
  });

  it('the person and status filters are only for the bookings record', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(screen.getByRole('button', { name: 'Show room reports' }));
    expect(screen.queryByLabelText('Person')).toBeNull();
    expect(screen.queryByLabelText('Status')).toBeNull();
    expect(screen.getByLabelText('Room')).toBeInTheDocument();
  });
});

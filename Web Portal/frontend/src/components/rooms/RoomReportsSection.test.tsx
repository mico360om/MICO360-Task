import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    { id: 'bk1', day: '12 Jan 2027', title: 'Fabrikam site visit (Private)', used: 45, status: 'Booked', meetingStatus: 'Deleted', cancelledBy: null },
    { id: 'bk2', day: '13 Jan 2027', title: 'Catch-up', used: null, status: 'Cancelled', meetingStatus: null, cancelledBy: 'Not recorded' },
  ],
  summary: [
    { label: 'Bookings', value: '1' },
    { label: 'Hours used', value: '0.8' },
  ],
  insights: {
    totals: { name: 'All bookings', bookings: 2, hoursBooked: 1, hoursUsed: 0.8, noShows: 0 },
    byRoom: [{ name: 'Room 1 · HQ', bookings: 2, hoursBooked: 1, hoursUsed: 0.8, noShows: 0 }],
    byCompany: [{ name: 'Contoso', bookings: 2, hoursBooked: 1, hoursUsed: 0.8, noShows: 0 }],
    byProject: [{ name: 'Northwind tower', bookings: 2, hoursBooked: 1, hoursUsed: 0.8, noShows: 0 }],
    byOrganizer: [{ name: 'Sara Ali', bookings: 2, hoursBooked: 1, hoursUsed: 0.8, noShows: 0 }],
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day) => ({ day, bookings: day === 'Tuesday' ? 2 : 0 })),
    heat: { hours: [8, 9, 10], rows: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day) => ({ day, counts: day === 'Tuesday' ? [0, 2, 1] : [0, 0, 0] })), max: 2 },
    overTime: { unit: 'day', points: [{ key: '2027-01-12', label: '12 Jan', bookings: 1, hours: 1 }, { key: '2027-01-13', label: '13 Jan', bookings: 1, hours: 0 }] },
    ways: [{ way: 'Website', bookings: 1 }, { way: 'Door screen', bookings: 0 }, { way: 'Meeting', bookings: 1 }, { way: 'From the desk', bookings: 0 }],
    outcomes: { changed: 1, cancelled: 1, declined: 0, released: 0 },
  },
};
const HISTORY = {
  id: 'bk1', day: '12 Jan 2027', time: '9:00 AM–10:00 AM', room: 'Room 1 · HQ', title: 'Fabrikam site visit (Private)', status: 'Booked', organizer: 'Sara Ali', company: 'Contoso', project: 'Northwind tower',
  steps: [
    { at: '2027-01-10T03:00:00Z', when: '10 Jan 2027, 7:00 AM', what: 'Booked', details: ['Room 2 · HQ'], who: 'Sara Ali', where: 'Website' },
    { at: '2027-01-11T03:00:00Z', when: '11 Jan 2027, 7:00 AM', what: 'Changed', details: ['Room: Room 2 · HQ → Room 1 · HQ'], who: 'Acme Admin', where: 'Website' },
    { at: '2027-01-12T05:00:00Z', when: '12 Jan 2027, 9:00 AM', what: 'Released — nobody checked in', details: [], who: 'The system', where: 'By itself' },
  ],
  note: 'Changes before 6 Dec 2026 weren’t recorded.',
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
      if (route === '/companies') return json({ data: [{ id: 'c1', name: 'Contoso', code: 'CON', status: 'ACTIVE' }, { id: 'c2', name: 'Fabrikam', code: 'FAB', status: 'ACTIVE' }] });
      if (route === '/projects') return json({ data: [{ id: 'p1', name: 'Northwind tower', mainCompanyId: 'c1', companies: [{ id: 'c1', name: 'Contoso', code: 'CON' }] }, { id: 'p2', name: 'Fabrikam depot', mainCompanyId: 'c2', companies: [{ id: 'c2', name: 'Fabrikam', code: 'FAB' }] }] });
      if (route === '/reports/rooms/bookings/bk1/history') return json({ data: HISTORY });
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
    const table = await screen.findByRole('table', { name: 'Room bookings' });
    expect(within(table).getByText('Fabrikam site visit (Private)')).toBeInTheDocument();
    const scroller = table.parentElement!;
    expect(scroller.className.split(' ')).toEqual(expect.arrayContaining(['overflow-x-auto', 'max-w-full']));
  });

  it('owner, 4 Dec 2026: a Meeting status column ("Deleted" for a meeting in the Recycle Bin; a dash for a room booked on its own)', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    const table = await screen.findByRole('table', { name: 'Room bookings' });
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.slice(headers.indexOf('Status'), headers.indexOf('Status') + 2)).toEqual(['Status', 'Meeting status']);
    const [, first, second] = within(table).getAllByRole('row');
    expect(within(first!).getByText('Deleted')).toBeInTheDocument();
    expect(within(second!).getAllByRole('cell')[headers.indexOf('Meeting status')]).toHaveTextContent('—');
    expect(within(second!).getByText('Not recorded')).toBeInTheDocument();
  });

  // 1.34.1 (review 7 Dec 2026, row 67 item 6).
  it('1.34.1: a From day after the To day says so — no old table, and nothing to export until it is fixed', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    await screen.findByRole('table', { name: 'Room bookings' });
    const to = (screen.getByLabelText('To') as HTMLInputElement).value;
    const later = new Date(`${to}T00:00:00Z`);
    later.setUTCDate(later.getUTCDate() + 3);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: later.toISOString().slice(0, 10) } });
    expect(await screen.findByText('The From day is after the To day. Pick a From day on or before the To day.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Room bookings' })).toBeNull();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
  });

  it('the person and status filters are only for the bookings record', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(screen.getByRole('button', { name: 'Show room reports' }));
    expect(screen.queryByLabelText('Person')).toBeNull();
    expect(screen.queryByLabelText('Status')).toBeNull();
    expect(screen.getByLabelText('Room')).toBeInTheDocument();
  });

  it('1.34.0: Company and Project filters (blank = all); a company narrows the projects offered', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Fabrikam' })).toBeInTheDocument());
    expect(screen.getByLabelText('Company')).toHaveDisplayValue('All companies');
    expect(screen.getByLabelText('Project')).toHaveDisplayValue('All projects');
    await user.selectOptions(screen.getByLabelText('Company'), 'c1');
    expect(within(screen.getByLabelText('Project')).queryByRole('option', { name: 'Fabrikam depot' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Project'), 'p1');
    await waitFor(() => {
      const last = asked.filter((u) => u.pathname.endsWith('/reports/rooms/bookings')).at(-1)!;
      expect(Object.fromEntries(last.searchParams)).toMatchObject({ companyId: 'c1', projectId: 'p1' });
    });
    await user.selectOptions(screen.getByLabelText('Company'), '');
    await waitFor(() => {
      const last = asked.filter((u) => u.pathname.endsWith('/reports/rooms/bookings')).at(-1)!;
      expect(last.searchParams.has('companyId')).toBe(false);
    });
  });

  it('1.34.0: the summaries and charts above the list — tables, busiest days and hours (numbers, not colour alone), over time, how bookings were made', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    const summaries = await screen.findByRole('region', { name: 'Summaries and charts' });
    for (const name of ['Totals by room', 'Totals by company', 'Totals by project', 'Totals by organizer']) expect(within(summaries).getByRole('table', { name })).toBeInTheDocument();
    expect(within(within(summaries).getByRole('table', { name: 'Totals by project' })).getByText('Northwind tower')).toBeInTheDocument();
    const days = within(summaries).getByRole('list', { name: 'Bookings by weekday' });
    expect(within(days).getByText('Tuesday')).toBeInTheDocument();
    const heat = within(summaries).getByRole('table', { name: /Busiest hours/ });
    const tue = within(heat).getByRole('rowheader', { name: 'Tuesday' }).closest('tr')!;
    expect(within(tue).getAllByRole('cell').map((c) => c.textContent)).toEqual(['', '2', '1']);
    await user.click(within(summaries).getByText('Show the numbers'));
    expect(within(summaries).getByRole('table', { name: /Bookings and hours per day/ })).toBeInTheDocument();
    const ways = within(summaries).getByRole('list', { name: 'How bookings were made' });
    expect(within(ways).getByText('From the desk')).toBeInTheDocument();
    expect(within(summaries).getByText('Changed')).toBeInTheDocument();
    expect(within(summaries).getByText('Released for no check-in')).toBeInTheDocument();
  });

  it('1.34.0: clicking a booking opens its history — what, who, where and when; the note when changes weren’t recorded', async () => {
    const user = userEvent.setup();
    await openBookings(user);
    const table = await screen.findByRole('table', { name: 'Room bookings' });
    await user.click(within(table).getByRole('button', { name: /Fabrikam site visit \(Private\)/ }));
    const panel = await screen.findByRole('dialog', { name: /History/ });
    await waitFor(() => expect(within(panel).getByText('Room: Room 2 · HQ → Room 1 · HQ')).toBeInTheDocument());
    const steps = within(panel).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[1]).toHaveTextContent('Changed');
    expect(steps[1]).toHaveTextContent('Acme Admin');
    expect(steps[1]).toHaveTextContent('Website');
    expect(steps[1]).toHaveTextContent('11 Jan 2027, 7:00 AM');
    expect(steps[2]).toHaveTextContent('By itself');
    expect(within(panel).getByText('Changes before 6 Dec 2026 weren’t recorded.')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Reports date range (16 Dec 2026): the page’s period drives the room reports', () => {
  it('given the page’s range, it reports and exports that period and shows no date boxes of its own', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RoomReportsSection range={{ from: '2027-01-01', to: '2027-01-31' }} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Show room reports' }));
    await waitFor(() => {
      const last = asked.filter((u) => u.pathname.endsWith('/reports/rooms/usage')).at(-1)!;
      expect(Object.fromEntries(last.searchParams)).toMatchObject({ from: '2027-01-01', to: '2027-01-31' });
    });
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(screen.queryByLabelText('To')).toBeNull();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => {
      const file = asked.find((u) => u.pathname.endsWith('/reports/rooms/usage.xlsx'))!;
      expect(Object.fromEntries(file.searchParams)).toMatchObject({ from: '2027-01-01', to: '2027-01-31' });
    });
  });
});

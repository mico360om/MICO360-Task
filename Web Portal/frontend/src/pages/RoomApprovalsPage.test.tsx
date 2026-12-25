import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomApprovalsPage } from './RoomApprovalsPage';
import { useAuthStore } from '../stores/auth-store';

// 1.28 Meeting rooms stage 1b: Admin › Room approvals — approve, or decline with a reason.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let posted: Array<{ url: string; body: unknown }>;
let declineFails = false;
const ROOM = { id: 'r1', name: 'Boardroom', label: 'Boardroom · HQ', buildingId: 'h1', buildingName: 'HQ', floor: '3', capacity: 6, equipment: ['Screen', 'Video call', 'Whiteboard', 'Phone', 'Speakers'], colour: null, defaultLength: 60, timeZone: 'Asia/Muscat', coverUrl: null, seatingStyle: 'BOARDROOM' };
const ROW = { id: 'b1', roomId: 'r1', roomLabel: 'Boardroom · HQ', meetingId: null, title: 'Fabrikam visit', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', timeZone: 'Asia/Muscat', repeating: false, room: ROOM, requestedAt: '2027-01-10T05:30:00.000Z', organizerJobTitle: 'Site engineer', invited: null, private: false };
let rowsToSend: unknown[] = [ROW];

beforeEach(() => {
  posted = [];
  declineFails = false;
  rowsToSend = [ROW];
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      posted.push({ url: String(url), body });
      if (declineFails && body.decision === 'decline') return json({ error: { code: 'CONFLICT', message: 'This booking was already decided by someone else.' } }, 409);
      return json({ data: { decided: 1 } });
    }
    if (String(url).includes('/admin/room-approvals')) {
      return json({ data: rowsToSend });
    }
    return json({ data: [] });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RoomApprovalsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Room approvals', () => {
  it('lists waiting bookings in the building’s time; Approve sends the decision', async () => {
    renderPage();
    expect(await screen.findByText('Fabrikam visit')).toBeTruthy();
    const card = screen.getByRole('listitem', { name: /Fabrikam visit/ });
    expect(card.textContent).toContain('Tue, 12 Jan 2027');
    expect(card.textContent).toContain('10:00 AM – 11:00 AM');
    expect(card.textContent).toContain('Omar Haddad');
    await userEvent.click(screen.getByRole('button', { name: /^Approve Fabrikam visit/ }));
    await waitFor(() => expect(posted).toContainEqual({ url: expect.stringContaining('/admin/room-approvals/decide'), body: { ids: ['b1'], decision: 'approve' } }));
  });

  it('Decline needs a reason', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Decline Fabrikam visit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Decline the booking' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Decline' }).at(-1)!);
    expect(dialog.textContent).toContain('Say why the booking is declined.');
    await userEvent.type(screen.getByLabelText(/Reason/), 'The board meets then.');
    await userEvent.click(screen.getAllByRole('button', { name: 'Decline' }).at(-1)!);
    await waitFor(() => expect(posted[0]?.body).toEqual({ ids: ['b1'], decision: 'decline', reason: 'The board meets then.' }));
  });

  it('a decision refreshes the rooms and the meetings (a linked meeting shows “Pending approval”)', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, 'invalidateQueries');
    renderPage(client);
    await userEvent.click(await screen.findByRole('button', { name: /^Approve Fabrikam visit/ }));
    await waitFor(() => expect(posted.length).toBe(1));
    await waitFor(() => {
      const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
      expect(keys).toContain(JSON.stringify(['rooms']));
      expect(keys).toContain(JSON.stringify(['meetings']));
      expect(keys).toContain(JSON.stringify(['meeting']));
    });
  });

  it('after “Say why”, a reason sent and refused shows the server’s words, not the old hint', async () => {
    declineFails = true;
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Decline Fabrikam visit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Decline the booking' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Decline' }).at(-1)!);
    expect(dialog.textContent).toContain('Say why the booking is declined.');
    await userEvent.type(screen.getByLabelText(/Reason/), 'The board meets then.');
    await userEvent.click(screen.getAllByRole('button', { name: 'Decline' }).at(-1)!);
    await waitFor(() => expect(dialog.textContent).toContain('This booking was already decided by someone else.'));
    expect(dialog.textContent).not.toContain('Say why the booking is declined.');
  });

  it('each booking shows the room’s details: building, floor, seats, seating, equipment, length, who asked and when', async () => {
    renderPage();
    const card = await screen.findByRole('listitem', { name: /Fabrikam visit/ });
    const text = card.textContent ?? '';
    expect(text).toContain('Boardroom');
    expect(text).toContain('HQ');
    expect(text).toContain('Floor 3');
    expect(text).toContain('6 seats');
    expect(text).toContain('Boardroom seating');
    // 16 Dec 2026: the plain names (as on the door), the common ones first; four, then "+1 more".
    for (const item of ['TV screen', 'Video calls', 'Speakers', 'Whiteboard']) expect(text).toContain(item);
    expect(text).toContain('+1 more');
    const facilities = within(card).getByRole('list', { name: 'Facilities' });
    expect(facilities.querySelectorAll('[data-facility-icon]').length).toBe(4);
    expect(text).toContain('1 hour');
    expect(text).toContain('Site engineer');
    expect(text).toMatch(/Asked for.*10 Jan 2027/);
    expect(screen.getByRole('button', { name: 'Room details: Boardroom · HQ' })).toBeTruthy();
  });

  it('a meeting shows how many are invited and warns when they don’t fit the room; private bookings are marked', async () => {
    rowsToSend = [{ ...ROW, meetingId: 'm1', title: 'Site review', invited: 8, private: true }];
    renderPage();
    const card = await screen.findByRole('listitem', { name: /Site review/ });
    expect(card.textContent).toContain('8 people invited');
    expect(card.textContent).toContain('More people than seats');
    expect(card.textContent).toContain('Private');
    expect(screen.getByRole('link', { name: 'Site review' }).getAttribute('href')).toBe('/meetings/m1');
  });

  it('Approve all asks first, naming the number: Cancel changes nothing, the answer approves them all', async () => {
    rowsToSend = [ROW, { ...ROW, id: 'b2', title: 'Northwind call' }, { ...ROW, id: 'b3', title: 'Contoso review' }];
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve all 3' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Approve all 3 bookings?' });
    expect(ask).toHaveTextContent('Are you sure?');
    expect(posted).toEqual([]);
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(posted).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Approve all 3' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Approve all' }));
    await waitFor(() => expect(posted.map((p) => p.body)).toEqual([{ ids: ['b1', 'b2', 'b3'], decision: 'approve' }]));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('says a manager or an administrator approves', async () => {
    renderPage();
    expect(await screen.findByText(/^Bookings of rooms that need a manager’s or administrator’s approval\./)).toBeInTheDocument();
  });
});

/** Learn this feature (owner, Dec 2026): which module the page's link asks for. */
const learnAsked = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([u]) => new URL(String(u), 'http://x'))
    .filter((u) => u.pathname.endsWith('/training/learn'));

describe('Learn this feature (owner, Dec 2026)', () => {
  it('asks for the administrators’ module', async () => {
    renderPage();
    await waitFor(() => expect(learnAsked().length).toBeGreaterThan(0));
    expect(learnAsked()[0]!.searchParams.get('module')).toBe('rooms');
    expect(learnAsked()[0]!.searchParams.get('for')).toBe('admins');
  });
});

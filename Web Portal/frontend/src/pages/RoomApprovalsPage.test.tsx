import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomApprovalsPage } from './RoomApprovalsPage';
import { useAuthStore } from '../stores/auth-store';

// 1.28 Meeting rooms stage 1b: Admin › Room approvals — approve, or decline with a reason.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let posted: Array<{ url: string; body: unknown }>;
let declineFails = false;

beforeEach(() => {
  posted = [];
  declineFails = false;
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      posted.push({ url: String(url), body });
      if (declineFails && body.decision === 'decline') return json({ error: { code: 'CONFLICT', message: 'This booking was already decided by someone else.' } }, 409);
      return json({ data: { decided: 1 } });
    }
    if (String(url).includes('/admin/room-approvals')) {
      return json({ data: [{ id: 'b1', roomId: 'r1', roomLabel: 'Boardroom · HQ', meetingId: null, title: 'Fabrikam visit', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', timeZone: 'Asia/Muscat', repeating: false }] });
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
    expect(screen.getByText(/Boardroom · HQ · Tue, 12 Jan 2027, 10:00 AM – 11:00 AM · Omar Haddad/)).toBeTruthy();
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
});

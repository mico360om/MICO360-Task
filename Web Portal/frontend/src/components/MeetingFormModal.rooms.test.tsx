import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MeetingFormModal } from './MeetingFormModal';
import type { Meeting } from '../api/meetings';
import type { RoomAvailability } from '../api/rooms';
import { useAuthStore } from '../stores/auth-store';

/** 1.28 Meeting rooms in the meeting form: pick a room, the place and end follow; a taken room is refused. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
const room1: RoomAvailability = {
  id: 'r1', name: 'Room 1', label: 'Room 1 · HQ', buildingId: 'b1', buildingName: 'HQ', floor: null, capacity: 8, equipment: [], colour: null,
  defaultLength: 45, timeZone: 'Asia/Muscat', free: true, busyWith: null,
};
let calls: { url: string; method: string; body?: Record<string, unknown> }[];
let saveReply: { status: number; body: unknown };

beforeEach(() => {
  calls = [];
  saveReply = { status: 201, body: { data: { id: 'm-new' } } };
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'o@contoso.test', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: 'MICO360', companyName: 'MICO', serverTime: new Date().toISOString(), microsoftTeams: false } });
    if (u.includes('/rooms/availability')) return json({ data: [room1] });
    if (u.endsWith('/meetings/free-times')) return json({ data: { suggestions: [], clashes: [], day: [], workingHours: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } } });
    if ((u.endsWith('/meetings') && method === 'POST') || (u.includes('/meetings/') && method === 'PUT')) return json(saveReply.body, saveReply.status);
    return json({ data: [] });
  }));
});
afterEach(() => vi.restoreAllMocks());

const baseMeeting: Meeting = {
  id: 'm1', title: 'Weekly sync', description: null, category: null, status: 'SCHEDULED', projectId: null, organizerId: 'u1',
  location: 'Room 1 · HQ', onlineLink: null, startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', timeZone: 'Asia/Muscat',
  recurrenceRule: null, recurrenceParentId: null, templateId: null, transcript: null, invitesSentAt: null, reminderSentAt: null,
  createdById: 'u1', createdAt: '', updatedAt: '', roomId: 'r1', room: { id: 'r1', label: 'Room 1 · HQ' }, roomBooking: { status: 'CONFIRMED', clashNote: null },
  canEdit: true, canManage: true,
} as Meeting;

function renderModal(meeting?: Meeting) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const invalidated = vi.spyOn(qc, 'invalidateQueries');
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MeetingFormModal meeting={meeting} defaultStart={meeting ? undefined : '2027-01-12T06:00:00.000Z'} onClose={onClose} onSaved={onSaved} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose, onSaved, invalidated };
}
const sentOf = (method: string) => calls.find((c) => c.method === method && /\/meetings(\/m1)?(\?.*)?$/.test(c.url.replace(/\?.*$/, '')))?.body;

describe('the meeting form’s Room (1.28)', () => {
  it('picking a room fills the place; the room is saved with the meeting', async () => {
    renderModal();
    await userEvent.type(screen.getByLabelText(/Title/), 'Design review');
    const select = await screen.findByLabelText('Room');
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(2));
    await userEvent.selectOptions(select, 'r1');
    expect(screen.getByLabelText('Location')).toHaveValue('Room 1 · HQ');
    await userEvent.click(screen.getByRole('button', { name: /Schedule meeting/ }));
    await waitFor(() => expect(sentOf('POST')).toBeTruthy());
    expect(sentOf('POST')).toMatchObject({ roomId: 'r1', location: 'Room 1 · HQ' });
  });

  it('a meeting with a room needs an end time', async () => {
    renderModal({ ...baseMeeting, endAt: null });
    await screen.findByLabelText('Room');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(await screen.findByText('A meeting with a room needs an end time.')).toBeInTheDocument();
    expect(sentOf('PUT')).toBeUndefined();
  });

  it('a room taken at that time: the server’s words, and the form stays open', async () => {
    saveReply = { status: 409, body: { error: { code: 'ROOM_TAKEN', message: 'Room 1 · HQ is booked at that time — pick another time or room.' } } };
    const { onClose } = renderModal(baseMeeting);
    await screen.findByLabelText('Room');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(await screen.findByText('Room 1 · HQ is booked at that time — pick another time or room.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('saved, but some dates’ room was taken: those dates are listed, each to open and pick another room', async () => {
    saveReply = { status: 200, body: { data: { ...baseMeeting, roomClashes: [{ meetingId: 'm7', startAt: '2027-01-19T06:00:00.000Z', roomLabel: 'Room 1 · HQ' }] } } };
    const { onClose, onSaved } = renderModal(baseMeeting);
    await screen.findByLabelText('Room');
    await userEvent.type(screen.getByLabelText(/Title/), ' (moved)');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    const panel = await screen.findByRole('region', { name: 'These dates have no room' });
    expect(within(panel).getByRole('link', { name: /Tue 19 Jan/ })).toHaveAttribute('href', '/meetings/m7');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    expect(onSaved).toHaveBeenCalledWith('m1');
    expect(onClose).toHaveBeenCalled();
  });

  it('saving a meeting refreshes the rooms (their bookings and the approvals list)', async () => {
    const { onClose, invalidated } = renderModal(baseMeeting);
    await screen.findByLabelText('Room');
    await userEvent.type(screen.getByLabelText(/Title/), ' (moved)');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invalidated.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))).toContain(JSON.stringify(['rooms']));
  });

  it('opening a date from the “no room” list closes the form (it would cover the other meeting)', async () => {
    saveReply = { status: 200, body: { data: { ...baseMeeting, roomClashes: [{ meetingId: 'm7', startAt: '2027-01-19T06:00:00.000Z', roomLabel: 'Room 1 · HQ' }] } } };
    const { onClose } = renderModal(baseMeeting);
    await screen.findByLabelText('Room');
    await userEvent.type(screen.getByLabelText(/Title/), ' (moved)');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    const panel = await screen.findByRole('region', { name: 'These dates have no room' });
    await userEvent.click(within(panel).getByRole('link', { name: /Tue 19 Jan/ }));
    expect(onClose).toHaveBeenCalled();
  });

  it('someone invited (not an organizer) sees the room but can’t change it', async () => {
    renderModal({ ...baseMeeting, canManage: false } as Meeting);
    expect(await screen.findByText('Only the meeting’s organizers can change the room.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Room')).toBeNull();
  });
});

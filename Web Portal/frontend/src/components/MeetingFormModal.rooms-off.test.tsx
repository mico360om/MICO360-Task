import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MeetingFormModal } from './MeetingFormModal';
import type { Meeting } from '../api/meetings';
import { useAuthStore } from '../stores/auth-store';

/** Owner, Dec 2026: meeting rooms turned off (System Settings) — the meeting form has no Room; the place in words stays. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
let calls: { url: string; method: string; body?: Record<string, unknown> }[];

beforeEach(() => {
  calls = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'o@contoso.test', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: 'MICO360', companyName: 'MICO', serverTime: new Date().toISOString(), microsoftTeams: false, roomsEnabled: false } });
    if (u.endsWith('/meetings/free-times')) return json({ data: { suggestions: [], clashes: [], day: [], workingHours: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } } });
    if (u.endsWith('/meetings') && method === 'POST') return json({ data: { id: 'm-new' } }, 201);
    if (u.includes('/meetings/') && method === 'PUT') return json({ data: { id: 'm1' } });
    return json({ data: [] });
  }));
});
afterEach(() => vi.restoreAllMocks());

const withRoom: Meeting = {
  id: 'm1', title: 'Weekly sync', description: null, category: null, status: 'SCHEDULED', projectId: null, organizerId: 'u1',
  location: 'Room 1 · HQ', onlineLink: null, startAt: '2027-01-12T06:00:00.000Z', endAt: null, timeZone: 'Asia/Muscat',
  recurrenceRule: null, recurrenceParentId: null, templateId: null, transcript: null, invitesSentAt: null, reminderSentAt: null,
  createdById: 'u1', createdAt: '', updatedAt: '', roomId: 'r1', roomPrivate: true,
  canEdit: true, canManage: true,
} as Meeting;

function renderModal(meeting?: Meeting) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MeetingFormModal meeting={meeting} defaultStart={meeting ? undefined : '2027-01-12T06:00:00.000Z'} onClose={vi.fn()} onSaved={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const sentOf = (method: string) => calls.find((c) => c.method === method && /\/meetings(\/m1)?$/.test(c.url.replace(/\?.*$/, '')))?.body;

describe('the meeting form while meeting rooms are off', () => {
  it('a new meeting: no Room to pick, no rooms asked for; the place is saved in words', async () => {
    renderModal();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/config'))).toBe(true));
    await userEvent.type(screen.getByLabelText(/Title/), 'Design review');
    await userEvent.type(screen.getByLabelText('Location'), 'Head office');
    expect(screen.queryByLabelText('Room')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Schedule meeting/ }));
    await waitFor(() => expect(sentOf('POST')).toBeTruthy());
    expect(sentOf('POST')).toMatchObject({ location: 'Head office' });
    expect(sentOf('POST')).not.toHaveProperty('roomId');
    expect(sentOf('POST')).not.toHaveProperty('roomPrivate');
    expect(calls.some((c) => c.url.includes('/rooms'))).toBe(false);
  });

  it('a meeting that has a room: saved without an end time and without touching its room', async () => {
    renderModal(withRoom);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/config'))).toBe(true));
    expect(screen.queryByLabelText('Room')).toBeNull();
    expect(screen.queryByText(/Private — the room/)).toBeNull();
    await userEvent.type(screen.getByLabelText(/Title/), ' (moved)');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(sentOf('PUT')).toBeTruthy());
    expect(screen.queryByText('A meeting with a room needs an end time.')).toBeNull();
    expect(sentOf('PUT')).not.toHaveProperty('roomId');
    expect(sentOf('PUT')).not.toHaveProperty('roomPrivate');
  });
});

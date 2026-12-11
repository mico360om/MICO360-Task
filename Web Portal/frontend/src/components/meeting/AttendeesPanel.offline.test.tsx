import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Attendee, Meeting } from '../../api/meetings';
import { useAuthStore } from '../../stores/auth-store';
import { memoryOfflineStore } from '../../lib/offline/db';
import { createOutbox, type Outbox } from '../../lib/offline/outbox';

// Offline app (Task 12): attendance recorded in the installed app without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));

import { AttendeesPanel } from './AttendeesPanel';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const meeting = { id: 'm1', title: 'Site weekly', status: 'IN_PROGRESS', projectId: null, companyId: null, invitesSentAt: null } as unknown as Meeting;
const person = (over: Partial<Attendee>): Attendee =>
  ({ id: 'a1', meetingId: 'm1', userId: 'u1', externalName: null, externalEmail: null, role: 'REQUIRED', attendance: 'INVITED', response: 'ACCEPTED', respondedAt: null, invitedAt: null, department: null, createdAt: '', ...over }) as Attendee;
const directory = [{ id: 'u1', username: 'aisha', firstName: 'Aisha', lastName: 'Khan', avatarUrl: null }];

let writes: Array<{ method: string; url: string; body?: unknown }>;
let qc: QueryClient;
let outbox: Outbox;

beforeEach(() => {
  writes = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@acme.test', username: 'aisha', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') writes.push({ method, url: String(url), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (navigator.onLine === false) throw new TypeError('Failed to fetch');
      return method === 'PATCH' ? json({ data: person({ attendance: 'PRESENT' }) }) : json({ data: [] });
    }),
  );
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { networkMode: 'always' } } });
  qc.setQueryData(['meeting', 'm1', 'attendees'], [person({})]);
  outbox = createOutbox(memoryOfflineStore(), vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'u1', outbox, qc };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.session = null;
});

/** The meeting page's roster: read from its query (as MeetingDetailPage passes it down). */
function Roster() {
  const q = useQuery<Attendee[]>({ queryKey: ['meeting', 'm1', 'attendees'], queryFn: async () => [], enabled: false });
  return <AttendeesPanel meeting={meeting} attendees={q.data ?? []} directory={directory} loading={false} loadError={false} onRetry={() => {}} canEdit />;
}

async function markPresent(offline: boolean) {
  render(
    <QueryClientProvider client={qc}>
      <Roster />
    </QueryClientProvider>,
  );
  if (offline) vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const row = screen.getByText('Aisha Khan').closest('li')!;
  await userEvent.click(within(row).getByRole('button', { name: /^Attendance for Aisha Khan/ }));
  await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Present' }));
}

describe('AttendeesPanel offline (installed app)', () => {
  it('attendance offline queued', async () => {
    await markPresent(true);
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    expect((await outbox.list())[0]).toMatchObject({ kind: 'attendance.set', target: { type: 'meeting', id: 'm1' }, payload: { attendeeId: 'a1', attendance: 'PRESENT' }, base: { attendance: 'INVITED' } });
    expect(writes).toEqual([]);
    const row = screen.getByText('Aisha Khan').closest('li')!;
    expect(await within(row).findByRole('button', { name: 'Attendance for Aisha Khan: Present' })).toBeInTheDocument();
    expect(within(row).getByText('Waiting to send')).toBeInTheDocument();
  });

  it('online: the request as today (no base), nothing kept', async () => {
    await markPresent(false);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ attendance: 'PRESENT' });
    expect(await outbox.list()).toEqual([]);
  });

  it('a normal tab offline never queues: the change fails as today', async () => {
    env.mode = 'tab';
    await markPresent(true);
    expect(await screen.findByText(/Couldn’t save the change/)).toBeInTheDocument();
    expect(await outbox.list()).toEqual([]);
  });
});

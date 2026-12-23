import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MeetingFormModal } from './MeetingFormModal';
import { setWhen, whenOf } from '../test/date-time';
import type { Meeting } from '../api/meetings';
import { useAuthStore } from '../stores/auth-store';
import { windowWidth } from '../test/window-width';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

let calls: { url: string; method: string; body?: Record<string, unknown> }[];
const directory = [
  { id: 'u1', username: 'khalid', firstName: 'Khalid', lastName: 'Al Amri', avatarUrl: null },
  { id: 'u2', username: 'sara', firstName: 'Sara', lastName: 'Al Balushi', avatarUrl: null },
];

let freeReply: Record<string, unknown>;
/** Speed pass (Dec 2026): whether AI is set up (GET /ai/daily/status) — Describe the meeting shows only then. */
let aiReady: boolean;

beforeEach(() => {
  calls = [];
  freeReply = { suggestions: [], clashes: [], day: [], workingHours: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } };
  aiReady = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: 'MICO360', companyName: 'MICO', serverTime: new Date().toISOString() } });
    if (u.endsWith('/users/directory')) return json({ data: directory });
    if (u.endsWith('/ai/daily/status')) return json({ data: { morningBrief: false, inboxToTasks: false, smartReply: false, catchUp: false, photos: false, aiReady } });
    if (u.endsWith('/meetings/free-times')) return json({ data: freeReply });
    if (u.endsWith('/projects') && method === 'GET') {
      return json({ data: [{ id: 'p4', name: 'Pump Station Upgrade', code: 'PUMP', number: 'NWT-2026-020', status: 'ACTIVE' }, { id: 'p1', name: 'Rig Inspection', code: 'RIG1', number: null, status: 'ACTIVE' }] });
    }
    if (u.endsWith('/ai/parse-meeting')) {
      return json({
        data: {
          title: 'Weekly site review', description: null, date: '2026-10-26', startTime: '10:00', minutes: 90, recurrence: null,
          project: { id: 'p4', code: 'PUMP', number: 'NWT-2026-020', name: 'Pump Station Upgrade' }, location: 'Rig 1 site office', onlineLink: null,
          people: { found: [{ id: 'u2', name: 'Sara Al Balushi' }], choices: [], notFound: [] }, guests: [], agenda: ['Pump test results'],
        },
      });
    }
    if (u.endsWith('/ai/draft-agenda')) return json({ data: { items: [{ title: 'Valve fix', ownerId: 'u2', minutes: 20 }, { title: 'Budget', ownerId: null, minutes: 15 }] } });
    if (u.endsWith('/ai/write-meeting-description')) return json({ data: { description: 'Weekly review of the pump station site.' } });
    if (u.endsWith('/meetings/m1/attendees')) return json({ data: [{ id: 'a1', meetingId: 'm1', userId: 'u2' }, { id: 'a2', meetingId: 'm1', userId: null, externalName: 'Sami', externalEmail: 'sami@contractor.om' }] });
    if (u.endsWith('/meetings') && method === 'POST') return json({ data: { id: 'm-new' } }, 201);
    if (u.includes('/meetings/') && method === 'PUT') return json({ data: { id: 'm1' } });
    if (u.endsWith('/meetings/m3') && method === 'GET') return json({ data: { ...baseMeeting, id: 'm3', recurrenceParentId: 'm1', series: { id: 'm1', rule: { freq: 'WEEKLY', interval: 1, weekdays: [4] }, timeZone: 'Asia/Muscat' } } });
    return json({ data: [] });
  }));
});
afterEach(() => vi.restoreAllMocks());

function renderModal(meeting?: Meeting, opts: { defaultProjectId?: string } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <MeetingFormModal meeting={meeting} defaultProjectId={opts.defaultProjectId} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

const baseMeeting: Meeting = {
  id: 'm1', title: 'Weekly sync', description: null, category: null, status: 'SCHEDULED', projectId: null, organizerId: 'u1',
  location: null, onlineLink: null, startAt: '2026-10-01T06:00:00.000Z', endAt: '2026-10-01T07:00:00.000Z', timeZone: 'Asia/Muscat',
  recurrenceRule: null, recurrenceParentId: null, templateId: null, transcript: null, invitesSentAt: null, reminderSentAt: null,
  createdById: 'u1', createdAt: '', updatedAt: '',
};

async function pick(trigger: string, option: string | RegExp) {
  await userEvent.click(screen.getByRole('button', { name: trigger }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

/** A meeting of a weekly series (its first meeting). */
const seriesMeeting: Meeting = {
  ...baseMeeting,
  recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [4] },
  series: { id: 'm1', rule: { freq: 'WEEKLY', interval: 1, weekdays: [4] }, timeZone: 'Asia/Muscat' },
};

describe('MeetingFormModal: repeating meetings', () => {
  it('schedules a repeating meeting with an end date', async () => {
    renderModal();
    await userEvent.type(screen.getByLabelText(/title/i), 'Weekly sync');
    await setWhen('Starts', '2026-10-01T10:00');
    await pick('Repeat', 'Weekly');
    const schedule = screen.getByRole('group', { name: 'Repeat schedule' });
    expect(within(schedule).getByText(/^Repeats every week on Thu$/)).toBeInTheDocument();
    expect(within(schedule).queryByLabelText('Create the next copy')).not.toBeInTheDocument();
    await userEvent.selectOptions(within(schedule).getByLabelText('Repeat ends'), 'UNTIL');
    fireEvent.change(within(schedule).getByLabelText('End date'), { target: { value: '2026-11-26' } });
    expect(within(schedule).getByText(/until 26 Nov 2026/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meetings') && c.method === 'POST')).toBe(true));
    const body = calls.find((c) => c.url.endsWith('/meetings') && c.method === 'POST')!.body!;
    expect(body.recurrenceRule).toEqual({ freq: 'WEEKLY', interval: 1, count: null, until: '2026-11-26' });
  });

  it('repeats on chosen days, every few weeks, without an end', async () => {
    renderModal();
    await userEvent.type(screen.getByLabelText(/title/i), 'Stand-up');
    await setWhen('Starts', '2026-10-05T09:00'); // a Monday
    await pick('Repeat', 'Weekly');
    const schedule = screen.getByRole('group', { name: 'Repeat schedule' });
    fireEvent.change(within(schedule).getByLabelText('Repeat every'), { target: { value: '2' } });
    await userEvent.click(within(schedule).getByRole('button', { name: 'Wed' }));
    expect(within(schedule).getByText(/^Repeats every 2 weeks on Mon, Wed$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body!.recurrenceRule).toEqual({ freq: 'WEEKLY', interval: 2, weekdays: [1, 3] });
  });

  it('blocks an end date before the first meeting', async () => {
    renderModal();
    await userEvent.type(screen.getByLabelText(/title/i), 'Daily check-in');
    await setWhen('Starts', '2026-10-05T09:00');
    await pick('Repeat', 'Daily');
    await userEvent.selectOptions(screen.getByLabelText('Repeat ends'), 'UNTIL');
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-10-01' } });
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    expect(await screen.findByText(/check the repeat schedule below/i)).toBeInTheDocument();
    expect(screen.getByText(/can’t end before the first meeting/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('asks which meetings an edit is for, and changes only this one when asked', async () => {
    renderModal(seriesMeeting);
    expect(screen.getByRole('button', { name: 'Repeat' })).toHaveTextContent('Weekly');
    await userEvent.clear(screen.getByLabelText(/title/i));
    await userEvent.type(screen.getByLabelText(/title/i), 'Special sync');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('radio', { name: /^this meeting /i }));
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toMatch(/\/meetings\/m1$/);
    expect(put.body!.title).toBe('Special sync');
    expect(put.body).not.toHaveProperty('recurrenceRule');
  });

  it('changes every upcoming meeting of the series', async () => {
    renderModal(seriesMeeting);
    await userEvent.type(screen.getByLabelText(/location/i), 'Room 5');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('radio', { name: /all upcoming repeats of this meeting/i }));
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toMatch(/\/meetings\/m1\?scope=series$/);
    // Only what changed goes to the series: a meeting changed on its own keeps its other details.
    expect(put.body).toEqual({ location: 'Room 5' });
  });

  it('sends the series a new time with its zone, and a new repeat', async () => {
    renderModal(seriesMeeting);
    await setWhen('Starts', '2026-10-01T11:00');
    await setWhen('Ends', '2026-10-01T12:00');
    await userEvent.click(within(screen.getByRole('group', { name: 'Repeat schedule' })).getByRole('button', { name: 'Mon' }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      startAt: '2026-10-01T07:00:00.000Z',
      endAt: '2026-10-01T08:00:00.000Z',
      timeZone: 'Asia/Muscat',
      recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [1, 4] },
    });
  });

  it('applies a new repeat to the whole series only', async () => {
    renderModal(seriesMeeting);
    await pick('Repeat', 'Daily');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    expect(within(ask).getByRole('radio', { name: /^this meeting /i })).toBeDisabled();
    expect(within(ask).getByRole('radio', { name: /all upcoming repeats of this meeting/i })).toBeChecked();
    expect(within(ask).getByText(/a new repeat changes all its upcoming repeats/i)).toBeInTheDocument();
  });

  it('says when the first meeting will move onto the repeat’s first day', async () => {
    renderModal();
    await setWhen('Starts', '2026-10-20T10:00'); // a Tuesday
    await pick('Repeat', 'Weekly');
    const schedule = screen.getByRole('group', { name: 'Repeat schedule' });
    await userEvent.click(within(schedule).getByRole('button', { name: 'Wed' }));
    await userEvent.click(within(schedule).getByRole('button', { name: 'Tue' })); // off: Wednesday only
    expect(within(schedule).getByText(/first meeting will be on Wed 21 Oct/i)).toBeInTheDocument();
  });

  it('saves a meeting dated after its series’ end on its own', async () => {
    const lastOne: Meeting = { ...seriesMeeting, id: 'm1', series: { id: 'm1', rule: { freq: 'WEEKLY', interval: 1, until: '2026-10-01' }, timeZone: 'Asia/Muscat' }, recurrenceRule: { freq: 'WEEKLY', interval: 1, until: '2026-10-01' } };
    renderModal(lastOne);
    await setWhen('Starts', '2026-10-02T10:00');
    await setWhen('Ends', '2026-10-02T11:00');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
  });

  it('keeps the chosen days when the same repeat is picked again', async () => {
    renderModal({ ...seriesMeeting, recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [2, 4] }, series: { id: 'm1', rule: { freq: 'WEEKLY', interval: 1, weekdays: [2, 4] }, timeZone: 'Asia/Muscat' } });
    await pick('Repeat', 'Weekly');
    const schedule = screen.getByRole('group', { name: 'Repeat schedule' });
    expect(within(schedule).getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(schedule).getByRole('button', { name: 'Thu' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends nothing for a series save with no changes', async () => {
    const { onClose } = renderModal(seriesMeeting);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('radio', { name: /all upcoming repeats of this meeting/i }));
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('compares with what the form opened with, not with later data', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={qc}><MeetingFormModal meeting={seriesMeeting} onClose={() => {}} /></QueryClientProvider>);
    // Someone else moves the series to Room 7 while the form is open; this person renames it.
    view.rerender(<QueryClientProvider client={qc}><MeetingFormModal meeting={{ ...seriesMeeting, location: 'Room 7' }} onClose={() => {}} /></QueryClientProvider>);
    await userEvent.clear(screen.getByLabelText(/title/i));
    await userEvent.type(screen.getByLabelText(/title/i), 'Renamed sync');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const ask = await screen.findByRole('alertdialog', { name: /save changes to a repeating meeting/i });
    await userEvent.click(within(ask).getByRole('radio', { name: /all upcoming repeats of this meeting/i }));
    await userEvent.click(within(ask).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ title: 'Renamed sync' });
  });

  it('loads the series’ repeat for a later meeting of it', async () => {
    renderModal({ ...baseMeeting, id: 'm3', recurrenceParentId: 'm1' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Repeat' })).toHaveTextContent('Weekly'));
  });
});

describe('MeetingFormModal', () => {
  it('reads the typed time as company time and sends the company time zone (MTG-01)', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText(/title/i), 'Kick-off');
    await setWhen('Starts', '2026-10-01T10:00');
    await setWhen('Ends', '2026-10-01T11:00');
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meetings') && c.method === 'POST')).toBe(true));
    const body = calls.find((c) => c.url.endsWith('/meetings') && c.method === 'POST')!.body!;
    expect(body.startAt).toBe('2026-10-01T06:00:00.000Z'); // 10:00 Muscat
    expect(body.endAt).toBe('2026-10-01T07:00:00.000Z');
    expect(body.timeZone).toBe('Asia/Muscat');
  });

  it('shows an existing meeting’s times in company time', async () => {
    renderModal(baseMeeting);
    expect(whenOf('Starts')).toBe('2026-10-01T10:00');
    expect(whenOf('Ends')).toBe('2026-10-01T11:00');
  });

  it('adds https:// to a bare meeting link before saving (MTG-08)', async () => {
    renderModal(baseMeeting);
    await userEvent.type(screen.getByLabelText(/online link/i), 'meet.google.com/abc-defg-hij');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body!.onlineLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('refuses javascript: and other non-web links (MTG-08)', async () => {
    renderModal(baseMeeting);
    fireEvent.change(screen.getByLabelText(/online link/i), { target: { value: 'javascript:alert(1)' } });
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/enter a web link that starts with https/i)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('keeps Arabic titles and descriptions right-to-left (ARB-02)', () => {
    renderModal();
    expect(screen.getByLabelText(/title/i)).toHaveAttribute('dir', 'auto');
    expect(screen.getByLabelText(/description/i)).toHaveAttribute('dir', 'auto');
  });
});

describe('MeetingFormModal: people and agenda in a new meeting', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'k@mico.om', username: 'khalid', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  });

  async function fillBasics() {
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText(/title/i), 'Pump station review');
    await setWhen('Starts', '2026-10-26T10:00');
    await setWhen('Ends', '2026-10-26T11:30');
  }
  const posted = () => calls.find((c) => c.url.endsWith('/meetings') && c.method === 'POST')?.body;

  it('saves one POST /meetings with the people and the agenda', async () => {
    renderModal();
    await fillBasics();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a team member' }));
    await userEvent.click(await screen.findByRole('option', { name: /Sara Al Balushi/ }));
    await userEvent.type(screen.getByLabelText('Guest email'), 'sami.k@contractor.om');
    await userEvent.click(screen.getByRole('button', { name: 'Add guest' }));
    await userEvent.type(screen.getByLabelText('New agenda item'), 'Pump test results{Enter}');
    await userEvent.selectOptions(screen.getByLabelText('Lead for item 1'), 'u2');
    fireEvent.change(screen.getByLabelText('Minutes for item 1'), { target: { value: '20' } });
    expect(screen.getByText('Total 20 of 90 minutes')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(posted()).toBeDefined());
    // One create call (the free-time checks are separate reads).
    expect(calls.filter((c) => c.method === 'POST' && !c.url.endsWith('/meetings/free-times'))).toHaveLength(1);
    expect(posted()!.attendees).toEqual([{ userId: 'u2' }, { externalEmail: 'sami.k@contractor.om', externalName: 'sami.k' }]);
    expect(posted()!.agendaItems).toEqual([{ title: 'Pump test results', ownerId: 'u2', expectedMinutes: 20 }]);
  });

  it('the organizer may lead an item; removing a person clears the items they lead', async () => {
    renderModal();
    await fillBasics();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a team member' }));
    await userEvent.click(await screen.findByRole('option', { name: /Sara Al Balushi/ }));
    await userEvent.type(screen.getByLabelText('New agenda item'), 'Intro{Enter}');
    await userEvent.type(screen.getByLabelText('New agenda item'), 'Pump test{Enter}');
    await userEvent.selectOptions(screen.getByLabelText('Lead for item 1'), 'u1');
    await userEvent.selectOptions(screen.getByLabelText('Lead for item 2'), 'u2');
    await userEvent.click(screen.getByRole('button', { name: 'Remove Sara Al Balushi' }));
    expect(screen.getByLabelText('Lead for item 2')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(posted()).toBeDefined());
    expect(posted()!.attendees).toBeUndefined();
    expect(posted()!.agendaItems).toEqual([{ title: 'Intro', ownerId: 'u1', expectedMinutes: null }, { title: 'Pump test', ownerId: null, expectedMinutes: null }]);
  });

  it('a suggested time moves the start and keeps the meeting’s length', async () => {
    freeReply.suggestions = ['2026-10-26T04:00:00.000Z']; // 08:00 Muscat
    renderModal();
    await fillBasics();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a team member' }));
    await userEvent.click(await screen.findByRole('option', { name: /Sara Al Balushi/ }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/meetings/free-times')).at(-1)?.body?.userIds).toEqual(['u1', 'u2']));
    await userEvent.click(screen.getByRole('button', { name: 'Suggest 3 times' }));
    await userEvent.click(within(await screen.findByRole('group', { name: 'Suggested times' })).getByRole('button'));
    expect(whenOf('Starts')).toBe('2026-10-26T08:00');
    expect(whenOf('Ends')).toBe('2026-10-26T09:30');
  });

  it('editing checks the meeting’s own people, leaving the meeting itself out', async () => {
    renderModal(baseMeeting);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meetings/free-times') && (c.body?.userIds as string[] | undefined)?.includes('u2'))).toBe(true));
    const body = calls.filter((c) => c.url.endsWith('/meetings/free-times')).at(-1)!.body!;
    expect(body).toMatchObject({ userIds: ['u1', 'u2'], excludeMeetingId: 'm1', minutes: 60 });
  });

  it('the edit form shows neither section', () => {
    renderModal(baseMeeting);
    expect(screen.queryByRole('group', { name: 'People' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Agenda' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('New agenda item')).not.toBeInTheDocument();
  });
});

describe('MeetingFormModal: AI help', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'k@mico.om', username: 'khalid', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  });
  const posted = () => calls.find((c) => c.url.endsWith('/meetings') && c.method === 'POST')?.body;

  it('a described meeting fills the form, people and agenda included', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    await userEvent.type(await screen.findByLabelText('Describe the meeting'), 'weekly site review Monday 10am for 90 minutes with Sara, PUMP');
    await userEvent.click(screen.getByRole('button', { name: 'Fill meeting details' }));
    const found = await screen.findByRole('group', { name: 'Suggested details' });
    await waitFor(() => expect(within(found).getByRole('checkbox', { name: /project: pump/i })).toBeInTheDocument());
    await userEvent.click(within(found).getByRole('button', { name: 'Use selected details' }));
    expect(screen.getByLabelText(/title/i)).toHaveValue('Weekly site review');
    expect(whenOf('Starts')).toBe('2026-10-26T10:00');
    expect(whenOf('Ends')).toBe('2026-10-26T11:30');
    expect(screen.getByLabelText(/location/i)).toHaveValue('Rig 1 site office');
    expect(screen.getByRole('list', { name: 'People invited' })).toHaveTextContent('Sara Al Balushi');
    expect(screen.getByLabelText('Agenda item 1')).toHaveValue('Pump test results');
    await userEvent.click(screen.getByRole('button', { name: /schedule meeting/i }));
    await waitFor(() => expect(posted()).toBeDefined());
    expect(posted()).toMatchObject({ title: 'Weekly site review', projectId: 'p4', location: 'Rig 1 site office', attendees: [{ userId: 'u2' }], agendaItems: [{ title: 'Pump test results', ownerId: null, expectedMinutes: null }] });
    expect(calls.find((c) => c.url.endsWith('/ai/parse-meeting'))!.body).toMatchObject({ text: 'weekly site review Monday 10am for 90 minutes with Sara, PUMP' });
  });

  async function describeIt() {
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    await userEvent.type(await screen.findByLabelText('Describe the meeting'), 'move it to Monday 10am for 90 minutes, PUMP');
    await userEvent.click(screen.getByRole('button', { name: 'Fill meeting details' }));
    const found = await screen.findByRole('group', { name: 'Suggested details' });
    await waitFor(() => expect(within(found).getByRole('checkbox', { name: /project: pump/i })).toBeInTheDocument());
    return found;
  }

  it('editing: a suggestion never starts ticked over what the meeting already has', async () => {
    renderModal({ ...baseMeeting, location: 'Room 2', projectId: 'p1' });
    const found = await describeIt();
    for (const name of [/^title: weekly site review/i, /^when:/i, /^length:/i, /^location:/i, /^project:/i]) {
      expect(within(found).getByRole('checkbox', { name }), String(name)).not.toBeChecked();
    }
    expect(found).toHaveTextContent('Replaces “Weekly sync”');
  });

  it('a project chosen by the page the form was opened from counts as yours', async () => {
    renderModal(undefined, { defaultProjectId: 'p1' });
    const found = await describeIt();
    expect(within(found).getByRole('checkbox', { name: /^project: pump/i })).not.toBeChecked();
    expect(within(found).getByRole('checkbox', { name: /^title: weekly site review/i })).toBeChecked();
  });

  it('Draft agenda in a new meeting adds the ticked items to the list', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText(/title/i), 'Pump station review');
    await setWhen('Starts', '2026-10-26T10:00');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a team member' }));
    await userEvent.click(await screen.findByRole('option', { name: /Sara Al Balushi/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Draft agenda' }));
    const review = await screen.findByRole('group', { name: 'Drafted agenda' });
    expect(calls.find((c) => c.url.endsWith('/ai/draft-agenda'))!.body).toMatchObject({ title: 'Pump station review', minutes: 60, peopleIds: ['u1', 'u2'] });
    await userEvent.click(within(review).getByRole('checkbox', { name: /Budget/ }));
    await userEvent.click(within(review).getByRole('button', { name: 'Add selected' }));
    expect(screen.getByLabelText('Agenda item 1')).toHaveValue('Valve fix');
    expect(screen.getByLabelText('Lead for item 1')).toHaveValue('u2');
    expect(screen.getByLabelText('Minutes for item 1')).toHaveValue(20);
    expect(screen.queryByLabelText('Agenda item 2')).not.toBeInTheDocument();
  });

  it('Draft agenda waits for a title', async () => {
    renderModal();
    await waitFor(() => expect(screen.getByText(/company time \(Asia\/Muscat\)/i)).toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Draft agenda' })).toBeDisabled();
    expect(screen.getByText('Add a title first.')).toBeInTheDocument();
  });

  it('Write description fills the description only when used, in new and edit forms', async () => {
    renderModal({ ...baseMeeting, description: 'Our usual weekly sync.' });
    await userEvent.click(await screen.findByRole('button', { name: 'Write description' }));
    const offer = await screen.findByRole('group', { name: 'Suggested description' });
    expect(screen.getByLabelText(/description/i, { selector: 'textarea' })).toHaveValue('Our usual weekly sync.');
    await userEvent.click(within(offer).getByRole('button', { name: 'Use this description' }));
    expect(screen.getByLabelText(/description/i, { selector: 'textarea' })).toHaveValue('Weekly review of the pump station site.');
    expect(calls.find((c) => c.url.endsWith('/ai/write-meeting-description'))!.body).toMatchObject({ title: 'Weekly sync' });
    // Editing also offers Describe, without people or agenda.
    expect(await screen.findByLabelText('Describe the meeting')).toBeInTheDocument();
  });
});

describe('MeetingFormModal on a phone', () => {
  // Speed pass (Dec 2026, audit fix 9): the title first; Describe folded into a small link below it.
  it('the title comes first, and Describe the meeting is a small link below it that opens the box', async () => {
    windowWidth(390);
    renderModal();
    const link = await screen.findByRole('button', { name: 'Describe with AI' });
    expect(screen.queryByLabelText('Describe the meeting')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/title/i).compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(link);
    expect(screen.getByLabelText('Describe the meeting')).toHaveFocus();
    vi.unstubAllGlobals();
  });

  it('AI not set up: no Describe box at all (no dead end)', async () => {
    aiReady = false;
    renderModal();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/ai/daily/status'))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByLabelText('Describe the meeting')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Describe with AI' })).not.toBeInTheDocument();
    // The other two AI buttons of the form are hidden as well (they only answered "AI is not configured yet").
    expect(screen.queryByRole('button', { name: /write description/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /draft agenda/i })).not.toBeInTheDocument();
  });

  it('gives the start and end times a full row each, side by side only from sm up, so the time is never cut off', () => {
    renderModal();
    const row = screen.getByRole('group', { name: 'Starts' }).closest('.grid')!;
    expect(row).toContainElement(screen.getByRole('group', { name: 'Ends' }));
    expect(row.className).not.toMatch(/(^|\s)grid-cols-2(\s|$)/);
    expect(row.className).toMatch(/sm:grid-cols-2/);
    const place = screen.getByLabelText('Location').closest('.grid')!;
    expect(place).toContainElement(screen.getByLabelText('Online link'));
    expect(place.className).not.toMatch(/(^|\s)grid-cols-2(\s|$)/);
    expect(place.className).toMatch(/sm:grid-cols-2/);
  });
});

describe('MeetingFormModal: the wider dialog and the site’s date and time (1.22)', () => {

  it('is up to 960px wide on a desktop (720px on a tablet), two columns from 1024px: the details, then Describe, Free times, People and Agenda', async () => {
    windowWidth(1280);
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'New meeting' });
    expect(dialog.className).toMatch(/lg:max-w-\[60rem\]/);
    expect(dialog.className).toMatch(/sm:max-w-\[45rem\]/); // the shared scale (1.22)
    const details = dialog.querySelector<HTMLElement>('[data-form-column="details"]')!;
    const helpers = dialog.querySelector<HTMLElement>('[data-form-column="helpers"]')!;
    expect(details.parentElement!.className).toMatch(/grid-cols-/);
    expect(details).toContainElement(screen.getByLabelText(/title/i));
    expect(details).toContainElement(screen.getByRole('group', { name: 'Starts' }));
    expect(details).toContainElement(screen.getByRole('button', { name: 'Repeat' }));
    expect(details).toContainElement(screen.getByRole('button', { name: 'Project' }));
    expect(details).toContainElement(screen.getByLabelText('Location'));
    expect(details).toContainElement(screen.getByRole('button', { name: 'Status' }));
    expect(details).toContainElement(screen.getByLabelText(/description/i, { selector: 'textarea' }));
    expect(helpers).toContainElement(await screen.findByLabelText('Describe the meeting'));
    expect(helpers).toContainElement(screen.getByRole('group', { name: 'People' }));
    // The details column is narrower: Starts and Ends take a row each, so the day reads in full.
    expect(screen.getByRole('group', { name: 'Starts' }).closest('.grid')!.className).not.toMatch(/sm:grid-cols-2/);
    // The footer stays put under both columns.
    expect(dialog).toContainElement(screen.getByRole('button', { name: /schedule meeting/i }));
    vi.unstubAllGlobals();
  });

  it('below 1024px it is one column in today’s order (Describe first, Free times under the times)', async () => {
    windowWidth(800);
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'New meeting' });
    expect(dialog.querySelector('[data-form-column]')).toBeNull();
    const describe = await screen.findByLabelText('Describe the meeting');
    const title = screen.getByLabelText(/title/i);
    expect(describe.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('Starts and Ends read as the site writes them — "Thu 1 Oct 2026" · "10:00", 24-hour — not the browser’s box', async () => {
    renderModal(baseMeeting);
    const starts = screen.getByRole('group', { name: 'Starts' });
    expect(within(starts).getByRole('button', { name: /^Starts: day/ })).toHaveTextContent('Thu 1 Oct 2026');
    expect(within(starts).getByRole('button', { name: /^Starts: time/ })).toHaveTextContent('10:00');
    expect(within(screen.getByRole('group', { name: 'Ends' })).getByRole('button', { name: /^Ends: time/ })).toHaveTextContent('11:00');
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
    await setWhen('Starts', '2026-10-01T09:00');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ startAt: '2026-10-01T05:00:00.000Z', endAt: '2026-10-01T07:00:00.000Z' });
  });

  it('the end can be cleared', async () => {
    renderModal(baseMeeting);
    await userEvent.click(screen.getByRole('button', { name: 'Clear Ends' }));
    expect(whenOf('Ends')).toBe('');
    expect(screen.getByRole('button', { name: 'Ends: day, not set' })).toBeInTheDocument();
  });
});

// 1.26.0 (owner, 2 Dec 2026): someone invited may update a meeting's details; its project, repeat, Teams
// link and cancelling stay with its organizers — the form leaves those out (and saves this meeting only).
describe('MeetingFormModal: an invited employee (canManage false)', () => {
  it('shows the details only, and saves this one meeting', async () => {
    renderModal({ ...seriesMeeting, canEdit: true, canManage: false });
    expect(await screen.findByRole('dialog', { name: 'Edit meeting' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Repeat' })).not.toBeInTheDocument();
    expect(screen.getByText(/only the meeting’s organizers can change its project, repeat or online meeting/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(screen.queryByRole('option', { name: 'Cancelled' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    const title = screen.getByLabelText(/title/i);
    await userEvent.clear(title);
    await userEvent.type(title, 'Weekly sync (moved)');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).not.toMatch(/scope=series/);
    expect(put.body).toMatchObject({ title: 'Weekly sync (moved)' });
    expect(put.body).not.toHaveProperty('recurrenceRule');
    expect(screen.queryByRole('radio', { name: /all upcoming/i })).not.toBeInTheDocument();
  });

  it('an organizer still sees everything', async () => {
    renderModal({ ...baseMeeting, canEdit: true, canManage: true });
    expect(await screen.findByRole('button', { name: 'Project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Repeat' })).toBeInTheDocument();
  });
});

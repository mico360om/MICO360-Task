import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MomImportDialog, importSummary } from './MomImportDialog';
import type { ImportPreview, ImportSource } from '../../api/meetings';
import type { MeetingPageUser } from './kit';

// Import from previous MOM (owner, 3 Dec 2026): search and pick an earlier meeting, see what it has, choose the
// parts. Open action items come ticked, finished ones unticked; what is already here is shown and can't be ticked.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const SOURCES: ImportSource[] = [
  { id: 's1', title: 'Weekly site review', startAt: '2026-12-01T06:00:00.000Z', status: 'COMPLETED', projectId: 'p1', projectName: 'Contoso Tower', related: 'series' },
  { id: 's2', title: 'Fabrikam call', startAt: '2026-11-20T06:00:00.000Z', status: 'COMPLETED', projectId: null, projectName: null, related: null },
];

const PREVIEW: ImportPreview = {
  source: { id: 's1', title: 'Weekly site review', startAt: '2026-12-01T06:00:00.000Z', projectId: 'p1' },
  canImportPeople: true,
  finalMinutesLocked: false,
  attendees: [
    { id: 'at1', userId: 'u1', externalName: null, externalEmail: null, role: 'REQUIRED', department: null, already: true, invitable: true },
    { id: 'at2', userId: 'u2', externalName: null, externalEmail: null, role: 'REQUIRED', department: null, already: false, invitable: true },
  ],
  agendaItems: [{ id: 'ag1', title: 'Concrete pour', ownerId: null, expectedMinutes: null, already: false }],
  actionItems: [
    { id: 'ai1', description: 'Order rebar', assigneeId: 'u2', dueDate: '2026-12-05T00:00:00.000Z', priority: 'HIGH', status: 'OPEN', done: false, agendaTitle: null, already: false },
    { id: 'ai2', description: 'Book the crane', assigneeId: 'u1', dueDate: null, priority: 'NORMAL', status: 'COMPLETED', done: true, agendaTitle: null, already: false },
  ],
  discussion: [{ index: 0, topic: 'Concrete pour', text: 'Pour moved to Thursday.', already: false }],
  decisions: [{ index: 0, text: 'Use Northwind rebar', already: true }],
};

const directory = [
  { id: 'u1', username: 'omar', firstName: 'Omar', lastName: 'Said', avatarUrl: null },
  { id: 'u2', username: 'sara', firstName: 'Sara', lastName: 'Khan', avatarUrl: null },
] as unknown as MeetingPageUser[];

let posted: unknown[];
let preview: ImportPreview;
let searches: string[];
beforeEach(() => {
  posted = [];
  searches = [];
  preview = PREVIEW;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if ((init?.method ?? 'GET') === 'POST') {
      posted.push(JSON.parse(String(init!.body)));
      return json({ data: { attendees: 1, agendaItems: 1, actionItems: 1, discussion: 1, decisions: 0, skipped: 0 } });
    }
    if (u.includes('/import-sources/s1')) return json({ data: preview });
    if (u.includes('/import-sources')) {
      searches.push(new URL(u, 'http://x').searchParams.get('q') ?? '');
      return json({ data: SOURCES });
    }
    return json({ data: [] });
  }));
});
afterEach(() => vi.restoreAllMocks());

function setup() {
  const onDone = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MomImportDialog meetingId="m9" directory={directory} timeZone="UTC" onClose={onClose} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { onDone, onClose };
}

async function openPreview() {
  const u = userEvent.setup();
  const out = setup();
  await u.click(await screen.findByRole('button', { name: /Weekly site review/ }));
  await screen.findByRole('heading', { name: /Action items/ });
  return { u, ...out };
}

describe('MomImportDialog', () => {
  it('lists the meetings, the same series first with its reason, and searches', async () => {
    const u = userEvent.setup();
    setup();
    const first = await screen.findByRole('button', { name: /Weekly site review/ });
    expect(first).toHaveTextContent('Same series');
    expect(first).toHaveTextContent('Contoso Tower');
    await u.type(screen.getByRole('searchbox', { name: 'Search meetings' }), 'fabrikam');
    await waitFor(() => expect(searches).toContain('fabrikam'));
  });

  it('ticks open action items, leaves finished ones unticked, and shows what is already here (not tickable)', async () => {
    await openPreview();
    expect(screen.getByRole('checkbox', { name: /Order rebar/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Book the crane/ })).not.toBeChecked();
    const omar = screen.getByRole('checkbox', { name: /Omar Said/ });
    expect(omar).toBeDisabled();
    expect(omar).not.toBeChecked();
    expect(screen.getAllByText('Already in this meeting')).toHaveLength(2);
    expect(screen.getByRole('checkbox', { name: /Use Northwind rebar/ })).toBeDisabled();
  });

  it('imports what is ticked, with an action item’s owner and due date as changed', async () => {
    const { u, onDone } = await openPreview();
    await u.click(screen.getByRole('checkbox', { name: /Book the crane/ }));
    const crane = screen.getByRole('group', { name: 'Book the crane' });
    // Owner changed to Sara (the site's searchable picker).
    await u.click(within(crane).getByRole('button', { name: /Owner/ }));
    await u.click(await screen.findByRole('option', { name: /Sara Khan/ }));
    await u.click(screen.getByRole('button', { name: /^Import 5 items$/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      sourceId: 's1',
      attendeeIds: ['at2'],
      agendaItemIds: ['ag1'],
      actionItems: [
        { id: 'ai1', assigneeId: 'u2', dueDate: '2026-12-05T00:00:00.000Z' },
        { id: 'ai2', assigneeId: 'u2', dueDate: null },
      ],
      discussion: [0],
      decisions: [],
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ actionItems: 1 }), 'Weekly site review'));
  });

  it('a person who can’t add people is told so; an approved Final MOM keeps its parts closed', async () => {
    preview = { ...PREVIEW, canImportPeople: false, attendees: [], finalMinutesLocked: true };
    await openPreview();
    expect(screen.getByText(/Only the meeting’s organizers can add people/)).toBeInTheDocument();
    expect(screen.getByText(/Reopen it to add discussion points or decisions/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Pour moved to Thursday/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Import 2 items$/ })).toBeEnabled();
  });

  it('nothing ticked: the Import button waits', async () => {
    const { u } = await openPreview();
    for (const name of [/Sara Khan/, /Concrete pour$/, /Order rebar/, /Pour moved to Thursday/]) await u.click(screen.getByRole('checkbox', { name }));
    expect(screen.getByRole('button', { name: /^Import/ })).toBeDisabled();
  });
});

describe('importSummary', () => {
  it('says what came in, and what was left out as already there', () => {
    expect(importSummary({ attendees: 0, agendaItems: 2, actionItems: 3, discussion: 0, decisions: 1, skipped: 0 }, 'Weekly site review')).toBe('Imported 3 action items, 2 agenda items and 1 decision from “Weekly site review”.');
    expect(importSummary({ attendees: 1, agendaItems: 0, actionItems: 0, discussion: 2, decisions: 0, skipped: 4 }, 'Kick-off')).toBe('Imported 1 person and 2 discussion points from “Kick-off”. 4 were already in this meeting.');
    expect(importSummary({ attendees: 0, agendaItems: 0, actionItems: 0, discussion: 0, decisions: 0, skipped: 2 }, 'Kick-off')).toBe('Nothing new to import from “Kick-off”: everything chosen was already in this meeting.');
  });
});

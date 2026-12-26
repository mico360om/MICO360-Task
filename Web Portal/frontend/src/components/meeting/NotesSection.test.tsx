import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NotesSection } from './NotesSection';
import { useAuthStore } from '../../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const note = (over: Record<string, unknown>) => ({
  id: 'n1', meetingId: 'm1', agendaItemId: null, authorId: 'me', type: 'DISCUSSION', body: 'Plain words', bodyFormat: 'PLAIN', highlighted: false,
  taskId: null, actionItemId: null, decisionId: null, createdAt: '2026-10-17T06:00:00.000Z', editedAt: null, ...over,
});

let notes: unknown[];
let files: unknown[];
let calls: { url: string; method: string; body?: unknown }[];
let failAdd: boolean;
/** While set, adding a note waits for it (a slow connection). */
let addGate: Promise<void> | null;

beforeEach(() => {
  calls = [];
  files = [];
  failAdd = false;
  addGate = null;
  notes = [
    note({ id: 'plain', body: 'Plain <b>as typed</b>' }),
    note({ id: 'rich', type: 'DECISION', bodyFormat: 'RICH', body: '<p><strong>Pour</strong> on Monday</p><ul><li><p>Trucks booked</p></li></ul>' }),
  ];
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: u, method, body });
    if (u.endsWith('/meetings/m1/notes') && method === 'GET') return json({ data: notes });
    if (u.endsWith('/meetings/m1/files') && method === 'GET') return json({ data: files });
    if (u.endsWith('/meetings/m1/notes') && method === 'POST') {
      if (addGate) await addGate;
      if (failAdd) return json({ error: { code: 'X', message: 'down' } }, 500);
      const created = note({ id: 'new', ...body, bodyFormat: body.format });
      notes = [...notes, created];
      return json({ data: created }, 201);
    }
    const patch = /\/meetings\/m1\/notes\/([^/]+)$/.exec(u);
    if (patch && method === 'PATCH') {
      const updated = { ...(notes as Array<Record<string, unknown>>).find((n) => n.id === patch[1]), ...body, bodyFormat: body.format, editedAt: '2026-10-17T07:00:00.000Z' };
      return json({ data: updated });
    }
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

const ANN = { userId: 'ann', attendeeId: null, name: 'Ann Contoso' };
const GAIL = { userId: null, attendeeId: 'g1', name: 'Gail Fabrikam' };

function renderSection(ended = false, canEdit = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <NotesSection meetingId="m1" meetingProjectId={null} directory={[]} canEdit={canEdit} pollMs={false} timeZone="Asia/Muscat" ended={ended} deciders={[ANN, GAIL]} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const composer = () => screen.getByRole('textbox', { name: 'New note' });

describe('NotesSection — the task a note became (1.22.3)', () => {
  it('names it by its number (the chip), from the notes list — also a task with no action item', async () => {
    notes = [note({ id: 'a', body: 'Order the valves', taskId: 't9', taskKey: 'MICO-142' }), note({ id: 'b', body: 'Call the vendor', taskId: 't10' })];
    renderSection();
    const row = (await screen.findByText('Order the valves')).closest('li')!;
    const open = within(row).getByRole('button', { name: /MICO-142/ });
    expect(open.querySelector('[data-task-key="MICO-142"]')).not.toBeNull();
    expect(open).toHaveAccessibleName(/open the task made from this note/);
    expect(open.className).not.toMatch(/bg-success-soft/); // one look for the number, not the old green pill
    // Its number isn't known (yet): the word, as before.
    const other = (await screen.findByText('Call the vendor')).closest('li')!;
    expect(within(other).getByRole('button', { name: /^Task/ }).querySelector('[data-task-key]')).toBeNull();
  });
});

describe('NotesSection — files on meeting notes (12 Dec 2026)', () => {
  it('shows each note’s own files on it, a picture as a thumbnail', async () => {
    files = [
      { id: 'f1', noteId: 'rich', meetingId: 'm1', uploadedById: 'me', filename: 'north-gate.jpg', mimeType: 'image/jpeg', sizeBytes: 900, url: '/uploads/f1.jpg', createdAt: '2026-10-17T06:10:00.000Z' },
    ];
    renderSection();
    const rich = (await screen.findByText('Pour')).closest('li')!;
    expect(await within(rich).findByRole('img', { name: 'north-gate.jpg' })).toBeInTheDocument();
    const plain = document.getElementById('note-plain')!;
    expect(within(plain).queryByRole('img', { name: 'north-gate.jpg' })).toBeNull();
  });

  it('whoever may edit the note can add files to it; someone else (not its author) can’t', async () => {
    notes = [note({ id: 'mine', body: 'My note' }), note({ id: 'theirs', body: 'Their note', authorId: 'other' })];
    renderSection(false, false);
    await screen.findByText('Their note');
    expect(within(document.getElementById('note-mine')!).getByRole('button', { name: 'Add files' })).toBeInTheDocument();
    expect(within(document.getElementById('note-theirs')!).queryByRole('button', { name: 'Add files' })).toBeNull();
  });
});

describe('NotesSection — a decision’s “Decided by” (27 Dec 2026)', () => {
  const patches = () => calls.filter((c) => c.method === 'PATCH').map((c) => c.body as Record<string, unknown>);

  it('says who decided it, else who wrote it; other notes show neither', async () => {
    notes = [note({ id: 'a', type: 'DECISION', body: 'Go', decidedBy: [ANN, GAIL] }), note({ id: 'b', type: 'DECISION', body: 'Wait' }), note({ id: 'c', type: 'ISSUE', body: 'Late', decidedBy: [ANN] })];
    renderSection();
    expect((await screen.findByText('Go')).closest('li')).toHaveTextContent('Decided by Ann Contoso, Gail Fabrikam');
    expect(screen.getByText('Wait').closest('li')).toHaveTextContent('Written by');
    expect(screen.getByText('Late').closest('li')).not.toHaveTextContent(/Decided by|Written by/);
  });

  it('a new decision can name people of the meeting; other categories have no such box', async () => {
    renderSection();
    await screen.findByText('Pour');
    expect(screen.queryByRole('button', { name: /Decided by/ })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Decision' }));
    await userEvent.click(screen.getByRole('button', { name: 'Decided by (optional)' }));
    await userEvent.type(composer(), 'Use Contoso');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find a person' }), 'Gail{Enter}'); // searches, never saves
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    await userEvent.click(screen.getByRole('checkbox', { name: /Gail Fabrikam/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ type: 'DECISION', decidedBy: [GAIL] }));
    expect(await screen.findByRole('button', { name: 'Decided by (optional)' })).toBeInTheDocument();
  });

  it('an edit sends it only when it was changed, and keeps someone who has left the meeting', async () => {
    const LEFT = { userId: 'zed', attendeeId: null, name: 'Zed Northwind' };
    notes = [note({ id: 'a', type: 'DECISION', body: 'Go', decidedBy: [LEFT] })];
    renderSection();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).not.toHaveProperty('decidedBy');

    await userEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    await userEvent.click(screen.getByRole('button', { name: 'Decided by Zed Northwind' }));
    expect(screen.getByRole('checkbox', { name: /Zed Northwind/ })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /Ann Contoso/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]).toMatchObject({ decidedBy: [LEFT, ANN] });
  });
});

describe('NotesSection — formatted notes', () => {
  it('shows a formatted note with its formatting, and a plain note exactly as it was typed', async () => {
    renderSection();
    const rich = (await screen.findByText('Pour')).closest('li')!;
    expect(rich.querySelector('strong')).toHaveTextContent('Pour');
    expect(within(rich).getByText('Trucks booked').closest('ul')).not.toBeNull();
    const plain = screen.getByText('Plain <b>as typed</b>');
    expect(plain.querySelector('b')).toBeNull(); // shown as words, never as markup
  });

  it('writes a note in the formatting box and adds it formatted', async () => {
    renderSection();
    await screen.findByText('Pour');
    expect(screen.getByRole('toolbar', { name: /formatting for new note/i })).toBeInTheDocument();
    await userEvent.click(composer());
    await userEvent.type(composer(), 'Book the venue');
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ body: '<p><strong>Book the venue</strong></p>', format: 'RICH', type: 'DISCUSSION', highlighted: false });
    await waitFor(() => expect(composer()).toHaveTextContent(''));
  });

  // 1.34.1 (review 7 Dec 2026, row 19).
  it('1.34.1: Ctrl+Enter pressed twice on a slow connection adds the note once', async () => {
    let release: () => void = () => {};
    addGate = new Promise<void>((r) => { release = r; });
    renderSection();
    await screen.findByText('Pour');
    await userEvent.click(composer());
    await userEvent.type(composer(), 'Only once');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    release();
    await waitFor(() => expect(composer()).toHaveTextContent(''));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('keeps what was written when the save fails', async () => {
    failAdd = true;
    renderSection();
    await screen.findByText('Pour');
    await userEvent.click(composer());
    await userEvent.type(composer(), 'Vendor is late');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText(/couldn’t save the note/i)).toBeInTheDocument();
    expect(composer()).toHaveTextContent('Vendor is late');
  });

  it('edits a plain note in the same box, which then keeps its formatting', async () => {
    renderSection();
    const plain = (await screen.findByText('Plain <b>as typed</b>')).closest('li')!;
    await userEvent.click(within(plain).getByRole('button', { name: 'Edit note' }));
    const box = screen.getByRole('textbox', { name: 'Edit note' });
    expect(box).toHaveTextContent('Plain <b>as typed</b>'); // its words, as words
    await userEvent.click(box);
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.click(within(screen.getByRole('toolbar', { name: /formatting for edit note/i })).getByRole('button', { name: 'Italic' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ body: '<p><em>Plain &lt;b&gt;as typed&lt;/b&gt;</em></p>', format: 'RICH', type: 'DISCUSSION' });
  });
});

describe('NotesSection — a meeting that is over', () => {
  // 1.22 (owner): an empty section on a finished meeting shrinks to one line.
  it('with no notes, it shrinks to one line — "No notes · Add a note" — with no composer until asked', async () => {
    notes = [];
    renderSection(true);
    const card = (await screen.findByText('No notes')).closest('section')!;
    expect(within(card).queryByRole('button', { name: /add note/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/as the meeting unfolds/i)).not.toBeInTheDocument();
  });

  it('Add a note opens it, saying none were taken and what writing them now is for (the Final MOM above)', async () => {
    notes = [];
    renderSection(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a note' }));
    expect(await screen.findByText(/no notes were taken/i)).toHaveTextContent(
      'No notes were taken. Add what was discussed, decided and agreed: the Final MOM above can be drafted from them.',
    );
  });

  it('before or during the meeting, still invites notes as it unfolds', async () => {
    notes = [];
    renderSection(false);
    expect(await screen.findByText(/as the meeting unfolds/i)).toBeInTheDocument();
  });
});

// 1.22.1 (owner, 4 Nov): the organizer or an administrator may change a note someone else wrote; the
// note keeps its author and says who edited it.
describe('NotesSection — a note changed by someone else', () => {
  const directory = [
    { id: 'me', firstName: 'Khurram', lastName: 'Admin', username: 'khurram' },
    { id: 'omar', firstName: 'Omar', lastName: 'Said', username: 'omar' },
  ];
  function renderWith(dir: typeof directory) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotesSection meetingId="m1" meetingProjectId={null} directory={dir as never} canEdit pollMs={false} timeZone="Asia/Muscat" ended={false} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('names its author and, when another person changed it, who edited it', async () => {
    notes = [
      note({ id: 'theirs', authorId: 'omar', body: 'Steel moved to Thursday', editedAt: '2026-10-17T07:00:00.000Z', editedById: 'me' }),
      note({ id: 'own', authorId: 'omar', body: 'Cranes booked', editedAt: '2026-10-17T07:05:00.000Z', editedById: 'omar' }),
    ];
    renderWith(directory);
    const theirs = (await screen.findByText('Steel moved to Thursday')).closest('li')!;
    expect(within(theirs).getByText('Omar Said')).toBeInTheDocument();
    expect(within(theirs).getByText(/edited by Khurram Admin/)).toBeInTheDocument();
    const own = screen.getByText('Cranes booked').closest('li')!;
    expect(within(own).getByText(/· edited$/)).toBeInTheDocument();
    expect(within(own).queryByText(/edited by/)).toBeNull();
  });

  it('lets the organizer change a note someone else wrote and saves it', async () => {
    notes = [note({ id: 'theirs', authorId: 'omar', body: 'Steel moved to Thursday' })];
    renderWith(directory);
    const item = (await screen.findByText('Steel moved to Thursday')).closest('li')!;
    await userEvent.click(within(item).getByRole('button', { name: /^Edit/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/meetings/m1/notes/theirs'))).toBe(true));
  });
});

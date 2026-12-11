import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../lib/useDatePrefs', () => ({ useDateSettings: () => ({ timeZone: 'Asia/Muscat' }) }));

import { ClashReview } from './ClashReview';
import type { Clash, OutboxItem } from '../../lib/offline/outbox';

const clashItem = (clashes: Clash[], over: Partial<OutboxItem> = {}): OutboxItem => ({
  id: 'o1',
  kind: 'task.update',
  target: { type: 'task', id: 't1' },
  payload: { title: 'Pump check (mine)', priority: 'HIGH' },
  base: { title: 'Pump check', priority: 'NORMAL' },
  madeAt: '2026-12-11T06:00:00.000Z',
  syncToken: null,
  idempotencyKey: 'k1',
  queuedAt: 1,
  attempts: 1,
  state: 'clash',
  clash: { clashes, applied: [] },
  label: 'MICO-482: changed title',
  ...over,
});

function renderReview(item: OutboxItem, qc = new QueryClient()) {
  const resolve = vi.fn(async () => {});
  render(
    <QueryClientProvider client={qc}>
      <ClashReview item={item} onResolve={resolve} />
    </QueryClientProvider>,
  );
  return resolve;
}

const omar = { id: 'u2', name: 'Omar Haddad' };

// Today is 11 Dec 2026 (noon in Muscat): a change made today shows its time only.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T08:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('the clash review (Task 15)', () => {
  it('shows the field, mine and theirs, and “Changed by {name} at {time}” in the person’s time zone', () => {
    renderReview(clashItem([{ field: 'title', mine: 'Pump check (mine)', theirs: 'Pump check (theirs)', changedBy: omar, changedAt: '2026-12-11T06:42:00.000Z' }]));
    const row = screen.getByRole('group', { name: 'Title' });
    expect(row).toHaveTextContent('Pump check (mine)');
    expect(row).toHaveTextContent('Pump check (theirs)');
    // 06:42 UTC is 10:42 in Muscat
    expect(row).toHaveTextContent('Changed by Omar Haddad at 10:42');
  });

  it('one field: Keep mine and Keep theirs settle it at once (outbox.resolve)', async () => {
    const item = clashItem([{ field: 'title', mine: 'A', theirs: 'B', changedBy: omar, changedAt: '2026-12-11T06:42:00.000Z' }]);
    const resolve = renderReview(item);
    await userEvent.click(screen.getByRole('button', { name: /Keep mine/ }));
    expect(resolve).toHaveBeenCalledWith({ title: 'mine' });
  });

  it('several fields (fix round 1, M-9): chosen one by one, changeable, settled only with Done once every field has a choice', async () => {
    const resolve = renderReview(
      clashItem([
        { field: 'title', mine: 'A', theirs: 'B', changedBy: omar, changedAt: '2026-12-11T06:42:00.000Z' },
        { field: 'priority', mine: 'HIGH', theirs: 'LOW', changedBy: omar, changedAt: '2026-12-11T06:43:00.000Z' },
      ]),
    );
    await userEvent.click(within(screen.getByRole('group', { name: 'Title' })).getByRole('button', { name: /Keep mine/ }));
    expect(resolve).not.toHaveBeenCalled();
    expect(within(screen.getByRole('group', { name: 'Title' })).getByRole('button', { name: /Keep mine/ })).toHaveAttribute('aria-pressed', 'true');
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await userEvent.click(within(screen.getByRole('group', { name: 'Priority' })).getByRole('button', { name: /Keep theirs/ }));
    expect(resolve).not.toHaveBeenCalled();
    // An earlier pick can still change before it is settled.
    await userEvent.click(within(screen.getByRole('group', { name: 'Title' })).getByRole('button', { name: /Keep theirs/ }));
    expect(within(screen.getByRole('group', { name: 'Title' })).getByRole('button', { name: /Keep theirs/ })).toHaveAttribute('aria-pressed', 'true');
    expect(done).toBeEnabled();
    await userEvent.click(done);
    expect(resolve).toHaveBeenCalledWith({ title: 'theirs', priority: 'theirs' });
  });

  it('a task’s other kinds of change offer no Keep both', () => {
    renderReview(clashItem([{ field: 'title', mine: 'A', theirs: 'B', changedBy: omar, changedAt: null }]));
    expect(screen.queryByRole('button', { name: /Keep both/ })).not.toBeInTheDocument();
  });

  it('a meeting note offers Keep both (mine added as a new note)', async () => {
    const note = clashItem([{ field: 'body', mine: '<p>Valve <b>open</b></p>', theirs: '<p>Valve closed</p>', changedBy: omar, changedAt: '2026-12-11T06:42:00.000Z' }], {
      kind: 'note.edit',
      target: { type: 'note', id: 'n1' },
      payload: { meetingId: 'm1', body: '<p>Valve <b>open</b></p>' },
      label: 'Weekly site meeting: edited a note',
    });
    const resolve = renderReview(note);
    // rich text shown as words, never as markup
    expect(screen.getByRole('group', { name: 'Note' })).toHaveTextContent('Valve open');
    expect(screen.getByRole('group', { name: 'Note' })).not.toHaveTextContent('<b>');
    await userEvent.click(screen.getByRole('button', { name: /Keep both/ }));
    expect(resolve).toHaveBeenCalledWith('both');
  });

  it('assignees: each person by name (from the people list), mine and theirs, settled per person', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['directory'], [{ id: 'u3', username: 'sara', firstName: 'Sara', lastName: 'Ali', avatarUrl: null }]);
    const item = clashItem([{ id: 'u3', mine: 'add', theirs: 'remove', changedBy: omar, changedAt: '2026-12-11T06:42:00.000Z' }], {
      kind: 'assignees.merge',
      payload: { add: ['u3'], remove: [] },
      base: [],
      label: 'MICO-482: assigned someone',
    });
    const resolve = renderReview(item, qc);
    const row = screen.getByRole('group', { name: 'Sara Ali' });
    expect(row).toHaveTextContent(/Yours\s*Added/i);
    expect(row).toHaveTextContent(/Theirs\s*Removed/i);
    expect(row).toHaveTextContent('Changed by Omar Haddad at 10:42');
    await userEvent.click(within(row).getByRole('button', { name: /Keep theirs/ }));
    expect(resolve).toHaveBeenCalledWith({ u3: 'theirs' });
  });

  it('checklist items and empty values read plainly', () => {
    renderReview(
      clashItem([{ field: 'done', mine: true, theirs: false, changedBy: null, changedAt: '2026-12-11T06:42:00.000Z' }, { field: 'dueDate', mine: null, theirs: '2026-12-20T00:00:00.000Z', changedBy: omar, changedAt: null }], {
        kind: 'checklist.update',
        target: { type: 'checklistItem', id: 'i1' },
        payload: { taskId: 't1', done: true },
      }),
    );
    expect(screen.getByRole('group', { name: 'Ticked' })).toHaveTextContent(/Yours\s*Yes/);
    expect(screen.getByRole('group', { name: 'Ticked' })).toHaveTextContent('Changed by someone at 10:42');
    expect(screen.getByRole('group', { name: 'Due date' })).toHaveTextContent(/Yours\s*None/);
    expect(screen.getByRole('group', { name: 'Due date' })).toHaveTextContent('20 Dec 2026');
  });

  it('its buttons are 44 px on touch screens', () => {
    renderReview(clashItem([{ field: 'title', mine: 'A', theirs: 'B', changedBy: omar, changedAt: null }]));
    for (const b of screen.getAllByRole('button')) expect(b.className).toMatch(/min-h-11/);
  });
});

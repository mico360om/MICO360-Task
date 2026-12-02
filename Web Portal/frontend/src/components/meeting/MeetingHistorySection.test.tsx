import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MeetingHistorySection } from './MeetingHistorySection';

// 1.26.0 (owner, 2 Dec 2026): a History section on the meeting — who changed what, and when.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let calls: string[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(String(url));
    const older = String(url).includes('before=');
    return json({
      data: older
        ? { entries: [{ id: 'e3', at: '2026-12-01T08:00:00Z', actorId: 'u1', action: 'meeting.created', oldValue: null, newValue: { title: 'Weekly' } }], next: null, names: { u1: 'Mariam Ali' }, projects: {} }
        : {
            entries: [
              { id: 'e2', at: '2026-12-02T10:05:00Z', actorId: 'u2', action: 'meeting.updated', oldValue: { title: 'Weekly' }, newValue: { title: 'Weekly sync' } },
              { id: 'e1', at: '2026-12-02T09:00:00Z', actorId: 'u1', action: 'attendee.added', oldValue: null, newValue: { userId: 'u2', isOrganizer: true } },
            ],
            next: '2026-12-02T09:00:00.000Z',
            names: { u1: 'Mariam Ali', u2: 'Omar Said' },
            projects: {},
          },
    });
  }));
});
afterEach(() => vi.restoreAllMocks());

function setup() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MeetingHistorySection meetingId="m1" timeZone="Asia/Muscat" />
    </QueryClientProvider>,
  );
}

describe('MeetingHistorySection', () => {
  it('stays closed (nothing loaded) until opened', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(screen.getByRole('button', { name: 'Show history' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows who changed what, old → new, newest first; then older entries', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Show history' }));
    await screen.findByText('Title: “Weekly” → “Weekly sync”');
    const items = within(document.getElementById('meeting-history-list')!.querySelector('ol')!).getAllByRole('listitem').filter((li) => li.parentElement!.tagName === 'OL');
    expect(items[0]).toHaveTextContent('Omar Said changed the title');
    expect(within(items[0]!).getByText('Title: “Weekly” → “Weekly sync”')).toBeInTheDocument();
    expect(items[1]).toHaveTextContent('Mariam Ali added Omar Said as a co-organizer');
    await userEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    expect(await screen.findByText(/created the meeting/)).toBeInTheDocument();
    expect(calls[1]).toMatch(/before=2026-12-02T09%3A00%3A00.000Z/);
    expect(screen.queryByRole('button', { name: 'Show older changes' })).not.toBeInTheDocument();
  });
});

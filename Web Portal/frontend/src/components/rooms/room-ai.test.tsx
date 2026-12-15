import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomFinder } from './RoomFinder';
import { RightSizeHint, roomTooBig } from './RightSizeHint';
import { RoomChecks } from './RoomChecks';
import { RoomInsightsCard, RoomNoShowsCard } from './RoomInsightsPanel';
import { useAuthStore } from '../../stores/auth-store';

// Room AI (owner, 16 Dec 2026): Find a room by typing, the right-size hint, "Still need the room?" and Rooms › Insights.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const room = (id: string, name: string, capacity: number) => ({
  id,
  name,
  label: `${name} · HQ`,
  buildingId: 'b1',
  buildingName: 'HQ',
  floor: null,
  capacity,
  equipment: [],
  colour: null,
  defaultLength: 60,
  timeZone: 'Asia/Muscat',
});
const criteria = { date: '2026-12-17', start: '12:00', latestEnd: '17:00', minutes: 60, people: 8, equipment: ['screen'], building: null, seatingStyle: null };
let sent: Array<{ method: string; url: string; body: unknown }>;
let handler: (method: string, url: string, body: unknown) => Response;
beforeEach(() => {
  sent = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'omar', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ method, url: String(url), body });
      return handler(method, String(url), body);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Find a room', () => {
  it('shows what it understood and the rooms that fit, best first; Book hands over the match', async () => {
    handler = (_m, _u, body) =>
      json({
        data: {
          criteria: (body as { criteria?: unknown }).criteria ?? criteria,
          matches: [{ roomId: 'r8', startAt: '2026-12-17T08:00:00.000Z', endAt: '2026-12-17T09:00:00.000Z', score: 90, fits: ['8 seats for 8', 'Screen'], missing: ['Whiteboard'], room: room('r8', 'Room 8', 8) }],
          source: 'simple',
          note: null,
          aiAvailable: false,
        },
      });
    const onBook = vi.fn();
    wrap(<RoomFinder onBook={onBook} />);
    await userEvent.type(screen.getByRole('textbox'), 'Room for 8 people tomorrow afternoon with a screen');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(await screen.findByText('Room 8 · HQ')).toBeTruthy();
    expect(screen.getByText('Best fit')).toBeTruthy();
    expect(screen.getByText('8 seats for 8 · Screen')).toBeTruthy();
    expect(screen.getByText('No whiteboard')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Screen' }).getAttribute('aria-pressed')).toBe('true');
    expect(sent[0]!.body).toEqual({ text: 'Room for 8 people tomorrow afternoon with a screen' });

    // Changing a chip asks again with the details as they are.
    await userEvent.click(screen.getByRole('button', { name: 'Whiteboard' }));
    await waitFor(() => expect((sent.at(-1)!.body as { criteria: { equipment: string[] } }).criteria.equipment).toEqual(['screen', 'whiteboard']));

    await userEvent.click(screen.getByRole('button', { name: 'Book' }));
    expect(onBook).toHaveBeenCalledWith(expect.objectContaining({ roomId: 'r8' }), expect.objectContaining({ people: 8 }));
  });

  it('with AI set up, reads the request again with AI and shows its note', async () => {
    handler = (_m, _u, body) =>
      json({
        data: {
          criteria,
          matches: [],
          source: (body as { ai?: boolean }).ai ? 'simple' : 'simple',
          note: (body as { ai?: boolean }).ai ? 'The AI didn’t answer in time, so this is the simple reading. Check the details below.' : null,
          aiAvailable: true,
        },
      });
    wrap(<RoomFinder onBook={() => undefined} />);
    await userEvent.type(screen.getByRole('textbox'), 'غرفة لثمانية أشخاص غدا');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(await screen.findByText(/didn’t answer in time/)).toBeTruthy();
    expect(sent.map((s) => (s.body as { ai?: boolean }).ai ?? false)).toEqual([false, true]);
    expect(screen.getByText(/No room you can book is free/)).toBeTruthy();
  });
});

describe('Right-size hint', () => {
  it('asks only when the room is clearly too big (≤ 40% full and 4+ seats spare)', () => {
    expect(roomTooBig(12, 2)).toBe(true);
    expect(roomTooBig(12, 6)).toBe(false);
    expect(roomTooBig(5, 2)).toBe(false);
    expect(roomTooBig(null, 2)).toBe(false);
  });

  it('offers the smaller free room; Switch picks it', async () => {
    handler = () => json({ data: { suggestion: room('r2', 'Meeting Room 2', 4) } });
    const onSwitch = vi.fn();
    wrap(<RightSizeHint room={{ id: 'hall', capacity: 12 }} startAt="2026-12-17T06:00:00.000Z" endAt="2026-12-17T07:00:00.000Z" people={2} onSwitch={onSwitch} />);
    expect(await screen.findByText('Meeting Room 2', {}, { timeout: 2000 })).toBeTruthy();
    expect(sent[0]!.url).toContain('/rooms/right-size?roomId=hall');
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(onSwitch).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  });
});

describe('Still need the room?', () => {
  it('lists the bookings asked about; Keep it / Release it answer', async () => {
    let answered = false;
    handler = (m) => {
      if (m === 'POST') {
        answered = true;
        return json({ data: { status: 'RELEASED' } });
      }
      return json({
        data: answered ? [] : [{ bookingId: 'k1', title: 'Weekly sync', roomLabel: 'Big Hall · HQ', startAt: '2026-12-17T06:00:00.000Z', endAt: '2026-12-17T07:00:00.000Z', timeZone: 'Asia/Muscat', meetingId: 'm1' }],
      });
    };
    wrap(<RoomChecks focusId="k1" />);
    expect(await screen.findByText('Weekly sync')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Release it' }));
    await waitFor(() => expect(screen.queryByText('Weekly sync')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({ url: expect.stringContaining('/room-bookings/k1/still-needed'), body: { answer: 'release' } });
  });
});

describe('Rooms › Insights', () => {
  const numbers = { month: '2026-11', monthLabel: 'November 2026', roomCount: 3, bookings: 6, bookedPercent: 12, rooms: [], busy: [], underUsed: [], peakHour: 10, busiestDay: 0, noShows: null, groups: null };
  it('shows the sentences, Write with AI, and the email switch (administrators)', async () => {
    handler = (m, u) => {
      if (m === 'PUT') return json({ data: { emailOn: true } });
      if (u.includes('/write')) return json({ data: { month: '2026-11', numbers, sentences: ['Written.'], source: 'template', writing: true, note: null, aiAvailable: true, emailOn: false, lang: 'en' } });
      return json({ data: { month: '2026-11', numbers, sentences: ['In November 2026, the 3 meeting rooms had 6 bookings.'], source: 'template', writing: false, note: null, aiAvailable: true, emailOn: false, lang: 'en' } });
    };
    wrap(<RoomInsightsCard />);
    expect(await screen.findByText(/the 3 meeting rooms had 6 bookings/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Write with AI' }));
    expect(await screen.findByText('The AI is writing the summary…')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Monthly email' }));
    await waitFor(() => expect(sent.some((s) => s.method === 'PUT' && (s.body as { on: boolean }).on === true)).toBe(true));
  });

  it('Arabic sentences read right to left', async () => {
    handler = () => json({ data: { month: '2026-11', numbers, sentences: ['في نوفمبر 2026 كان هناك 6 حجوزات.'], source: 'template', writing: false, note: null, aiAvailable: false, emailOn: null, lang: 'ar' } });
    wrap(<RoomInsightsCard />);
    const s = await screen.findByText(/نوفمبر/);
    expect(s.closest('ul')!.getAttribute('dir')).toBe('rtl');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('repeat no-shows: Release future dates asks first', async () => {
    handler = (m) =>
      m === 'POST'
        ? json({ data: { released: 2 } })
        : json({ data: [{ seriesKey: 's1', title: 'Weekly sync', organizerName: 'Omar', roomName: 'Big Hall', samples: 4, noShows: 3, percent: 75, upcoming: 2 }] });
    wrap(<RoomNoShowsCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'Release future dates (2)' }));
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Release 2 dates' }));
    await waitFor(() => expect(sent.find((s) => s.method === 'POST')?.body).toEqual({ seriesKey: 's1' }));
  });
});

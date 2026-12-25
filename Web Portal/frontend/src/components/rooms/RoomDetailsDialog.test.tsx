import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomDetailsButton } from './RoomDetailsDialog';
import { RoomPicker } from '../meeting/RoomPicker';
import type { RoomAvailability, RoomDetails } from '../../api/rooms';
import { useAuthStore } from '../../stores/auth-store';

// 1.29 room details: the room's photos (a gallery with arrows), its floor plan, seating style, seats, equipment,
// building and who can book — opened from the Rooms page, the meeting form's room card and the meeting's page.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const details: RoomDetails = {
  id: 'r1', name: 'Boardroom', label: 'Boardroom · HQ', buildingId: 'b1', buildingName: 'HQ', floor: '3', capacity: 12, equipment: ['Screen', 'Video call'],
  colour: null, defaultLength: 60, timeZone: 'Asia/Muscat', needsApproval: true, privateAllowed: true,
  coverUrl: '/uploads/one.png', seatingStyle: 'U_SHAPE',
  photos: [
    { id: 'p1', url: '/uploads/one.png', alt: 'The long table' },
    { id: 'p2', url: '/uploads/two.png', alt: null },
    { id: 'p3', url: '/uploads/three.png', alt: 'The screen' },
  ],
  floorPlanUrl: '/uploads/plan.png', bookable: true, archived: false, whoCanBook: 'Everyone in Contoso and Fabrikam',
};
let asked: string[];

beforeEach(() => {
  asked = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(new URL(String(url), 'http://x').pathname);
      if (String(url).includes('/rooms/availability')) {
        const r: RoomAvailability = { ...details, free: true, busyWith: null };
        return json({ data: [r] });
      }
      if (String(url).includes('/rooms/r1')) return json({ data: details });
      return json({ data: [] });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('room details', () => {
  it('the cover and name open the details: a gallery with arrows, the plan, the style and the facts', async () => {
    const user = userEvent.setup();
    wrap(<RoomDetailsButton room={{ id: 'r1', label: 'Boardroom · HQ', coverUrl: '/uploads/one.png' }} />);
    const button = screen.getByRole('button', { name: 'Boardroom · HQ' });
    expect(button.querySelector('[data-room-cover="photo"]')).not.toBeNull();
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Room details: Boardroom' });
    expect(await within(dialog).findByRole('img', { name: 'The long table' })).toBeInTheDocument();
    expect(asked).toContain('/api/v1/rooms/r1');
    expect(within(dialog).getByText('Photo 1 of 3')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next photo' }));
    expect(within(dialog).getByRole('img', { name: 'Photo 2 of Boardroom' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Previous photo' }));
    await user.click(within(dialog).getByRole('button', { name: 'Previous photo' }));
    expect(within(dialog).getByRole('img', { name: 'The screen' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Show photo 1' }));
    expect(within(dialog).getByRole('img', { name: 'The long table' })).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Floor plan of Boardroom' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('U-shape');
    expect(dialog).toHaveTextContent('12 seats');
    // Owner, 4 Dec 2026: "Facilities", each with its icon.
    expect(within(within(dialog).getByRole('list', { name: 'Facilities' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TV screen', 'Video calls']);
    expect(dialog).toHaveTextContent('HQ, floor 3');
    expect(dialog).toHaveTextContent('Everyone in Contoso and Fabrikam · needs a manager’s or administrator’s approval');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('no photos: says so, and the cover is a placeholder', async () => {
    const user = userEvent.setup();
    details.photos = [];
    details.floorPlanUrl = null;
    wrap(<RoomDetailsButton room={{ id: 'r1', label: 'Boardroom · HQ', coverUrl: null }} />);
    expect(screen.getByRole('button', { name: 'Boardroom · HQ' }).querySelector('[data-room-cover="none"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Boardroom · HQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Room details: Boardroom' });
    expect(await within(dialog).findByText('No photos of this room yet.')).toBeInTheDocument();
    expect(within(dialog).getByText('No floor plan yet.')).toBeInTheDocument();
  });

  it('the meeting form: the picked room shows a small card with its cover and style, and Room details', async () => {
    const user = userEvent.setup();
    wrap(<RoomPicker value="r1" startAt="2027-01-12T06:00:00.000Z" endAt="2027-01-12T07:00:00.000Z" meetingId={null} attendeeCount={0} onChange={() => {}} />);
    const card = await screen.findByText('12 seats · U-shape style');
    const box = card.closest('[data-room-preview]') as HTMLElement;
    expect(within(box).getByText('Boardroom · HQ')).toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: 'Room details' }));
    expect(await screen.findByRole('dialog', { name: 'Room details: Boardroom' })).toBeInTheDocument();
  });
});

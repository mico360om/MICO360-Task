import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomEditDialog } from './RoomEditDialog';
import { useAuthStore } from '../../stores/auth-store';
import type { AdminRoomFull, Building, RoomPhoto } from '../../api/rooms';
import { apiCompany, json } from '../../test/company-server';

/**
 * 1.29 Add room / Edit room redesign (owner, 4 Dec 2026): tabs, a dot on a tab with a problem (Save opens the
 * first), the summary above Save, and the room's layout with pictures — seating style, floor plan and photos
 * (uploaded after the room is saved; the first is the cover).
 */
const contoso = apiCompany({ id: 'c1', name: 'Contoso', code: 'CON' });
const fabrikam = apiCompany({ id: 'c2', name: 'Fabrikam', code: 'FAB' });
const hq: Building = { id: 'b1', companyId: 'c1', companies: ['c1', 'c2'], name: 'HQ', timeZone: null, roomCount: 1 };
const existing: AdminRoomFull = {
  id: 'r1', companyId: 'c1', buildingId: 'b1', name: 'Boardroom', floor: '3', capacity: 12, equipment: [], colour: null, bookable: true,
  defaultLength: 60, bufferMinutes: 0, limitTo: null, companies: ['c1', 'c2'], archived: false,
  seatingStyle: 'BOARDROOM', floorPlanUrl: null,
  photos: [
    { id: 'p1', url: '/uploads/c1/2026/12/a1/room-pictures/one.png', alt: 'Long table' },
    { id: 'p2', url: '/uploads/c1/2026/12/a1/room-pictures/two.png', alt: null },
  ],
};

let sent: Array<{ method: string; path: string; body: unknown }>;
let photos: RoomPhoto[];
let made: number;
let goneElsewhere: Set<string>;
let planFails: boolean;

beforeEach(() => {
  sent = [];
  photos = existing.photos!.map((p) => ({ ...p }));
  made = 0;
  goneElsewhere = new Set();
  planFails = false;
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = new URL(String(url), 'http://x').pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body instanceof FormData ? (init.body.get('file') as File).name : init?.body;
      sent.push({ method, path: route, body });
      if (route === '/admin/rooms' && method === 'POST') return json({ data: { ...existing, id: 'r9', photos: [] } }, 201);
      if (route === '/admin/rooms/r1' && method === 'PATCH') return json({ data: existing });
      if (route === '/admin/door-templates') return json({ data: { default: 'agenda', templates: [], rooms: [] } });
      const ph = /^\/admin\/rooms\/(\w+)\/photos$/.exec(route);
      if (ph && method === 'POST') {
        photos.push({ id: `n${++made}`, url: `/uploads/new${made}.png`, alt: null });
        return json({ data: photos }, 201);
      }
      if (ph && method === 'PUT') {
        const list = (body as { photos: Array<{ id: string; alt: string | null }> }).photos;
        photos = list.map((p) => ({ ...photos.find((x) => x.id === p.id)!, alt: p.alt }));
        return json({ data: photos });
      }
      const one = /^\/admin\/rooms\/\w+\/photos\/(\w+)$/.exec(route);
      if (one && method === 'DELETE') {
        if (goneElsewhere.has(one[1]!)) return json({ error: { code: 'NOT_FOUND', message: 'That photo was already removed.' } }, 404);
        photos = photos.filter((p) => p.id !== one[1]);
        return json({ data: photos });
      }
      if (/\/plan$/.test(route) && method === 'POST') return planFails ? json({ error: { code: 'SERVER', message: 'The picture couldn’t be kept.' } }, 500) : json({ data: { floorPlanUrl: '/uploads/plan.png' } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderDialog(room: AdminRoomFull | null, onSaved = vi.fn(), onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RoomEditDialog room={room} buildings={[hq]} companies={[contoso, fabrikam]} onClose={onClose} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return { dialog: screen.getByRole('dialog'), onSaved, onClose };
}
const png = (name: string) => new File(['png'], name, { type: 'image/png' });

describe('Add room / Edit room (1.29)', () => {
  it('five tabs; arrow keys, Home and End move between them (the open one is the only Tab stop)', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog(null);
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Details', 'Photos & layout', 'Who can book', 'Booking rules', 'Door screen']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    expect(within(dialog).getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[0]!.id);
    tabs[0]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('tab', { name: 'Photos & layout' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(within(dialog).getByRole('tab', { name: 'Door screen' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('tab', { name: 'Details' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}{Home}');
    expect(within(dialog).getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  });

  it('Save with problems: a dot on each tab with one, and the first one opens', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog(null);
    await user.click(within(dialog).getByRole('tab', { name: 'Who can book' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Only some of them' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('tab', { name: /^Details/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give the room a name.');
    expect(within(dialog).getByRole('tab', { name: 'Details (needs attention)' })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: 'Who can book (needs attention)' })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: 'Booking rules' })).toBeInTheDocument();
    expect(sent.some((r) => r.method === 'POST')).toBe(false);
  });

  it('the summary above Save says what the room is', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog(existing);
    const summary = dialog.querySelector('[data-room-summary]')!;
    expect(summary).toHaveTextContent('Boardroom · 12 seats · Boardroom style · Contoso + Fabrikam');
    await user.click(within(dialog).getByRole('tab', { name: 'Who can book' }));
    await user.click(within(dialog).getByRole('switch', { name: 'Bookings need a manager’s or administrator’s approval' }));
    expect(summary).toHaveTextContent('Boardroom · 12 seats · Boardroom style · Contoso + Fabrikam · needs approval');
  });

  it('booking rules: days look on (filled) or off; hours only when ticked', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Booking rules' }));
    expect(within(dialog).queryByLabelText('From')).toBeNull();
    const fri = within(dialog).getByRole('button', { name: 'Friday' });
    expect(fri).toHaveAttribute('aria-pressed', 'true');
    expect(fri.className).toContain('bg-brand');
    await user.click(fri);
    expect(fri).toHaveAttribute('aria-pressed', 'false');
    expect(fri.className).not.toContain('bg-brand');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Only during set hours' }));
    expect(within(dialog).getByLabelText('From')).toHaveValue('08:00');
    for (const label of ['Shortest booking (minutes)', 'Longest booking (minutes)', 'Book up to (days ahead)']) expect(within(dialog).getByLabelText(label)).toHaveAttribute('placeholder', 'No limit');
  });

  it('a new room: style, plan and photos are saved after the room (the order picked; descriptions)', async () => {
    const user = userEvent.setup({ applyAccept: false });
    photos = [];
    const { dialog, onSaved } = renderDialog(null);
    await user.selectOptions(within(dialog).getByLabelText(/Building/), 'b1');
    await user.type(within(dialog).getByLabelText(/Room name/), 'Training room');
    await user.click(within(dialog).getByRole('tab', { name: 'Photos & layout' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Classroom' }));
    await user.upload(within(dialog).getByLabelText('Upload photos'), [png('front.png'), png('back.png')]);
    await user.upload(within(dialog).getByLabelText('Upload floor plan'), png('plan.png'));
    // Back first, with a description; it becomes the cover.
    await user.click(within(dialog).getByRole('button', { name: 'Move photo 2 earlier' }));
    await user.type(within(dialog).getByLabelText('Description of photo 1 (optional)'), 'From the back');
    expect(within(dialog).getByRole('listitem', { name: 'Photo 1 (cover)' })).toBeInTheDocument();
    // Not a picture: refused here, in plain words.
    await user.upload(within(dialog).getByLabelText('Upload photos'), new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('notes.pdf isn’t a PNG, JPG or WebP picture.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const seq = sent.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);
    expect(seq).toEqual(['POST /admin/rooms', 'POST /admin/rooms/r9/photos', 'POST /admin/rooms/r9/photos', 'PUT /admin/rooms/r9/photos', 'POST /admin/rooms/r9/plan']);
    expect(sent[0]!.body).toMatchObject({ name: 'Training room', seatingStyle: 'CLASSROOM' });
    expect(sent.filter((r) => r.path.endsWith('/photos') && r.method === 'POST').map((r) => r.body)).toEqual(['back.png', 'front.png']);
    expect(sent.find((r) => r.method === 'PUT')!.body).toEqual({ photos: [{ id: 'n1', alt: 'From the back' }, { id: 'n2', alt: null }] });
  });

  it('owner, 4 Dec 2026: facilities are ticked (old words too), extras kept; the new seating styles are offered', async () => {
    const user = userEvent.setup();
    const { dialog, onSaved } = renderDialog({ ...existing, equipment: ['TV', 'Ping-pong table'] });
    const group = within(dialog).getByRole('group', { name: 'Facilities' });
    expect(within(group).getByRole('checkbox', { name: 'TV screen' })).toBeChecked();
    expect(within(dialog).getByRole('list', { name: 'Other facilities' })).toHaveTextContent('Ping-pong table');
    await user.click(within(group).getByRole('checkbox', { name: 'Video calls' }));
    await user.click(within(dialog).getByRole('tab', { name: 'Photos & layout' }));
    for (const name of ['L-shape, left', 'L-shape, right', 'Table and sofa']) expect(within(dialog).getByRole('radio', { name })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Table and sofa' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.find((r) => r.method === 'PATCH')!.body).toMatchObject({ equipment: ['LCD / TV screen', 'Video conference system', 'Ping-pong table'], seatingStyle: 'TABLE_SOFA' });
  });

  it('editing without touching the facilities sends the room’s words unchanged', async () => {
    const user = userEvent.setup();
    const { dialog, onSaved } = renderDialog({ ...existing, equipment: ['TV', 'Ping-pong table'] });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.find((r) => r.method === 'PATCH')!.body).toMatchObject({ equipment: ['TV', 'Ping-pong table'] });
  });

  it('editing: removing a photo deletes it; moving one changes the cover', async () => {
    const user = userEvent.setup();
    const { dialog, onSaved } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Photos & layout' }));
    expect(within(dialog).getByRole('radio', { name: 'Boardroom' })).toBeChecked();
    expect(within(dialog).getByRole('img', { name: 'Long table' })).toBeInTheDocument();
    await user.upload(within(dialog).getByLabelText('Upload photos'), png('extra.png'));
    await user.click(within(dialog).getByRole('button', { name: 'Remove photo 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Move photo 2 earlier' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const seq = sent.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);
    expect(seq).toEqual(['PATCH /admin/rooms/r1', 'DELETE /admin/rooms/r1/photos/p1', 'POST /admin/rooms/r1/photos', 'PUT /admin/rooms/r1/photos']);
    expect(sent.find((r) => r.method === 'PUT')!.body).toEqual({ photos: [{ id: 'n1', alt: null }, { id: 'p2', alt: null }] });
  });

  it('1.28.1 review: a photo already removed elsewhere (404) doesn’t block the save', async () => {
    const user = userEvent.setup();
    goneElsewhere.add('p1');
    const { dialog, onSaved } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Photos & layout' }));
    await user.click(within(dialog).getByRole('button', { name: 'Remove photo 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('1.28.1 review: the room saved but its pictures not — closing still refreshes the list', async () => {
    const user = userEvent.setup({ applyAccept: false });
    planFails = true;
    const { dialog, onSaved, onClose } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Photos & layout' }));
    await user.upload(within(dialog).getByLabelText('Upload floor plan'), png('plan.png'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/The room was saved, but its pictures weren’t/)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('door screen: switches with what each does, and three cards for how people say who they are', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Door screen' }));
    for (const name of ['Book now', 'Check in', 'End now', 'Extend']) expect(within(dialog).getByRole('switch', { name })).toHaveAccessibleDescription(/\w/);
    expect(within(within(dialog).getByRole('group', { name: 'How people say who they are at the door' })).getAllByRole('radio').map((r) => (r as HTMLInputElement).closest('label')!.textContent)).toEqual([
      expect.stringMatching(/^Name and PIN/),
      expect.stringMatching(/^QR code/),
      expect.stringMatching(/^Anyone/),
    ]);
    expect(within(dialog).queryByLabelText('Minutes to check in after the start')).toBeNull();
    await user.click(within(dialog).getByRole('switch', { name: 'Check in' }));
    expect(within(dialog).getByLabelText('Minutes to check in after the start')).toHaveValue('10');
  });

  // Door clarity (owner, 16 Dec 2026): "Optionally show the booking owner, subject to a privacy setting".
  it('door screen: “Show who booked” — on by default (names show today); turning it off is saved', async () => {
    const user = userEvent.setup();
    const { dialog, onSaved } = renderDialog(existing);
    await user.click(within(dialog).getByRole('tab', { name: 'Door screen' }));
    const sw = within(dialog).getByRole('switch', { name: 'Show who booked' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveAccessibleDescription(/organizer/i);
    await user.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.find((r) => r.method === 'PATCH')!.body).toMatchObject({ doorShowOrganizer: false });
  });

  it('door screen: a room saved off keeps it off', async () => {
    const user = userEvent.setup();
    const { dialog } = renderDialog({ ...existing, doorShowOrganizer: false });
    await user.click(within(dialog).getByRole('tab', { name: 'Door screen' }));
    expect(within(dialog).getByRole('switch', { name: 'Show who booked' })).toHaveAttribute('aria-checked', 'false');
  });

  it('door screen templates (Dec 2026): the Door screen tab picks the room’s own template or the default', async () => {
    const user = userEvent.setup();
    const { dialog, onSaved } = renderDialog({ ...existing, doorTemplate: 'ribbon' });
    await user.click(within(dialog).getByRole('tab', { name: 'Door screen' }));
    const group = within(dialog).getByRole('radiogroup', { name: 'Screen template' });
    // Picture cards (5 Dec 2026, owner): Default + the 13 templates, each a radio with a preview.
    expect(within(group).getAllByRole('radio')).toHaveLength(14);
    expect(within(group).getByRole('radio', { name: /^Ribbon/ })).toBeChecked();
    expect(within(group).getByRole('img', { name: 'Ribbon preview' })).toBeTruthy();
    await waitFor(() => expect(within(group).getByRole('radio', { name: /^Default \(Agenda\)/ })).toBeTruthy());
    await user.click(within(group).getByRole('radio', { name: /^Default \(Agenda\)/ }));
    expect(within(group).getByRole('radio', { name: /^Default \(Agenda\)/ })).toBeChecked();
    expect(within(group).getByRole('radio', { name: /^Ribbon/ })).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.find((r) => r.method === 'PATCH')!.body).toMatchObject({ doorTemplate: null });
  });
});

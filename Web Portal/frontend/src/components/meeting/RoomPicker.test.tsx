import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomPicker } from './RoomPicker';
import type { RoomAvailability } from '../../api/rooms';
import { useAuthStore } from '../../stores/auth-store';

// 1.28 Meeting rooms: the meeting form's Room — free or busy at the meeting's time, enough seats or not.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const room = (over: Partial<RoomAvailability> & Pick<RoomAvailability, 'id' | 'name'>): RoomAvailability => ({
  label: `${over.name} · HQ`,
  buildingId: 'b1',
  buildingName: 'HQ',
  floor: null,
  capacity: null,
  equipment: [],
  colour: null,
  defaultLength: 60,
  timeZone: 'Asia/Muscat',
  free: true,
  busyWith: null,
  ...over,
});
let list: RoomAvailability[];
let asked: string[];

beforeEach(() => {
  asked = [];
  list = [room({ id: 'r1', name: 'Room 1', capacity: 8 }), room({ id: 'r2', name: 'Room 2', capacity: 20, free: false, busyWith: 'Booked 10:00 AM–11:00 AM' })];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(String(url));
    if (String(url).includes('/rooms/availability')) return json({ data: list });
    return json({ data: [] });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function renderPicker(props: Partial<Parameters<typeof RoomPicker>[0]> = {}) {
  const onChange = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RoomPicker value={null} startAt="2027-01-12T06:00:00.000Z" endAt="2027-01-12T07:00:00.000Z" meetingId={null} attendeeCount={0} onChange={onChange} {...props} />
    </QueryClientProvider>,
  );
  return { onChange };
}

describe('the Room picker', () => {
  it('lists the rooms free or busy at the meeting’s time (busy ones can’t be picked)', async () => {
    renderPicker({ meetingId: 'm1' });
    const select = await screen.findByLabelText('Room');
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    const [none, one, two] = within(select).getAllByRole('option') as HTMLOptionElement[];
    expect(none!.textContent).toBe('No room');
    expect(one!.textContent).toBe('Room 1 · HQ — 8 seats — Free');
    expect(two!.textContent).toBe('Room 2 · HQ — 20 seats — Booked 10:00 AM–11:00 AM');
    expect(two!.disabled).toBe(true);
    expect(asked.find((u) => u.includes('/rooms/availability'))).toContain('meetingId=m1');
  });

  it('picking a room hands over the room (its label and default length)', async () => {
    const { onChange } = renderPicker();
    const select = await screen.findByLabelText('Room');
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    await userEvent.selectOptions(select, 'r1');
    expect(onChange).toHaveBeenCalledWith('r1', expect.objectContaining({ label: 'Room 1 · HQ', defaultLength: 60 }));
    await userEvent.selectOptions(select, '');
    expect(onChange).toHaveBeenLastCalledWith(null, null);
  });

  it('warns when the room has fewer seats than the people invited', async () => {
    renderPicker({ value: 'r1', attendeeCount: 10 });
    expect(await screen.findByText('Room 1 · HQ has 8 seats — fewer than the 10 people in this meeting.')).toBeInTheDocument();
  });

  it('says so when the meeting’s own room is taken at the new time', async () => {
    list = [room({ id: 'r1', name: 'Room 1', free: false, busyWith: 'Booked 10:00 AM–11:00 AM' })];
    renderPicker({ value: 'r1' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Room 1 · HQ is booked at this time (Booked 10:00 AM–11:00 AM) — pick another time or room.');
  });

  it('QA: picking a room that needs a manager’s or administrator’s approval says so under the picker', async () => {
    list = [room({ id: 'r1', name: 'Room 1', needsApproval: true })];
    renderPicker({ value: 'r1' });
    const hint = await screen.findByText('This room needs a manager’s or administrator’s approval. The booking holds the room until then.');
    expect((await screen.findByLabelText('Room')).getAttribute('aria-describedby')).toBe(hint.id);
  });

  it('nothing at all when there are no rooms to book', async () => {
    list = [];
    renderPicker();
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(screen.queryByLabelText('Room')).toBeNull();
  });

  it('read-only for someone who may not change it (the room’s name only)', async () => {
    renderPicker({ value: 'r1', disabled: true, currentLabel: 'Room 1 · HQ' });
    expect(await screen.findByText('Room 1 · HQ')).toBeInTheDocument();
    expect(screen.getByText('Only the meeting’s organizers can change the room.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('stage 1b: the meeting’s own room stays a choice when this person can’t book it', async () => {
    renderPicker({ value: 'r9', meetingId: 'm1', currentLabel: 'Boardroom · HQ' });
    const select = (await screen.findByLabelText('Room')) as HTMLSelectElement;
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(4));
    expect(select.value).toBe('r9');
    expect(within(select).getByRole('option', { name: 'Boardroom · HQ — this meeting’s room' })).toBeTruthy();
  });

  it('stage 1b: a meeting longer than 24 hours says why there is no room list', async () => {
    renderPicker({ startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-13T07:00:00.000Z' });
    expect(await screen.findByText('A room can be booked for up to 24 hours — shorten the meeting to pick a room.')).toBeTruthy();
    expect(asked.some((u) => u.includes('/rooms/availability'))).toBe(false);
  });
});


describe('Room AI right-size hint (16 Dec 2026)', () => {
  it('3 people in a 12-seat room: the smallest free room in the same building that seats them, with Switch', async () => {
    list = [room({ id: 'big', name: 'Big Hall', capacity: 12 }), room({ id: 'small', name: 'Meeting Room 2', capacity: 4 }), room({ id: 'other', name: 'Annex room', capacity: 3, buildingId: 'b2' })];
    const { onChange } = renderPicker({ value: 'big', attendeeCount: 3 });
    const hint = await screen.findByText(/A smaller room is free/);
    expect(hint.closest('p')!.textContent).toContain('Meeting Room 2');
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(onChange).toHaveBeenCalledWith('small', expect.objectContaining({ id: 'small' }));
  });
});

import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoorScreen } from '../DoorScreen';
import type { DoorBooking, DoorStatus, DoorWeek } from '../../../api/rooms';
import { DOOR_TEMPLATES, normalizeTemplate } from './door-templates';
import { ringArc, roomFacts } from './door-kit';

// Door screen templates (design 4 Dec 2026): every template, landscape and portrait, shows the same facts — room,
// building, seats, clock and date, the state in words, the meeting (title or Booked, organizer, company logo, time
// range, time left), what comes later with its times, and the buttons; private bookings stay hidden everywhere.
const NOW = new Date('2027-01-12T06:10:00.000Z'); // 10:10 AM in Muscat
const contoso = { id: 'c1', name: 'Contoso Ltd', logoUrl: null };
const booking = (over: Partial<DoorBooking>): DoorBooking => ({ id: 'x', title: 'T', organizerName: null, startAt: '', endAt: '', status: 'CONFIRMED', private: false, people: [], company: null, atDoor: false, ...over });
const meetingNow = booking({ id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', company: contoso, people: [{ id: 'u1', name: 'Omar Haddad' }] });
const later = booking({ id: 'b2', title: 'Budget call', organizerName: 'Sara Nasser', startAt: '2027-01-12T09:00:00.000Z', endAt: '2027-01-12T09:30:00.000Z' });
const secret = booking({ id: 'b3', title: 'Secret board', organizerName: 'Hidden Person', startAt: '2027-01-12T11:00:00.000Z', endAt: '2027-01-12T12:00:00.000Z', private: true });

const status = (over: Partial<DoorStatus> = {}): DoorStatus => ({
  room: { id: 'r1', name: 'Meeting Room 01', label: 'Meeting Room 01 · Muscat HQ', colour: null, timeZone: 'Asia/Muscat', capacity: 12, seatingStyle: 'BOARDROOM', floor: '2', equipment: ['Display', 'Video call', 'Wi-Fi'], coverUrl: null, floorPlanUrl: null },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'ANYONE', checkInGrace: 10 },
  now: NOW.toISOString(),
  state: 'BUSY',
  current: meetingNow,
  next: later,
  today: [meetingNow, later, secret],
  bookNow: [],
  bookNowUntil: null,
  checkInId: null,
  extend: [15, 30],
  ...over,
});
const free = (over: Partial<DoorStatus> = {}) => status({ state: 'FREE', current: null, next: later, today: [later, secret], extend: [], bookNow: [15, 30, 60], ...over });

const projectCall = booking({ id: 'b4', title: 'Harbour handover', organizerName: 'Omar Haddad', startAt: '2027-01-13T05:00:00.000Z', endAt: '2027-01-13T06:30:00.000Z', company: contoso, project: 'Harbour fit-out' });
const weekData: DoorWeek = {
  timeZone: 'Asia/Muscat',
  days: [
    { day: '2027-01-12', bookings: [meetingNow, later, booking({ ...secret, title: 'Booked', organizerName: null })] },
    { day: '2027-01-13', bookings: [projectCall] },
    ...['2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18'].map((day) => ({ day, bookings: [] })),
  ],
};

const cases = DOOR_TEMPLATES.flatMap((t) => (['landscape', 'portrait'] as const).map((o) => [t, o] as const));

describe.each(cases)('the %s template (%s)', (template, orientation) => {
  it('shows the room, the time, the state, the meeting now and later today, with its buttons; private stays hidden', () => {
    const { container } = render(<DoorScreen status={status()} online template={template} orientation={orientation} fixedNow={NOW} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.doorTemplate).toBe(template);
    expect(root.dataset.doorOrientation).toBe(orientation);
    const text = root.textContent ?? '';
    for (const fact of ['Meeting Room 01', 'Muscat HQ', '12 seats', '10:10', 'Tuesday, 12 January', 'Site review', 'Omar Haddad', '10:00 AM – 11:00 AM', 'Ends in 50 min', '1:00 PM', 'Booked']) {
      expect(text, fact).toContain(fact);
    }
    expect(screen.getByRole('status').textContent).toContain(template === 'classic' ? 'In use' : 'Occupied');
    expect(screen.getAllByRole('img', { name: 'Contoso Ltd logo' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: 'MICO360' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extend +15' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End now' })).toBeTruthy();
    // A private booking: never its title or organizer.
    expect(text).not.toContain('Secret board');
    expect(text).not.toContain('Hidden Person');
    expect(container.innerHTML).not.toContain('Secret board');
  });

  // Owner, 5 Dec 2026: "If project is selected that show on Room Screen also".
  it('the meeting now shows its project, labelled; a private one never does', () => {
    const withProject = booking({ ...meetingNow, project: 'Harbour fit-out' });
    const { container, unmount } = render(<DoorScreen status={status({ current: withProject, today: [withProject, later] })} online template={template} orientation={orientation} fixedNow={NOW} />);
    const tag = container.querySelector('[data-door-project]') as HTMLElement;
    expect(tag?.textContent).toContain('Harbour fit-out');
    expect(within(tag).getByText('Project:', { exact: false })).toBeTruthy();
    unmount();
    const priv = booking({ ...meetingNow, title: 'Secret merger', private: true, company: null, project: null });
    const hidden = render(<DoorScreen status={status({ current: priv, today: [priv, later] })} online template={template} orientation={orientation} fixedNow={NOW} />);
    expect(hidden.container.querySelector('[data-door-project]')).toBeNull();
  });

  // 1.34.0 (owner): the brand look — the building's home company logo in place of the MICO360 mark; the MICO360
  // logo when the company has none, or its logo won't load.
  it('shows the building’s home company logo as its brand; none (or a broken one): the MICO360 logo', async () => {
    const northwind = { id: 'h1', name: 'Northwind Traders', logoUrl: '/uploads/company-logos/northwind.png' };
    const withLogo = render(<DoorScreen status={status({ homeCompany: northwind })} online template={template} orientation={orientation} fixedNow={NOW} />);
    const brand = withLogo.container.querySelector('[data-door-brand]') as HTMLElement;
    expect(brand?.dataset.doorBrand).toBe('company');
    const img = within(brand).getByRole('img', { name: 'Northwind Traders logo' }) as HTMLImageElement;
    expect(img.getAttribute('src')).toContain('/uploads/company-logos/northwind.png');
    expect(withLogo.queryByRole('img', { name: 'MICO360' })).toBeNull();
    // The logo won't load: back to the MICO360 logo.
    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    expect((withLogo.container.querySelector('[data-door-brand]') as HTMLElement).dataset.doorBrand).toBe('mico360');
    expect(withLogo.getByRole('img', { name: 'MICO360' })).toBeTruthy();
    withLogo.unmount();
    const noLogo = render(<DoorScreen status={status({ homeCompany: { ...northwind, logoUrl: null } })} online template={template} orientation={orientation} fixedNow={NOW} />);
    expect((noLogo.container.querySelector('[data-door-brand]') as HTMLElement).dataset.doorBrand).toBe('mico360');
    expect(noLogo.getByRole('img', { name: 'MICO360' })).toBeTruthy();
  });

  it('a private booking now: "Booked", no title, organizer or company', () => {
    const priv = booking({ ...meetingNow, title: 'Secret merger', organizerName: 'Hidden Person', private: true, company: null });
    const { container } = render(<DoorScreen status={status({ current: priv, today: [priv, later] })} online template={template} orientation={orientation} fixedNow={NOW} />);
    expect(container.textContent).toContain('Booked');
    expect(container.innerHTML).not.toContain('Secret merger');
    expect(container.innerHTML).not.toContain('Hidden Person');
  });

  it('free: says so, and Book now starts a booking (no PIN for anyone-at-the-door rooms)', async () => {
    const act = vi.fn(async () => ({ message: 'Booked until 10:40 AM.' }));
    render(<DoorScreen status={free()} online act={act} template={template} orientation={orientation} fixedNow={NOW} />);
    expect(screen.getByRole('status').textContent).toContain(template === 'classic' ? 'Free' : 'Available');
    // Split (the owner's picture): pick a length, then Start meeting; the others: a button per length.
    if (template === 'split' || template === 'splitclock' || template === 'splitlayout' || template === 'clock') {
      expect(screen.getByRole('button', { name: '30 min' }).getAttribute('aria-pressed')).toBe('true');
      await userEvent.click(screen.getByRole('button', { name: '15 min' }));
      await userEvent.click(screen.getByRole('button', { name: 'Start meeting →' }));
      expect(act).toHaveBeenCalledWith('BOOK_NOW', 15, null);
    } else {
      await userEvent.click(screen.getByRole('button', { name: 'Book 30 min' }));
      expect(act).toHaveBeenCalledWith('BOOK_NOW', 30, null);
    }
    expect(await screen.findByText('Booked until 10:40 AM.')).toBeTruthy();
  });

  it('a PIN room opens the same "Who are you?" window from any template', async () => {
    render(<DoorScreen status={status({ door: { ...status().door, identify: 'PIN' } })} online act={vi.fn()} template={template} orientation={orientation} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    const dialog = screen.getByRole('dialog', { name: 'End now' });
    expect(within(dialog).getByText('Who are you?')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Omar Haddad' })).toBeTruthy();
  });

  // Owner, 5 Dec 2026: "from the room screen use can check the next 7 days booking also".
  it('Next 7 days opens the full-screen list from any template', async () => {
    const week = vi.fn(async (): Promise<DoorWeek> => weekData);
    render(<DoorScreen status={status()} online week={week} template={template} orientation={orientation} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
    const list = await screen.findByRole('dialog', { name: 'Next 7 days' });
    expect(week).toHaveBeenCalledTimes(1);
    expect(within(list).getByText('Budget call')).toBeTruthy();
  });

  it('view only (Manage rooms → View tablet screen): every button shown but disabled, with the note', () => {
    for (const st of [status(), free()]) {
      const { unmount } = render(<DoorScreen status={st} online readOnly act={vi.fn()} template={template} orientation={orientation} fixedNow={NOW} />);
      const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b.disabled, b.textContent ?? '').toBe(true);
      expect(screen.getAllByText('View only — the buttons work on the room’s door screens.').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('offline: "Reconnecting…" and the buttons wait', () => {
    render(<DoorScreen status={status()} online={false} template={template} orientation={orientation} fixedNow={NOW} />);
    expect(screen.getAllByText(/Reconnecting…/).length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// 1.40.0 battery (door-fit check, every template at 1440×900, 1280×800, 1024×768 and 800×1280): a row of buttons
// squeezed every button to an equal share (flex: 1 1 0) and cut its words ("Book 1.5 ho…"). A button in a row now
// starts at its words' width and grows (flex: 1 1 auto), so the row wraps before any word is cut.
describe('door buttons keep their words whole', () => {
  it('a button in a row starts at its words’ width and grows (wraps, never squeezed to an equal share)', () => {
    let seen = 0;
    for (const template of DOOR_TEMPLATES) {
      const { unmount } = render(<DoorScreen status={free({ bookNow: [15, 30, 45, 60, 90, 120] })} online template={template} fixedNow={NOW} />);
      const book = screen.getAllByRole('button').filter((b) => /^Book /.test(b.textContent ?? ''));
      seen += book.length;
      for (const b of book) {
        const row = b.parentElement!.classList.contains('flex-col') === false;
        if (row) expect(b.className, `${template}: ${b.textContent}`).not.toMatch(/(^|\s)flex-1(\s|$)/);
      }
      unmount();
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('door templates: choosing and helpers', () => {
  it('draws the template the door data says; unknown names show Classic', () => {
    const { container, rerender } = render(<DoorScreen status={{ ...status(), template: 'ribbon' }} online fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).dataset.doorTemplate).toBe('ribbon');
    rerender(<DoorScreen status={{ ...status(), template: 'retired' }} online fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).dataset.doorTemplate).toBe('classic');
    expect(normalizeTemplate(undefined)).toBe('classic');
  });

  it('the Photo template uses the cover photo; with none, the room’s layout drawing', () => {
    const { container, rerender } = render(<DoorScreen status={status({ room: { ...status().room, coverUrl: '/uploads/room.jpg' } })} online template="photo" fixedNow={NOW} />);
    expect(container.querySelector('img[data-door-photo]')?.getAttribute('src')).toContain('/uploads/room.jpg');
    rerender(<DoorScreen status={status()} online template="photo" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-photo="drawing"] [data-room-drawing="seating"]')).toBeTruthy();
  });

  it('Split + Clock: Split’s cards with the Clock’s ring (time, word, countdown), right now beside it, the facilities', () => {
    const { container, unmount } = render(<DoorScreen status={free()} online template="splitclock" fixedNow={NOW} />);
    const ring = container.querySelector('[data-door-ring]')!;
    expect(ring).toBeTruthy();
    expect(within(ring as HTMLElement).getByRole('status').textContent).toBe('Available');
    expect(ring.querySelector('[data-door-countdown]')?.textContent).toMatch(/^Next meeting in/);
    expect(container.querySelector('[data-door-now]')?.textContent).toMatch(/Right now.*Free until/);
    expect(container.querySelector('[data-room-drawing]')).toBeNull(); // the ring takes the drawing's place
    expect(screen.getByRole('region', { name: 'Today’s schedule' })).toBeTruthy();
    // Owner, 16 Dec 2026: each facility's icon with its plain name (not round icons alone).
    expect(within(screen.getByRole('list', { name: 'Room facilities' })).getByText('Wi-Fi')).toBeTruthy();
    // ... and the ring's clock shows seconds (a fixed preview time stands still).
    expect(ring.querySelector('[data-door-ring-seconds]')?.textContent).toMatch(/^:\d\d$/);
    unmount();
    render(<DoorScreen status={status()} online template="splitclock" fixedNow={NOW} />);
    const now = document.querySelector('[data-door-now]') as HTMLElement;
    expect(now.textContent).toContain('In this room now');
    // The countdown is in the ring only (5 Dec 2026: not twice).
    expect(within(now).queryByText(/^Ends in/)).toBeNull();
    expect(document.querySelector('[data-door-ring] [data-door-countdown]')?.textContent).toMatch(/^Ends in/);
    expect(screen.getByRole('region', { name: 'This meeting' })).toBeTruthy();
  });

  // Owner, 16 Dec 2026: "copy this door screen design and add seating style also" — template 13.
  it('Split + Clock + Layout: Split + Clock with the seating drawing, its name and the seats; facilities kept', () => {
    const { container } = render(<DoorScreen status={status()} online template="splitlayout" fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).dataset.doorTemplate).toBe('splitlayout');
    expect(container.querySelector('[data-door-ring]')).toBeTruthy();
    const block = container.querySelector('[data-door-layout]') as HTMLElement;
    expect(block).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Room status' })).getByText('Room layout')).toBeTruthy();
    expect(block.querySelector('[data-door-seating="BOARDROOM"]')).toBeTruthy();
    expect(within(block).getByRole('img', { name: 'Boardroom layout' })).toBeTruthy();
    expect(block.querySelector('[data-door-seating-name]')?.textContent).toBe('Boardroom');
    expect(block.textContent).toContain('12 seats');
    expect(within(screen.getByRole('list', { name: 'Room facilities' })).getByText('Wi-Fi')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Today’s schedule' })).toBeTruthy();
  });

  it('Split + Clock + Layout: every seating style draws; none set (and no floor plan) hides the block', () => {
    for (const style of ['BOARDROOM', 'U_SHAPE', 'CLASSROOM', 'THEATRE', 'HOLLOW_SQUARE', 'OPEN_SPACE', 'L_SHAPE_LEFT', 'L_SHAPE_RIGHT', 'TABLE_SOFA'] as const) {
      const { container, unmount } = render(<DoorScreen status={status({ room: { ...status().room, seatingStyle: style } })} online template="splitlayout" fixedNow={NOW} />);
      expect(container.querySelector(`[data-door-seating="${style}"] svg rect`), style).toBeTruthy();
      unmount();
    }
    const { container } = render(<DoorScreen status={status({ room: { ...status().room, seatingStyle: null } })} online template="splitlayout" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-layout]')).toBeNull();
    expect(screen.queryByText('Room layout')).toBeNull();
    expect(screen.getByRole('list', { name: 'Room facilities' })).toBeTruthy();
  });

  it('Split + Clock + Layout: the floor plan — tap to see it big (Close, Escape); a view-only preview only shows it', async () => {
    const room = { ...status().room, floorPlanUrl: '/uploads/plans/room1.png' };
    const { container, unmount } = render(<DoorScreen status={status({ room })} online template="splitlayout" fixedNow={NOW} />);
    const open = screen.getByRole('button', { name: 'Floor plan of Meeting Room 01 — show it big' });
    expect(open.querySelector('img')?.getAttribute('src')).toContain('/uploads/plans/room1.png');
    expect(container.querySelector('[data-door-seating="BOARDROOM"]')).toBeTruthy(); // the drawing stays beside it
    await userEvent.click(open);
    const big = screen.getByRole('dialog', { name: 'Floor plan' });
    expect(within(big).getByRole('img', { name: 'Floor plan of Meeting Room 01' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Close');
    await userEvent.click(within(big).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Floor plan' })).toBeNull();
    await userEvent.click(open);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Floor plan' })).toBeNull();
    unmount();
    const preview = render(<DoorScreen status={status({ room })} online readOnly template="splitlayout" fixedNow={NOW} />);
    expect(screen.queryByRole('button', { name: /Floor plan/ })).toBeNull();
    expect(preview.container.querySelector('[data-door-plan="thumb"] img')).toBeTruthy();
  });

  it('Split + Clock + Layout: a floor plan alone (no seating style) still shows; a broken picture goes away', async () => {
    const room = { ...status().room, seatingStyle: null, floorPlanUrl: '/uploads/plans/room1.png' };
    const { container } = render(<DoorScreen status={status({ room })} online template="splitlayout" fixedNow={NOW} />);
    const img = container.querySelector('[data-door-plan] img') as HTMLImageElement;
    expect(img).toBeTruthy();
    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('[data-door-layout]')).toBeNull();
  });

  it('Clock (redesigned): a status pill, the clock-face ring, Right now and Up next, and a labelled action bar', () => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      // Free: the pill, a sweep to the next booking, "Free until 1:00 PM" with the next booking (private: Booked).
      const freeView = render(<DoorScreen status={free({ next: secret, today: [secret] })} online template="clock" orientation={orientation} fixedNow={NOW} />);
      let root = freeView.container.firstElementChild as HTMLElement;
      expect(root.querySelector('[data-door-pill]')?.textContent).toBe('Available');
      expect(root.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('free');
      expect(root.querySelectorAll('[data-door-ring] line').length).toBe(60); // the minute ticks
      const now = within(screen.getByRole('region', { name: 'Right now' }));
      expect(now.getByText(/Free until/).textContent).toBe('Free until 3:00 PM');
      expect(root.querySelector('[data-door-next]')?.textContent).toContain('Next: Booked · 3:00 PM – 4:00 PM');
      expect(root.innerHTML).not.toContain('Secret board');
      expect(screen.getByRole('region', { name: 'Book this room' })).toBeTruthy();
      freeView.unmount();
      // In use: the meeting, a thin bar of the time used, This meeting with Extend / End now.
      const busy = render(<DoorScreen status={status()} online template="clock" orientation={orientation} fixedNow={NOW} />);
      root = busy.container.firstElementChild as HTMLElement;
      expect(root.querySelector('[data-door-pill]')?.textContent).toBe('Occupied');
      expect(root.querySelector('[data-door-ring]')?.getAttribute('data-door-ring')).toBe('83'); // 50 of 60 min
      expect(root.querySelector('[data-door-arc-end]')).toBeTruthy();
      expect(screen.getByRole('progressbar', { name: 'Meeting time used' }).getAttribute('aria-valuenow')).toBe('17');
      expect(screen.getByRole('region', { name: 'This meeting' })).toBeTruthy();
      busy.unmount();
      // Nothing later today: a calm full ring that says so.
      const day = render(<DoorScreen status={free({ next: null, today: [] })} online template="clock" orientation={orientation} fixedNow={NOW} />);
      expect(day.container.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('day');
      expect(day.container.querySelector('[data-door-ring] [data-door-countdown]')?.textContent).toBe('Free for the rest of the day');
      expect(day.container.querySelector('[data-door-arc-end]')).toBeNull();
      day.unmount();
    }
  });

  it('Clock, starting soon: the next meeting, one Check in, and Up next without it again', async () => {
    const act = vi.fn(async () => ({ message: 'Checked in.' }));
    const soon = booking({ id: 'b9', title: 'Design review', organizerName: 'Sara Nasser', startAt: '2027-01-12T06:20:00.000Z', endAt: '2027-01-12T07:00:00.000Z' });
    render(<DoorScreen status={free({ state: 'SOON', next: soon, today: [soon, later], checkInId: 'b9' })} online act={act} template="clock" fixedNow={NOW} />);
    expect(document.querySelector('[data-door-ring]')?.getAttribute('data-door-ring-kind')).toBe('soon');
    const now = within(screen.getByRole('region', { name: 'Right now' }));
    expect(now.getByText('Design review')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Up next' })).queryByText('Design review')).toBeNull();
    // Ten minutes to go: no Book now length fits, so the bar offers Check in ("Your meeting"); one Check in only.
    expect(screen.getAllByRole('button', { name: 'Check in' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(act).toHaveBeenCalledWith('CHECK_IN', null, null);
  });

  it('Clock, starting soon with time to book: Check in sits with the meeting, Book this room in the bar', () => {
    const soon = booking({ id: 'b9', title: 'Design review', startAt: '2027-01-12T06:50:00.000Z', endAt: '2027-01-12T07:30:00.000Z' });
    render(<DoorScreen status={free({ state: 'SOON', next: soon, today: [soon], checkInId: 'b9' })} online act={vi.fn()} template="clock" fixedNow={NOW} />);
    expect(within(screen.getByRole('region', { name: 'Right now' })).getByRole('button', { name: 'Check in' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Check in' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Book this room' })).toBeTruthy();
  });

  it('Info board and Split show the layout drawing and the equipment', () => {
    for (const template of ['infoboard', 'split']) {
      const { container, unmount } = render(<DoorScreen status={free()} online template={template} fixedNow={NOW} />);
      expect(container.querySelector('[data-room-drawing]'), template).toBeTruthy();
      const facilities = screen.getByRole('list', { name: 'Room facilities' });
      expect(within(facilities).getByText('Wi-Fi')).toBeTruthy();
      // The plain names: "Display" is the TV screen, "Video call" the video calls.
      expect(within(facilities).getByText('TV screen')).toBeTruthy();
      expect(within(facilities).getByText('Video calls')).toBeTruthy();
      // The shared facilities icons (Manage rooms' list): Wi-Fi's own, a plain tag for anything else.
      expect(facilities.querySelector('[data-facility-icon="Wi-Fi"]'), template).toBeTruthy();
      unmount();
    }
  });

  it('helpers: the clock ring and the room line', () => {
    // On a clock face from the minute hand (10:10 → 10 min past): in use, to the meeting's end (11:00, 50 min away).
    expect(ringArc(status(), NOW, 'Asia/Muscat')).toEqual({ kind: 'meeting', start: 10 / 60, sweep: 50 / 60 });
    // Free: to the next booking's start, at most an hour round (1:00 PM is 2 h 50 min away: the whole hour).
    expect(ringArc(free(), NOW, 'Asia/Muscat')).toEqual({ kind: 'free', start: 10 / 60, sweep: 1 });
    const soon = booking({ id: 'b9', startAt: '2027-01-12T06:30:00.000Z', endAt: '2027-01-12T07:00:00.000Z' });
    expect(ringArc(free({ next: soon }), NOW, 'Asia/Muscat').sweep).toBeCloseTo(20 / 60);
    expect(ringArc(free({ state: 'SOON', next: soon }), NOW, 'Asia/Muscat').kind).toBe('soon');
    // Half-hour time zones: the minute hand is the building's (India: 11:40).
    expect(ringArc(status(), NOW, 'Asia/Kolkata').start).toBeCloseTo(40 / 60);
    // Nothing later today: a calm full ring.
    expect(ringArc(free({ next: null }), NOW, 'Asia/Muscat')).toEqual({ kind: 'day', start: 0, sweep: 1 });
    expect(roomFacts(status().room)).toBe('Muscat HQ • 12 seats');
  });
});

// Owner, 5 Dec 2026: the door's Next 7 days list — each day with its bookings (time, title, who, company, project;
// private only "Booked"), Close, and back by itself after 60 seconds. Look only.
describe('the door’s Next 7 days list', () => {
  // Redesigned 16 Dec 2026 (owner: "improve the design"): a strip of the 7 days — name, date, a bar of the day's
  // bookings and how many ("Free all day" when none), today first and chosen — and the chosen day's bookings below.
  it('a strip of the 7 days (today chosen) with each day’s count; the chosen day’s bookings below; private only “Booked”', async () => {
    render(<DoorScreen status={status()} online week={async () => weekData} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
    const list = await screen.findByRole('dialog', { name: 'Next 7 days' });
    // The room in the header: its name, building, seats and layout.
    expect(list.querySelector('[data-door-week-room]')?.textContent).toBe('Meeting Room 01 · Muscat HQ · 12 seats · Boardroom');
    const strip = within(within(list).getByRole('group', { name: 'Pick a day' }));
    const days = strip.getAllByRole('button');
    expect(days.map((d) => d.getAttribute('aria-label'))).toEqual([
      'Today, Tuesday, 12 January: 3 bookings',
      'Tomorrow, Wednesday, 13 January: 1 booking',
      'Thursday, 14 January: Free all day',
      'Friday, 15 January: Free all day',
      'Saturday, 16 January: Free all day',
      'Sunday, 17 January: Free all day',
      'Monday, 18 January: Free all day',
    ]);
    expect(days[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(days[0]!.dataset.today).toBe('yes');
    expect(days[0]!.querySelectorAll('[data-week-bar] > span').length).toBeGreaterThanOrEqual(3); // three blocks (+ the now line)
    // Today's bookings: the private one only "Booked", never its title or organizer.
    const today = within(within(list).getByRole('group', { name: 'Today' }));
    expect(today.getByText('Budget call')).toBeTruthy();
    expect(today.getByText('Booked')).toBeTruthy();
    expect(within(list).queryByText('Secret board')).toBeNull();
    expect(within(list).queryByText('Hidden Person')).toBeNull();
    // Tomorrow: time, title, who, company and project.
    await userEvent.click(days[1]!);
    expect(days[1]!.getAttribute('aria-pressed')).toBe('true');
    const tomorrow = within(within(list).getByRole('group', { name: 'Tomorrow' }));
    expect(tomorrow.getByText('9:00 AM')).toBeTruthy();
    expect(tomorrow.getByText('to 10:30 AM')).toBeTruthy();
    expect(tomorrow.getByText('Harbour handover')).toBeTruthy();
    expect(tomorrow.getByText('Omar Haddad')).toBeTruthy();
    expect(tomorrow.getByText('Contoso Ltd')).toBeTruthy();
    expect(tomorrow.getByText('Harbour fit-out')).toBeTruthy();
    // A free day: one calm "Free all day", not a list.
    await userEvent.click(days[3]!);
    expect(within(list).getByRole('heading', { level: 3 }).textContent).toBe('Friday, 15 January');
    expect(list.querySelector('[data-week-free]')?.textContent).toContain('Free all day');
    // Look only: Close and the days, nothing that changes a booking.
    expect(within(list).getAllByRole('button').map((b) => b.textContent?.trim().split(/\s/)[0])).toContain('Close');
  });

  it('the dark templates (Executive, Photo) show it dark; the others light', async () => {
    for (const [template, look] of [['executive', 'dark'], ['photo', 'dark'], ['split', 'light']] as const) {
      const { unmount } = render(<DoorScreen status={status()} online week={async () => weekData} template={template} fixedNow={NOW} />);
      await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
      const list = await screen.findByRole('dialog', { name: 'Next 7 days' });
      expect(list.getAttribute('data-door-week'), template).toBe(look);
      unmount();
    }
  });

  // Seen on View tablet screen (5 Dec): focusing Close scrolled the scaled preview's frame sideways — never scroll.
  it('opening moves to Close without scrolling the screen', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      render(<DoorScreen status={status()} online week={async () => weekData} fixedNow={NOW} />);
      await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
      await screen.findByRole('dialog', { name: 'Next 7 days' });
      expect(document.activeElement?.textContent).toBe('Close');
      expect(focus.mock.calls.some((c) => (c[0] as FocusOptions | undefined)?.preventScroll === true)).toBe(true);
      expect(focus.mock.calls.every((c) => (c[0] as FocusOptions | undefined)?.preventScroll !== false)).toBe(true);
    } finally {
      focus.mockRestore();
    }
  });

  it('Close goes back to the door screen', async () => {
    render(<DoorScreen status={status()} online week={async () => weekData} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
    await screen.findByRole('dialog', { name: 'Next 7 days' });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Next 7 days' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Next 7 days' })).toBeTruthy();
  });

  it('goes back by itself after 60 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      render(<DoorScreen status={status()} online week={async () => weekData} fixedNow={NOW} />);
      act(() => screen.getByRole('button', { name: 'Next 7 days' }).click());
      await act(async () => {});
      expect(screen.getByText('Budget call', { selector: '[data-week-title]' })).toBeTruthy();
      act(() => vi.advanceTimersByTime(59_000));
      expect(screen.queryByRole('dialog', { name: 'Next 7 days' })).not.toBeNull();
      act(() => vi.advanceTimersByTime(1_500));
      expect(screen.queryByRole('dialog', { name: 'Next 7 days' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('can’t load: says so plainly, with Close', async () => {
    render(<DoorScreen status={status()} online week={async () => Promise.reject(new Error('offline'))} fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Next 7 days' }));
    expect(await screen.findByText('The next 7 days couldn’t be loaded. Please try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('offline: the button waits, like the others', () => {
    render(<DoorScreen status={status()} online={false} week={async () => weekData} fixedNow={NOW} />);
    expect((screen.getByRole('button', { name: 'Next 7 days' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

import { describe, it, expect, vi, afterEach, onTestFinished } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoorScreen } from '../DoorScreen';
import type { DoorBooking, DoorStatus } from '../../../api/rooms';
import { DOOR_TEMPLATES } from './door-templates';
import { lastKnownWords, upcomingWords } from './door-kit';
import { setLanguage } from '../../../lib/i18n';

// Door clarity (owner, 16 Dec 2026):
// 1. Offline: the big status word reads as the LAST KNOWN status (never mistaken for live); the buttons are off and
//    say why beside them; a change the screen keeps for later (its language) says "Pending" until the server takes it,
//    and says so plainly if the server refuses it afterwards.
// 2. Labels: "1 upcoming booking" / "No more bookings today" — never "1 booking left" (a booking or a free slot?).
// 3. Booked screens use their empty space for the next booking (and who booked it, when shown) or the room's facts.
const NOW = new Date('2027-01-12T06:10:00.000Z'); // 10:10 AM in Muscat
const SYNCED = Date.parse('2027-01-12T06:02:00.000Z'); // 10:02 AM
const contoso = { id: 'c1', name: 'Contoso Ltd', logoUrl: null };
const booking = (over: Partial<DoorBooking>): DoorBooking => ({ id: 'x', title: 'T', organizerName: null, startAt: '', endAt: '', status: 'CONFIRMED', private: false, people: [], company: null, atDoor: false, ...over });
const meetingNow = booking({ id: 'b1', title: 'Site review', organizerName: 'Omar Haddad', startAt: '2027-01-12T06:00:00.000Z', endAt: '2027-01-12T07:00:00.000Z', status: 'CHECKED_IN', company: contoso, people: [{ id: 'u1', name: 'Omar Haddad' }] });
const later = booking({ id: 'b2', title: 'Budget call', organizerName: 'Sara Nasser', startAt: '2027-01-12T07:15:00.000Z', endAt: '2027-01-12T07:45:00.000Z' });
const secret = booking({ id: 'b3', title: 'Booked', startAt: '2027-01-12T11:00:00.000Z', endAt: '2027-01-12T12:00:00.000Z', private: true });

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

afterEach(async () => {
  await setLanguage('en');
});

describe('labels: upcoming bookings, never “left”', () => {
  it('says the count of bookings still to come, with proper plurals, or that there are none', () => {
    expect(upcomingWords(0)).toBe('No more bookings today');
    expect(upcomingWords(1)).toBe('1 upcoming booking');
    expect(upcomingWords(3)).toBe('3 upcoming bookings');
  });

  it('Arabic has its own forms', async () => {
    await setLanguage('ar');
    expect(upcomingWords(1)).not.toMatch(/upcoming/);
    expect(upcomingWords(0)).not.toMatch(/No more/);
  });

  it.each(DOOR_TEMPLATES)('the %s template never says “booking(s) left” and counts only what is still to come', (template) => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      const { container, unmount } = render(<DoorScreen status={status()} online template={template} orientation={orientation} fixedNow={NOW} />);
      const text = container.textContent ?? '';
      expect(text).not.toMatch(/bookings? left/);
      // Classic and Timeline head their Today list with the count: the meeting now isn't "upcoming".
      if (template === 'classic' || template === 'timeline') expect(text).toContain('2 upcoming bookings');
      // "+N more" alone could mean anything: a list that didn't fit says "+N more later today".
      expect(text).not.toMatch(/\+\d+ more(?! later today)/);
      unmount();
    }
  });

  it('nothing left today: “No more bookings today” (not “Nothing booked”)', () => {
    for (const template of ['classic', 'timeline'] as const) {
      const { container, unmount } = render(<DoorScreen status={free({ next: null, today: [] })} online template={template} orientation="landscape" fixedNow={NOW} />);
      expect(container.textContent).toContain('No more bookings today');
      expect(container.textContent).not.toContain('Nothing booked');
      unmount();
    }
  });
});

describe('offline: the last known status, honestly', () => {
  it('the words: “Last known · 10:02 AM”, or “Last known” when the time isn’t known', () => {
    expect(lastKnownWords(SYNCED, NOW, 'Asia/Muscat')).toBe('Last known · 10:02 AM');
    expect(lastKnownWords(null, NOW, 'Asia/Muscat')).toBe('Last known');
  });

  it.each(DOOR_TEMPLATES)('the %s template marks the big status word as last known, muted, and says why the buttons are off', (template) => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      const { container, unmount } = render(<DoorScreen status={status()} online={false} lastSynced={SYNCED} template={template} orientation={orientation} fixedNow={NOW} />);
      const tag = container.querySelector('[data-door-stale]') as HTMLElement;
      expect(tag, `${template} ${orientation}`).not.toBeNull();
      expect(tag.textContent).toContain('Last known · 10:02 AM');
      // The status itself is read out as last known, and drawn muted (still readable).
      const word = screen.getByRole('status');
      expect(word.getAttribute('aria-label')).toMatch(/^Last known: /);
      expect(word.getAttribute('data-door-word')).toBe('stale');
      // Beside the buttons (all off): why.
      const note = container.querySelector('[data-door-actions-note]') as HTMLElement;
      expect(note, `${template} ${orientation} note`).not.toBeNull();
      expect(note.textContent).toBe('These buttons need a connection');
      expect((screen.getByRole('button', { name: 'End now' }) as HTMLButtonElement).disabled).toBe(true);
      unmount();
    }
  });

  it.each(DOOR_TEMPLATES)('the %s template, free and offline: “Booking needs a connection” beside Book now', (template) => {
    const { container } = render(<DoorScreen status={free()} online={false} lastSynced={SYNCED} template={template} orientation="landscape" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-actions-note]')?.textContent).toBe('Booking needs a connection');
  });

  it('online: no last-known mark, no note, the word drawn as live', () => {
    for (const template of DOOR_TEMPLATES) {
      const { container, unmount } = render(<DoorScreen status={status()} online template={template} orientation="landscape" fixedNow={NOW} />);
      expect(container.querySelector('[data-door-stale]')).toBeNull();
      expect(container.querySelector('[data-door-actions-note]')).toBeNull();
      expect(screen.getByRole('status').getAttribute('data-door-word')).toBe('live');
      unmount();
    }
  });

  it('a view-only preview offline shows no connection note (its buttons never work anyway)', () => {
    const { container } = render(<DoorScreen status={status()} online={false} readOnly template="classic" orientation="landscape" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-actions-note]')).toBeNull();
  });

  it('the connection drops while a button is being sent: a plain message, never the browser’s “Failed to fetch”', async () => {
    const act1 = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    render(<DoorScreen status={status()} online act={act1} template="split" orientation="landscape" fixedNow={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'End now' }));
    expect(await screen.findByText('The connection dropped. When the screen is back online, check it before trying again.')).toBeTruthy();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });
});

describe('a change kept for later: pending until the server confirms it', () => {
  it('the language button says “Pending” while the room hasn’t got the new language', () => {
    const { container } = render(<DoorScreen status={status()} online={false} lastSynced={SYNCED} languagePending changeLanguage={async () => 'later'} template="classic" orientation="landscape" fixedNow={NOW} />);
    const b = container.querySelector('[data-door-language-button]') as HTMLElement;
    expect(b.getAttribute('data-door-language-pending')).toBe('yes');
    expect(within(b).getByText('Pending')).toBeTruthy();
  });

  it('not pending: no badge', () => {
    const { container } = render(<DoorScreen status={status()} online changeLanguage={async () => 'saved'} template="classic" orientation="landscape" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-language-button]')?.getAttribute('data-door-language-pending')).toBeNull();
  });

  it('confirmed later: says it was saved; refused later: says so plainly and stays on screen', async () => {
    const { rerender } = render(<DoorScreen status={status()} online template="split" orientation="landscape" fixedNow={NOW} />);
    rerender(<DoorScreen status={status()} online languageNotice={{ result: 'saved', seq: 1 }} template="split" orientation="landscape" fixedNow={NOW} />);
    expect(await screen.findByText('Screen language saved for the room.')).toBeTruthy();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      rerender(<DoorScreen status={status()} online languageNotice={{ result: 'refused', seq: 2 }} template="split" orientation="landscape" fixedNow={NOW} />);
      expect(screen.getByText('The room didn’t accept the language change, so the screen went back to the room’s language.')).toBeTruthy();
      // Not the usual 8 seconds: a refusal stays a while, so someone walking up still sees it.
      act(() => void vi.advanceTimersByTime(30_000));
      expect(screen.getByText('The room didn’t accept the language change, so the screen went back to the room’s language.')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('booked screens use their empty space', () => {
  it('Classic (landscape): the status panel shows the next booking — its time, title and who booked it', () => {
    // A full-HD door (the card goes where the panel has room; at 1280 × 800 three buttons fill it — the fit check).
    const was = { w: window.innerWidth, h: window.innerHeight };
    Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true });
    onTestFinished(() => {
      Object.defineProperty(window, 'innerWidth', { value: was.w, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: was.h, configurable: true });
    });
    render(<DoorScreen status={status()} online template="classic" orientation="landscape" fixedNow={NOW} />);
    const panel = within(screen.getByRole('region', { name: 'Room status' }));
    const next = panel.getByText('Budget call').closest('[data-door-next]') as HTMLElement;
    expect(next).not.toBeNull();
    expect(next.textContent).toContain('11:15 AM – 11:45 AM');
    expect(next.textContent).toContain('Sara Nasser');
  });

  it('Full colour: an Up next card beside (landscape) or under (portrait) the meeting; the strip below doesn’t repeat it', () => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      const { container, unmount } = render(<DoorScreen status={status()} online template="fullcolour" orientation={orientation} fixedNow={NOW} />);
      const card = container.querySelector('[data-door-up-next]') as HTMLElement;
      expect(card, orientation).not.toBeNull();
      expect(card.textContent).toContain('Budget call');
      expect(card.textContent).toContain('11:15 AM – 11:45 AM');
      expect(card.textContent).toContain('Sara Nasser');
      const strip = container.querySelector('ul[aria-label="Later today"]');
      expect(strip?.textContent ?? '').not.toContain('Budget call');
      unmount();
    }
  });

  it('Full colour: the next booking private — only “Booked”, no name', () => {
    const priv = booking({ ...later, title: 'Booked', organizerName: null, private: true });
    const { container } = render(<DoorScreen status={status({ next: priv, today: [meetingNow, priv] })} online template="fullcolour" orientation="landscape" fixedNow={NOW} />);
    const card = container.querySelector('[data-door-up-next]') as HTMLElement;
    expect(card.textContent).toContain('Booked');
    expect(card.textContent).not.toContain('Sara Nasser');
  });

  it('Ribbon: the room’s seats and facilities fill the space under the list', () => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      const { container, unmount } = render(<DoorScreen status={status()} online template="ribbon" orientation={orientation} fixedNow={NOW} />);
      const info = container.querySelector('[data-door-room-info]') as HTMLElement;
      expect(info, orientation).not.toBeNull();
      expect(info.textContent).toContain('12 seats');
      expect(info.textContent).toContain('Boardroom');
      unmount();
    }
  });

  it('who booked hidden by the room (no organizer name sent): the next-booking cards simply leave it out', () => {
    const anon = booking({ ...later, organizerName: null });
    const { container } = render(<DoorScreen status={status({ next: anon, today: [meetingNow, anon, secret] })} online template="fullcolour" orientation="landscape" fixedNow={NOW} />);
    const card = container.querySelector('[data-door-up-next]') as HTMLElement;
    expect(card.textContent).toContain('Budget call');
    expect(card.textContent).not.toContain('Sara Nasser');
  });
});

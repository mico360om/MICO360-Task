import { afterEach, describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { DoorScreen } from '../DoorScreen';
import type { DoorStatus } from '../../../api/rooms';
import { DOOR_TEMPLATES } from './door-templates';

// Owner, 16 Dec 2026: Timeline's top bar takes two rows on every upright screen (up to 899 px wide), so the room's
// name stays readable; on a phone (under 480 px wide) every other design leaves out the brand logo in the top bar
// so the name keeps room for about eight characters.
const NOW = new Date('2027-01-12T06:10:00.000Z');
const status: DoorStatus = {
  room: { id: 'r1', name: 'Meeting Room 01', label: 'Meeting Room 01 · Acme HQ', colour: null, timeZone: 'Asia/Muscat', capacity: 12, seatingStyle: 'BOARDROOM', floor: '2', equipment: [], coverUrl: null, floorPlanUrl: null },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'ANYONE', checkInGrace: 10 },
  now: NOW.toISOString(), state: 'FREE', current: null, next: null, today: [], bookNow: [15, 30], bookNowUntil: null, checkInId: null, extend: [],
} as DoorStatus;

const original = { w: window.innerWidth, h: window.innerHeight };
function screenOf(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
}
afterEach(() => screenOf(original.w, original.h));

describe('door top bar fit', () => {
  it.each([[600, 960], [800, 1280], [360, 640]])('Timeline upright %ix%i: two rows (state and clock on their own row)', (w, h) => {
    screenOf(w, h);
    const { container } = render(<DoorScreen status={status} online template="timeline" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-state-row]')).not.toBeNull();
  });

  it.each([[1280, 800], [1024, 600], [1080, 1920]])('Timeline %ix%i (landscape or wide): one row', (w, h) => {
    screenOf(w, h);
    const { container } = render(<DoorScreen status={status} online template="timeline" fixedNow={NOW} />);
    expect(container.querySelector('[data-door-state-row]')).toBeNull();
  });

  it('a phone (360x640): every design but Timeline marks the screen so the top bar drops the brand logo', () => {
    screenOf(360, 640);
    for (const t of DOOR_TEMPLATES) {
      const { container, unmount } = render(<DoorScreen status={status} online template={t} fixedNow={NOW} />);
      const root = container.firstElementChild as HTMLElement;
      expect(root.hasAttribute('data-door-phone'), t).toBe(t !== 'timeline');
      if (t !== 'timeline') expect(container.querySelector('style')?.textContent, t).toContain('[data-door-brand] { display: none; }');
      unmount();
    }
  });

  it('a tablet (800x1280): no phone rule', () => {
    screenOf(800, 1280);
    const { container } = render(<DoorScreen status={status} online template="classic" fixedNow={NOW} />);
    expect((container.firstElementChild as HTMLElement).hasAttribute('data-door-phone')).toBe(false);
  });
});

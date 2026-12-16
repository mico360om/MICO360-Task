import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { DoorFacilities, facilityCells, facilityColumns, facilityRows } from './DoorFacilities';
import { FACILITIES, FacilityChips, facilityLabel, roomFacilities } from '../room-facilities';
import facDoor from '../../../locales/ar/fac-door.json';
import common from '../../../locales/ar/common.json';

// 1.42.0: words several lanes share live once, in common.json.
const ar: Record<string, unknown> = { ...common, ...facDoor };

/**
 * Owner, 16 Dec 2026: "Improve the Room facilities properly" — on the door each facility is its icon AND its plain
 * name, in an even grid of tiles; "+N more" when they don't all fit; nothing at all when the room lists none.
 */
const OWNER_ROOM = ['LCD / TV screen', 'Projector', 'Conference phone', 'Whiteboard', 'Wi-Fi', 'Power sockets', 'Water'];

describe('facility names', () => {
  it('every common facility has a short plain name and an Arabic one', () => {
    for (const f of FACILITIES) {
      expect(f.label.length, f.name).toBeLessThanOrEqual(18);
      expect(ar[f.label], f.label).toBeTruthy();
    }
    expect(facilityLabel('LCD / TV screen')).toBe('TV screen');
    expect(facilityLabel('tv')).toBe('TV screen');
    expect(facilityLabel('Speakerphone')).toBe('Conference phone');
    expect(facilityLabel('Power')).toBe('Power sockets');
    expect(facilityLabel('  Plant wall ')).toBe('Plant wall'); // typed in: as typed
  });

  it('a room’s list to show: the common ones in the list’s order, each once, then the extras', () => {
    expect(roomFacilities(['Water', 'Plants', 'TV', 'Screen', 'Projector'])).toEqual(['LCD / TV screen', 'Projector', 'Water', 'Plants']);
  });
});

describe('the door grid’s sums', () => {
  it('columns follow the width (at least one once measured; 0 = not measured)', () => {
    expect(facilityColumns(0, 8)).toBe(0);
    expect(facilityColumns(100, 8)).toBe(1);
    expect(facilityColumns(493, 8)).toBe(3); // Split's status card on a 1280 × 800 tablet
    expect(facilityColumns(1200, 8)).toBe(7);
  });

  it('lines follow the free height (none when not even one fits)', () => {
    expect(facilityRows(40, 8)).toBe(0);
    expect(facilityRows(52, 8)).toBe(1);
    expect(facilityRows(200, 8)).toBe(3);
  });

  it('all fit: the fewest columns with no extra line (even lines); too many: the last cell is "+N more"', () => {
    expect(facilityCells(7, 3, 3)).toEqual({ shown: 7, hidden: 0, cols: 3 });
    expect(facilityCells(5, 4, 2)).toEqual({ shown: 5, hidden: 0, cols: 3 }); // 3 + 2, not 4 + 1
    expect(facilityCells(7, 5, 2)).toEqual({ shown: 7, hidden: 0, cols: 4 }); // 4 + 3
    expect(facilityCells(2, 3, 2)).toEqual({ shown: 2, hidden: 0, cols: 2 });
    expect(facilityCells(7, 3, 2)).toEqual({ shown: 5, hidden: 2, cols: 3 });
    expect(facilityCells(18, 2, 1)).toEqual({ shown: 1, hidden: 17, cols: 2 });
  });
});

describe('DoorFacilities', () => {
  afterEach(() => vi.restoreAllMocks());

  it('each facility: its icon and its plain name, under "Room facilities"', () => {
    const { container } = render(<DoorFacilities items={OWNER_ROOM} />);
    expect(screen.getByText('Room facilities')).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Room facilities' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TV screen', 'Projector', 'Conference phone', 'Whiteboard', 'Wi-Fi', 'Power sockets', 'Water']);
    expect(container.querySelectorAll('li svg[data-facility-icon]')).toHaveLength(7);
    expect(container.querySelector('[data-door-facility="Conference phone"] svg')?.getAttribute('data-facility-icon')).toBe('Conference phone');
    // One stroke for every icon.
    for (const svg of container.querySelectorAll('li svg')) expect(svg.getAttribute('stroke-width')).toBe('2');
  });

  it('no facilities: nothing at all (no heading, no list)', () => {
    const { container } = render(<DoorFacilities items={[]} />);
    expect(container.innerHTML).toBe('');
    render(<DoorFacilities items={['  ']} />);
    expect(screen.queryByText('Room facilities')).toBeNull();
  });

  it('more than the lines hold: an even grid and "+N more" (the rest in its tooltip)', () => {
    // A 400 px box at 8 px a unit: two columns; two lines → three tiles and "+4 more".
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const { container } = render(<DoorFacilities items={OWNER_ROOM} rows={2} />);
    const list = screen.getByRole('list', { name: 'Room facilities' });
    expect(list.getAttribute('data-door-facility-grid')).toBe('2');
    expect(container.querySelectorAll('[data-door-facility]')).toHaveLength(3);
    const more = container.querySelector('[data-door-facility-more]')!;
    expect(more.textContent).toBe('+4 more');
    expect(more.getAttribute('title')).toBe('Whiteboard, Wi-Fi, Power sockets, Water');
  });

  it('fill: no room for even one line hides the block (heading too)', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(30);
    render(<DoorFacilities items={OWNER_ROOM} fill />);
    expect(screen.queryByRole('list', { name: 'Room facilities' })).toBeNull();
    expect(screen.queryByText('Room facilities')).toBeNull();
  });

  it('dark ground: white words; the heading can be left off', () => {
    const { container } = render(<DoorFacilities items={['Wi-Fi']} dark heading={false} />);
    expect(screen.queryByText('Room facilities')).toBeNull();
    expect((container.querySelector('[data-door-facility]') as HTMLElement).style.color).toBe('rgba(255, 255, 255, 0.94)');
  });
});

describe('FacilityChips (booking pages)', () => {
  it('the plain names with icons; max: that many, then "+N more"', () => {
    render(<FacilityChips items={OWNER_ROOM} max={4} />);
    const list = screen.getByRole('list', { name: 'Facilities' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TV screen', 'Projector', 'Conference phone', 'Whiteboard', '+3 more']);
  });
});

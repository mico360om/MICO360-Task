import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FACILITIES, FacilitiesPicker, FacilityChips, equipmentList, facilityOf, splitEquipment } from './room-facilities';

/**
 * Owner, 4 Dec 2026: "Add option to select the facilities also, like select LCD, Conference System etc". A tick-list
 * of common facilities with icons; anything else is still typed in. Stored as the same list of words as before.
 */
describe('the facilities list', () => {
  it('has the 16 common facilities, in this order, each short enough for the server (60)', () => {
    expect(FACILITIES.map((f) => f.name)).toEqual([
      'LCD / TV screen',
      'Projector',
      'Video conference system',
      'Conference phone',
      'Microphones',
      'Speakers',
      'Whiteboard',
      'Flip chart',
      'Wi-Fi',
      'HDMI / USB-C cable',
      'Power sockets',
      'Air conditioning',
      'Coffee / tea',
      'Water',
      'Wheelchair access',
      'Natural light',
    ]);
    for (const f of FACILITIES) expect(f.name.length).toBeLessThanOrEqual(60);
  });

  it('knows a facility by its name (any case) or an obvious other name', () => {
    expect(facilityOf('lcd / tv screen')).toBe('LCD / TV screen');
    expect(facilityOf('  PROJECTOR ')).toBe('Projector');
    for (const s of ['TV', 'Screen', 'LCD', 'Display', 'tv screen']) expect(facilityOf(s)).toBe('LCD / TV screen');
    for (const s of ['Video call', 'VC', 'video conference']) expect(facilityOf(s)).toBe('Video conference system');
    for (const s of ['Wifi', 'Wi-Fi', 'wi fi', 'WiFi']) expect(facilityOf(s)).toBe('Wi-Fi');
    expect(facilityOf('White board')).toBe('Whiteboard');
    expect(facilityOf('Coffee')).toBe('Coffee / tea');
    expect(facilityOf('Ping-pong table')).toBeNull();
    expect(facilityOf('')).toBeNull();
  });

  it('splits a room’s list into ticked facilities and extras — nothing is dropped', () => {
    expect(splitEquipment(['Screen', 'Ping-pong table', 'whiteboard', 'TV', 'Plants', 'plants'])).toEqual({
      ticked: ['LCD / TV screen', 'Whiteboard'],
      extras: ['Ping-pong table', 'Plants'],
    });
    expect(splitEquipment([])).toEqual({ ticked: [], extras: [] });
  });

  it('saves ticked facilities in the list’s order, then the extras', () => {
    expect(equipmentList(['Wi-Fi', 'Projector'], ['Plants'])).toEqual(['Projector', 'Wi-Fi', 'Plants']);
  });
});

function Harness({ start = [] as string[] }) {
  const [value, setValue] = useState<string[]>(start);
  const [draft, setDraft] = useState('');
  return (
    <>
      <FacilitiesPicker idBase="t" value={value} onChange={setValue} draft={draft} onDraft={setDraft} />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}
const value = () => JSON.parse(screen.getByTestId('value').textContent!) as string[];

describe('FacilitiesPicker', () => {
  it('shows each facility as a tick box; a room’s old words show ticked; others stay as extras', () => {
    render(<Harness start={['TV', 'Ping-pong table']} />);
    const group = screen.getByRole('group', { name: 'Facilities' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(16);
    expect(within(group).getByRole('checkbox', { name: 'TV screen' })).toBeChecked();
    expect(within(group).getByRole('checkbox', { name: 'Projector' })).not.toBeChecked();
    expect(within(screen.getByRole('list', { name: 'Other facilities' })).getByText('Ping-pong table')).toBeInTheDocument();
  });

  it('ticks and unticks with a click or the Space key', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('checkbox', { name: 'Whiteboard' }));
    await user.click(screen.getByRole('checkbox', { name: 'Projector' }));
    expect(value()).toEqual(['Projector', 'Whiteboard']);
    screen.getByRole('checkbox', { name: 'Projector' }).focus();
    await user.keyboard(' ');
    expect(value()).toEqual(['Whiteboard']);
  });

  it('adds something else by typing (Enter); a known name ticks its box instead; Remove takes an extra off', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByLabelText('Add something else');
    await user.type(box, 'Plants{Enter}Video call{Enter}plants{Enter}');
    expect(value()).toEqual(['Video conference system', 'Plants']);
    expect(screen.getByRole('checkbox', { name: 'Video calls' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Remove Plants' }));
    expect(value()).toEqual(['Video conference system']);
  });

  it('keeps old alias words when nothing changes (it only rewrites them when ticks change)', async () => {
    const user = userEvent.setup();
    render(<Harness start={['TV', 'Plants']} />);
    expect(value()).toEqual(['TV', 'Plants']);
    await user.click(screen.getByRole('checkbox', { name: 'Water' }));
    expect(value()).toEqual(['LCD / TV screen', 'Water', 'Plants']);
  });
});

describe('FacilityChips', () => {
  it('lists each facility by its plain name (typed-in ones as typed), each with an icon (a known one or a plain one)', () => {
    const { container } = render(<FacilityChips items={['Screen', 'Plants']} label="Facilities" />);
    const list = screen.getByRole('list', { name: 'Facilities' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TV screen', 'Plants']);
    expect(container.querySelectorAll('svg[data-facility-icon]')).toHaveLength(2);
    expect(container.querySelector('li svg')!.getAttribute('data-facility-icon')).toBe('LCD / TV screen');
  });
});

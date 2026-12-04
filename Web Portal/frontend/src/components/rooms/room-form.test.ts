import { describe, it, expect } from 'vitest';
import { DEFAULT_ROOM_SETTINGS } from './RoomSettingsFields';
import { movePhoto, roomFormProblems, roomSummary, tabsWithProblems, type RoomFormState } from './room-form';
import { SEATING_STYLE_OPTIONS, seatingStyleLabel } from './seating-styles';

const base: RoomFormState = {
  name: 'Boardroom',
  buildingId: 'b1',
  capacity: '12',
  length: '60',
  onlySome: false,
  limit: [],
  settings: { ...DEFAULT_ROOM_SETTINGS },
};

describe('the room form’s problems, by tab', () => {
  it('a complete room has none', () => {
    expect(roomFormProblems(base)).toEqual([]);
  });

  it('each problem says which tab it is on; Save jumps to the first', () => {
    const problems = roomFormProblems({
      ...base,
      name: ' ',
      onlySome: true,
      settings: { ...base.settings, openFrom: 600, openUntil: 540, checkInGrace: 90 },
    });
    expect(problems).toEqual([
      { tab: 'details', message: 'Give the room a name.' },
      { tab: 'who', message: 'Pick at least one of the building’s companies.' },
      { tab: 'rules', message: 'The room’s hours must end after they start.' },
      { tab: 'door', message: 'The check-in time must be between 0 and 60 minutes.' },
    ]);
    expect([...tabsWithProblems(problems)]).toEqual(['details', 'who', 'rules', 'door']);
  });

  it('details: building, seats and default length', () => {
    expect(roomFormProblems({ ...base, buildingId: '' })).toEqual([{ tab: 'details', message: 'Pick the room’s building.' }]);
    expect(roomFormProblems({ ...base, capacity: '0' })).toEqual([{ tab: 'details', message: 'Seats must be a whole number.' }]);
    expect(roomFormProblems({ ...base, length: '2' })).toEqual([{ tab: 'details', message: 'The default length must be between 5 and 1440 minutes.' }]);
  });

  it('who can book: chosen people or roles need someone', () => {
    expect(roomFormProblems({ ...base, settings: { ...base.settings, whoMayBook: 'people' } })).toEqual([{ tab: 'who', message: 'Pick the people who may book the room.' }]);
    expect(roomFormProblems({ ...base, settings: { ...base.settings, whoMayBook: 'roles' } })).toEqual([{ tab: 'who', message: 'Pick the roles that may book the room.' }]);
  });

  it('booking rules: days and lengths', () => {
    expect(roomFormProblems({ ...base, settings: { ...base.settings, openDays: [] } })).toEqual([{ tab: 'rules', message: 'Pick at least one day the room can be booked.' }]);
    expect(roomFormProblems({ ...base, settings: { ...base.settings, minLength: 90, maxLength: 30 } })).toEqual([{ tab: 'rules', message: 'The shortest booking can’t be longer than the longest.' }]);
  });
});

describe('the summary above Save', () => {
  it('names, seats, style, companies and approval in one line', () => {
    expect(roomSummary({ name: 'Boardroom', capacity: '12', seatingStyle: 'BOARDROOM', companies: ['Contoso', 'Fabrikam'], needsApproval: true })).toBe(
      'Boardroom · 12 seats · Boardroom style · Contoso + Fabrikam · needs approval',
    );
  });
  it('leaves out what isn’t set', () => {
    expect(roomSummary({ name: '', capacity: '1', seatingStyle: null, companies: [], needsApproval: false })).toBe('New room · 1 seat');
    expect(roomSummary({ name: 'Annex', capacity: '', seatingStyle: 'OPEN_SPACE', companies: 'all', needsApproval: false })).toBe('Annex · Open space · All companies');
  });
});

describe('photos', () => {
  it('move a photo earlier or later (the first is the cover)', () => {
    expect(movePhoto(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(movePhoto(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(movePhoto(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(movePhoto(['a', 'b', 'c'], 2, 3)).toEqual(['a', 'b', 'c']);
  });
});

describe('seating styles', () => {
  it('six styles and Not set, in plain words', () => {
    expect(SEATING_STYLE_OPTIONS.map((o) => o.label)).toEqual(['Not set', 'Boardroom', 'U-shape', 'Classroom', 'Theatre', 'Hollow square', 'Open space', 'L-shape, left', 'L-shape, right', 'Table and sofa']);
    // Owner, 4 Dec 2026: L tables (left and right) and a table with a sofa on the other side.
    expect(seatingStyleLabel('L_SHAPE_LEFT')).toBe('L-shape, left');
    expect(seatingStyleLabel('L_SHAPE_RIGHT')).toBe('L-shape, right');
    expect(seatingStyleLabel('TABLE_SOFA')).toBe('Table and sofa');
    for (const o of SEATING_STYLE_OPTIONS) if (o.value) expect(o.value.length).toBeLessThanOrEqual(16);
    expect(seatingStyleLabel('HOLLOW_SQUARE')).toBe('Hollow square');
    expect(seatingStyleLabel(null)).toBe(null);
  });
});

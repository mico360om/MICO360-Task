/**
 * Door screen templates (design 4 Dec 2026): the 12 layouts' names, words and one-line descriptions. Small and
 * import-free so the room's Edit dialog can use it without loading the templates themselves. The server keeps the
 * same list (backend modules/rooms/door-templates.ts); an unknown name shows Classic.
 */
export const DOOR_TEMPLATES = ['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock'] as const;
export type DoorTemplate = (typeof DOOR_TEMPLATES)[number];
export const DEFAULT_DOOR_TEMPLATE: DoorTemplate = 'classic';

export const DOOR_TEMPLATE_INFO: Record<DoorTemplate, { label: string; hint: string }> = {
  classic: { label: 'Classic', hint: 'Big status card with the meeting and buttons; today’s list on the side.' },
  split: { label: 'Split', hint: 'Room status with the layout and facilities, today’s schedule, and a Book this room bar.' },
  fullcolour: { label: 'Full colour', hint: 'The whole screen in the status colour with one giant word — readable across the corridor.' },
  timeline: { label: 'Timeline', hint: 'A tall day timeline with every booking drawn as a block and a now-line.' },
  agenda: { label: 'Agenda', hint: 'A narrow status column and a large list of today’s bookings.' },
  executive: { label: 'Executive', hint: 'Dark charcoal with red accents; the meeting now and next as two panels.' },
  clock: { label: 'Clock', hint: 'A huge clock inside a status ring showing the time left.' },
  cards: { label: 'Cards', hint: 'A status band with the next three bookings as large cards.' },
  photo: { label: 'Photo', hint: 'The room’s cover photo behind a frosted status panel.' },
  infoboard: { label: 'Info board', hint: 'Status plus the room’s facts: layout, seats, facilities and floor.' },
  ribbon: { label: 'Ribbon', hint: 'A tall coloured ribbon down the left with the state written along it.' },
  splitclock: { label: 'Split + Clock', hint: 'Split’s layout with the Clock’s ring: status and time left at a glance.' },
};

export const isDoorTemplate = (v: unknown): v is DoorTemplate => typeof v === 'string' && (DOOR_TEMPLATES as readonly string[]).includes(v);
export const normalizeTemplate = (v: unknown): DoorTemplate => (isDoorTemplate(v) ? v : DEFAULT_DOOR_TEMPLATE);
export const templateLabel = (v: unknown): string => DOOR_TEMPLATE_INFO[normalizeTemplate(v)].label;

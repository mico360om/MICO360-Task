/**
 * Door screen templates (design 4 Dec 2026): the 13 layouts' names, words and one-line descriptions. Small and
 * import-free so the room's Edit dialog can use it without loading the templates themselves. The server keeps the
 * same list (backend modules/rooms/door-templates.ts); an unknown name shows Classic.
 */
export const DOOR_TEMPLATES = ['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout'] as const;
export type DoorTemplate = (typeof DOOR_TEMPLATES)[number];
export const DEFAULT_DOOR_TEMPLATE: DoorTemplate = 'classic';

/**
 * 1.34.0 (owner): what each template is best for — the filters of System Settings → Door screens. A template can
 * be good for more than one.
 */
export const DOOR_USES = ['big', 'day', 'room', 'dark'] as const;
export type DoorUse = (typeof DOOR_USES)[number];
export const DOOR_USE_LABEL: Record<DoorUse, string> = { big: 'Big and simple', day: 'Shows the day', room: 'Room details', dark: 'Dark look' };

/** label: the name; hint: one line (Settings gallery); short: a few words (the room's picker cards); bestFor: filters. */
export const DOOR_TEMPLATE_INFO: Record<DoorTemplate, { label: string; hint: string; short: string; bestFor: DoorUse[] }> = {
  classic: { label: 'Classic', hint: 'Big status card with the meeting and buttons; today’s list on the side.', short: 'Status card and today’s list.', bestFor: ['day'] },
  split: { label: 'Split', hint: 'Room status with the layout and facilities, today’s schedule, and a Book this room bar.', short: 'Status, room layout and the day.', bestFor: ['day', 'room'] },
  fullcolour: { label: 'Full colour', hint: 'The whole screen in the status colour with one giant word — readable across the corridor.', short: 'One giant word in the status colour.', bestFor: ['big'] },
  timeline: { label: 'Timeline', hint: 'A tall day timeline with every booking drawn as a block and a now-line.', short: 'The whole day as a timeline.', bestFor: ['day'] },
  agenda: { label: 'Agenda', hint: 'A narrow status column and a large list of today’s bookings.', short: 'A large list of today’s bookings.', bestFor: ['day'] },
  executive: { label: 'Executive', hint: 'Dark charcoal with red accents; the meeting now and next as two panels.', short: 'Dark and calm: now and next.', bestFor: ['big', 'dark'] },
  clock: { label: 'Clock', hint: 'A huge clock inside a status ring showing the time left.', short: 'A big clock with a status ring.', bestFor: ['big'] },
  cards: { label: 'Cards', hint: 'A status band with the next three bookings as large cards.', short: 'The next three bookings as cards.', bestFor: ['day', 'big'] },
  photo: { label: 'Photo', hint: 'The room’s cover photo behind a frosted status panel.', short: 'The room’s photo behind the status.', bestFor: ['room', 'dark'] },
  infoboard: { label: 'Info board', hint: 'Status plus the room’s facts: layout, seats, facilities and floor.', short: 'Status with the room’s facts.', bestFor: ['room'] },
  ribbon: { label: 'Ribbon', hint: 'A tall coloured ribbon down the left with the state written along it.', short: 'A coloured ribbon with the state.', bestFor: ['big'] },
  splitclock: { label: 'Split + Clock', hint: 'Split’s layout with the Clock’s ring: status and time left at a glance.', short: 'Split with the clock ring.', bestFor: ['day', 'room'] },
  // Owner, 16 Dec 2026: “copy this door screen design and add seating style also”.
  splitlayout: { label: 'Split + Clock + Layout', hint: 'Split + Clock with the room’s seating layout, seats and floor plan.', short: 'Split + Clock with the seating layout.', bestFor: ['day', 'room'] },
};

/** 1.34.0: the gallery's order — the default first, then the rest as listed; `use`: only those best for it. */
export function galleryOrder(def: DoorTemplate, use: DoorUse | null = null): DoorTemplate[] {
  const list = [def, ...DOOR_TEMPLATES.filter((t) => t !== def)];
  return use ? list.filter((t) => DOOR_TEMPLATE_INFO[t].bestFor.includes(use)) : list;
}

export const isDoorTemplate = (v: unknown): v is DoorTemplate => typeof v === 'string' && (DOOR_TEMPLATES as readonly string[]).includes(v);
export const normalizeTemplate = (v: unknown): DoorTemplate => (isDoorTemplate(v) ? v : DEFAULT_DOOR_TEMPLATE);
export const templateLabel = (v: unknown): string => DOOR_TEMPLATE_INFO[normalizeTemplate(v)].label;

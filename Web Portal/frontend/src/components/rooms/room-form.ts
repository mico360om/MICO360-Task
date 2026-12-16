import type { RoomSettings, SeatingStyle } from '../../api/rooms';
import { msg, plural, t } from '../../lib/i18n';
import { seatingStyleLabel } from './seating-styles';

/**
 * 1.29 Add room / Edit room (owner, 4 Dec 2026: "Improve the design"): the window's tabs, which problems sit on
 * which tab (a dot on the tab; Save opens the first one with a problem), and the one-line summary above Save.
 */
export type RoomTab = 'details' | 'photos' | 'who' | 'rules' | 'door';

export const ROOM_TABS: ReadonlyArray<{ id: RoomTab; label: string }> = [
  { id: 'details', label: msg('Details') },
  { id: 'photos', label: msg('Photos & layout') },
  { id: 'who', label: msg('Who can book') },
  { id: 'rules', label: msg('Booking rules') },
  { id: 'door', label: msg('Door screen') },
];

export interface RoomFormState {
  name: string;
  buildingId: string;
  /** As typed (digits only). */
  capacity: string;
  length: string;
  /** Only some of the building's companies, and which (of the building's own). */
  onlySome: boolean;
  limit: string[];
  settings: RoomSettings;
}

export interface RoomProblem {
  tab: RoomTab;
  message: string;
}

/** Every problem in the form, in tab order (none: it can be saved). */
export function roomFormProblems(f: RoomFormState): RoomProblem[] {
  const out: RoomProblem[] = [];
  const add = (tab: RoomTab, message: string) => out.push({ tab, message });
  const s = f.settings;
  // Details
  const seats = f.capacity.trim() ? Number(f.capacity) : null;
  const minutes = Number(f.length);
  if (!f.name.trim()) add('details', t('Give the room a name.'));
  if (!f.buildingId) add('details', t('Pick the room’s building.'));
  if (seats !== null && (!Number.isInteger(seats) || seats < 1)) add('details', t('Seats must be a whole number.'));
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) add('details', t('The default length must be between 5 and 1440 minutes.'));
  // Who can book
  if (f.onlySome && f.limit.length === 0) add('who', t('Pick at least one of the building’s companies.'));
  if (s.whoMayBook === 'people' && !s.bookerIds.length) add('who', t('Pick the people who may book the room.'));
  if (s.whoMayBook === 'roles' && !s.bookerRoles.length) add('who', t('Pick the roles that may book the room.'));
  // Booking rules
  if (s.openFrom != null && s.openUntil != null && s.openFrom >= s.openUntil) add('rules', t('The room’s hours must end after they start.'));
  if (s.openDays && !s.openDays.length) add('rules', t('Pick at least one day the room can be booked.'));
  if (s.minLength != null && (s.minLength < 5 || s.minLength > 1440)) add('rules', t('The shortest booking must be between 5 and 1440 minutes.'));
  if (s.maxLength != null && (s.maxLength < 5 || s.maxLength > 1440)) add('rules', t('The longest booking must be between 5 and 1440 minutes.'));
  if (s.minLength != null && s.maxLength != null && s.minLength > s.maxLength) add('rules', t('The shortest booking can’t be longer than the longest.'));
  if (s.bookAheadDays != null && (s.bookAheadDays < 1 || s.bookAheadDays > 730)) add('rules', t('How far ahead must be between 1 and 730 days.'));
  // Door screen
  if (s.checkInGrace < 0 || s.checkInGrace > 60) add('door', t('The check-in time must be between 0 and 60 minutes.'));
  return out;
}

/** The tabs that carry a problem (each once, in tab order). */
export function tabsWithProblems(problems: RoomProblem[]): Set<RoomTab> {
  return new Set(ROOM_TABS.map((t) => t.id).filter((id) => problems.some((p) => p.tab === id)));
}

/** "Boardroom · 12 seats · Boardroom style · Contoso + Fabrikam · needs approval". */
export function roomSummary(r: { name: string; capacity: string; seatingStyle: SeatingStyle | null; companies: string[] | 'all'; needsApproval: boolean }): string {
  const seats = r.capacity.trim() ? Number(r.capacity) : null;
  const style = seatingStyleLabel(r.seatingStyle);
  return [
    r.name.trim() || t('New room'),
    seats && Number.isInteger(seats) && seats > 0 ? plural(seats, { one: '{count} seat', other: '{count} seats' }) : null,
    style ? (r.seatingStyle === 'OPEN_SPACE' ? style : t('{style} style', { style })) : null,
    r.companies === 'all' ? t('All companies') : r.companies.length ? r.companies.join(' + ') : null,
    r.needsApproval ? t('needs approval') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The list with the item at `from` moved to `to` (unchanged when `to` is off the list). */
export function movePhoto<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

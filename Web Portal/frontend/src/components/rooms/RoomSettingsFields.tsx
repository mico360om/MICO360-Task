import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { usersApi } from '../../api/users';
import type { RoomSettings } from '../../api/rooms';
import { fieldClass } from '../ui/Field';
import { Toggle } from '../ui/Toggle';

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  openFrom: null,
  openUntil: null,
  openDays: null,
  minLength: null,
  maxLength: null,
  bookAheadDays: null,
  whoMayBook: 'everyone',
  bookerIds: [],
  bookerRoles: [],
  needsApproval: false,
  doorBookNow: false,
  doorCheckIn: false,
  doorEndEarly: false,
  doorExtend: false,
  doorIdentify: 'PIN',
  checkInGrace: 10,
  privateAllowed: true,
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ROLES: Array<[string, string]> = [
  ['ADMIN', 'Administrators'],
  ['EMPLOYEE', 'Employees'],
];
const toTime = (m: number | null, fallback: string) => (m == null ? fallback : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const fromTime = (v: string) => {
  const [h, m] = v.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : null;
};
const numberOrNull = (v: string) => (v.trim() ? Number(v.replace(/[^\d]/g, '')) : null);

/** Why these settings can't be saved (plain words), or null. */
export function settingsProblem(s: RoomSettings): string | null {
  if (s.openFrom != null && s.openUntil != null && s.openFrom >= s.openUntil) return 'The room’s hours must end after they start.';
  if (s.openDays && !s.openDays.length) return 'Pick at least one day the room can be booked.';
  if (s.minLength != null && (s.minLength < 5 || s.minLength > 1440)) return 'The shortest booking must be between 5 and 1440 minutes.';
  if (s.maxLength != null && (s.maxLength < 5 || s.maxLength > 1440)) return 'The longest booking must be between 5 and 1440 minutes.';
  if (s.minLength != null && s.maxLength != null && s.minLength > s.maxLength) return 'The shortest booking can’t be longer than the longest.';
  if (s.bookAheadDays != null && (s.bookAheadDays < 1 || s.bookAheadDays > 730)) return 'How far ahead must be between 1 and 730 days.';
  if (s.whoMayBook === 'people' && !s.bookerIds.length) return 'Pick the people who may book the room.';
  if (s.whoMayBook === 'roles' && !s.bookerRoles.length) return 'Pick the roles that may book the room.';
  if (s.checkInGrace < 0 || s.checkInGrace > 60) return 'The check-in time must be between 0 and 60 minutes.';
  return null;
}

/**
 * 1.28 stage 1b, Admin › Manage rooms → Edit room: the room's booking rules (hours and days, shortest and longest
 * booking, how far ahead, who may book, approval) and its door screen (which buttons, how people say who they are,
 * the check-in time, Private).
 */
export function RoomSettingsFields({ value, onChange }: { value: RoomSettings; onChange: (next: RoomSettings) => void }) {
  const id = useId();
  const set = (patch: Partial<RoomSettings>) => onChange({ ...value, ...patch });
  const [find, setFind] = useState('');
  const people = useQuery({ queryKey: ['users', 'directory'], queryFn: () => usersApi(apiClient).directory(), enabled: value.whoMayBook === 'people', staleTime: 60_000 });
  const shownPeople = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (people.data ?? [])
      .filter((p) => p.active !== false || value.bookerIds.includes(p.id))
      .filter((p) => !q || `${p.firstName} ${p.lastName} ${p.username}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [people.data, find, value.bookerIds]);
  const limitedHours = value.openFrom != null || value.openUntil != null;
  const days = value.openDays ?? [0, 1, 2, 3, 4, 5, 6];
  const noDoorButtons = !value.doorBookNow && !value.doorCheckIn && !value.doorEndEarly && !value.doorExtend;
  const check = 'h-4 w-4 accent-brand';
  const row = 'flex min-h-10 items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11';

  return (
    <>
      <fieldset className="space-y-3 rounded-xl border border-line p-3 sm:p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Booking rules</legend>
        <div className="space-y-2">
          <label className={row}>
            <input type="checkbox" className={check} checked={limitedHours} onChange={(e) => set(e.target.checked ? { openFrom: 8 * 60, openUntil: 18 * 60 } : { openFrom: null, openUntil: null })} />
            Only during set hours
          </label>
          {limitedHours ? (
            <div className="ms-6 flex flex-wrap items-center gap-2 text-sm text-ink">
              <label htmlFor={`${id}-from`}>From</label>
              <input id={`${id}-from`} type="time" value={toTime(value.openFrom, '08:00')} onChange={(e) => set({ openFrom: fromTime(e.target.value) })} className={fieldClass(false, 'w-32')} />
              <label htmlFor={`${id}-until`}>to</label>
              <input id={`${id}-until`} type="time" value={toTime(value.openUntil, '18:00')} onChange={(e) => set({ openUntil: e.target.value === '00:00' ? 1440 : fromTime(e.target.value) })} className={fieldClass(false, 'w-32')} />
              <span className="text-xs text-ink-2">in the building’s time</span>
            </div>
          ) : null}
        </div>
        <div role="group" aria-label="Days it can be booked" className="flex flex-wrap gap-1.5">
          {DAYS.map((d, i) => {
            const on = days.includes(i);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={DAY_NAMES[i]}
                onClick={() => {
                  const next = on ? days.filter((x) => x !== i) : [...days, i].sort();
                  set({ openDays: next.length === 7 ? null : next });
                }}
                className={`min-h-10 min-w-12 rounded-lg border px-2 text-sm font-medium [@media(pointer:coarse)]:min-h-11 ${on ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-2'}`}
              >
                {d}
              </button>
            );
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm font-medium text-ink">
            Shortest booking (minutes)
            <input inputMode="numeric" value={value.minLength ?? ''} placeholder="No limit" onChange={(e) => set({ minLength: numberOrNull(e.target.value) })} className={fieldClass(false, 'w-full')} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink">
            Longest booking (minutes)
            <input inputMode="numeric" value={value.maxLength ?? ''} placeholder="No limit" onChange={(e) => set({ maxLength: numberOrNull(e.target.value) })} className={fieldClass(false, 'w-full')} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink">
            Book up to (days ahead)
            <input inputMode="numeric" value={value.bookAheadDays ?? ''} placeholder="No limit" onChange={(e) => set({ bookAheadDays: numberOrNull(e.target.value) })} className={fieldClass(false, 'w-full')} />
          </label>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-ink">Who may book it</legend>
          {(
            [
              ['everyone', 'Everyone in the companies above'],
              ['people', 'Chosen people'],
              ['roles', 'Chosen roles'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className={row}>
              <input type="radio" name={`${id}-who`} className={check} checked={value.whoMayBook === key} onChange={() => set({ whoMayBook: key })} />
              {label}
            </label>
          ))}
          {value.whoMayBook === 'people' ? (
            <div className="ms-6 space-y-1">
              <input aria-label="Find people" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find people…" className={fieldClass(false, 'w-full')} />
              <div className="max-h-48 overflow-y-auto">
                {shownPeople.map((p) => (
                  <label key={p.id} className={row}>
                    <input type="checkbox" className={check} checked={value.bookerIds.includes(p.id)} onChange={(e) => set({ bookerIds: e.target.checked ? [...value.bookerIds, p.id] : value.bookerIds.filter((x) => x !== p.id) })} />
                    {`${p.firstName} ${p.lastName}`.trim() || p.username}
                  </label>
                ))}
              </div>
              <p className="text-xs text-ink-2">{value.bookerIds.length} chosen. Administrators can always book.</p>
            </div>
          ) : null}
          {value.whoMayBook === 'roles' ? (
            <div className="ms-6">
              {ROLES.map(([role, label]) => (
                <label key={role} className={row}>
                  <input type="checkbox" className={check} checked={value.bookerRoles.includes(role)} onChange={(e) => set({ bookerRoles: e.target.checked ? [...value.bookerRoles, role] : value.bookerRoles.filter((x) => x !== role) })} />
                  {label}
                </label>
              ))}
            </div>
          ) : null}
        </fieldset>
        <div className="flex items-center justify-between gap-3">
          <span id={`${id}-appr`} className="text-sm text-ink">
            Bookings need an administrator’s approval
          </span>
          <Toggle on={value.needsApproval} onChange={() => set({ needsApproval: !value.needsApproval })} label="Bookings need an administrator’s approval" describedBy={`${id}-appr`} />
        </div>
      </fieldset>

      <fieldset className="space-y-3 rounded-xl border border-line p-3 sm:p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Door screen</legend>
        <div>
          {(
            [
              ['doorBookNow', 'Book now (15, 30 or 60 minutes)'],
              ['doorCheckIn', 'Check in — the room is freed if nobody checks in'],
              ['doorEndEarly', 'End early'],
              ['doorExtend', 'Extend (15 or 30 minutes)'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className={row}>
              <input type="checkbox" className={check} checked={value[key]} onChange={(e) => set({ [key]: e.target.checked } as Partial<RoomSettings>)} />
              {label}
            </label>
          ))}
          <p className="text-xs text-ink-2">{noDoorButtons ? 'Display only: the screen shows the room’s day, with no buttons.' : value.needsApproval && value.doorBookNow ? 'Book now isn’t shown while bookings need approval.' : 'Untick all for Display only.'}</p>
        </div>
        {value.doorCheckIn ? (
          <label className="flex flex-col gap-1 text-sm font-medium text-ink sm:w-64">
            Minutes to check in after the start
            <input inputMode="numeric" value={value.checkInGrace} onChange={(e) => set({ checkInGrace: numberOrNull(e.target.value) ?? 0 })} className={fieldClass(false, 'w-full')} />
          </label>
        ) : null}
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-ink">How people say who they are at the door</legend>
          {(
            [
              ['PIN', 'Tap their name, then their room PIN (everyone starts with 1234; Book now needs none)'],
              ['QR', 'Scan a QR code with their signed-in phone'],
              ['ANYONE', 'No one needs to — anyone at the door'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className={row}>
              <input type="radio" name={`${id}-ident`} className={check} checked={value.doorIdentify === key} onChange={() => set({ doorIdentify: key })} />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="flex items-center justify-between gap-3">
          <span id={`${id}-priv`} className="text-sm text-ink">
            Allow “Private” (the screen shows only “Booked”)
          </span>
          <Toggle on={value.privateAllowed} onChange={() => set({ privateAllowed: !value.privateAllowed })} label="Allow Private bookings" describedBy={`${id}-priv`} />
        </div>
      </fieldset>
    </>
  );
}

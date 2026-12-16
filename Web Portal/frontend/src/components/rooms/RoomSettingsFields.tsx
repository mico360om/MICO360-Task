import { useId, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { usersApi } from '../../api/users';
import type { RoomSettings } from '../../api/rooms';
import { fieldClass } from '../ui/Field';
import { Toggle } from '../ui/Toggle';
import { t } from '../../lib/i18n';
import { LANG_NAMES, LANGS } from '../../lib/i18n/core';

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
  doorLanguage: 'en',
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

const CHECK = 'h-4 w-4 flex-none accent-brand';
/** A tick or radio row: 40px tall, 44px on touch screens. */
export const OPTION_ROW = 'flex min-h-10 items-center gap-2.5 text-sm text-ink touch-wide:min-h-11';
/** A small heading inside a tab. */
export const SECTION_TITLE = 'text-sm font-semibold text-ink';

type FieldsProps = { value: RoomSettings; onChange: (next: RoomSettings) => void };

/** A switch with its label (and a line saying what it does) beside it. */
export function SwitchRow({ on, onChange, label, hint, id }: { on: boolean; onChange: () => void; label: string; hint?: ReactNode; id: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{label}</p>
        {hint ? (
          <p id={`${id}-h`} className="text-xs text-ink-2">
            {hint}
          </p>
        ) : null}
      </div>
      <Toggle on={on} onChange={onChange} label={label} describedBy={hint ? `${id}-h` : undefined} />
    </div>
  );
}

/**
 * 1.29 Add/Edit room → Who can book (the part after the building's companies): everyone, chosen people or
 * chosen roles, and whether bookings wait for an administrator.
 */
export function WhoMayBookFields({ value, onChange }: FieldsProps) {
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
  return (
    <>
      <fieldset>
        <legend className={SECTION_TITLE}>Who may book it</legend>
        {(
          [
            ['everyone', 'Everyone in the companies above'],
            ['people', 'Chosen people'],
            ['roles', 'Chosen roles'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className={OPTION_ROW}>
            <input type="radio" name={`${id}-who`} className={CHECK} checked={value.whoMayBook === key} onChange={() => set({ whoMayBook: key })} />
            {label}
          </label>
        ))}
        {value.whoMayBook === 'people' ? (
          <div className="ms-6 mt-1 space-y-1">
            <input aria-label="Find people" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find people…" className={fieldClass(false, 'w-full')} />
            <div className="max-h-48 overflow-y-auto">
              {shownPeople.map((p) => (
                <label key={p.id} className={OPTION_ROW}>
                  <input type="checkbox" className={CHECK} checked={value.bookerIds.includes(p.id)} onChange={(e) => set({ bookerIds: e.target.checked ? [...value.bookerIds, p.id] : value.bookerIds.filter((x) => x !== p.id) })} />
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
              <label key={role} className={OPTION_ROW}>
                <input type="checkbox" className={CHECK} checked={value.bookerRoles.includes(role)} onChange={(e) => set({ bookerRoles: e.target.checked ? [...value.bookerRoles, role] : value.bookerRoles.filter((x) => x !== role) })} />
                {label}
              </label>
            ))}
          </div>
        ) : null}
      </fieldset>
      <div className="border-t border-line pt-1">
        <SwitchRow id={`${id}-appr`} on={value.needsApproval} onChange={() => set({ needsApproval: !value.needsApproval })} label="Bookings need an administrator’s approval" hint="The room is held until an administrator approves. Administrators’ own bookings never wait." />
      </div>
    </>
  );
}

/**
 * 1.29 Add/Edit room → Booking rules: set hours (shown only when ticked), the days (filled when on, outlined
 * when off), and the shortest and longest booking and how far ahead in one row.
 */
export function BookingRulesFields({ value, onChange }: FieldsProps) {
  const id = useId();
  const set = (patch: Partial<RoomSettings>) => onChange({ ...value, ...patch });
  const limitedHours = value.openFrom != null || value.openUntil != null;
  const days = value.openDays ?? [0, 1, 2, 3, 4, 5, 6];
  return (
    <>
      <div>
        <label className={OPTION_ROW}>
          <input type="checkbox" className={CHECK} checked={limitedHours} onChange={(e) => set(e.target.checked ? { openFrom: 8 * 60, openUntil: 18 * 60 } : { openFrom: null, openUntil: null })} />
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
        ) : (
          <p className="ms-6 text-xs text-ink-2">Any time of day.</p>
        )}
      </div>
      <div>
        <p id={`${id}-days`} className={`${SECTION_TITLE} mb-1.5`}>
          Days it can be booked
        </p>
        <div role="group" aria-labelledby={`${id}-days`} className="flex flex-wrap gap-1.5">
          {DAYS.map((d, i) => {
            const on = days.includes(i);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={DAY_NAMES[i]}
                data-on={on}
                onClick={() => {
                  const next = on ? days.filter((x) => x !== i) : [...days, i].sort();
                  set({ openDays: next.length === 7 ? null : next });
                }}
                className={`inline-flex min-h-10 min-w-14 items-center justify-center gap-1 rounded-lg border px-2.5 text-sm font-semibold transition-colors touch-wide:min-h-11 ${on ? 'border-brand bg-brand text-white hover:bg-brand/90' : 'border-line bg-surface text-ink-2 hover:border-brand/40 hover:text-ink'}`}
              >
                {on ? (
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12.5 10 17 19 7" />
                  </svg>
                ) : null}
                {d}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-ink-2">{days.length === 7 ? 'Every day.' : `${days.length} of 7 days. Tap a day to turn it on or off.`}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ['minLength', 'Shortest booking (minutes)'],
            ['maxLength', 'Longest booking (minutes)'],
            ['bookAheadDays', 'Book up to (days ahead)'],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-${key}`} className="text-sm font-medium text-ink">
              {label}
            </label>
            <input id={`${id}-${key}`} inputMode="numeric" value={value[key] ?? ''} placeholder="No limit" onChange={(e) => set({ [key]: numberOrNull(e.target.value) } as Partial<RoomSettings>)} className={fieldClass(false, 'w-full')} />
          </div>
        ))}
      </div>
    </>
  );
}

const DOOR_ACTIONS = [
  ['doorBookNow', 'Book now', 'Book the free room at the door for 15, 30 or 60 minutes.'],
  ['doorCheckIn', 'Check in', 'People check in at the door; the room is freed if nobody does.'],
  ['doorEndEarly', 'End early', 'Free the room when a meeting finishes early.'],
  ['doorExtend', 'Extend', 'Add 15 or 30 minutes when the room is free after.'],
] as const;

const IDENTIFY = [
  ['PIN', 'Name and PIN', 'Tap their name, then their room PIN (everyone starts with 1234).'],
  ['QR', 'QR code', 'Scan a code with their signed-in phone.'],
  ['ANYONE', 'Anyone', 'No one needs to say who they are.'],
] as const;

/**
 * 1.29 Add/Edit room → Door screen: which buttons the screen at the door shows (switches, each saying what it
 * does), how people say who they are (three small cards), the check-in time, and Private.
 */
export function DoorScreenFields({ value, onChange }: FieldsProps) {
  const id = useId();
  const set = (patch: Partial<RoomSettings>) => onChange({ ...value, ...patch });
  const noDoorButtons = !value.doorBookNow && !value.doorCheckIn && !value.doorEndEarly && !value.doorExtend;
  return (
    <>
      <div>
        <p className={SECTION_TITLE}>Buttons on the screen</p>
        <div className="divide-y divide-line">
          {DOOR_ACTIONS.map(([key, label, hint]) => (
            <SwitchRow key={key} id={`${id}-${key}`} on={value[key]} onChange={() => set({ [key]: !value[key] } as Partial<RoomSettings>)} label={label} hint={hint} />
          ))}
        </div>
        <p className="text-xs text-ink-2">{noDoorButtons ? 'Display only: the screen shows the room’s day, with no buttons.' : value.needsApproval && value.doorBookNow ? 'Book now isn’t shown while bookings need approval.' : 'Turn them all off for Display only.'}</p>
      </div>
      {value.doorCheckIn ? (
        <div className="flex flex-col gap-1.5 sm:w-72">
          <label htmlFor={`${id}-grace`} className="text-sm font-medium text-ink">
            Minutes to check in after the start
          </label>
          <input id={`${id}-grace`} inputMode="numeric" value={value.checkInGrace} onChange={(e) => set({ checkInGrace: numberOrNull(e.target.value) ?? 0 })} className={fieldClass(false, 'w-full')} />
        </div>
      ) : null}
      <fieldset>
        <legend className={`${SECTION_TITLE} mb-1.5`}>How people say who they are at the door</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {IDENTIFY.map(([key, label, hint]) => {
            const on = value.doorIdentify === key;
            return (
              <label
                key={key}
                className={`flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand/30 ${on ? 'border-brand bg-brand/5' : 'border-line hover:border-brand/40'}`}
              >
                <span className="flex items-center gap-2 font-semibold text-ink">
                  <input type="radio" name={`${id}-ident`} className={CHECK} checked={on} onChange={() => set({ doorIdentify: key })} aria-describedby={`${id}-ident-${key}`} />
                  {label}
                </span>
                <span id={`${id}-ident-${key}`} className="ps-6 text-xs text-ink-2">
                  {hint}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset data-door-language>
        <legend className={`${SECTION_TITLE} mb-1.5`}>{t('Screen language')}</legend>
        <div role="radiogroup" aria-describedby={`${id}-lang-hint`} className="flex flex-wrap gap-2">
          {LANGS.map((l) => {
            const on = (value.doorLanguage ?? 'en') === l;
            return (
              <label key={l} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm font-semibold text-ink transition-colors focus-within:ring-2 focus-within:ring-brand/30 ${on ? 'border-brand bg-brand/5' : 'border-line hover:border-brand/40'}`}>
                <input type="radio" name={`${id}-lang`} className={CHECK} checked={on} onChange={() => set({ doorLanguage: l })} />
                <span lang={l}>{LANG_NAMES[l]}</span>
              </label>
            );
          })}
        </div>
        <p id={`${id}-lang-hint`} className="mt-1 text-xs text-ink-2">
          {t('A door screen has no signed-in person, so the room decides the language its screens show.')}
        </p>
      </fieldset>
      <div className="border-t border-line pt-1">
        <SwitchRow id={`${id}-priv`} on={value.privateAllowed} onChange={() => set({ privateAllowed: !value.privateAllowed })} label="Allow Private bookings" hint="A private booking shows only “Booked” on the screen." />
      </div>
    </>
  );
}

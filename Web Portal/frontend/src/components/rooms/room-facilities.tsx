import type { KeyboardEvent } from 'react';
import { msg, t as tx } from '../../lib/i18n';

/**
 * Owner, 4 Dec 2026: "Add option to select the facilities also, like select LCD, Conference System etc". The room's
 * facilities (rooms.equipment, a list of words — no new column) are ticked from this list of common ones, each with a
 * small icon; anything else is typed in ("Add something else"). One shared file: the room form, the room cards, the
 * room details, Book a room and the door screen all use these names and icons.
 *
 * Stored as before: the ticked facilities by the names below (in this order), then the extras as typed. A room's older
 * words that name a facility ("TV", "Video call", "wifi"…) show ticked; anything else stays an extra — nothing is lost.
 */

/** Icon drawings (24×24, drawn with lines in the text colour). */
const ICONS = {
  screen: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 21h8 M12 17v4',
  projector: 'M4 8h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z M18.5 12.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z M5.5 12.5h4 M6 17v2 M18 17v2',
  video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M16 10.5 22 7v10l-6-3.5',
  phone: 'M3 16c0-2.2 4-4.5 9-4.5s9 2.3 9 4.5v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M13.5 15.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z M8 7.5a5.5 5.5 0 0 1 8 0 M5.5 5a9 9 0 0 1 13 0',
  mic: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z M5 11a7 7 0 0 0 14 0 M12 18v4 M8 22h8',
  speaker: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M16 14a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M12 6.5h.01',
  whiteboard: 'M3 3h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M7 21l3-5 M17 21l-3-5 M6 8h7 M6 11h10',
  flipchart: 'M5 3h14v11H5z M12 14v7 M8 21l4-7 4 7 M8 7h8 M8 10h5',
  wifi: 'M2 9a15 15 0 0 1 20 0 M5 12.5a10 10 0 0 1 14 0 M8.5 16a5 5 0 0 1 7 0 M12 19.5h.01',
  cable: 'M9 2v4 M15 2v4 M7 6h10v5a5 5 0 0 1-10 0z M12 16v6',
  socket: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z M9 10v4 M15 10v4',
  snow: 'M12 2v20 M3.3 7l17.4 10 M20.7 7 3.3 17 M9 3.5l3 2 3-2 M9 20.5l3-2 3 2',
  cup: 'M3 9h13v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z M16 10h1.5a3 3 0 0 1 0 6H16 M7 2.5v3 M11 2.5v3',
  water: 'M12 2.5S5 10 5 14.5a7 7 0 0 0 14 0C19 10 12 2.5 12 2.5z',
  access: 'M12 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M10 7v7h6l3 5 M10 10h5 M7 11.5a6 6 0 1 0 8.5 7.5',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  /** Something typed in (not in the list). */
  other: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z M8 8h.01',
} as const;
export type FacilityIconId = keyof typeof ICONS;

/** The common facilities, in the order they're listed and saved. */
export const FACILITIES: ReadonlyArray<{ name: string; icon: FacilityIconId }> = [
  { name: msg('LCD / TV screen'), icon: 'screen' },
  { name: msg('Projector'), icon: 'projector' },
  { name: msg('Video conference system'), icon: 'video' },
  { name: msg('Conference phone'), icon: 'phone' },
  { name: msg('Microphones'), icon: 'mic' },
  { name: msg('Speakers'), icon: 'speaker' },
  { name: msg('Whiteboard'), icon: 'whiteboard' },
  { name: msg('Flip chart'), icon: 'flipchart' },
  { name: msg('Wi-Fi'), icon: 'wifi' },
  { name: msg('HDMI / USB-C cable'), icon: 'cable' },
  { name: msg('Power sockets'), icon: 'socket' },
  { name: msg('Air conditioning'), icon: 'snow' },
  { name: msg('Coffee / tea'), icon: 'cup' },
  { name: msg('Water'), icon: 'water' },
  { name: msg('Wheelchair access'), icon: 'access' },
  { name: msg('Natural light'), icon: 'sun' },
];

/** Other words people already use for a facility (compared in lower case, spaces and "/" tidied). */
export const FACILITY_ALIASES: Readonly<Record<string, string>> = {
  tv: 'LCD / TV screen',
  screen: 'LCD / TV screen',
  lcd: 'LCD / TV screen',
  display: 'LCD / TV screen',
  'tv screen': 'LCD / TV screen',
  'lcd screen': 'LCD / TV screen',
  'video call': 'Video conference system',
  vc: 'Video conference system',
  'video conference': 'Video conference system',
  'video conferencing': 'Video conference system',
  wifi: 'Wi-Fi',
  'wi fi': 'Wi-Fi',
  'white board': 'Whiteboard',
  flipchart: 'Flip chart',
  microphone: 'Microphones',
  speaker: 'Speakers',
  hdmi: 'HDMI / USB-C cable',
  coffee: 'Coffee / tea',
  tea: 'Coffee / tea',
};

const key = (s: string) => s.trim().toLowerCase().replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ');
const BY_KEY = new Map<string, string>([...FACILITIES.map((f) => [key(f.name), f.name] as const), ...Object.entries(FACILITY_ALIASES)]);
const ICON_OF = new Map(FACILITIES.map((f) => [f.name, f.icon]));

/** The facility a word names ("tv" → "LCD / TV screen"), or null for anything else. */
export function facilityOf(text: string): string | null {
  return BY_KEY.get(key(text)) ?? null;
}

/** A room's words → the ticked facilities (in the list's order) and the extras (as typed, repeats dropped). */
export function splitEquipment(list: readonly string[]): { ticked: string[]; extras: string[] } {
  const ticked = new Set<string>();
  const extras: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const word = raw.trim();
    if (!word) continue;
    const f = facilityOf(word);
    if (f) ticked.add(f);
    else if (!seen.has(key(word))) {
      seen.add(key(word));
      extras.push(word);
    }
  }
  return { ticked: FACILITIES.map((f) => f.name).filter((n) => ticked.has(n)), extras };
}

/** What's saved: the ticked facilities in the list's order, then the extras. */
export function equipmentList(ticked: readonly string[], extras: readonly string[]): string[] {
  return [...FACILITIES.map((f) => f.name).filter((n) => ticked.includes(n)), ...extras];
}

/** A typed word added to a room's list: a facility's name ticks it, anything else is an extra (repeats ignored). */
export function addFacility(list: string[], text: string): string[] {
  const t = text.trim();
  if (!t) return list;
  const { ticked, extras } = splitEquipment(list);
  const f = facilityOf(t);
  if (f) return ticked.includes(f) ? list : equipmentList([...ticked, f], extras);
  return extras.some((x) => key(x) === key(t)) ? list : equipmentList(ticked, [...extras, t]);
}

/** The icon for any facility word (a typed-in one gets a plain tag). Decorative. */
export function FacilityIcon({ item, className = 'h-4 w-4' }: { item: string; className?: string }) {
  const name = facilityOf(item);
  const icon: FacilityIconId = (name && ICON_OF.get(name)) || 'other';
  return (
    <svg viewBox="0 0 24 24" className={`flex-none ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-facility-icon={name ?? 'other'}>
      <path d={ICONS[icon]} />
    </svg>
  );
}

/** A facility's name in the language in force (a common one is translated; anything typed in stays as typed). */
export function facilityWords(item: string): string {
  return ICON_OF.has(item) ? tx(item) : item;
}

/** A room's facilities as small chips with icons, the words as they are. */
export function FacilityChips({ items, label, className = '', chipClassName = '' }: { items: readonly string[]; label?: string; className?: string; chipClassName?: string }) {
  if (!items.length) return null;
  return (
    <ul aria-label={label ?? tx('Facilities')} className={`flex flex-wrap gap-1.5 ${className}`}>
      {items.map((e) => (
        <li key={e} className={`inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs text-ink-2 ${chipClassName}`}>
          <FacilityIcon item={e} className="h-3.5 w-3.5 text-ink-2" />
          <span dir="auto" className="[overflow-wrap:anywhere]">{facilityWords(e)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Add/Edit room → Facilities: a tick box card for each common facility (keyboard: Tab to each, Space ticks; 44 px
 * high), then "Add something else" for extras (Enter or a comma adds, each listed with Remove). `value` is the room's
 * word list; it's only rewritten in the list's words once something changes. `draft` is the half-typed extra (the
 * form adds it on Save).
 */
export function FacilitiesPicker({
  idBase,
  value,
  onChange,
  draft,
  onDraft,
}: {
  idBase: string;
  value: string[];
  onChange: (next: string[]) => void;
  draft: string;
  onDraft: (text: string) => void;
}) {
  const { ticked, extras } = splitEquipment(value);
  const toggle = (name: string) => onChange(equipmentList(ticked.includes(name) ? ticked.filter((t) => t !== name) : [...ticked, name], extras));
  const addDraft = () => {
    const next = addFacility(value, draft);
    onDraft('');
    if (next !== value) onChange(next);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addDraft();
    }
  };
  const inputId = `${idBase}-other`;
  return (
    <div className="space-y-3">
      <fieldset aria-describedby={`${idBase}-hint`}>
        <legend className="mb-1.5 text-sm font-semibold text-ink">{tx('Facilities')}</legend>
        <p id={`${idBase}-hint`} className="mb-2 text-xs text-ink-2">
          {tx('Tick what the room has.')}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {FACILITIES.map((f) => {
            const on = ticked.includes(f.name);
            return (
              <label
                key={f.name}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand/30 ${on ? 'border-brand bg-brand/5 text-ink' : 'border-line text-ink-2 hover:border-brand/40 hover:text-ink'}`}
              >
                <input type="checkbox" className="h-4 w-4 flex-none accent-brand" checked={on} onChange={() => toggle(f.name)} />
                <FacilityIcon item={f.name} className={`h-5 w-5 ${on ? 'text-brand' : ''}`} />
                <span className="min-w-0 font-medium leading-tight">{tx(f.name)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-sm font-medium text-ink">
          {tx('Add something else')}</label>
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface p-1.5 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          {extras.length ? (
            <ul className="contents" aria-label={tx('Other facilities')}>
              {extras.map((e) => (
                <li key={e} className="inline-flex items-center gap-1 rounded-full bg-ground py-0.5 pe-0.5 ps-2 text-xs font-medium text-ink">
                  <FacilityIcon item={e} className="h-3.5 w-3.5 text-ink-2" />
                  <bdi>{e}</bdi>
                  <button type="button" aria-label={tx('Remove {item}', { item: e })} onClick={() => onChange(equipmentList(ticked, extras.filter((x) => x !== e)))} className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-line hover:text-ink touch-wide:h-8 touch-wide:w-8">
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <input id={inputId} value={draft} maxLength={60} onChange={(e) => onDraft(e.target.value)} onKeyDown={onKey} onBlur={addDraft} placeholder={tx('A plant wall, a piano… (Enter to add)')} className="min-h-8 min-w-[12rem] flex-1 bg-transparent px-1.5 text-sm text-ink outline-none placeholder:text-ink-3 touch-wide:min-h-11" />
        </div>
      </div>
    </div>
  );
}


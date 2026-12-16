import type { KeyboardEvent } from 'react';
import { msg, t } from '../../lib/i18n';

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
  // A phone handset (16 Dec 2026: the old desk-unit drawing read as a router from a distance).
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  mic: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z M5 11a7 7 0 0 0 14 0 M12 18v4 M8 22h8',
  speaker: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M16 14a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M12 6.5h.01',
  whiteboard: 'M3 3h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M7 21l3-5 M17 21l-3-5 M6 8h7 M6 11h10',
  flipchart: 'M5 3h14v11H5z M12 14v7 M8 21l4-7 4 7 M8 7h8 M8 10h5',
  wifi: 'M2 9a15 15 0 0 1 20 0 M5 12.5a10 10 0 0 1 14 0 M8.5 16a5 5 0 0 1 7 0 M12 19.5h.01',
  cable: 'M9 2v4 M15 2v4 M7 6h10v5a5 5 0 0 1-10 0z M12 16v6',
  // A wall socket's face, three pins as in the Gulf (16 Dec: the old two slots read as a phone's face).
  socket: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z M12 7.5v3 M8 15h2.5 M13.5 15H16',
  snow: 'M12 2v20 M3.3 7l17.4 10 M20.7 7 3.3 17 M9 3.5l3 2 3-2 M9 20.5l3-2 3 2',
  cup: 'M3 9h13v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z M16 10h1.5a3 3 0 0 1 0 6H16 M7 2.5v3 M11 2.5v3',
  water: 'M12 2.5S5 10 5 14.5a7 7 0 0 0 14 0C19 10 12 2.5 12 2.5z',
  access: 'M12 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M10 7v7h6l3 5 M10 10h5 M7 11.5a6 6 0 1 0 8.5 7.5',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  /** Something typed in (not in the list). */
  other: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z M8 8h.01',
} as const;
export type FacilityIconId = keyof typeof ICONS;

/**
 * The common facilities, in the order they're listed and saved. name: the word saved on the room (never changed —
 * rooms, the room finder and Find me a room read it); label: what people see (16 Dec 2026, owner: "Improve the Room
 * facilities properly" — short, plain names that read from across a corridor; the Arabic in locales/ar/fac-door.json).
 */
export const FACILITIES: ReadonlyArray<{ name: string; label: string; icon: FacilityIconId }> = [
  { name: 'LCD / TV screen', label: msg('TV screen'), icon: 'screen' },
  { name: 'Projector', label: msg('Projector'), icon: 'projector' },
  { name: 'Video conference system', label: msg('Video calls'), icon: 'video' },
  { name: 'Conference phone', label: msg('Conference phone'), icon: 'phone' },
  { name: 'Microphones', label: msg('Microphones'), icon: 'mic' },
  { name: 'Speakers', label: msg('Speakers'), icon: 'speaker' },
  { name: 'Whiteboard', label: msg('Whiteboard'), icon: 'whiteboard' },
  { name: 'Flip chart', label: msg('Flip chart'), icon: 'flipchart' },
  { name: 'Wi-Fi', label: msg('Wi-Fi'), icon: 'wifi' },
  { name: 'HDMI / USB-C cable', label: msg('HDMI / USB-C'), icon: 'cable' },
  { name: 'Power sockets', label: msg('Power sockets'), icon: 'socket' },
  { name: 'Air conditioning', label: msg('Air conditioning'), icon: 'snow' },
  { name: 'Coffee / tea', label: msg('Coffee and tea'), icon: 'cup' },
  { name: 'Water', label: msg('Water'), icon: 'water' },
  { name: 'Wheelchair access', label: msg('Wheelchair access'), icon: 'access' },
  { name: 'Natural light', label: msg('Natural light'), icon: 'sun' },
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
  // 16 Dec 2026: more everyday words.
  speakerphone: 'Conference phone',
  'conference call': 'Conference phone',
  'conference system': 'Video conference system',
  power: 'Power sockets',
  'power socket': 'Power sockets',
  sockets: 'Power sockets',
  ac: 'Air conditioning',
  'drinking water': 'Water',
};

const key = (s: string) => s.trim().toLowerCase().replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ');
const BY_KEY = new Map<string, string>([...FACILITIES.map((f) => [key(f.name), f.name] as const), ...Object.entries(FACILITY_ALIASES)]);
const ICON_OF = new Map(FACILITIES.map((f) => [f.name, f.icon]));
const LABEL_OF = new Map(FACILITIES.map((f) => [f.name, f.label]));

/** The facility a word names ("tv" → "LCD / TV screen"), or null for anything else. */
export function facilityOf(text: string): string | null {
  return BY_KEY.get(key(text)) ?? null;
}

/**
 * What people see for any facility word, in the language in force: a common one by its plain name ("tv", "LCD / TV
 * screen" → "TV screen"); anything typed in as it was typed (never translated).
 */
export function facilityLabel(text: string): string {
  const name = facilityOf(text);
  const label = name ? LABEL_OF.get(name) : undefined;
  return label ? t(label) : text.trim();
}

/** A room's facilities to show: the common ones in the list's order (each once: "TV" + "Screen" is one), then the extras. */
export function roomFacilities(list: readonly string[]): string[] {
  const { ticked, extras } = splitEquipment(list);
  return [...ticked, ...extras];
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
  const word = text.trim();
  if (!word) return list;
  const { ticked, extras } = splitEquipment(list);
  const f = facilityOf(word);
  if (f) return ticked.includes(f) ? list : equipmentList([...ticked, f], extras);
  return extras.some((x) => key(x) === key(word)) ? list : equipmentList(ticked, [...extras, word]);
}

/** The icon for any facility word (a typed-in one gets a plain tag). Decorative. */
export function FacilityIcon({ item, className = 'h-4 w-4', strokeWidth = 1.8 }: { item: string; className?: string; strokeWidth?: number }) {
  const name = facilityOf(item);
  const icon: FacilityIconId = (name && ICON_OF.get(name)) || 'other';
  return (
    <svg viewBox="0 0 24 24" className={`flex-none ${className}`} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-facility-icon={name ?? 'other'}>
      <path d={ICONS[icon]} />
    </svg>
  );
}

/**
 * A room's facilities as small chips — the icon and the plain name (16 Dec 2026: the same names and icons as the door
 * screen). max: show that many, then "+N more" for the rest (the whole list is the chip's tooltip).
 */
export function FacilityChips({ items, label, className = '', chipClassName = '', max }: { items: readonly string[]; label?: string; className?: string; chipClassName?: string; max?: number }) {
  const all = roomFacilities(items);
  if (!all.length) return null;
  const shown = max && all.length > max ? all.slice(0, max) : all;
  const hidden = all.length - shown.length;
  return (
    <ul aria-label={label ?? t('Facilities')} className={`flex flex-wrap gap-1.5 ${className}`} data-facility-chips>
      {shown.map((e) => (
        <li key={e} className={`inline-flex min-h-7 items-center gap-1.5 rounded-lg border border-line bg-surface py-0.5 pe-2 ps-1.5 text-xs font-medium text-ink ${chipClassName}`} data-facility={e}>
          <FacilityIcon item={e} className="h-4 w-4 text-brand" />
          <span dir="auto" className="[overflow-wrap:anywhere]">{facilityLabel(e)}</span>
        </li>
      ))}
      {hidden > 0 ? (
        <li className="inline-flex min-h-7 items-center rounded-lg bg-ground px-2 text-xs font-semibold text-ink-2" title={all.slice(shown.length).map(facilityLabel).join(', ')} data-facility-more>
          {t('+{count} more', { count: hidden })}
        </li>
      ) : null}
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
  const toggle = (name: string) => onChange(equipmentList(ticked.includes(name) ? ticked.filter((x) => x !== name) : [...ticked, name], extras));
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
        <legend className="mb-1.5 text-sm font-semibold text-ink">{t('Facilities')}</legend>
        <p id={`${idBase}-hint`} className="mb-2 text-xs text-ink-2">
          {t('Tick what the room has.')}
        </p>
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
                <span className="min-w-0 font-medium leading-tight">{t(f.label)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-sm font-medium text-ink">
          {t('Add something else')}
        </label>
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface p-1.5 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          {extras.length ? (
            <ul className="contents" aria-label={t('Other facilities')}>
              {extras.map((e) => (
                <li key={e} className="inline-flex items-center gap-1 rounded-full bg-ground py-0.5 pe-0.5 ps-2 text-xs font-medium text-ink">
                  <FacilityIcon item={e} className="h-3.5 w-3.5 text-ink-2" />
                  {e}
                  <button type="button" aria-label={t('Remove {name}', { name: e })} onClick={() => onChange(equipmentList(ticked, extras.filter((x) => x !== e)))} className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-line hover:text-ink touch-wide:h-8 touch-wide:w-8">
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <input id={inputId} value={draft} maxLength={60} onChange={(e) => onDraft(e.target.value)} onKeyDown={onKey} onBlur={addDraft} placeholder={t('A plant wall, a piano… (Enter to add)')} className="min-h-8 min-w-[12rem] flex-1 bg-transparent px-1.5 text-sm text-ink outline-none placeholder:text-ink-3 touch-wide:min-h-11" />
        </div>
      </div>
    </div>
  );
}


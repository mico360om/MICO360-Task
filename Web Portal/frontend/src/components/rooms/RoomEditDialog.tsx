import { useId, useState, type KeyboardEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { ApiCompany } from '../../api/companies';
import { roomsApi, type AdminRoomFull, type Building, type RoomInput, type RoomSettings } from '../../api/rooms';
import { companiesWords } from './building-companies';
import { DEFAULT_ROOM_SETTINGS, RoomSettingsFields, settingsProblem } from './RoomSettingsFields';
import { problemText } from '../company/company-admin';
import { FieldLabel, fieldClass } from '../ui/Field';
import { Toggle } from '../ui/Toggle';
import { RoomFormDialog } from './RoomFormDialog';

/** 1.28 Admin › Rooms → Add room / Edit room. */
export function RoomEditDialog({
  room,
  buildings,
  companies,
  onClose,
  onSaved,
}: {
  room: AdminRoomFull | null;
  buildings: Building[];
  companies: ApiCompany[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const [buildingId, setBuildingId] = useState(room?.buildingId ?? (buildings.length === 1 ? buildings[0]!.id : ''));
  const [name, setName] = useState(room?.name ?? '');
  const [floor, setFloor] = useState(room?.floor ?? '');
  const [capacity, setCapacity] = useState(room?.capacity != null ? String(room.capacity) : '');
  const [equipment, setEquipment] = useState<string[]>(room?.equipment ?? []);
  const [thing, setThing] = useState('');
  const [bookable, setBookable] = useState(room?.bookable ?? true);
  const [length, setLength] = useState(String(room?.defaultLength ?? 60));
  // 1.29 (owner, 4 Dec 2026): rooms follow their building — everyone in its companies, or only some of them.
  const [onlySome, setOnlySome] = useState(Array.isArray(room?.limitTo));
  const [chosen, setChosen] = useState<string[]>(room?.limitTo ?? []);
  const [problem, setProblem] = useState<string | null>(null);
  // 1.28 stage 1b: the booking rules and door settings.
  const [settings, setSettings] = useState<RoomSettings>(() => {
    const out = { ...DEFAULT_ROOM_SETTINGS };
    for (const k of Object.keys(out) as Array<keyof RoomSettings>) if (room && room[k] !== undefined) (out as Record<string, unknown>)[k] = room[k];
    return out;
  });

  const building = buildings.find((b) => b.id === buildingId) ?? null;
  // The companies a room in this building can be limited to: the building's own.
  const inBuilding = building ? companies.filter((c) => (building.companies === 'all' ? c.status !== 'ARCHIVED' || chosen.includes(c.id) : building.companies.includes(c.id))) : [];
  const limit = inBuilding.filter((c) => chosen.includes(c.id)).map((c) => c.id);
  const save = useMutation({
    mutationFn: (input: RoomInput) => roomsApi(apiClient).admin.saveRoom(input, room?.id),
    onSuccess: onSaved,
  });

  const addThing = () => {
    const t = thing.trim();
    if (t && !equipment.includes(t)) setEquipment([...equipment, t]);
    setThing('');
  };
  const onThingKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addThing();
    }
  };

  function submit() {
    const seats = capacity.trim() ? Number(capacity) : null;
    const minutes = Number(length);
    const why = !name.trim()
      ? 'Give the room a name.'
      : !building
        ? 'Pick the room’s building.'
        : seats !== null && (!Number.isInteger(seats) || seats < 1)
          ? 'Seats must be a whole number.'
          : !Number.isInteger(minutes) || minutes < 5 || minutes > 1440
            ? 'The default length must be between 5 and 1440 minutes.'
            : onlySome && limit.length === 0
              ? 'Pick at least one of the building’s companies.'
              : settingsProblem(settings);
    setProblem(why);
    if (why || !building) return;
    const extra = thing.trim() && !equipment.includes(thing.trim()) ? [...equipment, thing.trim()] : equipment;
    save.mutate({
      buildingId: building.id,
      name: name.trim(),
      floor: floor.trim() || null,
      capacity: seats,
      equipment: extra,
      colour: room?.colour ?? null,
      bookable,
      defaultLength: minutes,
      bufferMinutes: room?.bufferMinutes ?? 0,
      limitTo: onlySome ? limit : null,
      ...settings,
    });
  }

  const error = problem ?? (save.isError ? problemText(save.error, 'Couldn’t save the room. Please try again.') : null);

  return (
    <RoomFormDialog title={room ? 'Edit room' : 'Add room'} saving={save.isPending} error={error} onSubmit={submit} onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-b`} required>
            Building
          </FieldLabel>
          <select id={`${id}-b`} value={buildingId} onChange={(e) => setBuildingId(e.target.value)} className={fieldClass(false, 'w-full')}>
            <option value="">Pick a building</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {companiesWords(b.companies, companies)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-n`} required>
            Room name
          </FieldLabel>
          <input id={`${id}-n`} dir="auto" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={fieldClass(false, 'w-full')} />
        </div>
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-f`}>Floor</FieldLabel>
          <input id={`${id}-f`} dir="auto" value={floor} maxLength={60} onChange={(e) => setFloor(e.target.value)} className={fieldClass(false, 'w-full')} />
        </div>
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-c`}>Seats</FieldLabel>
          <input id={`${id}-c`} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/[^\d]/g, ''))} className={fieldClass(false, 'w-full')} />
        </div>
      </div>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-e`}>Equipment</FieldLabel>
        {equipment.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Equipment in the room">
            {equipment.map((e) => (
              <li key={e} className="inline-flex items-center gap-1 rounded-full bg-ground px-2.5 py-1 text-xs font-medium text-ink">
                {e}
                <button type="button" aria-label={`Remove ${e}`} onClick={() => setEquipment(equipment.filter((x) => x !== e))} className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-line hover:text-ink [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <input id={`${id}-e`} value={thing} maxLength={60} onChange={(e) => setThing(e.target.value)} onKeyDown={onThingKey} onBlur={addThing} placeholder="Screen, whiteboard… (Enter to add)" className={fieldClass(false, 'w-full')} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-l`}>Default length (minutes)</FieldLabel>
          <input id={`${id}-l`} inputMode="numeric" value={length} onChange={(e) => setLength(e.target.value.replace(/[^\d]/g, ''))} className={fieldClass(false, 'w-full')} />
          <p className="text-xs text-ink-2">Used when a meeting in this room has no end time.</p>
        </div>
        {/* QA 1.28: the label above its switch, with the usual gap (an inline span sat against it). */}
        <div className="flex flex-col items-start gap-1.5">
          <span className="text-sm font-medium text-ink">Bookable</span>
          <Toggle on={bookable} onChange={() => setBookable(!bookable)} label="People can book this room" />
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-ink">Who can book it</legend>
        {(
          [
            [false, 'Everyone in this building’s companies'],
            [true, 'Only some of them'],
          ] as const
        ).map(([some, label]) => (
          <label key={label} className="flex min-h-10 items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11">
            <input type="radio" name={`${id}-share`} checked={onlySome === some} onChange={() => setOnlySome(some)} className="h-4 w-4 accent-brand" />
            {label}
          </label>
        ))}
        {!onlySome && building ? <p className="ms-6 text-xs text-ink-2">{companiesWords(building.companies, companies)}</p> : null}
        {onlySome ? (
          building ? (
            <div className="ms-6 space-y-1">
              {inBuilding.map((c) => (
                <label key={c.id} className="flex min-h-10 items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11">
                  <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} className="h-4 w-4 accent-brand" />
                  {c.name}
                </label>
              ))}
            </div>
          ) : (
            <p className="ms-6 text-xs text-ink-2">Pick the building first.</p>
          )
        ) : null}
      </fieldset>
      <RoomSettingsFields value={settings} onChange={setSettings} />
    </RoomFormDialog>
  );
}

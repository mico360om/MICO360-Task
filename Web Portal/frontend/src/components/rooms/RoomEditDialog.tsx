import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import type { ApiCompany } from '../../api/companies';
import { roomsApi, type AdminRoomFull, type Building, type RoomInput, type RoomPhoto, type RoomSettings, type SeatingStyle } from '../../api/rooms';
import { useDialog } from '../../hooks/useDialog';
import { companiesWords } from './building-companies';
import { BookingRulesFields, DEFAULT_ROOM_SETTINGS, DoorScreenFields, OPTION_ROW, SECTION_TITLE, WhoMayBookFields } from './RoomSettingsFields';
import { DoorTemplateField } from './door/DoorTemplateField';
import { RoomPhotosPanel, draftPhotosOf, type DraftPhoto, type DraftPlan } from './RoomPhotosPanel';
import { ROOM_TABS, roomFormProblems, roomSummary, tabsWithProblems, type RoomTab } from './room-form';
import { problemText } from '../company/company-admin';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { Toggle } from '../ui/Toggle';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';

/**
 * 1.28 Admin › Rooms → Add room / Edit room; 1.29 redesign (owner, 4 Dec 2026: "Improve the design"): a wide
 * window (full screen on a phone) with five tabs — Details · Photos & layout · Who can book · Booking rules ·
 * Door screen — one scroll area, and Cancel / Save with a one-line summary always in view. A tab with a problem
 * shows a dot, and Save opens the first one. Photos and the floor plan are uploaded after the room is saved. The
 * window keeps one height from tab to tab (it doesn't jump).
 */
export function RoomEditDialog({
  room,
  buildings,
  startBuilding,
  companies,
  onClose,
  onSaved,
}: {
  room: AdminRoomFull | null;
  buildings: Building[];
  /** 1.29.1: a new room from a building's own "Add a room" starts in that building. */
  startBuilding?: string;
  companies: ApiCompany[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const [tab, setTab] = useState<RoomTab>('details');
  const tabButtons = useRef(new Map<RoomTab, HTMLButtonElement>());
  const bodyRef = useRef<HTMLDivElement>(null);
  const [buildingId, setBuildingId] = useState(room?.buildingId ?? startBuilding ?? (buildings.length === 1 ? buildings[0]!.id : ''));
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
  // 1.28 stage 1b: the booking rules and door settings.
  const [settings, setSettings] = useState<RoomSettings>(() => {
    const out = { ...DEFAULT_ROOM_SETTINGS };
    for (const k of Object.keys(out) as Array<keyof RoomSettings>) if (room && room[k] !== undefined) (out as Record<string, unknown>)[k] = room[k];
    return out;
  });
  // 1.29 room details.
  const [style, setStyle] = useState<SeatingStyle | null>(room?.seatingStyle ?? null);
  // Door screen templates (Dec 2026): the room's own template (null: the site default).
  const [doorTemplate, setDoorTemplate] = useState<string | null>(room?.doorTemplate ?? null);
  const [photos, setPhotos] = useState<DraftPhoto[]>(() => draftPhotosOf(room?.photos));
  const [plan, setPlan] = useState<DraftPlan>({ kind: 'keep', url: room?.floorPlanUrl ?? null });
  /** What the server holds now (the room's id once saved, its photos and plan), so a second Save carries on. */
  const server = useRef<{ id: string | null; photos: RoomPhoto[]; plan: string | null }>({ id: room?.id ?? null, photos: room?.photos ?? [], plan: room?.floorPlanUrl ?? null });
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** 1.28.1 review: the room was saved in this window (its pictures maybe not) — closing then refreshes the list. */
  const [savedHere, setSavedHere] = useState(false);
  const close = saving ? () => {} : savedHere ? onSaved : onClose;
  const dialogRef = useDialog(close);
  // New pictures' previews are let go when the window closes.
  const previews = useRef(new Set<string>());
  for (const p of photos) if (p.file) previews.current.add(p.url);
  if (plan.kind === 'new') previews.current.add(plan.preview);
  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const u of all) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    };
  }, []);

  const building = buildings.find((b) => b.id === buildingId) ?? null;
  // The companies a room in this building can be limited to: the building's own.
  const inBuilding = building ? companies.filter((c) => (building.companies === 'all' ? c.status !== 'ARCHIVED' || chosen.includes(c.id) : building.companies.includes(c.id))) : [];
  const limit = inBuilding.filter((c) => chosen.includes(c.id)).map((c) => c.id);
  const problems = roomFormProblems({ name, buildingId: building ? building.id : '', capacity, length, onlySome, limit, settings });
  const flagged = tried ? tabsWithProblems(problems) : new Set<RoomTab>();
  const bookers: string[] | 'all' = !building ? [] : onlySome ? inBuilding.filter((c) => limit.includes(c.id)).map((c) => c.name) : building.companies === 'all' ? 'all' : inBuilding.map((c) => c.name);
  const summary = roomSummary({ name, capacity, seatingStyle: style, companies: bookers, needsApproval: settings.needsApproval });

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

  function open(next: RoomTab, focusTab = false) {
    setTab(next);
    bodyRef.current?.scrollTo?.({ top: 0 });
    if (focusTab) tabButtons.current.get(next)?.focus();
  }
  // Arrow keys, Home and End move along the tabs (the open one is the only Tab stop).
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const at = ROOM_TABS.findIndex((t) => t.id === tab);
    const go = (i: number) => {
      e.preventDefault();
      open(ROOM_TABS[(i + ROOM_TABS.length) % ROOM_TABS.length]!.id, true);
    };
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(ROOM_TABS.length - 1);
  }

  /** The room, then its pictures: removed photos, new ones, their order and descriptions, the plan. */
  async function save() {
    setTried(true);
    if (problems.length) {
      setProblem(problems[0]!.message);
      open(problems[0]!.tab);
      return;
    }
    if (!building) return;
    setProblem(null);
    setSaving(true);
    const api = roomsApi(apiClient).admin;
    const extra = thing.trim() && !equipment.includes(thing.trim()) ? [...equipment, thing.trim()] : equipment;
    const input: RoomInput = {
      buildingId: building.id,
      name: name.trim(),
      floor: floor.trim() || null,
      capacity: capacity.trim() ? Number(capacity) : null,
      equipment: extra,
      colour: room?.colour ?? null,
      bookable,
      defaultLength: Number(length),
      bufferMinutes: room?.bufferMinutes ?? 0,
      limitTo: onlySome ? limit : null,
      ...settings,
      seatingStyle: style,
      doorTemplate,
    };
    let roomSaved = false;
    try {
      const saved = await api.saveRoom(input, server.current.id ?? undefined);
      server.current.id = saved.id;
      roomSaved = true;
      setSavedHere(true);
      const roomId = saved.id;
      let list = photos;
      for (const gone of server.current.photos.filter((s) => !list.some((p) => p.id === s.id))) {
        try {
          server.current.photos = await api.removePhoto(roomId, gone.id);
        } catch (err) {
          // 1.28.1 review: already removed elsewhere — that's what was wanted.
          if (!(err instanceof ApiError && err.status === 404)) throw err;
          server.current.photos = server.current.photos.filter((s) => s.id !== gone.id);
        }
      }
      for (const p of list.filter((x) => !x.id && x.file)) {
        const known = new Set(server.current.photos.map((s) => s.id));
        server.current.photos = await api.addPhoto(roomId, p.file!);
        const added = server.current.photos.find((s) => !known.has(s.id));
        if (added) list = list.map((x) => (x.key === p.key ? { ...x, id: added.id } : x));
        setPhotos(list);
      }
      const wanted = list.filter((p) => p.id).map((p) => ({ id: p.id!, alt: p.alt.trim() || null }));
      const same = wanted.length === server.current.photos.length && wanted.every((w, i) => w.id === server.current.photos[i]!.id && w.alt === server.current.photos[i]!.alt);
      if (!same && wanted.length) server.current.photos = await api.arrangePhotos(roomId, wanted);
      if (plan.kind === 'new') {
        server.current.plan = (await api.setPlan(roomId, plan.file)).floorPlanUrl;
        setPlan({ kind: 'keep', url: server.current.plan });
      } else if (plan.kind === 'remove' && server.current.plan) {
        await api.clearPlan(roomId);
        server.current.plan = null;
      }
      onSaved();
    } catch (err) {
      setProblem(
        roomSaved
          ? `The room was saved, but its pictures weren’t: ${problemText(err, 'please try again.')}`
          : problemText(err, 'Couldn’t save the room. Please try again.'),
      );
      if (roomSaved) open('photos');
    } finally {
      setSaving(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save();
  };
  const title = room ? 'Edit room' : 'Add room';
  const errorId = `${id}-error`;

  const details = (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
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
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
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
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-l`}>Default length (minutes)</FieldLabel>
          <input id={`${id}-l`} inputMode="numeric" aria-describedby={`${id}-l-hint`} value={length} onChange={(e) => setLength(e.target.value.replace(/[^\d]/g, ''))} className={fieldClass(false, 'w-full')} />
          <p id={`${id}-l-hint`} className="text-xs text-ink-2">
            Used when a meeting in this room has no end time.
          </p>
        </div>
      </div>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-e`}>Equipment</FieldLabel>
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface p-1.5 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          {equipment.length ? (
            <ul className="contents" aria-label="Equipment in the room">
              {equipment.map((e) => (
                <li key={e} className="inline-flex items-center gap-1 rounded-full bg-ground py-0.5 pe-0.5 ps-2.5 text-xs font-medium text-ink">
                  {e}
                  <button type="button" aria-label={`Remove ${e}`} onClick={() => setEquipment(equipment.filter((x) => x !== e))} className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-line hover:text-ink [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8">
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <input id={`${id}-e`} value={thing} maxLength={60} onChange={(e) => setThing(e.target.value)} onKeyDown={onThingKey} onBlur={addThing} placeholder="Screen, whiteboard… (Enter to add)" className="min-h-8 min-w-[12rem] flex-1 bg-transparent px-1.5 text-sm text-ink outline-none placeholder:text-ink-3 [@media(pointer:coarse)]:min-h-11" />
        </div>
      </div>
      {/* QA 1.28 / 1.29: the switch with its label beside it, a clear gap between them. */}
      <div className="flex items-center gap-3">
        <Toggle on={bookable} onChange={() => setBookable(!bookable)} label="People can book this room" describedBy={`${id}-bk`} />
        <div>
          <span className="text-sm font-medium text-ink">Bookable</span>
          <p id={`${id}-bk`} className="text-xs text-ink-2">
            {bookable ? 'People can book this room.' : 'Hidden from booking (a store room, for example).'}
          </p>
        </div>
      </div>
    </>
  );

  const who = (
    <>
      <fieldset>
        <legend className={SECTION_TITLE}>Which companies</legend>
        {(
          [
            [false, 'Everyone in this building’s companies'],
            [true, 'Only some of them'],
          ] as const
        ).map(([some, label]) => (
          <label key={label} className={OPTION_ROW}>
            <input type="radio" name={`${id}-share`} checked={onlySome === some} onChange={() => setOnlySome(some)} className="h-4 w-4 accent-brand" />
            {label}
          </label>
        ))}
        {!onlySome && building ? <p className="ms-6 text-xs text-ink-2">{companiesWords(building.companies, companies)}</p> : null}
        {onlySome ? (
          building ? (
            <div className="ms-6 grid sm:grid-cols-2">
              {inBuilding.map((c) => (
                <label key={c.id} className={OPTION_ROW}>
                  <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} className="h-4 w-4 accent-brand" />
                  {c.name}
                </label>
              ))}
            </div>
          ) : (
            <p className="ms-6 text-xs text-ink-2">Pick the building first (Details).</p>
          )
        ) : null}
      </fieldset>
      <div className="border-t border-line pt-3">
        <WhoMayBookFields value={settings} onChange={setSettings} />
      </div>
    </>
  );

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={close} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} className={`keyboard-flow-cramped card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel('wide')} sm:min-h-[min(42rem,calc(var(--visible-height)-2rem))]`}>
          <div className="flex flex-none items-center gap-3 px-4 pb-2 pt-4 sm:px-6">
            <h2 className="flex-1 font-display text-xl font-bold text-ink">{title}</h2>
            <button type="button" onClick={close} aria-label="Close" title="Close (Esc)" className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <div role="tablist" aria-label={`${title}: parts`} onKeyDown={onTabKey} className="-mb-px flex flex-none gap-1 overflow-x-auto border-b border-line px-3 sm:px-5">
            {ROOM_TABS.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  if (el) tabButtons.current.set(t.id, el);
                  else tabButtons.current.delete(t.id);
                }}
                type="button"
                role="tab"
                id={`${id}-tab-${t.id}`}
                aria-controls={`${id}-panel`}
                aria-selected={tab === t.id}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => open(t.id)}
                className={`inline-flex min-h-11 flex-none items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition-colors ${tab === t.id ? 'border-brand text-brand' : 'border-transparent text-ink-2 hover:text-ink'}`}
              >
                {t.label}
                {flagged.has(t.id) ? (
                  <>
                    <span aria-hidden="true" data-problem-dot className="h-2 w-2 rounded-full bg-danger" />
                    <span className="sr-only">(needs attention)</span>
                  </>
                ) : null}
              </button>
            ))}
          </div>
          <form onSubmit={submit} noValidate className="keyboard-flow-body flex min-h-0 flex-1 flex-col" aria-describedby={problem ? errorId : undefined}>
            <div ref={bodyRef} role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`} className="keyboard-flow-body min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
              {problem ? (
                <p id={errorId} role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                  {problem}
                </p>
              ) : null}
              {tab === 'details' ? details : null}
              {tab === 'photos' ? <RoomPhotosPanel style={style} onStyle={setStyle} photos={photos} onPhotos={setPhotos} plan={plan} onPlan={setPlan} roomName={name} /> : null}
              {tab === 'who' ? who : null}
              {tab === 'rules' ? <BookingRulesFields value={settings} onChange={setSettings} /> : null}
              {tab === 'door' ? (
                <>
                  <DoorTemplateField value={doorTemplate} onChange={setDoorTemplate} />
                  <DoorScreenFields value={settings} onChange={setSettings} />
                </>
              ) : null}
            </div>
            <div className="flex flex-none flex-col gap-2 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:flex-row sm:items-center sm:px-6">
              <p data-room-summary className="min-w-0 flex-1 truncate text-xs text-ink-2 sm:text-sm" title={summary}>
                {summary}
              </p>
              <div className="flex gap-2">
                <button type="button" title="Cancel (Esc)" aria-keyshortcuts="Escape" onClick={close} disabled={saving} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50 sm:flex-none">
                  Cancel
                </button>
                <Button type="submit" loading={saving} className="!min-h-[44px] flex-[2] sm:min-w-[8rem] sm:flex-none">
                  {saving ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

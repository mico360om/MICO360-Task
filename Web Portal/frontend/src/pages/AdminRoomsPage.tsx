import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { companiesApi } from '../api/companies';
import { roomsApi, ROOMS_KEY, type AdminRoom, type Building } from '../api/rooms';
import { COMPANIES_KEY, problemText } from '../components/company/company-admin';
import { BuildingEditDialog } from '../components/rooms/BuildingEditDialog';
import { companiesWords } from '../components/rooms/building-companies';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { zoneClock, zoneSummary } from '../lib/zone-labels';
import { RoomEditDialog } from '../components/rooms/RoomEditDialog';
import { RoomTabletsDialog } from '../components/rooms/RoomTabletsDialog';
import { RoomScreenDialog } from '../components/rooms/RoomScreenView';
import { RoomCover } from '../components/rooms/RoomDetailsDialog';
import { SeatingDrawing, seatingStyleLabel } from '../components/rooms/seating-styles';
import { FacilityChips } from '../components/rooms/room-facilities';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { TOUCH_TALL } from '../lib/touch';
import type { TabletRow } from '../api/rooms';
import { plural, t as tx } from '../lib/i18n';
import { seatsLabel } from '../lib/room-booking';

const ACTION = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink ${TOUCH_TALL}`;
const ADMIN_KEY = [...ROOMS_KEY, 'admin'] as const;
// 1.29.1: a room card's main action.
const EDIT = `rounded-lg border border-brand/30 bg-brand/5 px-3 py-1 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white ${TOUCH_TALL}`;
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
    <path d={d} />
  </svg>
);
const CLOCK = 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';
const TABLET = 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm4 15h2';
const PEOPLE = 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm13 9v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8';

/** One number at the top of the page ("2 Buildings"). */
function Stat({ value, label, note }: { value: number; label: string; note?: string }) {
  return (
    <div className="card flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="font-display text-2xl font-bold tabular-nums text-ink">{value}</span>
      <span className="text-sm font-medium text-ink-2">{label}</span>
      {note ? <span className="text-xs text-ink-3">{note}</span> : null}
    </div>
  );
}

/**
 * 1.28 Admin › Rooms (administrators): the buildings and the meeting rooms in them — name, floor, seats,
 * equipment, who may book each, the length a booking takes when a meeting has no end time. A room that is no
 * longer used is archived (its past bookings stay); a building is deleted only once its rooms are gone.
 */
export function AdminRoomsPage() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<{ kind: 'room'; room: AdminRoom | null; inBuilding?: string } | { kind: 'building'; building: Building | null } | null>(null);
  const [deleting, setDeleting] = useState<Building | null>(null);
  // Owner, 4 Dec 2026: a room is deleted only when it has no booking history (otherwise it is archived).
  const [deletingRoom, setDeletingRoom] = useState<AdminRoom | null>(null);
  // 1.28 stage 1b: a room's door screens, and the door screen preview.
  const [door, setDoor] = useState<{ kind: 'tablets' | 'preview'; room: AdminRoom } | null>(null);

  const companies = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => companiesApi(apiClient).list() });
  const buildings = useQuery({ queryKey: [...ADMIN_KEY, 'buildings'], queryFn: () => api.admin.buildings() });
  const rooms = useQuery({ queryKey: [...ADMIN_KEY, 'rooms', showArchived], queryFn: () => api.admin.rooms(showArchived) });
  // 1.29.1: every door screen, for each room's count and the total at the top (a missing list just hides them).
  const tablets = useQuery({ queryKey: [...ROOMS_KEY, 'tablets', 'all'], queryFn: () => api.admin.tablets(), refetchInterval: 60_000 });

  const refresh = () => qc.invalidateQueries({ queryKey: ROOMS_KEY });
  const archive = useMutation({ mutationFn: (r: AdminRoom) => api.admin.archiveRoom(r.id, !r.archived), onSuccess: refresh });
  const removeRoom = useMutation({
    mutationFn: async (r: AdminRoom): Promise<void> => {
      if (r.hasHistory) await api.admin.archiveRoom(r.id, true);
      else await api.admin.deleteRoom(r.id);
    },
    onSuccess: () => {
      setDeletingRoom(null);
      void refresh();
    },
  });
  const removeBuilding = useMutation({
    mutationFn: (b: Building) => api.admin.deleteBuilding(b.id),
    onSuccess: () => {
      setDeleting(null);
      void refresh();
    },
  });

  const siteZone = useCompanyTimeZone();
  const companyList = companies.data ?? [];
  /** 1.29: the building's time zone with its offset — also when it follows its companies'. */
  const zoneWords = (b: Building) => {
    if (b.timeZone) return zoneSummary(b.timeZone);
    const ids = b.companies === 'all' ? null : new Set(b.companies);
    const zones = [...new Set(companyList.filter((c) => !ids || ids.has(c.id)).map((c) => c.effective.timeZone))];
    return zones.length > 1 ? tx('Same as each company') : tx('{zone}, same as the company', { zone: zoneSummary(zones[0] ?? siteZone) });
  };
  /** The building's local time now (null when its companies are in different zones). */
  const zoneOf = (b: Building) => {
    if (b.timeZone) return b.timeZone;
    const ids = b.companies === 'all' ? null : new Set(b.companies);
    const zones = [...new Set(companyList.filter((c) => !ids || ids.has(c.id)).map((c) => c.effective.timeZone))];
    return zones.length > 1 ? null : (zones[0] ?? siteZone);
  };
  const failed = buildings.isError || rooms.isError;
  const list = buildings.data ?? [];
  const allRooms = rooms.data ?? [];
  const screens = (tablets.data ?? []).filter((t: TabletRow) => t.state !== 'REVOKED');
  const screensOf = (roomId: string) => screens.filter((t) => t.roomId === roomId);
  const activeRooms = allRooms.filter((r) => !r.archived);
  const archivedCount = allRooms.length - activeRooms.length;
  const companyNames = (set: Building['companies']) => {
    if (set === 'all') return [tx('All companies')];
    const names = set.map((cid) => companyList.find((c) => c.id === cid)?.name).filter((n): n is string => !!n);
    return names.length ? names : [tx('No company')];
  };

  return (
    <div className="w-full">
      <PageHeader
        eyebrow={tx('Admin')}
        title={tx('Manage rooms')}
        learn="rooms"
        learnFor="admins"
        subtitle={tx('Meeting rooms people can pick in a meeting or book on their own.')}
        actions={
          <>
            <button type="button" className={`${ACTION} !text-sm`} onClick={() => setEditing({ kind: 'building', building: null })}>
              {tx('Add building')}</button>
            <Button onClick={() => setEditing({ kind: 'room', room: null })} disabled={!list.length} title={list.length ? undefined : tx('Add a building first')}>
              {tx('Add room')}</Button>
          </>
        }
      />
      {/* 1.29.1 (owner): the whole page width — totals first, then each building with its rooms as cards. */}
      {!failed && list.length ? (
        <div className="mb-3 grid grid-cols-3 gap-3 lg:w-fit lg:grid-cols-[repeat(3,minmax(12rem,auto))]" aria-label={tx('Totals')} role="group">
          <Stat value={list.length} label={list.length === 1 ? tx('Building') : tx('Buildings')} />
          <Stat
            value={activeRooms.length}
            label={activeRooms.length === 1 ? tx('Room') : tx('Rooms')}
            note={`${tx('{count} can be booked', { count: activeRooms.filter((r) => r.bookable).length })}${showArchived && archivedCount ? ` · ${tx('{count} archived', { count: archivedCount }, 'rooms')}` : ''}`}
          />
          <Stat
            value={screens.length}
            label={screens.length === 1 ? tx('Door screen') : tx('Door screens')}
            note={tablets.isSuccess ? tx('{count} online', { count: screens.filter((t) => t.state === 'ONLINE').length }) : undefined}
          />
        </div>
      ) : null}
      <label className="mb-4 inline-flex min-h-10 items-center gap-2 text-sm text-ink-2 touch-wide:min-h-11">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="h-4 w-4 accent-brand" />
        {tx('Show archived rooms')}</label>
      {failed ? (
        <LoadError what={tx('the rooms')} onRetry={() => void refresh()} />
      ) : buildings.isLoading || rooms.isLoading ? (
        <p className="text-sm text-ink-2">{tx('Loading rooms…')}</p>
      ) : !list.length ? (
        <EmptyState title={tx('No rooms yet')} description={tx('Add a building, then the meeting rooms in it.')} />
      ) : (
        <div className="space-y-6">
          {list.map((b) => {
            const inside = allRooms.filter((r) => r.buildingId === b.id);
            const headingId = `building-${b.id}`;
            const zone = zoneOf(b);
            return (
              <section key={b.id} aria-labelledby={headingId} className="card overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-ground/50 px-4 py-3 sm:px-5">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h2 id={headingId} dir="auto" className="font-display text-lg font-bold text-ink [overflow-wrap:anywhere]">
                        {b.name}
                      </h2>
                      <span className="text-sm text-ink-3">{plural(inside.filter((r) => !r.archived).length, { one: '{count} room', other: '{count} rooms' })}</span>
                    </div>
                    <ul aria-label={tx('Companies')} className="flex flex-wrap gap-1.5">
                      {companyNames(b.companies).map((n) => (
                        <li key={n} dir="auto" className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-2 [overflow-wrap:anywhere]">
                          {n}
                        </li>
                      ))}
                    </ul>
                    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
                      <Icon d={CLOCK} />
                      <span>{tx('Time zone: {zone}', { zone: zoneWords(b) })}</span>
                      {zone ? <span className="text-ink-3">· {tx('{time} there now', { time: zoneClock(zone) })}</span> : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={ACTION} aria-label={tx('Edit building {name}', { name: b.name })} onClick={() => setEditing({ kind: 'building', building: b })}>
                      {tx('Edit')}</button>
                    <button type="button" className={ACTION} aria-label={tx('Delete building {name}', { name: b.name })} onClick={() => setDeleting(b)}>
                      {tx('Delete')}</button>
                  </div>
                </div>
                <div className="p-3 sm:p-4">
                  {inside.length ? (
                    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                      {inside.map((r) => {
                        const doors = screensOf(r.id);
                        const online = doors.filter((t) => t.state === 'ONLINE').length;
                        const offline = doors.filter((t) => t.state === 'OFFLINE').length;
                        const style = seatingStyleLabel(r.seatingStyle);
                        return (
                          <li
                            key={r.id}
                            aria-label={r.name}
                            data-archived={r.archived || undefined}
                            className={`flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-lift ${r.archived ? 'border-dashed opacity-70' : ''}`}
                          >
                            {r.photos?.length ? (
                              <RoomCover url={r.photos[0]!.url} className={`h-28 w-full rounded-none border-0 border-b border-line ${r.archived ? 'grayscale' : ''}`} />
                            ) : (
                              // No photo yet: the seating drawing (or an empty room), small, on a soft band the same height.
                              <div aria-hidden="true" data-room-cover="none" className="flex h-28 items-center justify-center gap-3 border-b border-line bg-ground/70 text-ink-3">
                                <SeatingDrawing style={r.seatingStyle ?? null} className="h-16 w-24" />
                                <span className="text-xs">{tx('No photo yet')}</span>
                              </div>
                            )}
                            <div className="flex flex-1 flex-col gap-1.5 p-3">
                              <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                                <span dir="auto" className="[overflow-wrap:anywhere]">{r.name}</span>
                                {!r.bookable ? <Badge tone="warning">{tx('Not bookable')}</Badge> : null}
                                {r.archived ? <Badge tone="neutral">{tx('Archived')}</Badge> : null}
                                {r.needsApproval ? <Badge tone="neutral">{tx('Needs approval')}</Badge> : null}
                              </p>
                              <p className="text-sm text-ink-2">
                                {[r.floor ? tx('Floor {floor}', { floor: r.floor }) : null, r.capacity ? seatsLabel(r.capacity) : null, style].filter(Boolean).join(' · ') || tx('No details yet')}
                              </p>
                              <FacilityChips items={r.equipment} />
                              <p className="flex items-start gap-1.5 text-xs text-ink-2">
                                <Icon d={PEOPLE} />
                                <span className="[overflow-wrap:anywhere]">{r.limitTo ? tx('Only {companies} can book', { companies: companiesWords(r.companies, companyList) }) : tx('Everyone in the building’s companies')}</span>
                              </p>
                              {tablets.isSuccess ? (
                                <p className="flex items-center gap-1.5 text-xs text-ink-2">
                                  <Icon d={TABLET} />
                                  {doors.length ? (
                                    <span>
                                      {plural(doors.length, { one: '{count} door screen', other: '{count} door screens' })}
                                      <span className={`ms-1.5 inline-flex items-center gap-1 ${online ? 'text-success' : 'text-ink-3'}`}>
                                        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-success' : 'bg-ink-3'}`} />
                                        {tx('{count} online', { count: online })}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="text-ink-3">{tx('No door screen')}</span>
                                  )}
                                </p>
                              ) : null}
                              {/* Several doors per room (Dec 2026): screens that are not in touch, said on the card. */}
                              {tablets.isSuccess && offline ? (
                                <p role="status" className="inline-flex w-fit items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-xs font-medium text-warning">
                                  {plural(doors.length, { one: '{offline} of {count} screen offline', other: '{offline} of {count} screens offline' }, { offline })}
                                </p>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-ground/40 p-2">
                              <button type="button" className={EDIT} aria-label={tx('Edit {name}', { name: r.name })} onClick={() => setEditing({ kind: 'room', room: r })}>
                                {tx('Edit')}</button>
                              <button type="button" className={ACTION} aria-label={tx('Door screens for {name}', { name: r.name })} onClick={() => setDoor({ kind: 'tablets', room: r })}>
                                {tx('Door screens')}</button>
                              <button type="button" className={ACTION} aria-label={tx('View tablet screen for {name}', { name: r.name })} onClick={() => setDoor({ kind: 'preview', room: r })}>
                                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="me-1 inline-block align-[-2px]">
                                  <rect x="3" y="4" width="18" height="13" rx="2" />
                                  <path d="M9 21h6M12 17v4" />
                                </svg>
                                {tx('View tablet screen')}</button>
                              <button
                                type="button"
                                className={`${ACTION} ms-auto`}
                                aria-label={r.archived ? tx('Bring back {name}', { name: r.name }) : tx('Archive {name}', { name: r.name })}
                                disabled={archive.isPending}
                                onClick={() => archive.mutate(r)}
                              >
                                {r.archived ? tx('Bring back') : tx('Archive')}
                              </button>
                              <button type="button" className={ACTION} aria-label={tx('Delete {name}', { name: r.name })} onClick={() => setDeletingRoom(r)}>
                                {tx('Delete')}</button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-line px-4 py-5">
                      <p className="text-sm text-ink-2">{tx('No rooms yet. Add the meeting rooms in this building.')}</p>
                      <button type="button" className={EDIT} aria-label={tx('Add a room to {name}', { name: b.name })} onClick={() => setEditing({ kind: 'room', room: null, inBuilding: b.id })}>
                        {tx('Add a room')}</button>
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {editing?.kind === 'room' ? (
        <RoomEditDialog
          room={editing.room}
          buildings={list}
          startBuilding={editing.inBuilding}
          companies={companies.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      ) : null}
      {editing?.kind === 'building' ? (
        <BuildingEditDialog
          building={editing.building}
          companies={companies.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      ) : null}
      {door?.kind === 'tablets' ? <RoomTabletsDialog room={door.room} onClose={() => setDoor(null)} /> : null}
      {door?.kind === 'preview' ? <RoomScreenDialog roomId={door.room.id} roomName={door.room.name} onClose={() => setDoor(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={tx('Delete {name}?', { name: deleting.name })}
          confirmLabel={tx('Delete')}
          busy={removeBuilding.isPending}
          error={removeBuilding.isError ? problemText(removeBuilding.error, tx('Couldn’t delete the building.')) : undefined}
          onConfirm={() => removeBuilding.mutate(deleting)}
          onClose={() => {
            setDeleting(null);
            removeBuilding.reset();
          }}
        >
          {tx('The building is removed from the list. Its rooms must be moved or removed first.')}</ConfirmDialog>
      ) : null}
      {deletingRoom ? (
        <ConfirmDialog
          title={tx('Delete {name}?', { name: deletingRoom.name })}
          // A room with a record is archived instead (already archived: nothing to do but keep it).
          confirmLabel={deletingRoom.hasHistory ? tx('Archive instead') : tx('Delete')}
          tone={deletingRoom.hasHistory ? 'primary' : 'danger'}
          // Owner, 4 Dec 2026: door screens paired to it are unpaired first (the server refuses too).
          confirmDisabled={deletingRoom.hasHistory ? deletingRoom.archived : !!deletingRoom.pairedScreens}
          busy={removeRoom.isPending}
          error={removeRoom.isError ? problemText(removeRoom.error, tx('Couldn’t delete the room.')) : undefined}
          onConfirm={() => removeRoom.mutate(deletingRoom)}
          onClose={() => {
            setDeletingRoom(null);
            removeRoom.reset();
          }}
        >
          {deletingRoom.hasHistory
            ? deletingRoom.archived
              ? tx('This room has booking history. Archive it instead to keep the record. It is archived already.')
              : tx('This room has booking history. Archive it instead to keep the record.')
            : deletingRoom.pairedScreens
              ? tx('This room has door screens paired to it. Unpair them first (Door screens on the room’s card).')
              : tx('The room has never been booked. It is removed with its photos and floor plan. This can’t be undone.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

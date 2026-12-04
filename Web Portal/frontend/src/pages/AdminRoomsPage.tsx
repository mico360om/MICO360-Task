import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { companiesApi } from '../api/companies';
import { roomsApi, ROOMS_KEY, type AdminRoom, type Building } from '../api/rooms';
import { COMPANIES_KEY, problemText } from '../components/company/company-admin';
import { BuildingEditDialog } from '../components/rooms/BuildingEditDialog';
import { companiesWords } from '../components/rooms/building-companies';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { zoneSummary } from '../lib/zone-labels';
import { RoomEditDialog } from '../components/rooms/RoomEditDialog';
import { RoomTabletsDialog } from '../components/rooms/RoomTabletsDialog';
import { DoorPreviewDialog } from '../components/rooms/DoorPreviewDialog';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { TOUCH_TALL } from '../lib/touch';

const ACTION = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink ${TOUCH_TALL}`;
const ADMIN_KEY = [...ROOMS_KEY, 'admin'] as const;

/**
 * 1.28 Admin › Rooms (administrators): the buildings and the meeting rooms in them — name, floor, seats,
 * equipment, who may book each, the length a booking takes when a meeting has no end time. A room that is no
 * longer used is archived (its past bookings stay); a building is deleted only once its rooms are gone.
 */
export function AdminRoomsPage() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<{ kind: 'room'; room: AdminRoom | null } | { kind: 'building'; building: Building | null } | null>(null);
  const [deleting, setDeleting] = useState<Building | null>(null);
  // 1.28 stage 1b: a room's door screens, and the door screen preview.
  const [door, setDoor] = useState<{ kind: 'tablets' | 'preview'; room: AdminRoom } | null>(null);

  const companies = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => companiesApi(apiClient).list() });
  const buildings = useQuery({ queryKey: [...ADMIN_KEY, 'buildings'], queryFn: () => api.admin.buildings() });
  const rooms = useQuery({ queryKey: [...ADMIN_KEY, 'rooms', showArchived], queryFn: () => api.admin.rooms(showArchived) });

  const refresh = () => qc.invalidateQueries({ queryKey: ROOMS_KEY });
  const archive = useMutation({ mutationFn: (r: AdminRoom) => api.admin.archiveRoom(r.id, !r.archived), onSuccess: refresh });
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
    return zones.length > 1 ? 'Same as each company' : `${zoneSummary(zones[0] ?? siteZone)}, same as the company`;
  };
  const failed = buildings.isError || rooms.isError;
  const list = buildings.data ?? [];

  return (
    <div className="mx-auto w-full max-w-5xl">
      <PageHeader
        title="Manage rooms"
        subtitle="Meeting rooms people can pick in a meeting or book on their own."
        actions={
          <>
            <button type="button" className={`${ACTION} !text-sm`} onClick={() => setEditing({ kind: 'building', building: null })}>
              Add building
            </button>
            <Button onClick={() => setEditing({ kind: 'room', room: null })} disabled={!list.length} title={list.length ? undefined : 'Add a building first'}>
              Add room
            </Button>
          </>
        }
      />
      <label className="mb-4 inline-flex min-h-10 items-center gap-2 text-sm text-ink-2 [@media(pointer:coarse)]:min-h-11">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="h-4 w-4 accent-brand" />
        Show archived rooms
      </label>
      {failed ? (
        <LoadError what="the rooms" onRetry={() => void refresh()} />
      ) : buildings.isLoading || rooms.isLoading ? (
        <p className="text-sm text-ink-2">Loading rooms…</p>
      ) : !list.length ? (
        <EmptyState title="No rooms yet" description="Add a building, then the meeting rooms in it." />
      ) : (
        <div className="space-y-4">
          {list.map((b) => {
            const inside = (rooms.data ?? []).filter((r) => r.buildingId === b.id);
            const headingId = `building-${b.id}`;
            return (
              <section key={b.id} aria-labelledby={headingId} className="card card-pad">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 id={headingId} className="font-display text-lg font-bold text-ink [overflow-wrap:anywhere]">
                      {b.name}
                    </h2>
                    <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{companiesWords(b.companies, companyList)}</p>
                    <p className="text-xs text-ink-2">Time zone: {zoneWords(b)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={ACTION} aria-label={`Edit building ${b.name}`} onClick={() => setEditing({ kind: 'building', building: b })}>
                      Edit
                    </button>
                    <button type="button" className={ACTION} aria-label={`Delete building ${b.name}`} onClick={() => setDeleting(b)}>
                      Delete
                    </button>
                  </div>
                </div>
                {inside.length ? (
                  <ul className="divide-y divide-line">
                    {inside.map((r) => (
                      <li key={r.id} aria-label={r.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                            <span className="[overflow-wrap:anywhere]">{r.name}</span>
                            {!r.bookable ? <Badge tone="warning">Not bookable</Badge> : null}
                            {r.archived ? <Badge tone="neutral">Archived</Badge> : null}
                            {r.needsApproval ? <Badge tone="neutral">Needs approval</Badge> : null}
                          </p>
                          <p className="text-sm text-ink-2">
                            {[
                              r.floor ? `Floor ${r.floor}` : null,
                              r.capacity ? `${r.capacity} seats` : null,
                              r.equipment.length ? r.equipment.join(', ') : null,
                              r.limitTo ? `Only ${companiesWords(r.companies, companyList)} can book` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'No details yet'}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className={ACTION} aria-label={`Edit ${r.name}`} onClick={() => setEditing({ kind: 'room', room: r })}>
                            Edit
                          </button>
                          <button type="button" className={ACTION} aria-label={`Door screens for ${r.name}`} onClick={() => setDoor({ kind: 'tablets', room: r })}>
                            Door screens
                          </button>
                          <button type="button" className={ACTION} aria-label={`Door screen preview for ${r.name}`} onClick={() => setDoor({ kind: 'preview', room: r })}>
                            Preview
                          </button>
                          <button type="button" className={ACTION} aria-label={`${r.archived ? 'Bring back' : 'Archive'} ${r.name}`} disabled={archive.isPending} onClick={() => archive.mutate(r)}>
                            {r.archived ? 'Bring back' : 'Archive'}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-2">No rooms yet.</p>
                )}
              </section>
            );
          })}
        </div>
      )}
      {editing?.kind === 'room' ? (
        <RoomEditDialog
          room={editing.room}
          buildings={list}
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
      {door?.kind === 'preview' ? <DoorPreviewDialog room={door.room} onClose={() => setDoor(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete"
          busy={removeBuilding.isPending}
          error={removeBuilding.isError ? problemText(removeBuilding.error, 'Couldn’t delete the building.') : undefined}
          onConfirm={() => removeBuilding.mutate(deleting)}
          onClose={() => {
            setDeleting(null);
            removeBuilding.reset();
          }}
        >
          The building is removed from the list. Its rooms must be moved or removed first.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

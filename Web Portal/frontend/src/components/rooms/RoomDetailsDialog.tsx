import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient, assetUrl } from '../../api/client';
import { ROOMS_KEY, roomsApi, type RoomDetails } from '../../api/rooms';
import { useDialog } from '../../hooks/useDialog';
import { problemText } from '../company/company-admin';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { SeatingDrawing, seatingStyleLabel } from './seating-styles';
import { FacilityChips } from './room-facilities';
import { plural, t } from '../../lib/i18n';

const src = (url: string) => (url.startsWith('/') ? assetUrl(url) : url);

/** 1.29 room details: a room's cover, small (a placeholder when it has none). Decorative: its name is beside it. */
export function RoomCover({ url, className = 'h-10 w-14' }: { url: string | null | undefined; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span aria-hidden="true" data-room-cover={url && !broken ? 'photo' : 'none'} className={`inline-grid flex-none place-items-center overflow-hidden rounded-md border border-line bg-ground text-ink-3 ${className}`}>
      {url && !broken ? (
        <img src={src(url)} alt="" onError={() => setBroken(true)} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v15M15 9h4a1 1 0 0 1 1 1v10M2 20h20M8 8h3M8 12h3M8 16h3" />
        </svg>
      )}
    </span>
  );
}

/** A gallery: one photo at a time with Previous / Next (and the arrow keys), and small pictures to jump to. */
function Gallery({ room }: { room: RoomDetails }) {
  const [at, setAt] = useState(0);
  const photos = room.photos;
  if (!photos.length) return null;
  const i = Math.min(at, photos.length - 1);
  const photo = photos[i]!;
  const go = (n: number) => setAt((n + photos.length) % photos.length);
  const arrow = 'absolute top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch-wide:h-11 touch-wide:w-11';
  return (
    <section aria-roledescription={t('carousel')} aria-label={t('Photos of {room}', { room: room.name })} className="space-y-2">
      <div
        className="relative aspect-[16/10] overflow-hidden rounded-xl bg-ground"
        onKeyDown={(e) => {
          const ahead = getComputedStyle(e.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
          const back = ahead === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
          if (e.key === ahead) go(i + 1);
          else if (e.key === back) go(i - 1);
        }}
      >
        <img src={src(photo.url)} alt={photo.alt || t('Photo {n} of {room}', { n: i + 1, room: room.name })} className="h-full w-full object-cover" />
        {photos.length > 1 ? (
          <>
            <button type="button" aria-label={t('Previous photo')} onClick={() => go(i - 1)} className={`${arrow} start-2`}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button type="button" aria-label={t('Next photo')} onClick={() => go(i + 1)} className={`${arrow} end-2`}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M9 6l6 6-6 6" /></svg>
            </button>
            <p aria-live="polite" className="absolute bottom-2 end-2 rounded-full bg-black/55 px-2 py-0.5 text-xs font-medium text-white">
              {t('Photo {n} of {total}', { n: i + 1, total: photos.length })}
            </p>
          </>
        ) : null}
      </div>
      {photos.length > 1 ? (
        <div className="flex gap-1.5 overflow-x-auto">
          {photos.map((p, n) => (
            <button key={p.id} type="button" aria-label={t('Show photo {n}', { n: n + 1 })} aria-current={n === i ? 'true' : undefined} onClick={() => setAt(n)} className={`h-12 w-16 flex-none overflow-hidden rounded-md border-2 ${n === i ? 'border-brand' : 'border-transparent opacity-70 hover:opacity-100'}`}>
              <img src={src(p.url)} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-ink-2">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  );
}

/**
 * 1.29 room details (Rooms page, the meeting form and the meeting's page): the room's photos, floor plan,
 * seating style, seats, facilities (with icons), building and who can book it.
 */
export function RoomDetailsDialog({ roomId, name, onClose }: { roomId: string; name: string; onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const q = useQuery({ queryKey: [...ROOMS_KEY, 'details', roomId], queryFn: () => roomsApi(apiClient).details(roomId), staleTime: 60_000 });
  const room = q.data;
  const style = seatingStyleLabel(room?.seatingStyle);
  return (
    <ModalPortal>
      <div className={dialogLayer('form', { onTop: true })}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t('Room details: {room}', { room: room?.name ?? name })} className={`card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel('form')}`}>
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-display text-xl font-bold text-ink">
                <bdi>{room?.name ?? name}</bdi>
              </h2>
              {room ? <p dir="auto" className="truncate text-xs text-ink-2">{[room.buildingName, room.floor ? t('Floor {floor}', { floor: room.floor }) : null].filter(Boolean).join(' · ')}</p> : null}
            </div>
            <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
            {q.isPending ? <p className="text-sm text-ink-2">{t('Loading the room…')}</p> : null}
            {q.isError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {problemText(q.error, t('Couldn’t load the room. Please try again.'))}
              </p>
            ) : null}
            {room ? (
              <>
                {room.archived ? <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">{t('This room is archived — it can’t be booked.')}</p> : null}
                {room.photos.length ? <Gallery room={room} /> : <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-ink-2">{t('No photos of this room yet.')}</p>}
                <dl className="grid gap-3 sm:grid-cols-2">
                  <Fact label={t('Seats')}>{room.capacity ? plural(room.capacity, { one: '{count} seat', other: '{count} seats' }) : t('Not given')}</Fact>
                  <Fact label={t('Building')}>
                    <bdi>{room.buildingName}</bdi>
                    {room.floor ? t(', floor {floor}', { floor: room.floor }) : ''}
                  </Fact>
                  <Fact label={t('Who can book')}>
                    <bdi>{room.whoCanBook}</bdi>
                    {room.needsApproval ? ` · ${t('needs a manager’s or administrator’s approval')}` : ''}
                  </Fact>
                  <Fact label={t('Facilities')}>{room.equipment.length ? <FacilityChips items={room.equipment} className="mt-1" /> : t('None listed')}</Fact>
                </dl>
                <div className="grid gap-4 sm:grid-cols-2">
                  <figure className="space-y-1.5">
                    <figcaption className="text-xs font-medium text-ink-2">{t('Seating style')}</figcaption>
                    <div className="flex items-center gap-3 rounded-xl border border-line p-2 text-ink-2">
                      <SeatingDrawing style={room.seatingStyle ?? null} className="h-16 w-24 flex-none" />
                      <span className="text-sm font-semibold text-ink">{style ?? t('Not set')}</span>
                    </div>
                  </figure>
                  <figure className="space-y-1.5">
                    <figcaption className="text-xs font-medium text-ink-2">{t('Floor plan')}</figcaption>
                    {room.floorPlanUrl ? (
                      <a href={src(room.floorPlanUrl)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border border-line bg-ground" title={t('Open the floor plan full size')}>
                        <img src={src(room.floorPlanUrl)} alt={t('Floor plan of {room}', { room: room.name })} className="max-h-56 w-full object-contain" />
                      </a>
                    ) : (
                      <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-ink-2">{t('No floor plan yet.')}</p>
                    )}
                  </figure>
                </div>
              </>
            ) : null}
          </div>
          <div className="flex flex-none justify-end border-t border-line px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
            <button type="button" onClick={onClose} className="!min-h-[44px] w-full rounded-xl border border-line px-4 text-sm font-semibold text-ink transition-colors hover:bg-ground sm:w-auto sm:min-w-[8rem]">
              {t('Close')}</button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** The room's cover and name as one button that opens its details (Rooms page, the meeting's page). */
// Design pass (10 Dec 2026): `label` names a button that shows only the room's picture (it had no name for a screen reader).
export function RoomDetailsButton({ room, className = '', children, label }: { room: { id: string; label: string; coverUrl?: string | null }; className?: string; children?: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={label} title={children ? undefined : room.label} className={className}>
        {children ?? (
          <>
            <RoomCover url={room.coverUrl} />
            <span dir="auto" className="min-w-0 truncate">{room.label}</span>
          </>
        )}
      </button>
      {open ? <RoomDetailsDialog roomId={room.id} name={room.label} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

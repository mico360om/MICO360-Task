import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type DoorAction, type DoorStatus, type DoorWeek } from '../../api/rooms';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { Pending } from './door/useDoorController';
import { openAuthedSocket } from '../../lib/authedSocket';
import { useDialog } from '../../hooks/useDialog';
import { LoadError } from '../ui/LoadError';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer } from '../ui/dialog-size';
import { OrientationToggle } from './door/OrientationToggle';
import { LazyDoorScreen, TABLET_SIZES } from './door/DoorPreviewFrame';
import { templateLabel } from './door/door-templates';
import type { DoorOrientation } from './door/door-kit';
import { currentLang, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/**
 * Owner request (4 Dec 2026): Manage rooms → "View tablet screen" — exactly what the room's tablet shows now: its
 * template (its own, else the site default), its real bookings for today (the admin-only door route: the same data
 * the paired screen gets, no device token), private bookings hidden as on the tablet. It updates by itself — it
 * listens on the room's door channel (`door:watch`, administrators only) and reads it again every 30 seconds too.
 * Owner, 5 Dec 2026: the buttons work — pressed as the signed-in administrator (no name or PIN), straight on the real
 * room; End now asks first. A room with no tablet shows what a tablet would show.
 */
export function useLiveDoorView(roomId: string) {
  const q = useQuery({
    queryKey: [...ROOMS_KEY, 'door-preview', roomId],
    queryFn: () => roomsApi(apiClient).admin.doorPreview(roomId),
    refetchInterval: 30_000,
  });
  const refetch = useRef(q.refetch);
  refetch.current = q.refetch;
  useEffect(() => {
    const { socket, close } = openAuthedSocket({
      onConnect: (s, isReconnect) => {
        s.emit('door:watch', { roomId });
        if (isReconnect) void refetch.current();
      },
    });
    socket.on('door:changed', (p?: { roomId?: string }) => {
      if (!p?.roomId || p.roomId === roomId) void refetch.current();
    });
    return close;
  }, [roomId]);
  return q;
}

/** The tablet's screen at its real size (1280 × 800 or 800 × 1280), scaled to fit its box — width and height. */
type DeskActions = {
  act(action: DoorAction, minutes: number | null): Promise<{ message: string }>;
  confirm(p: Pending): Promise<boolean>;
  week(): Promise<DoorWeek>;
  onDone(): void;
};

function ScaledScreen({ status, orientation, desk }: { status: DoorStatus; orientation: DoorOrientation; desk: DeskActions }) {
  const size = TABLET_SIZES[orientation];
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setScale(Math.max(0.1, Math.min(w / size.width, h / size.height)));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size.width, size.height]);
  return (
    <div ref={box} className="relative grid h-full w-full place-items-center overflow-hidden">
      {/* overflow: clip, not hidden (5 Dec 2026): the screen inside is scaled down, so its full size still overflows this
          box — a hidden box can still be scrolled, and focusing a button inside (End now, Next 7 days' Close) shifted it. */}
      <div className="overflow-clip rounded-xl shadow-lift ring-1 ring-black/10" style={{ width: size.width * scale, height: size.height * scale }} data-screen-frame>
        <div className="origin-top-left" style={{ width: size.width, height: size.height, transform: `scale(${scale})` }}>
          <LazyDoorScreen status={status} online orientation={orientation} desk={{ confirm: desk.confirm }} act={(a, m) => desk.act(a, m)} week={desk.week} onDone={desk.onDone} />
        </div>
      </div>
    </div>
  );
}

const TOOL =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:bg-ground touch-wide:min-h-11';

/** The toolbar (template, orientation, full screen, new tab) and the screen, filling the box it is given. */
export function RoomScreenView({ roomId, newTab = true }: { roomId: string; newTab?: boolean }) {
  const q = useLiveDoorView(roomId);
  const [orientation, setOrientation] = useState<DoorOrientation>('landscape');
  const [full, setFull] = useState(false);
  const fullRef = useRef<HTMLDivElement | null>(null);
  // End now asks first (owner, 5 Dec 2026): the answer settles the waiting button press.
  const [asking, setAsking] = useState<{ title: string; answer: (yes: boolean) => void } | null>(null);
  const desk: DeskActions = {
    act: async (action, minutes) => {
      const r = await roomsApi(apiClient).admin.doorAct(roomId, action, minutes);
      return { message: r.message };
    },
    confirm: (p) =>
      p.action !== 'END_EARLY'
        ? Promise.resolve(true)
        : new Promise<boolean>((resolve) => setAsking({ title: q.data?.current?.private ? t('Booked') : (q.data?.current?.title ?? t('this booking')), answer: resolve })),
    week: () => roomsApi(apiClient).admin.doorWeek(roomId),
    onDone: () => void q.refetch(),
  };
  const answer = (yes: boolean) => {
    asking?.answer(yes);
    setAsking(null);
  };

  // Full screen: over the whole window (and the browser's own full screen where it is allowed); Escape leaves it
  // (and only it — not the window behind).
  useEffect(() => {
    if (!full) return;
    const el = fullRef.current;
    if (el?.requestFullscreen && !document.fullscreenElement) void el.requestFullscreen().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setFull(false);
    };
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement && document.exitFullscreen) void document.exitFullscreen().catch(() => {});
    };
  }, [full]);

  if (q.isError) return <LoadError what={t('the room’s tablet screen')} onRetry={() => void q.refetch()} />;
  // A status without its room (an old or partial answer) waits like loading, never crashes the door.
  if (!q.data?.room) return <p className="text-sm text-ink-2">{t('Loading…')}</p>;
  const updated = q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toLocaleTimeString(currentLang() === 'ar' ? intlLocale() : [], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : null;

  const [beforeTemplate, afterTemplate] = t('Template: {name}', { name: '\u0000' }).split('\u0000');

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-none flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm text-ink-2">
          <p>
            {beforeTemplate}
            <span className="font-semibold text-ink" data-preview-template>{t(templateLabel(q.data.template))}</span>
            {afterTemplate}
          </p>
          <p className="inline-flex items-center gap-1.5 text-xs">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
            {t('Live — updates by itself')}{updated ? ` · ${updated}` : ''}
          </p>
          <p className="text-xs font-medium text-warning">{t('The buttons work: they change the real room, as you.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OrientationToggle value={orientation} onChange={setOrientation} />
          <button type="button" className={TOOL} onClick={() => setFull(true)}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
            </svg>
            {t('Full screen')}</button>
          {newTab ? (
            <a href={`/admin/rooms/${encodeURIComponent(roomId)}/screen`} target="_blank" rel="noopener noreferrer" className={TOOL}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
              {t('Open in new tab')}
              <span className="sr-only">{t('(opens a new tab)')}</span>
            </a>
          ) : null}
        </div>
      </div>
      <div className="min-h-[16rem] flex-1 rounded-xl bg-ground p-2" data-room-screen-stage data-full-screen="false">
        {full ? <p className="grid h-full place-items-center text-sm text-ink-2">{t('Shown full screen')}</p> : <ScaledScreen status={q.data} orientation={orientation} desk={desk} />}
      </div>
      {full ? (
        <ModalPortal>
          <div ref={fullRef} className="fixed inset-0 z-[70] bg-[#1C1917] p-3" data-room-screen-stage data-full-screen="true" aria-label={t('Tablet screen, full screen')} role="region">
            <ScaledScreen status={q.data} orientation={orientation} desk={desk} />
            <button type="button" onClick={() => setFull(false)} className="absolute end-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-black/60 px-3 text-sm font-semibold text-white hover:bg-black/75">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
              {t('Exit full screen')}</button>
          </div>
        </ModalPortal>
      ) : null}
      {asking ? (
        <ConfirmDialog title={t('End “{title}” now?', { title: asking.title })} confirmLabel={t('Yes, end it now')} onConfirm={() => answer(true)} onClose={() => answer(false)}>
          {t('The room is freed at once and can’t be given back to this booking.')}</ConfirmDialog>
      ) : null}
    </div>
  );
}

/** A large window: the screen scaled to fit, the toolbar above it. */
export function RoomScreenDialog({ roomId, roomName, onClose }: { roomId: string; roomName: string; onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const title = t('Tablet screen — {name}', { name: roomName });
  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="card relative flex h-full w-full flex-col overflow-hidden shadow-lift animate-scale-in max-sm:rounded-none max-sm:border-0 sm:h-[calc(var(--visible-height,100dvh)-2rem)] sm:max-w-[min(96vw,110rem)]"
        >
          <DialogTitle title={title} onClose={onClose} />
          <div className="min-h-0 flex-1 px-4 py-3 sm:px-6">
            <RoomScreenView roomId={roomId} />
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

function DialogTitle({ title, onClose }: { title: string; onClose: () => void }): ReactNode {
  return (
    <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3 sm:px-6">
      <h2 dir="auto" className="min-w-0 flex-1 truncate font-display text-xl font-bold text-ink">{title}</h2>
      <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { assetUrl } from '../../api/client';
import type { ProjectPhoto } from '../../api/project-photos';
import { useDialog } from '../../hooks/useDialog';
import { t } from '../../lib/i18n';
import { dateTimeText } from '../../lib/i18n/day-words-l10n';
import { ModalPortal } from '../ui/ModalPortal';
import { photoAlt, photoOn } from './photo-words';

const BUTTON = 'grid h-11 w-11 flex-none place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-white/10';

/**
 * A project's photo at its full size (27 Dec 2026), with Previous / Next (the arrow keys too, mirrored right to left)
 * through the pictures of the page — the next ones are read as you reach the end — and its task or meeting to open.
 */
export function PhotoViewer({ photos, startId, timeZone, hasMore, onMore, onOpenTask, onClose }: {
  photos: ProjectPhoto[];
  startId: string;
  timeZone: string;
  hasMore: boolean;
  /** Reads the next pictures; they arrive in `photos`. */
  onMore: () => Promise<unknown>;
  onOpenTask: (taskId: string) => void;
  onClose: () => void;
}) {
  const ref = useDialog(onClose, { initialFocus: 'container' });
  const [id, setId] = useState(startId);
  const [broken, setBroken] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  // Its place, kept when the list is read again and this picture has gone from it.
  const place = useRef(0);
  const found = photos.findIndex((p) => p.id === id);
  if (found >= 0) place.current = found;
  const i = Math.min(place.current, photos.length - 1);
  const photo = photos[i];

  const latest = useRef(photos);
  latest.current = photos;
  const now = useRef(id);
  now.current = id;
  const gone = !photo;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!photo) return null;

  const atEnd = i >= photos.length - 1;
  const show = (n: number) => {
    const next = latest.current[n];
    if (next) setId(next.id);
  };
  async function forward() {
    if (!atEnd) return show(i + 1);
    if (!hasMore || waiting) return;
    setWaiting(true);
    try {
      await onMore();
    } finally {
      setWaiting(false);
    }
    // The new pictures are in the list once it has been drawn again.
    // Unless the person went back meanwhile.
    setTimeout(() => now.current === id && show(i + 1), 0);
  }
  const back = () => i > 0 && show(i - 1);
  const none = atEnd && !hasMore;

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[60] flex flex-col bg-black/85 animate-fade-in">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={t('Photo')}
          tabIndex={-1}
          className="flex min-h-0 flex-1 flex-col text-white outline-none"
          onKeyDown={(e) => {
            const ahead = getComputedStyle(e.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
            if (e.key === ahead) void forward();
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') back();
          }}
        >
          <div className="flex flex-none items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1" aria-live="polite">
              <p className="truncate text-sm font-semibold"><bdi>{photoOn(photo)}</bdi></p>
              <p className="truncate text-xs text-white/80">
                <bdi>{photo.by}</bdi> · {dateTimeText(photo.createdAt, timeZone)}
              </p>
            </div>
            {photo.kind === 'task' ? (
              <button type="button" onClick={() => onOpenTask(photo.on.id)} className="inline-flex min-h-11 flex-none items-center rounded-lg bg-white/10 px-3 text-sm font-semibold hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                {t('Open task')}
              </button>
            ) : (
              <Link to={`/meetings/${photo.on.id}`} className="inline-flex min-h-11 flex-none items-center rounded-lg bg-white/10 px-3 text-sm font-semibold hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                {t('Open meeting')}
              </Link>
            )}
            <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close (Esc)')} className={BUTTON}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="relative min-h-0 flex-1 px-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-16">
            <div className="grid h-full min-h-0 place-items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
              {broken === photo.url ? (
                <p role="status" className="px-4 text-center text-sm text-white/80">{t('This photo couldn’t be shown.')}</p>
              ) : (
                <img key={photo.url} src={assetUrl(photo.url)} alt={photoAlt(photo)} onError={() => setBroken(photo.url)} className="absolute inset-x-0 bottom-4 top-0 m-auto max-h-[calc(100%-1rem)] max-w-full object-contain sm:max-w-[calc(100%-8rem)]" />
              )}
            </div>
            <button type="button" aria-label={t('Previous photo')} aria-disabled={i === 0 || undefined} onClick={back} className={`${BUTTON} absolute start-3 top-1/2 -translate-y-1/2 max-sm:bg-black/55`}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button type="button" aria-label={t('Next photo')} aria-disabled={none || undefined} aria-busy={waiting} onClick={() => void forward()} className={`${BUTTON} absolute end-3 top-1/2 -translate-y-1/2 max-sm:bg-black/55`}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

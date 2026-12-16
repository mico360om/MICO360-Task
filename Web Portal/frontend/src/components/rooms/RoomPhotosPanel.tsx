import { useId, useRef, useState, type DragEvent } from 'react';
import { assetUrl } from '../../api/client';
import type { RoomPhoto, SeatingStyle } from '../../api/rooms';
import { fieldClass } from '../ui/Field';
import { movePhoto } from './room-form';
import { SEATING_STYLE_OPTIONS, SeatingDrawing } from './seating-styles';
import { SECTION_TITLE } from './RoomSettingsFields';
import { t } from '../../lib/i18n';

/**
 * 1.29 Add/Edit room → Photos & layout (owner: "define the room layout also with pictures"): the seating style
 * as picture cards, one floor plan picture, and up to 6 photos — drag in or click to add, put in order (the
 * first is the cover), remove, and an optional description each. Nothing is uploaded until Save.
 */
export const MAX_PHOTOS = 6;
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const PICTURE_MAX_BYTES = 10 * 1024 * 1024;

/** A photo in the form: one the room has (id) or a new file (uploaded on Save; then it has an id too). */
export interface DraftPhoto {
  key: string;
  id: string | null;
  /** The server's address, or a preview of the new file. */
  url: string;
  file: File | null;
  alt: string;
}
export type DraftPlan = { kind: 'keep'; url: string | null } | { kind: 'new'; file: File; preview: string } | { kind: 'remove' };

export const draftPhotosOf = (photos: RoomPhoto[] | undefined): DraftPhoto[] => (photos ?? []).map((p) => ({ key: p.id, id: p.id, url: p.url, file: null, alt: p.alt ?? '' }));

/** Why this file can't be added (plain words), or null. */
export function pictureProblem(file: File): string | null {
  if (!PICTURE_TYPES.includes(file.type)) return t('{file} isn’t a PNG, JPG or WebP picture.', { file: file.name });
  if (file.size > PICTURE_MAX_BYTES) return t('{file} is bigger than 10 MB.', { file: file.name });
  return null;
}

const src = (url: string) => (url.startsWith('/') ? assetUrl(url) : url);
let made = 0;
const preview = (file: File) => (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : `about:blank#${++made}`);

export function RoomPhotosPanel({
  style,
  onStyle,
  photos,
  onPhotos,
  plan,
  onPlan,
  roomName,
}: {
  style: SeatingStyle | null;
  onStyle: (s: SeatingStyle | null) => void;
  photos: DraftPhoto[];
  onPhotos: (next: DraftPhoto[]) => void;
  plan: DraftPlan;
  onPlan: (next: DraftPlan) => void;
  roomName: string;
}) {
  const id = useId();
  const photoInput = useRef<HTMLInputElement>(null);
  const planInput = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const name = roomName.trim() || t('the room');

  function addFiles(list: FileList | File[] | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    const room = MAX_PHOTOS - photos.length;
    const bad = files.map(pictureProblem).find(Boolean) ?? null;
    const good = files.filter((f) => !pictureProblem(f)).slice(0, Math.max(0, room));
    const over = files.filter((f) => !pictureProblem(f)).length > room;
    setProblem(bad ?? (over ? t('A room can have up to {max} photos.', { max: MAX_PHOTOS }) : null));
    if (good.length) onPhotos([...photos, ...good.map((file) => ({ key: `new-${Date.now()}-${++made}`, id: null, url: preview(file), file, alt: '' }))]);
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (dragging === null) addFiles(e.dataTransfer.files);
  };
  const planUrl = plan.kind === 'keep' ? plan.url : plan.kind === 'new' ? plan.preview : null;

  return (
    <>
      <fieldset>
        <legend className={`${SECTION_TITLE} mb-1.5`}>{t('Seating style')}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {SEATING_STYLE_OPTIONS.map((o) => {
            const on = style === o.value;
            return (
              <label
                key={o.label}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border p-2 text-center transition-colors focus-within:ring-2 focus-within:ring-brand/30 ${on ? 'border-brand bg-brand/5 text-brand' : 'border-line text-ink-2 hover:border-brand/40 hover:text-ink'}`}
              >
                <input type="radio" name={`${id}-style`} className="sr-only" checked={on} onChange={() => onStyle(o.value)} aria-label={t(o.label)} aria-describedby={`${id}-style-${o.label.replace(/\W/g, '')}`} />
                <SeatingDrawing style={o.value} className="h-14 w-full" />
                <span className="text-xs font-semibold text-ink">{t(o.label)}</span>
                <span id={`${id}-style-${o.label.replace(/\W/g, '')}`} className="sr-only">
                  {t(o.hint)}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <p className={`${SECTION_TITLE} mb-1.5`}>{t('Floor plan')}</p>
          <div className="flex flex-col gap-2">
            <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-xl border border-dashed border-line bg-ground">
              {planUrl ? <img src={src(planUrl)} alt={t('Floor plan of {room}', { room: name })} className="h-full w-full object-contain" /> : <span className="px-3 text-center text-xs text-ink-2">{t('No floor plan yet')}</span>}
            </div>
            <input
              ref={planInput}
              type="file"
              accept={PICTURE_TYPES.join(',')}
              aria-label={t('Upload floor plan')}
              tabIndex={-1}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const why = pictureProblem(file);
                setProblem(why);
                if (!why) onPlan({ kind: 'new', file, preview: preview(file) });
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => planInput.current?.click()} className="!min-h-10 rounded-lg border border-line px-3 text-sm font-semibold text-ink hover:bg-ground touch-wide:!min-h-11">
                {planUrl ? t('Replace plan') : t('Add floor plan')}
              </button>
              {planUrl ? (
                <button type="button" onClick={() => onPlan({ kind: 'remove' })} className="!min-h-10 rounded-lg px-3 text-sm font-semibold text-danger hover:bg-danger-soft touch-wide:!min-h-11">
                  {t('Remove plan')}</button>
              ) : null}
            </div>
          </div>
        </div>

        <div>
          <p id={`${id}-photos`} className={`${SECTION_TITLE} mb-1.5`}>
            {t('Photos')} <span className="font-normal text-ink-2">{t('({count} of {max} · the first is the cover)', { count: photos.length, max: MAX_PHOTOS })}</span>
          </p>
          <ul aria-labelledby={`${id}-photos`} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {photos.map((p, i) => (
              <li
                key={p.key}
                draggable
                onDragStart={() => setDragging(i)}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => dragging !== null && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging !== null) onPhotos(movePhoto(photos, dragging, i));
                  setDragging(null);
                }}
                aria-label={i === 0 ? t('Photo {n} (cover)', { n: i + 1 }) : t('Photo {n}', { n: i + 1 })}
                className={`flex flex-col gap-1.5 rounded-xl border p-1.5 ${i === 0 ? 'border-brand' : 'border-line'} ${dragging === i ? 'opacity-50' : ''}`}
              >
                <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-ground">
                  <img src={src(p.url)} alt={p.alt || t('Photo {n} of {room}', { n: i + 1, room: name })} className="h-full w-full object-cover" draggable={false} />
                  {i === 0 ? <span className="absolute start-1.5 top-1.5 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-white">{t('Cover')}</span> : null}
                </div>
                <input aria-label={t('Description of photo {n} (optional)', { n: i + 1 })} dir="auto" value={p.alt} maxLength={200} placeholder={t('Description (optional)')} onChange={(e) => onPhotos(photos.map((x) => (x.key === p.key ? { ...x, alt: e.target.value } : x)))} className={fieldClass(false, 'w-full !py-1 text-xs')} />
                <div className="flex items-center justify-between gap-1">
                  <div className="flex gap-1">
                    <button type="button" aria-label={t('Move photo {n} earlier', { n: i + 1 })} disabled={i === 0} onClick={() => onPhotos(movePhoto(photos, i, i - 1))} className="grid h-8 w-8 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink disabled:opacity-30 touch-wide:h-11 touch-wide:w-11">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M15 6l-6 6 6 6" /></svg>
                    </button>
                    <button type="button" aria-label={t('Move photo {n} later', { n: i + 1 })} disabled={i === photos.length - 1} onClick={() => onPhotos(movePhoto(photos, i, i + 1))} className="grid h-8 w-8 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink disabled:opacity-30 touch-wide:h-11 touch-wide:w-11">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="rtl:rotate-180"><path d="M9 6l6 6-6 6" /></svg>
                    </button>
                  </div>
                  <button type="button" aria-label={t('Remove photo {n}', { n: i + 1 })} onClick={() => onPhotos(photos.filter((x) => x.key !== p.key))} className="grid h-8 w-8 place-items-center rounded-lg text-danger hover:bg-danger-soft touch-wide:h-11 touch-wide:w-11">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" /></svg>
                  </button>
                </div>
              </li>
            ))}
            {photos.length < MAX_PHOTOS ? (
              <li>
                <button
                  type="button"
                  onClick={() => photoInput.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragging === null) setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={onDrop}
                  className={`flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-2 text-center text-xs text-ink-2 transition-colors hover:border-brand/50 hover:text-ink ${dragOver ? 'border-brand bg-brand/5 text-brand' : 'border-line'}`}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
                  <span className="font-semibold">{t('Add photos')}</span>
                  <span>{t('Drag pictures here or click · PNG, JPG or WebP')}</span>
                </button>
              </li>
            ) : null}
          </ul>
          <input
            ref={photoInput}
            type="file"
            multiple
            accept={PICTURE_TYPES.join(',')}
            aria-label={t('Upload photos')}
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>
      {problem ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {problem}
        </p>
      ) : null}
    </>
  );
}

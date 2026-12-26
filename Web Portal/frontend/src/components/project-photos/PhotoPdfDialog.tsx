import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { apiClient } from '../../api/client';
import { projectPhotosApi } from '../../api/project-photos';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { plural, t } from '../../lib/i18n';
import { NeedsInternet } from '../offline/NeedsInternet';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';

/** The PDF's title and whether names are in it; the file is saved on this computer, never sent. */
export function PhotoPdfDialog({ projectId, ids, onClose, onMade, onGone }: {
  projectId: string;
  ids: string[];
  onClose: () => void;
  onMade: () => void;
  /** These ticked pictures are no longer there. */
  onGone: (ids: string[]) => void;
}) {
  const ref = useDialog(onClose);
  const field = useId();
  const [title, setTitle] = useState(() => t('Project photos'));
  const [showNames, setShowNames] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Closing (Cancel, Escape) stops it: no file comes afterwards, and the ticks stay.
  const making = useRef<AbortController | null>(null);
  useEffect(() => () => making.current?.abort(), []);

  async function make(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const mine = new AbortController();
    making.current = mine;
    try {
      const blob = await projectPhotosApi(apiClient).pdf(projectId, { ids, title: title.trim(), showNames }, mine.signal);
      if (mine.signal.aborted) return;
      downloadBlob(fileNameOf(blob) ?? 'photos.pdf', blob);
      onMade();
    } catch (err) {
      if (mine.signal.aborted) return;
      setBusy(false);
      const gone = err instanceof ApiError && err.code === 'PHOTOS_CHANGED' ? (err.details as { ids?: string[] } | undefined)?.ids : undefined;
      if (gone?.length) {
        onGone(gone);
        return setProblem(plural(gone.length, { one: '{count} ticked photo isn’t here any more, so it was unticked. You can make the PDF with the others.', other: '{count} ticked photos aren’t here any more, so they were unticked. You can make the PDF with the others.' }));
      }
      setProblem(err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : t('Couldn’t make the PDF. Please try again.'));
    }
  }

  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${field}-h`} className={`card relative overflow-y-auto p-5 shadow-lift animate-scale-in ${dialogPanel('small')}`}>
          <form onSubmit={(e) => void make(e)}>
            <h2 id={`${field}-h`} className="font-display text-lg font-bold text-ink">{t('PDF for the client')}</h2>
            <p className="mt-1 text-sm text-ink-2">{plural(ids.length, { one: '{count} photo, by day. The file is saved on your device; nothing is sent.', other: '{count} photos, by day. The file is saved on your device; nothing is sent.' })}</p>
            <div className="mt-4 grid gap-1">
              <FieldLabel htmlFor={field}>{t('Title')}</FieldLabel>
              <input id={field} dir="auto" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={fieldClass(false, 'w-full')} />
            </div>
            <label className="mt-3 flex min-h-11 items-start gap-2.5 text-sm text-ink">
              <input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-brand" />
              <span>
                {t('Show task and meeting names')}
                <span className="block text-xs text-ink-2">{t('Also who added each photo, and who made the PDF.')}</span>
              </span>
            </label>
            {problem ? <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={onClose} type="button">{t('Cancel')}</Button>
              <NeedsInternet>
                <Button type="submit" loading={busy} disabled={!ids.length}>{busy ? t('Preparing…') : t('Make the PDF')}</Button>
              </NeedsInternet>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { aiFilesApi } from '../../api/ai-files';
import { downloadBlob } from '../../lib/download';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { minutesFileName } from '../meeting/meeting-actions';
import { aiProblem, untilDone } from './ai-job-poll';
import { currentLang, t } from '../../lib/i18n';

/**
 * AI lane D: "Export minutes (PDF)" for people whose language is Arabic — with a tick "Also include the translation"
 * (Arabic, or English when the minutes are in Arabic), added as the PDF's last part, marked "Translated by AI".
 * Without the tick it is the usual PDF.
 */
export default function MinutesExportDialog({ meeting, version, onClose }: { meeting: { id: string; title: string }; version: 'working' | 'final'; onClose: () => void }) {
  const [withTranslation, setWithTranslation] = useState(true);
  const [busy, setBusy] = useState<null | 'translating' | 'pdf'>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const dialogRef = useDialog(busy ? () => {} : onClose);

  async function exportPdf() {
    const controller = new AbortController();
    stop.current = controller;
    const retry = !!problem;
    setProblem(null);
    try {
      let query = version === 'final' ? '?version=final' : '';
      if (withTranslation) {
        setBusy('translating');
        const done = await untilDone(
          (first) => aiFilesApi(apiClient).translateMinutes(meeting.id, { retry: first && retry }),
          controller.signal,
        );
        query = `${query ? `${query}&` : '?'}translation=${done.target}`;
      }
      setBusy('pdf');
      const blob = await apiClient.getBlob(`/meetings/${meeting.id}/minutes.pdf${query}`);
      downloadBlob(minutesFileName(meeting.title, version), blob);
      onClose();
    } catch (err) {
      if (controller.signal.aborted) return;
      setProblem(aiProblem(err, 'Couldn’t export the minutes.'));
      setBusy(null);
    }
  }

  return (
    <ModalPortal>
      <div className={dialogLayer('confirm')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="minutes-export-title" className={`${dialogPanel('confirm')} card relative p-5`}>
          <h2 id="minutes-export-title" className="text-base font-semibold text-ink">
            {t('Export minutes (PDF)')}</h2>
          <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 text-sm text-ink">
            <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none accent-[rgb(var(--c-brand))]" checked={withTranslation} disabled={!!busy} onChange={(e) => setWithTranslation(e.target.checked)} />
            <span>
              <span className="block font-medium">
                {t('Also include the translation')}
                {/* English keeps its Arabic hint (the translation is usually Arabic); Arabic says it once. */}
                {currentLang() === 'en' ? <> · <span lang="ar" dir="rtl">أضف الترجمة أيضًا</span></> : null}
              </span>
              <span className="block text-xs text-ink-2">{t('Arabic, or English if the minutes are in Arabic. Added at the end, marked “Translated by AI”.')}</span>
            </span>
          </label>
          {busy === 'translating' ? (
            <p role="status" className="mt-3 text-sm text-ink-2">
              {t('Translating the minutes… this can take a minute.')}</p>
          ) : null}
          {problem ? (
            <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {problem}
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={!!busy}>
              {t('Cancel')}</Button>
            <Button onClick={() => void exportPdf()} loading={!!busy}>
              {t('Export PDF')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

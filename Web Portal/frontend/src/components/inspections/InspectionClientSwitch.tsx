import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { inspectionsApi } from '../../api/inspections';
import { ClientInspectionBody, notesNameSomeone } from './ClientInspectionBody';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { Toggle } from '../ui/Toggle';
import { ClientEyeIcon } from '../TaskCard';
import { calendarDayText, fillIn, problemText, slot } from './inspection-ui';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { t } from '../../lib/i18n';

/** Before a finished report goes on the client page: exactly what the client will see (and its PDF). */
function PreviewDialog({ inspectionId, busy, error, onConfirm, onClose }: { inspectionId: string; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  const ids = { title: useId(), intro: useId() };
  const dialogRef = useDialog(busy ? () => {} : onClose);
  const q = useQuery({ queryKey: ['inspection', inspectionId, 'client-preview'], queryFn: () => inspectionsApi(apiClient).clientPreview(inspectionId), staleTime: 0 });
  // Read again each time it opens: while it is (or a re-read failed), the last copy isn't shown and
  // can't be confirmed — the report may have changed since.
  const p = q.isFetching || q.isError ? undefined : q.data;
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={ids.title}
          aria-describedby={ids.intro}
          className={`keyboard-flow-cramped card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden`}
        >
          <div className="border-b border-line px-5 pb-3 pt-4">
            <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">
              {t('Show this report to the client?')}</h2>
            <p id={ids.intro} className="mt-1 text-sm leading-relaxed text-ink-2">
              {t('This is exactly what the client will see on their page, and in the PDF they can download: the results, the notes and the signatures with the signers’ names. No other staff names, tasks or internal notes.')}</p>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            {q.isFetching ? <p className="text-sm text-ink-2">{t('Loading…')}</p> : null}
            {q.isError ? <p role="alert" className="text-sm text-danger">{problemText(q.error, t('Couldn’t load the report. Close this and try again.'))}</p> : null}
            {p ? (
              <>
                {notesNameSomeone(p.inspection, p.names) ? (
                  <p className="rounded-lg bg-ground px-3 py-2 text-xs leading-relaxed text-ink-2">
                    {fillIn(t('{highlighted}: names of people on the project, in the notes. If the client shouldn’t see them, cancel, reopen the inspection and change the notes.', { highlighted: slot(0) }), [
                      <span key="mark" className="rounded bg-warning-soft px-0.5 font-semibold text-ink">{t('Highlighted')}</span>,
                    ])}
                  </p>
                ) : null}
                <div className="rounded-xl border border-line p-4">
                  <p dir="auto" className="font-display text-base font-semibold text-ink">{p.inspection.title}</p>
                  <p className="mb-3 text-xs text-ink-2">
                    {calendarDayText(p.inspection.date)}
                    {p.inspection.place ? <> · <span dir="auto">{p.inspection.place}</span></> : null}
                  </p>
                  <ClientInspectionBody inspection={p.inspection} names={p.names} />
                </div>
              </>
            ) : null}
            {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t('Cancel')}</Button>
            <Button onClick={onConfirm} loading={busy} disabled={!p}>
              {t('Show to client')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/**
 * "Show to client" on a finished inspection: whoever runs the project may put its report on the
 * project's client page (with a PDF), after a preview of exactly what the client will see. Others
 * see only that it is visible. Reopening it takes it off (the server clears it).
 */
export function InspectionClientSwitch({ inspectionId, clientVisible, canChange, archived = false, onChanged }: { inspectionId: string; clientVisible: boolean; canChange: boolean; /** Its project is archived: a shown report can only be taken off. */ archived?: boolean; onChanged: () => void }) {
  const hint = useId();
  const [previewing, setPreviewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const setM = useMutation({
    mutationFn: (visible: boolean) => inspectionsApi(apiClient).setClientVisible(inspectionId, visible),
    onMutate: () => setProblem(null),
    onSuccess: () => {
      setPreviewing(false);
      onChanged();
    },
    onError: (e) => setProblem(problemText(e, t('Couldn’t change it. Please try again.'))),
  });
  if (!canChange) {
    return clientVisible ? (
      <p className="inline-flex items-center gap-1.5 self-start rounded-md bg-info-soft px-2 py-0.5 text-xs font-semibold text-info">
        <ClientEyeIcon size={12} />
        {t('Visible to client')}</p>
    ) : null;
  }
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-ink">{t('Show to client')}</p>
        <Toggle on={clientVisible} onChange={() => (clientVisible ? setM.mutate(false) : setPreviewing(true))} label={t('Show to client')} describedBy={hint} disabled={setM.isPending || (archived && !clientVisible)} />
      </div>
      <p id={hint} className="mt-1 text-xs leading-relaxed text-ink-2">
        {archived
          ? t('The project is archived: you can take this report off the client page, but it can’t be put back.')
          : clientVisible
            ? t('Shown on the project’s client page, with its PDF. Reopening the inspection takes it off.')
            : t('Puts this report on the project’s client page, with a PDF of it. You see exactly what the client will see first.')}
      </p>
      {problem && !previewing ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{problem}</p> : null}
      {previewing ? <PreviewDialog inspectionId={inspectionId} busy={setM.isPending} error={problem} onConfirm={() => setM.mutate(true)} onClose={() => setPreviewing(false)} /> : null}
    </div>
  );
}

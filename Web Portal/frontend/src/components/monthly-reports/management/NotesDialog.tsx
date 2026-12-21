import { useId, useState } from 'react';
import type { ManagementReportDetail } from '../../../api/monthly-reports';
import { useDialog } from '../../../hooks/useDialog';
import { t } from '../../../lib/i18n';
import { Button } from '../../ui/Button';
import { FieldLabel, fieldClass } from '../../ui/Field';
import { ModalPortal } from '../../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../../ui/dialog-size';
import { ChangedMeanwhile } from './ChangedMeanwhile';

/** The server's limit (management-service.ts NOTE_MAX). */
export const NOTE_MAX = 4000;

/**
 * The administrator's own words on a draft: a management note (section 1) and the decisions asked (section 11).
 * `d`: the report as it was when the window opened. `changed`: the save was refused, as somebody changed it since.
 */
export function NotesDialog({ d, busy, error, changed, onSave, onReload, onClose }: { d: ManagementReportDetail; busy: boolean; error: string | null; changed: boolean; onSave: (note: string, decisions: string) => void; onReload: () => Promise<ManagementReportDetail | null>; onClose: () => void }) {
  const ids = { title: useId(), note: useId(), noteHelp: useId(), dec: useId(), decHelp: useId() };
  const ref = useDialog(busy ? () => {} : onClose);
  const [note, setNote] = useState(d.note ?? '');
  const [decisions, setDecisions] = useState(d.decisions ?? '');
  const reload = async () => {
    const newest = await onReload();
    if (!newest) return;
    setNote(newest.note ?? '');
    setDecisions(newest.decisions ?? '');
    // The button that was pressed goes: the text it brought is next.
    document.getElementById(ids.note)?.focus();
  };
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={ids.title} data-notes-dialog className={`card relative ${dialogPanel('form')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">{t('Management note and decisions')}</h2>
          <form
            className="mt-3 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!changed) onSave(note, decisions);
            }}
          >
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={ids.note}>{t('Management note')}</FieldLabel>
              <span id={ids.noteHelp} className="text-xs text-ink-2">{t('Shown first in the Executive summary.')}</span>
              <textarea id={ids.note} aria-describedby={ids.noteHelp} dir="auto" rows={5} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass(false, 'w-full')} />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={ids.dec}>{t('Decisions asked from management')}</FieldLabel>
              <span id={ids.decHelp} className="text-xs text-ink-2">{t('Shown in section 11, above what the reports ask.')}</span>
              <textarea id={ids.dec} aria-describedby={ids.decHelp} dir="auto" rows={5} maxLength={NOTE_MAX} value={decisions} onChange={(e) => setDecisions(e.target.value)} className={fieldClass(false, 'w-full')} />
            </div>
            {changed ? <ChangedMeanwhile onLoad={reload} /> : error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={onClose} disabled={busy} shortcut="cancel">{t('Cancel')}</Button>
              {changed ? null : <Button type="submit" loading={busy}>{t('Save note')}</Button>}
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

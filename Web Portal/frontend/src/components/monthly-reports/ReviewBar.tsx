import { useId, useState, type FormEvent } from 'react';
import type { MonthlyReportDetail } from '../../api/monthly-reports';
import { useDialog } from '../../hooks/useDialog';
import { t } from '../../lib/i18n';
import { approveState } from '../../lib/monthly-report-page';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';

export type ReviewAction = 'submit' | 'recall' | 'startReview' | 'return' | 'approve' | 'reopen';

/** The reason a report is returned or reopened (3–2000 characters, as the server). */
export const REASON = { min: 3, max: 2000 } as const;

/** `stale`: the report changed since it was opened — the dialog stays, with the reason as typed, and offers Reload. */
function ReasonDialog({ title, intro, confirm, busy, problem, stale, onSend, onClose }: { title: string; intro: string; confirm: string; busy: boolean; problem: string | null; stale?: { onReload: () => void } | null; onSend: (reason: string) => void; onClose: () => void }) {
  const ids = { title: useId(), reason: useId(), help: useId() };
  const ref = useDialog(busy ? () => {} : onClose);
  const [reason, setReason] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < REASON.min) return setTooShort(true);
    setTooShort(false);
    onSend(text);
  };
  const error = tooShort ? t('Give a reason of {min} to {max} characters.', { min: REASON.min, max: REASON.max }) : problem;
  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={ids.title} className={`card relative ${dialogPanel('small')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">{title}</h2>
          <form onSubmit={submit} noValidate className="mt-3 flex flex-col gap-3">
            <p id={ids.help} className="text-sm text-ink-2">{intro}</p>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.reason} required>{t('Reason')}</FieldLabel>
              <textarea id={ids.reason} value={reason} onChange={(e) => setReason(e.target.value)} rows={4} maxLength={REASON.max} dir="auto" aria-describedby={ids.help} aria-invalid={!!error || undefined} className={fieldClass(!!error, 'w-full')} />
            </div>
            {stale && !tooShort ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink" data-dialog-stale>
                <p className="min-w-0 flex-1">{t('This report changed since you opened it. Reload to read the latest copy before you approve or return it.')}</p>
                <Button size="sm" variant="secondary" type="button" onClick={stale.onReload} disabled={busy}>{t('Reload')}</Button>
              </div>
            ) : error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" type="button" onClick={onClose} disabled={busy} shortcut="cancel">{t('Cancel')}</Button>
              <Button type="submit" loading={busy}>{confirm}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

/**
 * The report's buttons (design "Statuses"): Submit and Recall for its writers; Start review, Return and Approve for its
 * reviewers; Reopen for an administrator. The server's `can` decides which appear. Approve says why it can't be pressed
 * — before day 2 of the next month, or because this person submitted it (someone else must approve it).
 */
export function ReviewBar({ detail, busy, problem, onAction, onProblemSeen, stale = false, onReload }: { detail: MonthlyReportDetail; busy: ReviewAction | null; problem: string | null; onAction: (action: ReviewAction, reason?: string) => Promise<boolean>; onProblemSeen: () => void; stale?: boolean; onReload?: () => void }) {
  const { can } = detail;
  const [asking, setAsking] = useState<'return' | 'reopen' | null>(null);
  const approve = approveState(detail);
  const reasonId = useId();
  const any = can.submit || can.recall || can.startReview || can.return || approve.show || can.reopen;
  if (!any) return null;
  const close = () => {
    setAsking(null);
    onProblemSeen();
  };
  const ask = async (action: 'return' | 'reopen', reason: string) => {
    if (await onAction(action, reason)) setAsking(null);
  };
  return (
    <div className="flex flex-col gap-2" data-review-bar>
      <div className="flex flex-wrap items-center gap-2">
        {can.submit ? <Button onClick={() => void onAction('submit')} loading={busy === 'submit'} disabled={!!busy}>{t('Submit')}</Button> : null}
        {can.recall ? <Button variant="secondary" onClick={() => void onAction('recall')} loading={busy === 'recall'} disabled={!!busy}>{t('Recall')}</Button> : null}
        {can.startReview ? <Button variant="secondary" onClick={() => void onAction('startReview')} loading={busy === 'startReview'} disabled={!!busy}>{t('Start review')}</Button> : null}
        {approve.show ? (
          <Button
            onClick={() => void onAction('approve')}
            loading={busy === 'approve'}
            disabled={!!busy || !approve.enabled}
            aria-describedby={!approve.enabled ? reasonId : undefined}
          >
            {t('Approve')}
          </Button>
        ) : null}
        {can.return ? <Button variant="secondary" onClick={() => { onProblemSeen(); setAsking('return'); }} disabled={!!busy}>{t('Return for changes')}</Button> : null}
        {can.reopen ? <Button variant="secondary" onClick={() => { onProblemSeen(); setAsking('reopen'); }} disabled={!!busy}>{t('Reopen')}</Button> : null}
      </div>
      {approve.show && !approve.enabled ? (
        <p id={reasonId} className="text-sm text-ink-2" data-approve-reason>{approve.reason}</p>
      ) : null}
      {problem && !asking ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      {asking === 'return' ? (
        <ReasonDialog
          title={t('Return for changes?')}
          intro={t('The writers get it back with your reason, fix it and submit it again. Comments you left on fields stay with it.')}
          confirm={t('Return')}
          busy={busy === 'return'}
          problem={problem}
          stale={stale && onReload ? { onReload } : null}
          onSend={(r) => void ask('return', r)}
          onClose={close}
        />
      ) : null}
      {asking === 'reopen' ? (
        <ReasonDialog
          title={t('Reopen this approved report?')}
          intro={t('It goes back to its writers as Returned, with your reason. The consolidated report then shows a revised version once it is approved again.')}
          confirm={t('Reopen')}
          busy={busy === 'reopen'}
          problem={problem}
          onSend={(r) => void ask('reopen', r)}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

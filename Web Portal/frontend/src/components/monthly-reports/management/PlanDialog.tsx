import { useId, type ReactNode } from 'react';
import type { DistributionPlan } from '../../../api/monthly-reports';
import { useDialog } from '../../../hooks/useDialog';
import { t } from '../../../lib/i18n';
import { Button } from '../../ui/Button';
import { ModalPortal } from '../../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../../ui/dialog-size';
import { PlanList } from './PlanList';

/**
 * The distribution preview: which report, when it goes, and everyone it goes to, as worked out by the code that sends
 * it. Opened by Send to management and when automatic sending is switched on; nothing happens before the confirm.
 */
export function PlanDialog({ title, facts, note, blocked = false, plan, loading, problem, confirmLabel, busy, onConfirm, onClose, onRetry }: { title: string; facts: Array<[string, ReactNode]>; /** Something to know before confirming (it went already). */ note?: ReactNode; /** It can't be confirmed now (the note says why). */ blocked?: boolean; plan: DistributionPlan | undefined; loading: boolean; problem: string | null; confirmLabel: string; busy: boolean; onConfirm: () => void; onClose: () => void; onRetry?: () => void }) {
  const id = useId();
  const ref = useDialog(busy ? () => {} : onClose);
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} data-plan-dialog className={`card relative ${dialogPanel('form')} flex animate-scale-in flex-col overflow-hidden p-0`}>
          <header className="border-b border-line px-5 py-4">
            <h2 id={id} className="font-display text-lg font-semibold text-ink">{title}</h2>
            {facts.length ? (
              <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {facts.map(([k, v]) => (
                  <div key={k} className="flex flex-wrap gap-x-2">
                    <dt className="text-ink-2">{k}</dt>
                    <dd className="font-medium text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {note ? <p role="note" className="mt-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-ink" data-plan-note>{note}</p> : null}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40" tabIndex={0} role="region" aria-label={t('Who receives it')} aria-busy={loading}>
            {plan ? <PlanList plan={plan} /> : loading ? <div className="skeleton h-40 rounded-xl" aria-hidden="true" /> : null}
          </div>
          <footer className="border-t border-line px-5 py-3">
            {problem ? (
              <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                <span className="min-w-0 flex-1">{problem}</span>
                {onRetry && !plan ? <Button size="sm" variant="secondary" onClick={onRetry}>{t('Try again')}</Button> : null}
              </div>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={onClose} disabled={busy} shortcut="cancel">{t('Cancel')}</Button>
              <Button onClick={onConfirm} loading={busy} disabled={!plan || loading || blocked || !plan.people.length}>{confirmLabel}</Button>
            </div>
          </footer>
        </div>
      </div>
    </ModalPortal>
  );
}

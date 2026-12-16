import { useId, useState } from 'react';
import type { ApiTask } from '../../api/tasks';
import { Toggle } from '../ui/Toggle';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ApprovalChip } from './ApprovalChip';
import { SendBackDialog } from './SendBackDialog';
import { APPROVAL_HINT, APPROVAL_LOCKED, isWaitingForApproval, waitingForText } from '../../lib/approvals';
import { relativeTime } from '../../lib/relative-time';
import { NeedsInternet } from '../offline/NeedsInternet';
import { NEEDS_INTERNET, useNeedsInternet } from '../../lib/offline/online-only';
import { t } from '../../lib/i18n';
import { tParts } from '../i18n/fill';

export interface TaskApprovalProps {
  task: ApiTask;
  /** Tick or untick "Needs approval"; rejects with the reason to show. Left out: shown, not changeable. */
  onSetNeedsApproval?: (on: boolean) => Promise<void>;
  /** Approve the waiting task (it is done then); rejects with the reason to show. */
  onApprove?: () => Promise<void>;
  /** Send it back with a reason (it is in progress again); rejects with the reason to show. */
  onSendBack?: (reason: string) => Promise<void>;
}

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * The task panel's "Approval" section: the "Needs approval" tick, and — while the task waits — the
 * badge, who finished it, and Approve / Send back for the people who run its project (everyone else
 * reads whose approval it waits for). Anyone who can edit the task may turn it on; only the people who
 * run the project (and admins) may turn it off (owner, 30 Oct) — for anyone else it stays on, saying
 * why. Turning it off while it waits asks first: the task is then marked done.
 */
export function TaskApproval({ task, onSetNeedsApproval, onApprove, onSendBack }: TaskApprovalProps) {
  const id = useId();
  const waiting = isWaitingForApproval(task);
  const info = task.approval;
  const canApprove = Boolean(info?.canApprove);
  const needs = Boolean(task.needsApproval);
  const [busy, setBusy] = useState<'tick' | 'approve' | 'send' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  // On, for someone who doesn't run the project: it stays on (the server refuses to turn it off).
  const lockedOn = needs && !canApprove;
  // Offline app (Task 15): the tick is saved on the server only.
  const offline = useNeedsInternet();

  /** Runs an action; false when it failed (the reason is shown). */
  async function run(kind: 'tick' | 'approve', action: () => Promise<void>, fallback: string): Promise<boolean> {
    setBusy(kind);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(messageOf(e, fallback));
      return false;
    } finally {
      setBusy(null);
    }
  }
  const setTick = async (on: boolean) => (onSetNeedsApproval ? run('tick', () => onSetNeedsApproval(on), t('Couldn’t change it. Please try again.')) : false);

  return (
    <section aria-labelledby={`${id}-heading`} data-testid="task-approval" className="min-w-0">
      <h3 id={`${id}-heading`} className="eyebrow mb-2">
        {t('Approval')}</h3>

      {waiting ? (
        <div className="mb-3 rounded-xl border border-warning/30 bg-warning-soft/50 p-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ApprovalChip size="sm" />
            {info?.requestedBy ? (
              <span className="text-xs text-ink-2">
                {tParts(t('Finished by {name}'), { name: <bdi dir="auto" className="font-medium text-ink">{info.requestedBy.name}</bdi> })}
                {task.approvalRequestedAt ? ` · ${relativeTime(task.approvalRequestedAt)}` : ''}
              </span>
            ) : null}
          </div>
          {canApprove && (onApprove || onSendBack) ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {/* Offline app (Task 15): approving and sending back need the server. */}
              {onApprove ? (
                <NeedsInternet>
                <Button size="sm" loading={busy === 'approve'} disabled={busy !== null} onClick={() => void run('approve', onApprove, t('Couldn’t approve it. Please try again.'))} className="touch-wide:!min-h-11">
                  {t('Approve')}</Button>
                </NeedsInternet>
              ) : null}
              {onSendBack ? (
                <NeedsInternet>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy !== null}
                  onClick={() => {
                    setSendError(null);
                    setSending(true);
                  }}
                  className="touch-wide:!min-h-11"
                >
                  {t('Send back')}</Button>
                </NeedsInternet>
              ) : null}
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink">{waitingForText(info?.approverName ?? null)}</p>
          )}
        </div>
      ) : task.completedAt && info?.approvedBy ? (
        <p className="mb-3 text-xs text-ink-2">
          {tParts(t('Approved by {name}'), { name: <bdi dir="auto" className="font-medium text-ink">{info.approvedBy.name}</bdi> })}
          {task.approvedAt ? ` · ${relativeTime(task.approvedAt)}` : ''}
        </p>
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="block text-sm font-medium text-ink">{t('Needs approval')}</span>
          <p id={`${id}-hint`} className="text-xs text-ink-2">
            {t(APPROVAL_HINT)}
          </p>
          {lockedOn && onSetNeedsApproval ? (
            <p id={`${id}-locked`} className="mt-0.5 text-xs text-ink-2">
              {t(APPROVAL_LOCKED)}
            </p>
          ) : null}
          {offline && onSetNeedsApproval ? (
            <p id={`${id}-offline`} data-needs-internet className="mt-0.5 text-xs text-ink-2">
              {t(NEEDS_INTERNET)}
            </p>
          ) : null}
        </div>
        <Toggle
          on={needs}
          label={t('Needs approval')}
          describedBy={`${id}-hint${lockedOn && onSetNeedsApproval ? ` ${id}-locked` : ''}${offline && onSetNeedsApproval ? ` ${id}-offline` : ''}`}
          disabled={!onSetNeedsApproval || lockedOn || busy !== null || offline}
          onChange={() => {
            if (needs && waiting) setConfirmOff(true);
            else void setTick(!needs);
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {sending && onSendBack ? (
        <SendBackDialog
          taskKey={task.key}
          taskTitle={task.title}
          busy={busy === 'send'}
          error={sendError}
          onClose={() => setSending(false)}
          onSend={(reason) => {
            setBusy('send');
            setSendError(null);
            onSendBack(reason)
              .then(() => setSending(false))
              .catch((e: unknown) => setSendError(messageOf(e, t('Couldn’t send it back. Please try again.'))))
              .finally(() => setBusy(null));
          }}
        />
      ) : null}
      {confirmOff ? (
        <ConfirmDialog
          title={t('Turn off approval?')}
          confirmLabel={t('Turn off and mark done')}
          keepLabel={t('Keep waiting')}
          tone="primary"
          busy={busy === 'tick'}
          error={error}
          onClose={() => setConfirmOff(false)}
          onConfirm={() => {
            void (async () => {
              // Closed once it is done; a failure keeps the question open, saying why.
              if (await setTick(false)) setConfirmOff(false);
            })();
          }}
        >
          {t('It is waiting for approval. Turning approval off marks it done now.')}</ConfirmDialog>
      ) : null}
    </section>
  );
}

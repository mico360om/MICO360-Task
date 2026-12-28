import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RemindTarget } from '../../../api/training';
import { plural, t } from '../../../lib/i18n';
import { fieldClass } from '../../ui/Field';
import { LoadError } from '../../ui/LoadError';
import { FormRow, ManageDialog } from './ManageDialog';
import { Notice, problemText } from './manage-ui';
import { REPORTS_KEY, tc } from './manage-queries';
import { SKIP_REASON } from './tracking-words';

const NOTE_MAX = 300;

/**
 * Send a course reminder (28 Dec 2026): who gets it and who is left out, an optional line, then the result as the
 * server works through them. Closing while it sends is fine: the sending goes on.
 */
export function RemindDialog({ target, onClose }: { target: RemindTarget; onClose: (sent: boolean) => void }) {
  const noteId = useId();
  const hintId = useId();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const preview = useQuery({ queryKey: [...REPORTS_KEY, 'remind-preview', target], queryFn: () => tc().remindPreview(target), gcTime: 0, staleTime: 0 });
  const send = useMutation({ mutationFn: () => tc().remind(target, note.trim()) });
  const batchId = send.data?.batchId;
  const progress = useQuery({
    queryKey: [...REPORTS_KEY, 'remind-progress', batchId],
    queryFn: () => tc().remindProgress(batchId!),
    enabled: !!batchId && !send.data?.done,
    refetchInterval: (x) => (x.state.data?.done ? false : 1500),
  });
  const p = progress.data ?? send.data;
  const done = !!p?.done;
  // The list behind shows "Last reminded" as soon as the sending is over (and when the window closes before that).
  useEffect(() => {
    if (!done) return;
    void qc.invalidateQueries({ queryKey: [...REPORTS_KEY, 'tracking'] });
    void qc.invalidateQueries({ queryKey: [...REPORTS_KEY, 'tracking-person'] });
  }, [done, qc]);
  const v = preview.data;
  const nobody = !!v && v.people === 0;
  const close = () => {
    if (batchId) void qc.invalidateQueries({ queryKey: [...REPORTS_KEY, 'tracking'] });
    onClose(!!batchId);
  };
  const handled = p ? p.sent + p.skipped + p.failed : 0;
  return (
    <ManageDialog
      title={t('Send a course reminder')}
      onClose={close}
      onSubmit={p ? undefined : () => send.mutate()}
      submitLabel={v ? plural(v.people, { one: 'Send to {count} person', other: 'Send to {count} people' }) : t('Send')}
      submitDisabled={!v || nobody}
      busy={send.isPending}
    >
      {p ? (
        <>
          <div role="status" className="flex flex-col gap-2">
            {done ? (
              <p className="font-semibold text-ink">{plural(p.sent, { one: 'Reminder sent to {count} person.', other: 'Reminder sent to {count} people.' })}</p>
            ) : (
              <p className="font-semibold text-ink">{t('Sending: {done} of {total}. You can close this window; the sending goes on.', { done: handled, total: p.people })}</p>
            )}
            {p.skipped ? <p className="text-sm text-ink-2">{plural(p.skipped, { one: '{count} person was left out: they finished, or were reminded, in the meantime.', other: '{count} people were left out: they finished, or were reminded, in the meantime.' })}</p> : null}
          </div>
          {p.failed ? <Notice>{plural(p.failed, { one: '{count} person couldn’t be reminded: {names}', other: '{count} people couldn’t be reminded: {names}' }, { names: p.failedNames.join(', ') })}</Notice> : null}
          {p.emailFailed ? <Notice>{plural(p.emailFailed, { one: '{count} person was reminded in the app, but the email didn’t go.', other: '{count} people were reminded in the app, but the email didn’t go.' })}</Notice> : null}
          {progress.isError ? <Notice tone="info">{t('The result can’t be shown right now. The sending goes on; look at “Last reminded” in the list.')}</Notice> : null}
        </>
      ) : preview.isError ? (
        <LoadError what={t('who gets the reminder')} onRetry={() => void preview.refetch()} />
      ) : !v ? (
        <div className="skeleton h-32 rounded-xl" role="status" aria-label={t('Checking who gets the reminder')} />
      ) : (
        <>
          {nobody ? (
            <Notice tone="info">{t('Nobody here can be reminded now.')}</Notice>
          ) : (
            <p className="text-sm text-ink">
              {plural(v.people, { one: '{count} person gets one message with the courses they haven’t finished.', other: '{count} people each get one message with the courses they haven’t finished.' })}{' '}
              {v.emailOn ? t('It goes to their notifications and by email, straight away.') : t('It goes to their notifications. Email isn’t set up on this site, so no email is sent.')}
            </p>
          )}
          {v.skipped.length ? (
            <div className="rounded-lg bg-ground px-3 py-2 text-sm">
              <p className="font-medium text-ink">{t('Left out')}</p>
              <ul className="mt-1 list-disc ps-5 text-ink-2">
                {v.skipped.map((s) => <li key={s.reason}>{t('{count}: {reason}', { count: s.count.toLocaleString('en-US'), reason: SKIP_REASON[s.reason] })}</li>)}
              </ul>
            </div>
          ) : null}
          {nobody ? null : (
            <FormRow label={t('Your message')} htmlFor={noteId} optional hintId={hintId} hint={t('{left} characters left', { left: NOTE_MAX - note.length })}>
              <textarea id={noteId} rows={3} maxLength={NOTE_MAX} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} aria-describedby={hintId} className={fieldClass(false, 'w-full')} />
            </FormRow>
          )}
          {send.isError ? <Notice>{t('Couldn’t send the reminder. {problem}', { problem: problemText(send.error) })}</Notice> : null}
        </>
      )}
    </ManageDialog>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { meetingsApi, type Meeting, type Recipient, type SendReport } from '../../api/meetings';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { meetingFailure } from './meeting-actions';
import { formatMeetingDay } from '../../lib/meetingFormat';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { msg, plural, t } from '../../lib/i18n';

const KIND: Record<Recipient['kind'], string> = { organizer: msg('Organizer'), member: msg('Team'), guest: msg('Guest') };

/**
 * 1.23.7: why someone was left out on purpose (a client's minutes notifications are off) — the
 * server's reason without its own leading "not sent — ".
 */
export function notSentReason(error?: string): string {
  return (error ?? '').replace(/^\s*not sent\s*[—–-]?\s*/i, '').trim();
}

/** The send's outcome, person by person. */
export function SendResults({ report, what }: { report: SendReport; what: string }) {
  const total = report.recipients?.length ?? report.sent + (report.failed ?? 0);
  // 1.23.7: someone left out on purpose (their minutes are off) is "not sent", never a failure.
  const held = report.recipients?.filter((r) => r.notSent).length ?? 0;
  const failed = held ? report.recipients!.filter((r) => !r.ok && !r.notSent).length : (report.failed ?? 0);
  const tone = failed ? 'bg-warning-soft text-warning' : held && !report.sent ? 'bg-ground text-ink-2' : 'bg-success-soft text-success';
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${tone}`}>
        {t('{what} sent to {sent} of {total}.', { what, sent: report.sent, total })}
        {failed ? ` ${plural(failed, { one: '{count} couldn’t be delivered.', other: '{count} couldn’t be delivered.' })}` : ''}
        {held ? ` ${plural(held, { one: '{count} not sent (notifications off).', other: '{count} not sent (notifications off).' })}` : ''}
      </p>
      {report.recipients?.length ? (
        // A scrolling list: focusable, so the keyboard can scroll it too.
        <ul tabIndex={0} aria-label={t('Results, person by person')} className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
          {report.recipients.map((r) => {
            const why = r.notSent ? notSentReason(r.error) : '';
            return (
              <li key={r.email} className="flex items-start gap-2 px-3 py-2">
                <span aria-hidden="true" className={r.ok ? 'text-success' : r.notSent ? 'text-ink-3' : 'text-danger'}>{r.ok ? '✓' : r.notSent ? '–' : '✕'}</span>
                <span className="min-w-0 flex-1">
                  <bdi title={r.name} className="block truncate font-medium text-ink">{r.name}</bdi>
                  {/* A typed address is its own name: shown once. */}
                  {r.name !== r.email ? <span title={r.email} className="block truncate text-xs text-ink-3">{r.email}</span> : null}
                  {r.ok ? (
                    <span className="sr-only">{t('delivered')}</span>
                  ) : r.notSent ? (
                    <span className="block text-xs text-ink-2">{why ? t('Not sent — {reason}', { reason: why }) : t('Not sent')}</span>
                  ) : (
                    <span className="block text-xs text-danger">{r.error ?? t('Not delivered.')}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* One line per reason: no email address, or (the minutes) someone who can't get them yet. */}
      {[...new Set((report.skipped ?? []).map((s) => s.reason))].map((reason) => (
        <p key={reason} className="text-xs text-ink-2">
          {reason === 'no email address' ? t('Skipped (no email address):') : t('Not sent ({reason}):', { reason })}{' '}
          {report.skipped!.filter((s) => s.reason === reason).map((s, i) => (
            <span key={`${s.name}-${i}`}>{i ? t(', ') : ''}<bdi>{s.name}</bdi></span>
          ))}
        </p>
      ))}
    </div>
  );
}

/**
 * Check the meeting and its recipients, then send calendar invitations. Once invitations went
 * out, the default is to invite only the people added since — sending everyone an updated
 * invitation is an explicit choice. A draft is scheduled as it is sent.
 */
export function InviteDialog({ meeting, onClose }: { meeting: Meeting; onClose: () => void }) {
  const qc = useQueryClient();
  const dialogRef = useDialog(onClose);
  const draft = meeting.status === 'DRAFT';
  const previewQ = useQuery({
    queryKey: ['meeting', meeting.id, 'invite-preview'],
    queryFn: () => meetingsApi(apiClient).previewInvites(meeting.id),
    staleTime: 0,
    gcTime: 0,
  });
  const preview = previewQ.data;
  const sentBefore = preview?.invitesSentAt ?? meeting.invitesSentAt;
  const fresh = preview?.recipients.filter((r) => !r.alreadyInvited) ?? [];
  const [mode, setMode] = useState<'new' | 'all' | null>(null);
  const effective = mode ?? (sentBefore && fresh.length > 0 ? 'new' : 'all');
  const targets = preview ? (sentBefore && effective === 'new' ? fresh : preview.recipients) : [];
  const blocked = preview?.problems.some((p) => p.level === 'error') ?? true;
  const [error, setError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async () => {
      if (draft) await meetingsApi(apiClient).update(meeting.id, { status: 'SCHEDULED' });
      const api = meetingsApi(apiClient);
      return sentBefore ? api.sendInvites(meeting.id, effective === 'new' ? { onlyNew: true } : { resend: true }) : api.sendInvites(meeting.id);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['meeting', meeting.id] });
      void qc.invalidateQueries({ queryKey: ['meetings'] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'INVITES_ALREADY_SENT') {
        setError(t('Invitations were just sent from somewhere else. Check who has one, then choose again.'));
        void previewQ.refetch();
        return;
      }
      setError(meetingFailure(err, t('Couldn’t send the invitations.')));
      void qc.invalidateQueries({ queryKey: ['meeting', meeting.id] });
    },
  });

  const sendLabel = draft
    ? plural(targets.length, { one: 'Schedule and send to {count} person', other: 'Schedule and send to {count} people' })
    : plural(targets.length, { one: 'Send to {count} person', other: 'Send to {count} people' });

  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={send.isPending ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="invite-title" className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden`}>
          <div className="border-b border-line px-5 py-4">
            <h2 id="invite-title" className="font-display text-lg font-semibold text-ink">{t('Send invitations')}</h2>
            <p className="mt-0.5 text-sm text-ink-2">
              {(() => {
                const [before, after] = t('A calendar invitation (.ics) for {title}.', { title: '\u0000' }).split('\u0000');
                return (
                  <>
                    {before}
                    <bdi className="font-medium text-ink">{meeting.title}</bdi>
                    {after}
                  </>
                );
              })()}
              {draft ? ` ${t('Sending also moves this draft to Scheduled.')}` : ''}
            </p>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            {send.isSuccess ? (
              <SendResults report={send.data} what={t('Invitation')} />
            ) : previewQ.isLoading ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-10 w-full" />
                <div className="skeleton h-10 w-full" />
              </div>
            ) : previewQ.isError || !preview ? (
              <p role="alert" className="text-sm text-danger">
                {meetingFailure(previewQ.error, t('Couldn’t check the invitation.'))}{' '}
                <button type="button" onClick={() => void previewQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {preview.problems.length ? (
                  <ul className="flex flex-col gap-1.5">
                    {preview.problems.map((p) => (
                      <li key={p.message} role={p.level === 'error' ? 'alert' : undefined} className={`rounded-lg px-3 py-2 text-sm ${p.level === 'error' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}>
                        {p.level === 'error' ? t('Fix first: {problem}', { problem: p.message }) : t('Check: {problem}', { problem: p.message })}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{t('Everything needed for the invitation is in place.')}</p>
                )}

                {sentBefore ? (
                  <fieldset className="flex flex-col gap-1.5">
                    <legend className="mb-1 text-sm font-medium text-ink">
                      {t('Invitations already went out on {day}. Send to:', { day: formatMeetingDay(sentBefore) })}
                    </legend>
                    <label className="flex min-h-9 items-center gap-2 text-sm text-ink">
                      <input type="radio" name="invite-mode" checked={effective === 'new'} disabled={fresh.length === 0} onChange={() => setMode('new')} className="h-4 w-4 accent-[color:rgb(var(--c-brand))]" />
                      {t('Only people not invited yet ({count})', { count: fresh.length })}
                    </label>
                    <label className="flex min-h-9 items-center gap-2 text-sm text-ink">
                      <input type="radio" name="invite-mode" checked={effective === 'all'} onChange={() => setMode('all')} className="h-4 w-4 accent-[color:rgb(var(--c-brand))]" />
                      {t('Everyone again ({count}) — an updated invitation', { count: preview.recipients.length })}
                    </label>
                  </fieldset>
                ) : null}

                <div>
                  <h3 id={`${meeting.id}-recipients`} className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">{t('Recipients ({count})', { count: targets.length })}</h3>
                  {/* A scrolling list: focusable, so the keyboard can scroll it too. Name and address on lines of their own. */}
                  <ul tabIndex={0} aria-labelledby={`${meeting.id}-recipients`} className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
                    {preview.recipients.map((r) => {
                      const included = targets.includes(r);
                      return (
                        <li key={r.email} className={`flex items-center gap-2 px-3 py-2 ${included ? '' : 'opacity-50'}`}>
                          <span className="min-w-0 flex-1">
                            <bdi title={r.name} className="block truncate font-medium text-ink">{r.name}</bdi>
                            <span title={r.email} className="block truncate text-xs text-ink-3">{r.email}</span>
                          </span>
                          <span className="shrink-0 text-xs text-ink-3">{t(KIND[r.kind])}</span>
                          {r.alreadyInvited ? <span className="shrink-0 rounded bg-ground px-1.5 py-0.5 text-[11px] text-ink-2">{t('Already invited')}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                  {preview.missingEmail.length ? (
                    <p className="mt-2 text-xs text-ink-2">{t('No email address, so no invitation: {names}.', { names: preview.missingEmail.map((m) => m.name).join(t(', ')) })}</p>
                  ) : null}
                </div>
                {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={send.isPending}>{send.isSuccess ? t('Done', undefined, 'button') : t('Cancel')}</Button>
            {send.isSuccess ? null : (
              <Button onClick={() => { setError(null); send.mutate(); }} loading={send.isPending} disabled={!preview || blocked || targets.length === 0}>
                {sendLabel}
              </Button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

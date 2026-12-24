import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { tasksApi, type RemindResult } from '../../api/tasks';
import { ApiError } from '../../lib/api-client';
import { useDialog } from '../../hooks/useDialog';
import { NEEDS_INTERNET, useNeedsInternet } from '../../lib/offline/online-only';
import { firstChannels, noteLength, recipientNote, reachedCount, resultLines, type ResultTone } from '../../lib/task-remind';
import { plural, t } from '../../lib/i18n';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { Avatar } from '../ui/Avatar';
import { fieldClass } from '../ui/Field';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { TaskKey } from '../TaskKey';

export interface SendReminderDialogProps {
  task: { id: string; key: string; title: string };
  onClose: () => void;
  /** Sent: the caller may say so (the dialog then shows each person's result until Done). */
  onSent?: (results: RemindResult[]) => void;
}

const failureText = (e: unknown) => (e instanceof ApiError && e.message ? e.message : t('{reason} Check your connection and try again.', { reason: t('Couldn’t send the reminder.') }));
const toneClass: Record<ResultTone, string> = { ok: 'text-success', warn: 'text-warning', bad: 'text-danger' };
const boxClass = 'h-4 w-4 flex-none accent-[rgb(var(--c-brand))]';

/**
 * Send reminder (owner, 20 Dec 2026): remind the task's assignees now — Email and/or SMS (a channel that isn't set up is
 * shown greyed with why), who (every assignee but me, all ticked), an optional note (300 characters, plain text). After
 * sending, what each person got. Needs a connection: offline Send is disabled, "Needs internet" (never queued).
 */
export default function SendReminderDialog({ task, onClose, onSent }: SendReminderDialogProps) {
  const uid = useId();
  const titleId = `${uid}-title`;
  const subtitleId = `${uid}-subtitle`;
  const noteId = `${uid}-note`;
  const noteCountId = `${uid}-note-count`;
  const queryClient = useQueryClient();
  const offline = useNeedsInternet();
  const busyRef = useRef(false);
  const dialogRef = useDialog(() => {
    if (!busyRef.current) onClose();
  });

  const optionsQ = useQuery({ queryKey: ['task-remind', task.id], queryFn: () => tasksApi(apiClient).remindOptions(task.id), staleTime: 0, enabled: !offline });
  const options = optionsQ.data;
  const [channels, setChannels] = useState<{ email: boolean; sms: boolean } | null>(null);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<RemindResult[] | null>(null);
  // A channel counts only while it is available: one ticked before it went off (the choices are read again) is not sent.
  const picked0 = channels ?? (options ? firstChannels(options) : { email: false, sms: false });
  const chosen = { email: picked0.email && !!options?.channels.email.available, sms: picked0.sms && !!options?.channels.sms.available };

  const sendM = useMutation({
    mutationFn: () =>
      tasksApi(apiClient).remind(task.id, {
        channels: (['email', 'sms'] as const).filter((c) => chosen[c]),
        userIds: (options?.recipients ?? []).filter((p) => !unticked.has(p.id)).map((p) => p.id),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: (r) => {
      setResults(r);
      onSent?.(r);
      void queryClient.invalidateQueries({ queryKey: ['task-activity', task.id] });
    },
    onError: (e) => setError(failureText(e)),
  });
  busyRef.current = sendM.isPending;

  // The results replace the form: keep keyboard focus in the dialog.
  useEffect(() => {
    if (results) dialogRef.current?.querySelector<HTMLButtonElement>('[data-remind-done]')?.focus();
  }, [results, dialogRef]);

  const max = options?.noteMax ?? 300;
  const length = noteLength(note);
  const recipients = options?.recipients ?? [];
  const picked = recipients.filter((p) => !unticked.has(p.id));
  const noChannel = !chosen.email && !chosen.sms;
  const refusal = offline ? t(NEEDS_INTERNET) : options && !options.canSend ? options.reason : null;
  const canSend = Boolean(options?.canSend) && !offline && !noChannel && picked.length > 0 && length <= max && !sendM.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    setError(null);
    sendM.mutate();
  }

  const toggle = (id: string, on: boolean) =>
    setUnticked((s) => {
      const next = new Set(s);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });

  const heading = (
    <div>
      <h2 id={titleId} className="font-display text-xl font-bold text-ink">
        {results ? t('Reminder sent') : t('Send reminder')}
      </h2>
      <p id={subtitleId} className="mt-1 text-sm text-ink-2">
        <span className="me-1.5 inline-block flex-none"><TaskKey value={task.key} /></span>
        <span dir="auto">{task.title}</span>
      </p>
    </div>
  );
  const footerButton = '!min-h-[44px] flex-1 rounded-xl border border-line px-4 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50';

  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={sendM.isPending ? undefined : onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitleId}
          data-send-reminder
          className={`keyboard-flow-cramped card relative flex ${dialogPanel('small')} animate-scale-in flex-col overflow-hidden`}
        >
          {results ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-6">
                {heading}
                <p role="status" className="text-sm text-ink">
                  {plural(reachedCount(results), { one: 'Reminder sent to {count} person.', other: 'Reminder sent to {count} people.' })}
                </p>
                <ul aria-label={t('Results')} data-remind-results className="flex flex-col divide-y divide-line/60 rounded-lg border border-line">
                  {results.map((r) => (
                    <li key={r.userId} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
                      <span dir="auto" className="font-medium text-ink">
                        {r.name}
                      </span>
                      {resultLines(r).map((l) => (
                        <span key={l.channel} data-tone={l.tone} className={`text-xs ${toneClass[l.tone]}`}>
                          {l.text}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-none items-center gap-2 border-t border-line px-6 py-3">
                <Button data-remind-done onClick={onClose} className="!min-h-[44px] flex-1">
                  {t('Done')}
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="keyboard-flow-body flex min-h-0 flex-1 flex-col">
              <div className="keyboard-flow-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
                {heading}
                {error ? (
                  <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                    {error}
                  </p>
                ) : null}
                {refusal ? (
                  <p data-remind-refusal className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                    {refusal}
                  </p>
                ) : null}
                {!offline && optionsQ.isLoading ? (
                  <p role="status" className="text-sm text-ink-2">
                    {t('Loading…')}
                  </p>
                ) : null}
                {!offline && optionsQ.isError ? (
                  <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                    {failureText(optionsQ.error)}
                  </p>
                ) : null}

                {options && options.canSend ? (
                  <>
                    <fieldset className="flex flex-col gap-1.5">
                      <legend className="mb-1 text-sm font-medium text-ink">{t('Send by')}</legend>
                      {(['email', 'sms'] as const).map((c) => {
                        const ch = options.channels[c];
                        return (
                          <label key={c} data-channel={c} className={`flex min-h-[44px] items-start gap-2.5 rounded-md px-1 py-1 text-sm sm:min-h-0 ${ch.available ? 'cursor-pointer text-ink hover:bg-ground' : 'cursor-not-allowed text-ink-3'}`}>
                            <input type="checkbox" checked={ch.available && chosen[c]} disabled={!ch.available} onChange={(e) => setChannels({ ...chosen, [c]: e.target.checked })} className={`${boxClass} mt-0.5`} />
                            <span className="min-w-0">
                              <span className="block">{c === 'email' ? t('Email') : t('SMS')}</span>
                              {ch.reason ? <span className="block text-xs text-ink-3">{ch.reason}</span> : null}
                            </span>
                          </label>
                        );
                      })}
                      {noChannel ? <p className="text-xs font-medium text-danger">{t('Choose Email, SMS or both.')}</p> : null}
                    </fieldset>

                    <fieldset className="flex flex-col gap-1">
                      <legend className="mb-1 text-sm font-medium text-ink">{t('Remind')}</legend>
                      {recipients.map((p) => {
                        const why = recipientNote(p, chosen);
                        return (
                          <label key={p.id} data-recipient={p.id} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-md px-1 py-1 text-sm text-ink hover:bg-ground sm:min-h-0">
                            <input type="checkbox" checked={!unticked.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} className={boxClass} />
                            <Avatar name={p.name} size="sm" src={p.avatarUrl} />
                            <span className="min-w-0">
                              <span dir="auto" className="block truncate">
                                {p.name}
                              </span>
                              {why ? <span className="block text-xs text-ink-3">{why}</span> : null}
                            </span>
                          </label>
                        );
                      })}
                      {picked.length === 0 ? <p className="text-xs font-medium text-danger">{t('Choose who to remind.')}</p> : null}
                    </fieldset>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={noteId} className="text-sm font-medium text-ink">
                        {t('Note (optional)')}
                      </label>
                      <textarea
                        id={noteId}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={3}
                        dir="auto"
                        aria-describedby={noteCountId}
                        aria-invalid={length > max ? 'true' : undefined}
                        placeholder={t('Add a short message…')}
                        className={fieldClass(length > max, 'w-full resize-y')}
                      />
                      <p id={noteCountId} className={`text-end text-xs ${length > max ? 'font-medium text-danger' : 'text-ink-3'}`}>
                        {t('{count} / {max}', { count: length, max })}
                      </p>
                    </div>
                  </>
                ) : null}
              </div>
              <div className="flex flex-none items-center gap-2 border-t border-line px-6 py-3">
                <button type="button" title={t('Cancel (Esc)')} aria-keyshortcuts="Escape" onClick={onClose} disabled={sendM.isPending} className={footerButton}>
                  {t('Cancel')}
                </button>
                <Button type="submit" loading={sendM.isPending} disabled={!canSend} title={offline ? t(NEEDS_INTERNET) : undefined} data-needs-internet={offline ? '' : undefined} className="!min-h-[44px] flex-[2]">
                  {sendM.isPending ? t('Sending…') : t('Send reminder')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}

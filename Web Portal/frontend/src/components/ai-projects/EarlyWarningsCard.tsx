import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiProjectsApi, aiWarningsKey, type EarlyWarning, type WarningAction, type WarningsAnswer } from '../../api/ai-projects';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { HEALTH_CLASS } from '../../lib/colour-classes';
import { Sparkle, errorText, field, smallButton } from './parts';
import { plural, t } from '../../lib/i18n';

/** The next working-looking day (tomorrow) as YYYY-MM-DD in the browser's day — the person can change it. */
function tomorrow(): string {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

type Pending = { warning: EarlyWarning; action: Extract<WarningAction, { kind: 'nudge' | 'meeting' }> };

/**
 * AI for projects · Early warnings: patterns the server spots (tasks that keep slipping, one person's slipping tasks,
 * work gone quiet, no updates for days, someone with too much due) and what could help. Every action asks first.
 * Project managers, company Managers and administrators only.
 */
export default function EarlyWarningsCard({ projectId, onOpenTask, onHandover }: { projectId: string; onOpenTask: (taskId: string) => void; onHandover: (userId: string, taskIds: string[]) => void }) {
  const api = aiProjectsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: aiWarningsKey(projectId), queryFn: () => api.warnings(projectId), staleTime: 60_000 });
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [meeting, setMeeting] = useState({ title: '', date: tomorrow(), time: '10:00', minutes: 30 });

  const data: WarningsAnswer | undefined = q.data;
  const names = (ids: string[]) => ids.map((id) => data?.people[id] ?? t('Someone')).join(t(', '));

  function ask(warning: EarlyWarning, action: Pending['action']) {
    setError(null);
    setDone(null);
    if (action.kind === 'meeting') setMeeting((m) => ({ ...m, title: action.title }));
    setPending({ warning, action });
  }

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.action.kind === 'nudge') {
        const r = await api.nudge(projectId, pending.action.userIds, pending.action.taskIds);
        setDone(r.notified === 1 ? t('Asked for an update.') : plural(r.notified, { one: 'Asked {count} people for an update.', other: 'Asked {count} people for an update.' }));
      } else {
        await api.meeting(projectId, { ...meeting, title: meeting.title.trim() || pending.action.title, attendeeIds: pending.action.attendeeIds });
        setDone(t('Review meeting set. The invitees were told.'));
        void qc.invalidateQueries({ queryKey: ['meetings'] });
      }
      setPending(null);
    } catch (err) {
      setError(errorText(err, t('That didn’t work. Try again.')));
    } finally {
      setBusy(false);
    }
  }

  const label = (a: WarningAction) => (a.kind === 'handover' ? t('Suggest a handover') : a.kind === 'nudge' ? t('Ask for an update') : t('Set a review meeting'));

  return (
    <section aria-labelledby="ai-warnings" data-ai-warnings className="card card-pad sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="ai-warnings" className="eyebrow flex items-center gap-1.5 text-brand"><Sparkle />{t('Early warnings')}</h2>
        <button type="button" className={`${smallButton} ms-auto`} onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? t('Checking…') : t('Check again')}</button>
      </div>
      {done ? <p role="status" className="mb-2 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{done}</p> : null}
      {q.isLoading ? (
        <div role="status" aria-label={t('Looking for warnings')} className="skeleton h-16 rounded-lg" />
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">{errorText(q.error, t('The warnings could not be loaded.'))}</p>
      ) : !data?.warnings.length ? (
        <p className="rounded-lg bg-ground/60 px-3 py-3 text-sm text-ink-2">{t('Nothing to warn about: no slipping, quiet or overloaded work right now.')}</p>
      ) : (
        <ul className="space-y-3">
          {data.warnings.map((w) => (
            <li key={w.id} data-warning={w.code} className="rounded-lg border border-line p-3">
              <div className="flex items-start gap-2">
                <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${HEALTH_CLASS[w.level === 'RED' ? 'LATE' : 'AT_RISK'].dot}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink"><span className="sr-only">{w.level === 'RED' ? t('Serious: ') : t('Watch: ')}</span><bdi>{w.title}</bdi></p>
                  <p className="text-sm text-ink-2" dir="auto">{w.detail}</p>
                  {w.taskIds.length ? (
                    <p className="mt-1 flex flex-wrap gap-1.5 text-xs">
                      {w.taskIds.slice(0, 6).map((id) => (
                        <button key={id} type="button" dir="ltr" className="rounded bg-ground px-1.5 py-0.5 font-medium text-brand hover:underline" onClick={() => onOpenTask(id)} title={data.tasks[id]?.title}>
                          {data.tasks[id]?.key ?? t('Task')}
                        </button>
                      ))}
                      {w.taskIds.length > 6 ? <span className="text-ink-3">{t('+{count} more', { count: w.taskIds.length - 6 })}</span> : null}
                    </p>
                  ) : null}
                  {w.actions.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {w.actions.map((a) => (
                        <button
                          key={a.kind}
                          type="button"
                          className={smallButton}
                          data-warning-action={a.kind}
                          onClick={() => (a.kind === 'handover' ? onHandover(a.userId, a.taskIds) : ask(w, a))}
                        >
                          {label(a)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pending ? (
        <ConfirmDialog
          title={pending.action.kind === 'nudge' ? t('Ask for an update?') : t('Set a review meeting?')}
          confirmLabel={pending.action.kind === 'nudge' ? t('Send the request') : t('Set the meeting')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={busy}
          error={error}
          confirmDisabled={pending.action.kind === 'meeting' && (!meeting.date || !meeting.time)}
          onConfirm={() => void confirm()}
          onClose={() => setPending(null)}
        >
          {pending.action.kind === 'nudge' ? (
            <p>
              {t('{names} will get a notice asking them to update {tasks}.', { names: names(pending.action.userIds), tasks: pending.action.taskIds.map((id) => data?.tasks[id]?.key ?? '').filter(Boolean).join(t(', ')) })}
            </p>
          ) : (
            <div className="space-y-2">
              <p>{t('With {names}. They are invited straight away.', { names: names(pending.action.attendeeIds) })}</p>
              <label className="block text-xs font-medium text-ink-2">
                {t('Title')}
                <input dir="auto" className={`${field} mt-1`} value={meeting.title} onChange={(e) => setMeeting({ ...meeting, title: e.target.value })} />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="block text-xs font-medium text-ink-2">
                  {t('Day')}
                  <input type="date" className={`${field} mt-1`} value={meeting.date} onChange={(e) => setMeeting({ ...meeting, date: e.target.value })} />
                </label>
                <label className="block text-xs font-medium text-ink-2">
                  {t('Time')}
                  <input type="time" className={`${field} mt-1`} value={meeting.time} onChange={(e) => setMeeting({ ...meeting, time: e.target.value })} />
                </label>
                <label className="block text-xs font-medium text-ink-2">
                  {t('Minutes', undefined, 'duration')}
                  <select className={`${field} mt-1`} value={meeting.minutes} onChange={(e) => setMeeting({ ...meeting, minutes: Number(e.target.value) })}>
                    {[15, 30, 45, 60].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </label>
              </div>
            </div>
          )}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

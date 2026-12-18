import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiProjectsApi, aiWorkloadKey, type WorkloadAsk, type WorkloadSuggestion } from '../../api/ai-projects';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Sparkle, errorText, field, smallButton } from './parts';
import { t } from '../../lib/i18n';

/**
 * AI for projects · Workload suggestions: who could take over tasks when someone has too much due, or is away (the
 * manager picks who and until when — leave isn't recorded in the system). Each move is approved (with a confirm) or
 * declined by the manager; nothing moves on its own. Project managers, company Managers and administrators only.
 */
/** Speed (Dec 2026): how many tasks nobody has room for are named before "Show all". */
const NO_ROOM_FIRST = 10;

export default function WorkloadCard({ projectId, focus, onFocusDone }: { projectId: string; focus?: { userId: string; taskIds: string[] } | null; onFocusDone?: () => void }) {
  const api = aiProjectsApi(apiClient);
  const qc = useQueryClient();
  const [awayUser, setAwayUser] = useState('');
  const [awayUntil, setAwayUntil] = useState('');
  const [ask, setAsk] = useState<WorkloadAsk>({});
  useEffect(() => {
    if (focus) setAsk({ focus });
  }, [focus]);
  // Speed (Dec 2026): the first ten tasks nobody has room for, until "Show all" (a big project had a thousand).
  const [allNoRoom, setAllNoRoom] = useState(false);
  const asked: WorkloadAsk = allNoRoom ? ask : { ...ask, first: NO_ROOM_FIRST };
  const q = useQuery({ queryKey: aiWorkloadKey(projectId, asked), queryFn: () => api.workload(projectId, asked), staleTime: 30_000, placeholderData: keepPreviousData });
  const [pending, setPending] = useState<WorkloadSuggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const data = q.data;
  const suggestions = (data?.suggestions ?? []).filter((s) => !hidden.has(`${s.taskId}:${s.from.id}`));

  async function approve() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      await api.applyMove(projectId, { taskId: pending.taskId, from: pending.from.id, to: pending.to.id, version: pending.version });
      setNote(t('{key} moved from {from} to {to}.', { key: pending.key, from: pending.from.name, to: pending.to.name }));
      setHidden((h) => new Set(h).add(`${pending.taskId}:${pending.from.id}`));
      setPending(null);
      void qc.invalidateQueries({ queryKey: ['ai-projects', 'workload', projectId] });
      void qc.invalidateQueries({ queryKey: ['ai-projects', 'warnings', projectId] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (err) {
      setError(errorText(err, t('The task could not be moved.')));
    } finally {
      setBusy(false);
    }
  }

  async function decline(s: WorkloadSuggestion) {
    setHidden((h) => new Set(h).add(`${s.taskId}:${s.from.id}`));
    setNote(t('Kept {key} with {name}.', { key: s.key, name: s.from.name }));
    await api.declineMove(projectId, { taskId: s.taskId, from: s.from.id, to: s.to.id }).catch(() => undefined);
  }

  function showAway() {
    if (!awayUser || !awayUntil) return;
    setHidden(new Set());
    setNote(null);
    setAsk({ away: { userId: awayUser, until: awayUntil } });
  }

  function clear() {
    setAsk({});
    setHidden(new Set());
    setNote(null);
    onFocusDone?.();
  }

  return (
    <section aria-labelledby="ai-workload" data-ai-workload className="card card-pad sm:p-5">
      <h2 id="ai-workload" className="eyebrow mb-2 flex items-center gap-1.5 text-brand"><Sparkle />{t('Workload suggestions')}</h2>
      <form
        className="mb-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          showAway();
        }}
      >
        <label className="min-w-[10rem] flex-1 text-xs font-medium text-ink-2">
          {t('Someone away?')}
          <select className={`${field} mt-1`} value={awayUser} onChange={(e) => setAwayUser(e.target.value)} data-away-person>
            <option value="">{t('Pick a person')}</option>
            {(data?.team ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="w-40 text-xs font-medium text-ink-2">
          {t('Away until')}
          <input type="date" className={`${field} mt-1`} value={awayUntil} onChange={(e) => setAwayUntil(e.target.value)} data-away-until />
        </label>
        <button type="submit" className={smallButton} disabled={!awayUser || !awayUntil}>{t('Suggest cover')}</button>
        {ask.away || ask.focus ? <button type="button" className={smallButton} onClick={clear}>{t('Show everyone')}</button> : null}
      </form>
      {note ? <p role="status" className="mb-2 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{note}</p> : null}
      {q.isLoading ? (
        <div role="status" aria-label={t('Working out suggestions')} className="skeleton h-16 rounded-lg" />
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">{errorText(q.error, t('The suggestions could not be loaded.'))}</p>
      ) : (
        <>
          {data?.overloaded.length ? (
            <ul className="mb-2 space-y-1 text-sm text-ink-2">
              {data.overloaded.map((o) => <li key={o.userId} dir="auto"><bdi className="font-medium text-ink">{o.name}</bdi>{t(': ')}<bdi>{o.why}</bdi></li>)}
            </ul>
          ) : null}
          {suggestions.length ? (
            <ul className="space-y-2">
              {suggestions.map((s) => (
                <li key={`${s.taskId}:${s.from.id}`} data-suggestion={s.key} className="rounded-lg border border-line p-3 text-sm">
                  <p className="text-ink"><span className="font-semibold" dir="ltr">{s.key}</span> <span dir="auto">{s.title}</span></p>
                  <p className="text-ink-2">{t('Move from {from} to {to}.', { from: s.from.name, to: s.to.name })} <bdi>{s.reason}</bdi></p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={smallButton} data-approve onClick={() => (setError(null), setPending(s))}>{t('Approve')}</button>
                    <button type="button" className={smallButton} data-decline onClick={() => void decline(s)}>{t('Decline')}</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg bg-ground/60 px-3 py-3 text-sm text-ink-2">
              {ask.away ? t('Nothing to hand over for that time.') : t('Nobody needs help right now: everyone’s due work fits.')}
            </p>
          )}
          {data?.noRoom.length ? (
            <p className="mt-2 text-xs text-ink-3">
              {(data.noRoomTotal ?? 0) > data.noRoom.length
                ? t('No one on the team has room for {tasks} and {count} more.', { tasks: data.noRoom.map((n) => n.key).join(t(', ')), count: (data.noRoomTotal ?? 0) - data.noRoom.length })
                : t('No one on the team has room for {tasks}.', { tasks: data.noRoom.map((n) => n.key).join(t(', ')) })}
              {(data.noRoomTotal ?? 0) > data.noRoom.length ? (
                <>
                  {' '}
                  <button type="button" className="font-semibold text-brand hover:underline" onClick={() => setAllNoRoom(true)}>
                    {t('Show all {count}', { count: data.noRoomTotal ?? 0 })}
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
        </>
      )}
      {pending ? (
        <ConfirmDialog title={t('Move {key} to {name}?', { key: pending.key, name: pending.to.name })} confirmLabel={t('Move it')} keepLabel={t('Cancel')} tone="primary" busy={busy} error={error} onConfirm={() => void approve()} onClose={() => setPending(null)}>
          <p>{t('{from} comes off the task and {to} takes it over ({to} is told). You can change it back on the task.', { from: pending.from.name, to: pending.to.name })}</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

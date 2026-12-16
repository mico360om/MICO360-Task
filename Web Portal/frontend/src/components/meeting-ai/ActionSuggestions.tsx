import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiMeetingsApi, jobRunning, type ActionSuggestion } from '../../api/ai-meetings';
import { ApiError } from '../../lib/api-client';
import { currentLang, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/**
 * Action items from notes (16 Dec 2026): suggestions read from the meeting's notes — by rules at once, by the AI
 * when asked — each with who and when. Nothing is made until "Create" is clicked: then the action item (and, on a
 * project's meeting, a task linked to the meeting) appears.
 */
export function ActionSuggestions({ meetingId, notesCount, aiOn }: { meetingId: string; notesCount: number; aiOn: boolean }) {
  const api = aiMeetingsApi(apiClient);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [made, setMade] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['meeting', meetingId, 'action-suggestions', notesCount], queryFn: () => api.suggestions(meetingId), enabled: open, staleTime: 15_000 });
  const aiQ = useQuery({
    queryKey: ['meeting', meetingId, 'action-suggestions-ai'],
    queryFn: () => api.aiSuggestions(meetingId),
    enabled: open && aiOn,
    refetchInterval: (query) => (jobRunning(query.state.data?.job) ? 2000 : false),
  });
  const ask = useMutation({
    mutationFn: () => api.askAi(meetingId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'action-suggestions-ai'] }),
    onError: (e) => setError(e instanceof ApiError ? e.message : t('Couldn’t ask the AI. Please try again.')),
  });
  const create = useMutation({
    mutationFn: (s: ActionSuggestion & { makeTask: boolean }) => api.create(meetingId, { text: s.text, ownerId: s.ownerId, due: s.due, noteId: s.noteId, makeTask: s.makeTask }),
    onSuccess: (out, s) => {
      setMade((m) => ({ ...m, [s.key]: out.task ? t('Added, with task {key}.', { key: out.task.key }) : out.taskError ?? t('Added to the action items.') }));
      void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'action-items'] });
      void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'history'] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : t('Couldn’t add it. Please try again.')),
  });

  const aiItems = aiQ.data?.items ?? [];
  const seen = new Set(aiItems.map((s) => s.text.toLowerCase()));
  const list = [...aiItems, ...(q.data?.rules ?? []).filter((s) => !seen.has(s.text.toLowerCase()))].filter((s) => !hidden.has(s.key));
  const job = aiQ.data?.job ?? null;
  const fmtDue = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(currentLang() === 'ar' ? intlLocale() : 'en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC', numberingSystem: 'latn' });

  if (!open) {
    return (
      <div className="flex justify-end">
        <button type="button" onClick={() => setOpen(true)} disabled={notesCount === 0} className="min-h-9 touch-wide:!min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-brand hover:border-brand/40 disabled:opacity-50" title={notesCount === 0 ? t('Write some notes first') : undefined}>
          {t('Suggest action items from notes')}</button>
      </div>
    );
  }
  return (
    <section aria-labelledby="action-suggestions-title" className="card card-pad" data-testid="action-suggestions">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="action-suggestions-title" className="font-display text-base font-semibold text-ink">{t('Suggested action items')}</h2>
        <div className="flex flex-wrap gap-2">
          {aiOn ? (
            <button type="button" onClick={() => { setError(null); ask.mutate(); }} disabled={ask.isPending || jobRunning(job)} className="min-h-9 touch-wide:!min-h-11 rounded-lg bg-brand-gradient px-3 text-sm font-semibold text-white shadow-brand disabled:opacity-60">
              {jobRunning(job) || ask.isPending ? t('The AI is reading the notes…') : job ? t('Ask the AI again') : t('Ask the AI')}
            </button>
          ) : null}
          <button type="button" onClick={() => setOpen(false)} className="min-h-9 touch-wide:!min-h-11 rounded-lg border border-line px-3 text-sm font-medium text-ink-2 hover:text-ink">{t('Close')}</button>
        </div>
      </div>
      <p className="mb-3 text-xs text-ink-3">{t('Nothing is added until you click Create. Check who and when first.')}</p>
      {error ? <p role="alert" className="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {job?.status === 'FAILED' ? <p role="status" className="mb-2 text-sm text-warning">{job.error}</p> : null}
      {q.isLoading ? <p className="text-sm text-ink-2">{t('Reading the notes…')}</p> : q.isError ? <p role="alert" className="text-sm text-danger">{t('Couldn’t read the suggestions. Please try again.')}</p> : null}
      {q.data && list.length === 0 ? <p className="text-sm text-ink-2">{aiOn ? t('No action items found in the notes — try “Ask the AI”.') : t('No action items found in the notes.')}</p> : null}
      <ul className="flex flex-col gap-2" aria-live="polite">
        {list.map((s) => (
          <li key={s.key} className="flex flex-col gap-2 rounded-xl border border-line bg-ground/50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p dir="auto" className="text-start text-sm font-medium text-ink"><bdi>{s.text}</bdi></p>
              <p className="text-xs text-ink-3">
                {s.ownerName ? <bdi>{s.ownerName}</bdi> : t('No owner')} · {s.due ? fmtDue(s.due) : t('No date')}
                {s.source === 'ai' ? ` · ${t('AI')}` : ''}
              </p>
            </div>
            {made[s.key] ? (
              <p role="status" className="text-sm font-medium text-success">{made[s.key]}</p>
            ) : (
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => { setError(null); create.mutate({ ...s, makeTask: !!q.data?.canMakeTasks }); }} disabled={create.isPending} className="min-h-9 touch-wide:!min-h-11 rounded-lg bg-brand-gradient px-3 text-sm font-semibold text-white shadow-brand disabled:opacity-60" aria-label={t('Create: {text}', { text: s.text })}>
                  {q.data?.canMakeTasks ? t('Create task') : t('Create')}
                </button>
                <button type="button" onClick={() => setHidden((h) => new Set(h).add(s.key))} className="min-h-9 touch-wide:!min-h-11 rounded-lg border border-line px-3 text-sm text-ink-2 hover:text-ink" aria-label={t('Dismiss: {text}', { text: s.text })}>
                  {t('Dismiss')}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default ActionSuggestions;

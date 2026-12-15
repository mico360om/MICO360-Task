import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi, type ApiSetting } from '../../api/system-settings';
import { Toggle } from '../ui/Toggle';
import { LoadError } from '../ui/LoadError';
import { AI_DAILY_STATUS_KEY } from '../../api/ai-daily';

/** Dec 2026 AI for the working day: one switch each (System Settings keys; on unless switched off). */
const FEATURES = [
  { key: 'aiFeatures.morningBrief', name: 'Morning brief', what: 'A “Your day” card on the Dashboard and in the daily email: what is due, blocked, today’s meetings and what changed overnight, with a short AI summary written early each morning. Switched off, the card keeps the plain facts without AI.' },
  { key: 'aiFeatures.inboxToTasks', name: 'Inbox to tasks', what: 'Paste an email or chat, or take a photo of handwritten notes; AI suggests tasks that the person checks before creating.' },
  { key: 'aiFeatures.smartReply', name: 'Smart reply', what: 'A suggested short answer in a comment’s reply box, in the comment’s language. Never sent by itself.' },
  { key: 'aiFeatures.catchUp', name: 'Catch me up', what: 'A button on a task: where we are and what is next, from the task’s own history.' },
] as const;

const SETTINGS_KEY = ['system-settings'] as const;

/**
 * Switch each AI helper on or off for everyone. Every helper reads only what the person may see, and nothing is
 * saved without their click. Switched off, the Morning brief still shows its plain facts.
 */
export function AiFeaturesSection() {
  const api = systemSettingsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => api.list() });
  const m = useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => api.set(key, on),
    onSuccess: (saved) => {
      qc.setQueryData<ApiSetting[]>(SETTINGS_KEY, (old) => [...(Array.isArray(old) ? old : []).filter((s) => s.key !== saved.key), saved]);
      void qc.invalidateQueries({ queryKey: AI_DAILY_STATUS_KEY });
    },
  });
  const isOn = (key: string) => (Array.isArray(q.data) ? q.data : []).find((s) => s.key === key)?.value !== false;

  return (
    <section aria-labelledby="ai-features-h">
      <div className="mb-3">
        <h2 id="ai-features-h" className="font-display text-lg font-bold text-ink">AI helpers</h2>
        <p className="text-sm text-ink-2">Switch each helper on or off for everyone. They only read what each person may see, and nothing is saved without the person’s click.</p>
      </div>
      {q.isError ? (
        <LoadError what="the AI helper switches" onRetry={() => void q.refetch()} className="card card-pad" />
      ) : (
        <ul className="card divide-y divide-line">
          {FEATURES.map((f) => (
            <li key={f.key} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{f.name}</p>
                <p id={`${f.key}-what`} className="text-xs text-ink-2">{f.what}</p>
              </div>
              <Toggle on={isOn(f.key)} label={f.name} describedBy={`${f.key}-what`} disabled={q.isLoading || m.isPending} onChange={() => m.mutate({ key: f.key, on: !isOn(f.key) })} />
            </li>
          ))}
        </ul>
      )}
      {m.isError ? <p role="alert" className="mt-2 text-sm text-danger">{m.error instanceof Error ? m.error.message : 'Couldn’t save the switch.'}</p> : null}
    </section>
  );
}

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { Toggle } from '../ui/Toggle';

/** The switches for AI for projects (Dec 2026), as the server keeps them (aiProjects.*); unset = the default. */
const SWITCHES = [
  { key: 'aiProjects.status', label: 'Team update', hint: 'A plain-English update for the team (progress, risks, late items, next steps) to copy or download as a PDF. Anyone who sees the project.', def: true },
  { key: 'aiProjects.warnings', label: 'Early warnings', hint: 'Slipping, quiet or overloaded work on the project page, with one-click actions that always ask first. Project managers, Managers and administrators.', def: true },
  { key: 'aiProjects.workload', label: 'Workload suggestions', hint: 'Who could take over tasks when someone has too much or is away. The manager approves each move.', def: true },
  { key: 'aiProjects.plan', label: 'Plan with AI', hint: 'A project’s milestones and tasks from a sentence, dated on working days, reviewed before saving.', def: true },
  { key: 'aiProjects.weeklyNotice', label: 'Weekly early-warning notice', hint: 'On the first day of the company’s week, each project manager gets a notice of their projects’ warnings (needs Early warnings on).', def: false },
] as const;

export function AiProjectsSection() {
  const api = systemSettingsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => api.list() });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const valueOf = (key: string, def: boolean) => {
    const v = Array.isArray(q.data) ? q.data.find((s) => s.key === key)?.value : undefined;
    return typeof v === 'boolean' ? v : def;
  };

  async function flip(key: string, next: boolean) {
    setBusy(key);
    setError(null);
    try {
      await api.set(key, next);
      await qc.invalidateQueries({ queryKey: ['system-settings'] });
      void qc.invalidateQueries({ queryKey: ['ai-projects'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The switch could not be changed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="ai-projects-switches" className="card card-pad" data-ai-projects-switches>
      <h2 id="ai-projects-switches" className="font-display text-lg font-semibold text-ink">AI for projects</h2>
      <p className="mb-3 text-sm text-ink-2">The facts always come from the project; the AI only words them. Nothing changes until a person confirms.</p>
      {error ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-line">
        {SWITCHES.map((s) => (
          <li key={s.key} className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{s.label}</p>
              <p id={`${s.key}-hint`} className="text-xs text-ink-2">{s.hint}</p>
            </div>
            <Toggle on={valueOf(s.key, s.def)} label={s.label} describedBy={`${s.key}-hint`} disabled={!Array.isArray(q.data) || busy === s.key} onChange={() => void flip(s.key, !valueOf(s.key, s.def))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
